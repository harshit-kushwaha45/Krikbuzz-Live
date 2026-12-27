import { pool } from "../db.js";
import type { Bucket } from "../engine/predictions.js";

export interface Prediction {
  loop: number;
  innings: number;
  over: number;
  bucket: Bucket;
  /** Null until the over is finished. */
  points: number | null;
}

export type PlaceResult =
  | { ok: true; prediction: Prediction }
  | { ok: false; reason: "no-match" | "match-over" | "no-such-over" | "locked" | "not-open" | "duplicate" };

const PREDICTION_COLUMNS = `loop_no AS loop, innings, over_no AS over, bucket, points`;

/**
 * Checks and stores a prediction in one statement. FOR SHARE makes it wait for a ball
 * that is being stored right now, and then sees the match as that ball left it. So a
 * prediction can never slip in after the over has started, however close the timing.
 */
export async function placePrediction(input: {
  userId: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: Bucket;
}): Promise<PlaceResult> {
  const { innings, over } = input;
  const { rows } = await pool.query<{
    overs: number;
    openInnings: number;
    openOver: number;
    accepting: boolean;
    prediction: Prediction | null;
  }>(
    `WITH match AS (
       SELECT id, overs, open_loop, open_innings, open_over,
              status <> 'completed' AND (loops OR open_loop = loop_no) AS accepting
       FROM matches WHERE id = $1
       FOR SHARE
     ), placed AS (
       INSERT INTO predictions (user_id, match_id, loop_no, innings, over_no, bucket)
       SELECT $2, id, open_loop, $3::smallint, $4::smallint, $5
       FROM match
       WHERE accepting AND $3::smallint = open_innings
         AND $4::smallint >= open_over AND $4::smallint < overs
       ON CONFLICT (user_id, match_id, loop_no, innings, over_no) DO NOTHING
       RETURNING ${PREDICTION_COLUMNS}
     )
     SELECT overs, open_innings AS "openInnings", open_over AS "openOver", accepting,
            (SELECT to_json(placed) FROM placed) AS prediction
     FROM match`,
    [input.matchId, input.userId, innings, over, input.bucket],
  );
  const match = rows[0];
  if (!match) return { ok: false, reason: "no-match" };
  if (match.prediction) return { ok: true, prediction: match.prediction };
  if (over >= match.overs) return { ok: false, reason: "no-such-over" };
  if (!match.accepting) return { ok: false, reason: "match-over" };
  if (innings > match.openInnings) return { ok: false, reason: "not-open" };
  if (innings < match.openInnings || over < match.openOver) return { ok: false, reason: "locked" };
  return { ok: false, reason: "duplicate" };
}

/** The fan's latest predictions, newest first. */
export async function predictionsOf(userId: string, matchId: string): Promise<Prediction[]> {
  const { rows } = await pool.query<Prediction>(
    `SELECT ${PREDICTION_COLUMNS} FROM predictions
     WHERE user_id = $1 AND match_id = $2
     ORDER BY loop_no DESC, innings DESC, over_no DESC LIMIT 50`,
    [userId, matchId],
  );
  return rows;
}

export interface LeaderboardRow {
  rank: number;
  name: string;
  points: number;
  predictions: number;
  correct: number;
  you: boolean;
}

const LEADERBOARD_SIZE = 50;

/** Ranks fans by points, then by how many they got exactly right. */
export async function leaderboard(
  matchId: string,
  options: { loop: number | null; userId: string | null },
): Promise<{ leaderboard: LeaderboardRow[]; you: LeaderboardRow | null }> {
  const { rows } = await pool.query<LeaderboardRow & { place: number }>(
    `WITH scores AS (
       SELECT user_id, sum(points)::int AS points, count(*)::int AS predictions,
              (count(*) FILTER (WHERE points = 10))::int AS correct
       FROM predictions
       WHERE match_id = $1 AND points IS NOT NULL AND ($2::int IS NULL OR loop_no = $2)
       GROUP BY user_id
     ), ranked AS (
       SELECT scores.*, name,
              (rank() OVER (ORDER BY points DESC, correct DESC))::int AS rank,
              (row_number() OVER (ORDER BY points DESC, correct DESC, name, user_id))::int AS place
       FROM scores JOIN users ON users.id = user_id
     )
     SELECT place, rank, name, points, predictions, correct,
            coalesce(user_id = $3::uuid, false) AS you
     FROM ranked
     WHERE place <= $4 OR user_id = $3::uuid
     ORDER BY place`,
    [matchId, options.loop, options.userId, LEADERBOARD_SIZE],
  );
  const list = rows.map(({ place: _place, ...row }) => row);
  return {
    leaderboard: list.filter((_, i) => rows[i]!.place <= LEADERBOARD_SIZE),
    you: list.find((row) => row.you) ?? null,
  };
}