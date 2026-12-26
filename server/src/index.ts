import { createServer } from "node:http";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { resumeLiveMatches, stopAllMatches } from "./matches/runner.js";

// A plain HTTP server, so Phase 3 can attach the WebSocket hub to the same port.
const server = createServer(createApp());

server.listen(config.PORT, () => {
  console.log(`Krikbuzz API running on http://localhost:${config.PORT}`);
});

await resumeLiveMatches();

async function shutdown() {
  // Leave anyway if something hangs.
  setTimeout(() => process.exit(1), 8000).unref();
  await stopAllMatches();
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
  process.exit(0);
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);