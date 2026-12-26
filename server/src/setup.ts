import { readFile, readdir } from "node:fs/promises";
import { hashPassword } from "./auth.js";
import { pool } from "./db.js";

// Safe to run more than once: each migration file is applied a single time.
const folder = new URL("../migrations/", import.meta.url);
const files = (await readdir(folder)).filter((name) => name.endsWith(".sql")).sort();

const client = await pool.connect();
try {
  await client.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name       text PRIMARY KEY,
       applied_at timestamptz NOT NULL DEFAULT now()
     )`,
  );
  const { rows } = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
  const applied = new Set(rows.map((row) => row.name));

  for (const name of files.filter((file) => !applied.has(file))) {
    try {
      await client.query("BEGIN");
      await client.query(await readFile(new URL(name, folder), "utf8"));
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
      await client.query("COMMIT");
      console.log(`Applied ${name}`);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  }
} finally {
  client.release();
}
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