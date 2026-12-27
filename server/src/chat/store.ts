import { EventEmitter } from "node:events";
import { pool } from "../db.js";

export interface ChatMessage {
  type: "chat";
  id: number;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  at: string;
}

/** Emits "message" after a chat message is stored. The WebSocket hub listens to this. */
export const chatEvents = new EventEmitter<{ message: [ChatMessage] }>();

export const CHAT_LIMIT = 5;
export const CHAT_WINDOW_SECONDS = 10;
const HISTORY_SIZE = 100;

const MESSAGE_COLUMNS = `'chat' AS type, m.id::int AS id, m.match_id AS "matchId",
  m.user_id AS "userId", u.name, m.text,
  to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at`;

/**
 * Counts one attempt. Returns 0 if the fan may send, or the seconds to wait. The check and
 * the count are one statement on one row, so sending many at once cannot get around it, and
 * the limit is the same on every server. Blocked messages count too.
 */
export async function takeChatTurn(userId: string): Promise<number> {
  const { rowCount } = await pool.query(
    `INSERT INTO chat_limits AS mine (user_id, sent) VALUES ($1, ARRAY[clock_timestamp()])
     ON CONFLICT (user_id) DO UPDATE
       SET sent = ARRAY(
         SELECT t FROM unnest(mine.sent) t
         WHERE t > clock_timestamp() - $2 * interval '1 second' ORDER BY t
       ) || clock_timestamp()
     WHERE (
       SELECT count(*) FROM unnest(mine.sent) t
       WHERE t > clock_timestamp() - $2 * interval '1 second'
     ) < $3`,
    [userId, CHAT_WINDOW_SECONDS, CHAT_LIMIT],
  );
  if (rowCount === 1) return 0;
  const { rows } = await pool.query<{ wait: number }>(
    `SELECT ceil(extract(epoch FROM min(t) + $2 * interval '1 second' - clock_timestamp()))::int
       AS wait
     FROM chat_limits, unnest(sent) t
     WHERE user_id = $1 AND t > clock_timestamp() - $2 * interval '1 second'`,
    [userId, CHAT_WINDOW_SECONDS],
  );
  return Math.max(1, rows[0]?.wait ?? 1);
}

/** Stores a message and announces it. Returns null if the match does not exist. */
export async function addMessage(
  matchId: string,
  userId: string,
  text: string,
): Promise<ChatMessage | null> {
  const { rows } = await pool.query<ChatMessage>(
    `WITH m AS (
       INSERT INTO chat_messages (match_id, user_id, text)
       SELECT id, $2, $3 FROM matches WHERE id = $1
       RETURNING *
     )
     SELECT ${MESSAGE_COLUMNS} FROM m JOIN users u ON u.id = m.user_id`,
    [matchId, userId, text],
  );
  const message = rows[0];
  if (!message) return null;
  chatEvents.emit("message", message);
  return message;
}

/** The latest messages after an id, oldest first. */
export async function messagesAfter(matchId: string, after: number): Promise<ChatMessage[]> {
  const { rows } = await pool.query<ChatMessage>(
    `SELECT ${MESSAGE_COLUMNS} FROM chat_messages m JOIN users u ON u.id = m.user_id
     WHERE m.match_id = $1 AND m.id > $2
     ORDER BY m.id DESC LIMIT $3`,
    [matchId, after, HISTORY_SIZE],
  );
  return rows.reverse();
}