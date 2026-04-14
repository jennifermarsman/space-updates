const express = require("express");
const cron = require("node-cron");
const path = require("path");
const {
  getCachedUpdates,
  refreshUpdates,
  TWO_HOURS_MS,
} = require("./updateService");

const app = express();
const port = process.env.PORT || 8080;

let refreshInFlight = null;

async function runRefresh(reason) {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  console.log(`Refreshing Artemis II updates: ${reason}`);
  refreshInFlight = refreshUpdates()
    .then((data) => {
      console.log(`Refresh complete: ${data.items.length} updates, ${data.gallery.length} pictures.`);
      return data;
    })
    .catch((error) => {
      console.error("Refresh failed:", error);
      throw error;
    })
    .finally(() => {
      refreshInFlight = null;
    });

  return refreshInFlight;
}

app.use(express.static(path.join(__dirname, "..", "public"), { extensions: ["html"] }));

app.get("/api/updates", async (_request, response, next) => {
  try {
    response.json(await getCachedUpdates());
  } catch (error) {
    next(error);
  }
});

app.post("/api/refresh", async (request, response, next) => {
  try {
    const expectedToken = process.env.REFRESH_TOKEN;
    if (!expectedToken) {
      response.status(503).json({ error: "Manual refresh is disabled because REFRESH_TOKEN is not configured." });
      return;
    }

    if (request.get("x-refresh-token") !== expectedToken) {
      response.status(401).json({ error: "Missing or invalid refresh token." });
      return;
    }

    response.json(await runRefresh("manual API request"));
  } catch (error) {
    next(error);
  }
});

app.use((error, _request, response, _next) => {
  console.error(error);
  response.status(500).json({ error: "The space update robot had a problem. Please try again soon." });
});

app.listen(port, () => {
  console.log(`Space Nerd Family is listening on port ${port}.`);
  runRefresh("server startup").catch(() => {});
});

cron.schedule("0 */2 * * *", () => {
  runRefresh("two-hour schedule").catch(() => {});
});

setInterval(() => {
  getCachedUpdates()
    .then((cached) => {
      if (!cached.generatedAt || Date.now() - new Date(cached.generatedAt).getTime() > TWO_HOURS_MS) {
        return runRefresh("cache older than two hours");
      }
      return null;
    })
    .catch((error) => console.error("Scheduled freshness check failed:", error));
}, 15 * 60 * 1000).unref();
