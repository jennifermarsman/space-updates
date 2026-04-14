const { app } = require("@azure/functions");
const fs = require("fs/promises");
const path = require("path");
const { getCachedUpdates, refreshUpdates } = require("../updateService");

const publicDir = path.join(__dirname, "..", "..", "public");
const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

function responseJson(body, status = 200) {
  return {
    status,
    jsonBody: body,
  };
}

async function servePublicFile(fileName) {
  const safeName = fileName && !fileName.includes("..") ? fileName : "index.html";
  const filePath = path.join(publicDir, safeName);
  const body = await fs.readFile(filePath);

  return {
    status: 200,
    body,
    headers: {
      "content-type": contentTypes[path.extname(filePath)] || "application/octet-stream",
    },
  };
}

app.http("publicFile", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "{*path}",
  handler: async (request) => servePublicFile(request.params.path),
});

app.http("getUpdates", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "api/updates",
  handler: async () => responseJson(await getCachedUpdates()),
});

app.http("refreshUpdates", {
  methods: ["POST"],
  authLevel: "anonymous",
  route: "api/refresh",
  handler: async (request) => {
    const expectedToken = process.env.REFRESH_TOKEN;
    if (!expectedToken) {
      return responseJson({ error: "Manual refresh is disabled because REFRESH_TOKEN is not configured." }, 503);
    }

    if (request.headers.get("x-refresh-token") !== expectedToken) {
      return responseJson({ error: "Missing or invalid refresh token." }, 401);
    }

    return responseJson(await refreshUpdates());
  },
});

app.timer("scheduledRefresh", {
  schedule: "0 0 */2 * * *",
  handler: async (_timer, context) => {
    context.log("Refreshing Artemis II updates on two-hour timer.");
    await refreshUpdates();
  },
});
