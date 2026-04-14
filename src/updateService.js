const fs = require("fs/promises");
const path = require("path");
const { BlobServiceClient } = require("@azure/storage-blob");
const Parser = require("rss-parser");

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
const DATA_DIR = process.env.DATA_DIR || (
  process.env.HOME
    ? path.join(process.env.HOME, "data", "space-updates")
    : path.join(__dirname, "..", "data")
);
const DATA_FILE = path.join(DATA_DIR, "updates.json");
const CACHE_BLOB_NAME = "updates.json";
const CACHE_CONTAINER = process.env.SPACE_UPDATES_CACHE_CONTAINER || "space-updates";
const AZURE_OPENAI_API_VERSION = process.env.AZURE_OPENAI_API_VERSION || "2024-10-21";

const parser = new Parser({
  timeout: 15000,
  customFields: {
    item: [
      ["media:content", "mediaContent", { keepArray: true }],
      ["media:thumbnail", "mediaThumbnail", { keepArray: true }],
    ],
  },
});

const feeds = [
  {
    name: "NASA Artemis blog",
    url: "https://blogs.nasa.gov/artemis/feed/",
  },
  {
    name: "NASA Moon to Mars",
    url: "https://www.nasa.gov/humans-in-space/moon-to-mars/feed/",
  },
  {
    name: "NASA missions",
    url: "https://www.nasa.gov/missions/feed/",
  },
  {
    name: "European Space Agency",
    url: "https://www.esa.int/rssfeed/Our_Activities/Human_and_Robotic_Exploration",
  },
];

const artemisTerms = ["artemis ii", "artemis 2"];
const relatedTerms = ["orion", "sls", "moon", "crew", "kennedy space center"];

function stripHtml(value = "") {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/&#8211;|&#8212;/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function isRelevant(item) {
  const text = `${item.title || ""} ${item.contentSnippet || ""} ${stripHtml(item.content || "")}`.toLowerCase();
  if (artemisTerms.some((term) => text.includes(term))) {
    return true;
  }

  return text.includes("artemis")
    && relatedTerms.some((term) => text.includes(term));
}

function getImageFromItem(item) {
  const media = [
    ...(Array.isArray(item.mediaContent) ? item.mediaContent : []),
    ...(Array.isArray(item.mediaThumbnail) ? item.mediaThumbnail : []),
  ];

  const mediaUrl = media
    .map((entry) => entry?.$?.url || entry?.url)
    .find((url) => typeof url === "string" && /^https?:\/\//.test(url));

  if (mediaUrl) {
    return mediaUrl;
  }

  if (item.enclosure?.url && item.enclosure?.type?.startsWith("image/")) {
    return item.enclosure.url;
  }

  const html = item["content:encoded"] || item.content || "";
  const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  return match?.[1] || null;
}

function readableDate(value) {
  const date = value ? new Date(value) : new Date();
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function getAzureOpenAiConfig() {
  const endpoint = process.env.AZURE_OPENAI_ENDPOINT;
  const apiKey = process.env.AZURE_OPENAI_API_KEY;
  const deployment = process.env.AZURE_OPENAI_DEPLOYMENT;

  if (!endpoint || !apiKey || !deployment) {
    throw new Error("Azure OpenAI summarization is not configured. Set AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY, and AZURE_OPENAI_DEPLOYMENT.");
  }

  return {
    endpoint: endpoint.replace(/\/+$/, ""),
    apiKey,
    deployment,
    apiVersion: AZURE_OPENAI_API_VERSION,
  };
}

async function makeKidSummary(item) {
  const config = getAzureOpenAiConfig();
  const sourceText = stripHtml(item.contentSnippet || item.content || item.summary || item.title || "").slice(0, 2400);
  const url = `${config.endpoint}/openai/deployments/${encodeURIComponent(config.deployment)}/chat/completions?api-version=${encodeURIComponent(config.apiVersion)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  try {
    const response = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "api-key": config.apiKey,
      },
      body: JSON.stringify({
        messages: [
          {
            role: "system",
            content: "You summarize space mission updates for a curious third grader. Be accurate, cheerful, simple, and safe. Do not invent facts. Use 2 short sentences.",
          },
          {
            role: "user",
            content: `Title: ${stripHtml(item.title || "Artemis II update")}\nSource text: ${sourceText}`,
          },
        ],
        temperature: 0.3,
        max_completion_tokens: 120,
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Azure OpenAI summarization failed with ${response.status}: ${body.slice(0, 300)}`);
    }

    const data = await response.json();
    const summary = data.choices?.[0]?.message?.content?.replace(/\s+/g, " ").trim();
    if (!summary) {
      throw new Error("Azure OpenAI returned an empty summary.");
    }

    return summary;
  } finally {
    clearTimeout(timeout);
  }
}

async function normalizeItem(item, sourceName) {
  const title = stripHtml(item.title || "Artemis II update");
  const sourceText = stripHtml(item.contentSnippet || item.summary || item.content || "");

  return {
    id: item.guid || item.link || `${sourceName}:${title}`,
    title,
    source: sourceName,
    link: item.link,
    publishedAt: readableDate(item.isoDate || item.pubDate),
    kidSummary: await makeKidSummary(item),
    detail: sourceText.slice(0, 360),
    imageUrl: getImageFromItem(item),
  };
}

