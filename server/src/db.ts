import pg from "pg";
import { config } from "./config.js";

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
});

// Without this, a dropped idle connection would crash the server.
pool.on("error", (err) => console.error("Idle database client error:", err.message));