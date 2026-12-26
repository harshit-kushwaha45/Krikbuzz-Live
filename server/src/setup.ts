import { readFile } from "node:fs/promises";
import { hashPassword } from "./auth.js";
import { pool } from "./db.js";

// Safe to run more than once.
const sql = await readFile(new URL("../migrations/001_init.sql", import.meta.url), "utf8");
await pool.query(sql);
console.log("Tables ready.");

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? "";
if (email && password.length >= 8) {
  await pool.query(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Admin', $2, 'admin')
     ON CONFLICT (email) DO UPDATE
       SET role = 'admin', password_hash = EXCLUDED.password_hash`,
    [email, await hashPassword(password)],
  );
  console.log(`Admin ready: ${email}`);
} else {
  console.log("No admin created: set ADMIN_EMAIL and an ADMIN_PASSWORD of 8+ characters.");
}

await pool.end();