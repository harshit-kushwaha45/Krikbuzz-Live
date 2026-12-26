import { createServer } from "node:http";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { pool } from "./db.js";

// A plain HTTP server, so Phase 3 can attach the WebSocket hub to the same port.
const server = createServer(createApp());

server.listen(config.PORT, () => {
  console.log(`Krikbuzz API running on http://localhost:${config.PORT}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  });
}