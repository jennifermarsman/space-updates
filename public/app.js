function formatDate(value) {
  if (!value) {
    return "Not yet";
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function createUpdateCard(item) {
  const card = document.createElement("article");
  card.className = "update-card";

  if (item.imageUrl) {
    const image = document.createElement("img");
    image.src = item.imageUrl;
    image.alt = item.title;
    image.loading = "lazy";
    card.appendChild(image);
  }

  const content = document.createElement("div");
  content.className = "card-content";

  const title = document.createElement("h3");
  title.textContent = item.title;
  content.appendChild(title);

  const meta = document.createElement("p");
  meta.className = "meta";
  meta.textContent = `${item.source} • ${formatDate(item.publishedAt)}`;
  content.appendChild(meta);

  const summary = document.createElement("p");
  summary.textContent = item.kidSummary;
  content.appendChild(summary);

  if (item.link) {
    const link = document.createElement("a");
    link.href = item.link;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = "Read the source";
    content.appendChild(link);
  }

  card.appendChild(content);
  return card;
}

function createGalleryCard(item) {
  const figure = document.createElement("figure");
  figure.className = "gallery-card";

  const image = document.createElement("img");
  image.src = item.imageUrl;
  image.alt = item.title;
  image.loading = "lazy";
  figure.appendChild(image);

  const caption = document.createElement("figcaption");
  caption.textContent = item.title;
  figure.appendChild(caption);

  return figure;
}

async function loadUpdates() {
  const response = await fetch("/api/updates");
  if (!response.ok) {
    throw new Error("Could not load updates");
  }

  const data = await response.json();
  document.getElementById("last-updated").textContent = `Last updated: ${formatDate(data.generatedAt)}`;
  document.getElementById("next-update").textContent = data.nextUpdateAt
    ? `Next automatic check: ${formatDate(data.nextUpdateAt)}`
    : "The first automatic update is getting ready.";

  const updates = document.getElementById("updates");
  updates.replaceChildren(...(data.items || []).map(createUpdateCard));
  if (!data.items?.length) {
    updates.textContent = "The update robot is still looking for Artemis II news. Please refresh in a minute.";
  }

  const gallery = document.getElementById("gallery");
  gallery.replaceChildren(...(data.gallery || []).map(createGalleryCard));
  if (!data.gallery?.length) {
    gallery.textContent = "The picture gallery is still loading.";
  }
}

loadUpdates().catch((error) => {
  console.error(error);
  document.getElementById("last-updated").textContent = "The space update robot needs a quick repair. Please try again soon.";
});
