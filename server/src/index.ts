import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { alertFans } from "./alerts/wickets.js";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { LiveHub } from "./live/hub.js";
import { matchEvents, resumeLiveMatches, stopAllMatches } from "./matches/runner.js";

// The API, the web app and the WebSocket share one port.
const server = createServer(createApp());
const hub = new LiveHub(server);

// Sent in the background, so the next ball never waits for them.
matchEvents.on("bowled", (ball, matchOver) => {
  alertFans(ball, matchOver).catch((err) => console.error("Wicket alerts failed.", err));
});

server.listen(config.PORT, () => {
  console.log(`Krikbuzz API running on http://localhost:${config.PORT}`);
});

async function shutdown() {
  // Leave anyway if something hangs.
  setTimeout(() => process.exit(1), 8000).unref();
  await stopAllMatches();
  await hub.close();
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
  process.exit(0);
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

// Keep trying if the database cannot be reached yet, instead of stopping the server.
for (let ready = false; !ready; ) {
  try {
    await resumeLiveMatches();
    ready = true;
  } catch (err) {
    const { code, message } = err as { code?: string; message: string };
    console.error(`Cannot reach the database (${code ?? message}). Trying again in 5 seconds.`);
    await sleep(5000);
  }
}