async function fetchFeed(feed) {
  const parsed = await parser.parseURL(feed.url);
  const relevantItems = parsed.items
    .filter(isRelevant)
    .slice(0, 5);

  return Promise.all(relevantItems.map((item) => normalizeItem(item, feed.name)));
}

async function fetchFeedItems() {
  const results = await Promise.allSettled(feeds.map(fetchFeed));
  const errors = results
    .map((result, index) => result.status === "rejected" ? `${feeds[index].name}: ${result.reason.message}` : null)
    .filter(Boolean);

  const items = results
    .filter((result) => result.status === "fulfilled")
    .flatMap((result) => result.value);

  const seen = new Set();
  const uniqueItems = items
    .filter((item) => {
      const key = item.link || item.title;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .sort((left, right) => new Date(right.publishedAt) - new Date(left.publishedAt))
    .slice(0, 8);

  return { items: uniqueItems, errors };
}

async function fetchArtemisImages() {
  const url = new URL("https://images-api.nasa.gov/search");
  url.searchParams.set("q", "Artemis II Orion crew rocket");
  url.searchParams.set("media_type", "image");
  url.searchParams.set("page_size", "12");

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`NASA image search failed with ${response.status}`);
  }

  const data = await response.json();
  return (data.collection?.items || [])
    .map((item) => {
      const metadata = item.data?.[0] || {};
      const imageUrl = item.links?.find((link) => link.rel === "preview")?.href
        || item.links?.find((link) => link.render === "image")?.href;
      if (!imageUrl) {
        return null;
      }

      return {
        title: stripHtml(metadata.title || "Artemis II picture"),
        description: stripHtml(metadata.description || "").slice(0, 220),
        imageUrl,
        nasaId: metadata.nasa_id,
      };
    })
    .filter(Boolean)
    .slice(0, 9);
}

async function readExistingCache() {
  if (process.env.AzureWebJobsStorage) {
    try {
      const blobClient = BlobServiceClient
        .fromConnectionString(process.env.AzureWebJobsStorage)
        .getContainerClient(CACHE_CONTAINER)
        .getBlockBlobClient(CACHE_BLOB_NAME);
      const buffer = await blobClient.downloadToBuffer();
      return JSON.parse(buffer.toString("utf8"));
    } catch (error) {
      if (error.statusCode === 404) {
        return null;
      }
      throw error;
    }
  }

  try {
    const raw = await fs.readFile(DATA_FILE, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

async function getCachedUpdates() {
  const cached = await readExistingCache();
  if (cached) {
    return cached;
  }

  return {
    generatedAt: null,
    nextUpdateAt: null,
    items: [],
    gallery: [],
    errors: ["No update cache exists yet. A refresh should run when the website starts."],
  };
}

async function refreshUpdates() {
  getAzureOpenAiConfig();

  const [feedResult, imageResult] = await Promise.allSettled([
    fetchFeedItems(),
    fetchArtemisImages(),
  ]);

  const errors = [];
  let items = [];
  let gallery = [];

  if (feedResult.status === "fulfilled") {
    items = feedResult.value.items;
    errors.push(...feedResult.value.errors);
  } else {
    errors.push(`News feeds: ${feedResult.reason.message}`);
  }

  if (imageResult.status === "fulfilled") {
    gallery = imageResult.value;
  } else {
    errors.push(`NASA images: ${imageResult.reason.message}`);
  }

  const itemImages = items
    .filter((item) => item.imageUrl)
    .map((item) => ({
      title: item.title,
      description: `Picture from ${item.source}`,
      imageUrl: item.imageUrl,
    }));

  gallery = [...itemImages, ...gallery].slice(0, 12);

  if (!items.length) {
    throw new Error(`No Artemis II news updates were summarized. ${errors.join("; ")}`);
  }

  const generatedAt = new Date();
  const payload = {
    generatedAt: generatedAt.toISOString(),
    nextUpdateAt: new Date(generatedAt.getTime() + TWO_HOURS_MS).toISOString(),
    items,
    gallery,
    errors,
  };

  if (process.env.AzureWebJobsStorage) {
    const containerClient = BlobServiceClient
      .fromConnectionString(process.env.AzureWebJobsStorage)
      .getContainerClient(CACHE_CONTAINER);
    await containerClient.createIfNotExists();

    const body = `${JSON.stringify(payload, null, 2)}\n`;
    await containerClient.getBlockBlobClient(CACHE_BLOB_NAME).upload(body, Buffer.byteLength(body), {
      blobHTTPHeaders: {
        blobContentType: "application/json; charset=utf-8",
      },
    });
    return payload;
  }

  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(DATA_FILE, `${JSON.stringify(payload, null, 2)}\n`);
  return payload;
}

module.exports = {
  getCachedUpdates,
  refreshUpdates,
  TWO_HOURS_MS,
};
