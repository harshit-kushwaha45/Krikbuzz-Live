import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import pg from "pg";
import { config } from "./config.js";

// An online database has several addresses. Node gives each one only 250 ms by default,
// which is too short on a slow connection.
setDefaultAutoSelectFamilyAttemptTimeout(10_000);

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
});

// Without this, a dropped idle connection would crash the server.
pool.on("error", (err) => console.error("Idle database client error:", err.message));