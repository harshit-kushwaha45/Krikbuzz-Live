import { generateVAPIDKeys } from "web-push";
import { pool } from "../db.js";

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushKeys {
  publicKey: string;
  privateKey: string;
}

let keys: Promise<PushKeys> | null = null;

/** Made once and kept in the database, so every server signs with the same keys. */
export function pushKeys(): Promise<PushKeys> {
  keys ??= readOrMakeKeys().catch((err) => {
    keys = null; // Try again next time.
    throw err;
  });
  return keys;
}

async function readOrMakeKeys(): Promise<PushKeys> {
  const made = generateVAPIDKeys();
  await pool.query(
    `INSERT INTO server_keys (name, public_key, private_key) VALUES ('push', $1, $2)
     ON CONFLICT (name) DO NOTHING`,
    [made.publicKey, made.privateKey],
  );
  const { rows } = await pool.query<PushKeys>(
    `SELECT public_key AS "publicKey", private_key AS "privateKey"
     FROM server_keys WHERE name = 'push'`,
  );
  return rows[0]!;
}

export async function subscribe(
  matchId: string,
  loop: number,
  { endpoint, keys: { p256dh, auth } }: Subscription,
): Promise<void> {
  await pool.query(
    `INSERT INTO alert_subscriptions (endpoint, match_id, loop_no, p256dh, auth)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (endpoint) DO UPDATE
       SET match_id = EXCLUDED.match_id, loop_no = EXCLUDED.loop_no,
           p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
    [endpoint, matchId, loop, p256dh, auth],
  );
}

export async function subscribers(matchId: string, loop: number): Promise<Subscription[]> {
  const { rows } = await pool.query<{ endpoint: string; p256dh: string; auth: string }>(
    "SELECT endpoint, p256dh, auth FROM alert_subscriptions WHERE match_id = $1 AND loop_no = $2",
    [matchId, loop],
  );
  return rows.map(({ endpoint, p256dh, auth }) => ({ endpoint, keys: { p256dh, auth } }));
}

export async function unsubscribe(endpoint: string): Promise<void> {
  await pool.query("DELETE FROM alert_subscriptions WHERE endpoint = $1", [endpoint]);
}

/** Alerts end with the match they were turned on for. */
export async function endAlerts(matchId: string, loop: number): Promise<void> {
  await pool.query(
    "DELETE FROM alert_subscriptions WHERE match_id = $1 AND loop_no <= $2",
    [matchId, loop],
  );
}