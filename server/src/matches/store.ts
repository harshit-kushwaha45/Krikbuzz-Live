import { z } from "zod";
import type { Bucket } from "../engine/predictions.js";
import type { Ball, MatchState } from "../engine/scoring.js";
import { pickDelivery } from "../commentary/facts.js";
import { applyDelivery, createMatch } from "../engine/scoring.js";
import { pool } from "../db.js";

export interface MatchRow {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  overs: number;
  status: "scheduled" | "live" | "completed";
  loops: boolean;
  loopNo: number;
  lastSeq: number;
}

/** One ball as clients see it, over HTTP and over the WebSocket. */
export interface BallMessage extends Ball {
  type: "ball";
  matchId: string;
  seq: number;
  /** Goes up by one each time a looping match starts again. */
  loop: number;
  commentary: string | null;
  /** When the ball was stored, in UTC. */
  at: string;
}

export const sinceSchema = z.coerce
  .number("since must be a number.")
  .int("since must be a whole number.")
  .min(0, "since cannot be negative.")
  .max(2_147_483_647, "since is too large.");

const MATCH_COLUMNS = `id, title, team_a AS "teamA", team_b AS "teamB", overs, status, loops,
  loop_no AS "loopNo", last_seq AS "lastSeq"`;

const BALL_COLUMNS = `'ball' AS type, match_id AS "matchId", seq, loop_no AS loop, innings,
  over_no AS over, ball_no AS ball, striker, non_striker AS "nonStriker", bowler,
  runs_bat AS "runsBat", runs_extra AS "runsExtra", extra_type AS "extraType",
  wicket_kind AS "wicketKind", player_out AS "playerOut",
  score_runs AS "scoreRuns", score_wickets AS "scoreWickets", score_balls AS "scoreBalls",
  commentary, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at`;

export async function listMatches() {
  const { rows } = await pool.query(
    `SELECT id, title, team_a AS "teamA", team_b AS "teamB", overs, status
     FROM matches ORDER BY (id = 'demo') DESC, created_at DESC, id`,
  );
  return rows;
}

export async function findMatch(id: string): Promise<MatchRow | null> {
  const { rows } = await pool.query<MatchRow>(
    `SELECT ${MATCH_COLUMNS} FROM matches WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function ballsSince(matchId: string, since: number): Promise<BallMessage[]> {
  const { rows } = await pool.query<BallMessage>(
    `SELECT ${BALL_COLUMNS} FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq`,
    [matchId, since],
  );
  return rows;
}

/** Rebuilds the current score by replaying every stored ball through the engine. */
export async function loadState(
  match: MatchRow,
): Promise<{ state: MatchState; balls: BallMessage[]; lastSeq: number }> {
  const { rows } = await pool.query<BallMessage>(
    `SELECT ${BALL_COLUMNS} FROM balls WHERE match_id = $1 AND loop_no = $2 ORDER BY seq`,
    [match.id, match.loopNo],
  );
  const state = createMatch(match);
  for (const row of rows) applyDelivery(state, pickDelivery(row));
  return { state, balls: rows, lastSeq: rows.at(-1)?.seq ?? match.lastSeq };
}

/**
 * Stores a ball, moves the match forward and scores the predictions for a finished over,
 * all in one statement. So a sequence number is never skipped or used twice, and an over
 * is scored exactly once, at the same moment its last ball appears. Returns null if another server is bowling this
 * match, or has already stored this sequence number.
 */
export async function saveBall(input: {
  matchId: string;
  runnerId: string;
  leaseMs: number;
  seq: number;
  loop: number;
  matchOver: boolean;
  ball: Ball;
  commentary: string | null;
  /** The first over that has not started after this ball. */
  open: { loop: number; innings: number; over: number };
  /** The points for each bucket if this ball ended the over, otherwise null. */
  overPoints: Record<Bucket, number> | null;
}): Promise<BallMessage | null> {
  const { ball } = input;
  const { rows } = await pool.query<BallMessage>(
    `WITH turn AS (
       UPDATE matches
       SET last_seq = $2,
           loop_no = $3,
           open_loop = $21,
           open_innings = $22,
           open_over = $23,
           status = CASE WHEN $4 AND NOT loops THEN 'completed' ELSE 'live' END,
           runner_id = $5,
           runner_until = now() + $6 * interval '1 millisecond'
       WHERE id = $1
         AND last_seq = $2 - 1
         AND (runner_id IS NULL OR runner_id = $5 OR runner_until < now())
       RETURNING id
     ), scored AS (
       UPDATE predictions
       SET points = ($24::jsonb ->> bucket)::smallint
       FROM turn
       WHERE match_id = turn.id AND loop_no = $3 AND innings = $7 AND over_no = $8
         AND $24::jsonb IS NOT NULL
     )
     INSERT INTO balls (match_id, seq, loop_no, innings, over_no, ball_no, striker,
       non_striker, bowler, runs_bat, runs_extra, extra_type, wicket_kind, player_out,
       score_runs, score_wickets, score_balls, commentary)
     SELECT id, $2, $3, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $25
     FROM turn
     RETURNING ${BALL_COLUMNS}`,
    [
      input.matchId, input.seq, input.loop, input.matchOver, input.runnerId, input.leaseMs,
      ball.innings, ball.over, ball.ball, ball.striker, ball.nonStriker, ball.bowler,
      ball.runsBat, ball.runsExtra, ball.extraType, ball.wicketKind, ball.playerOut,
      ball.scoreRuns, ball.scoreWickets, ball.scoreBalls,
      input.open.loop, input.open.innings, input.open.over,
      input.overPoints && JSON.stringify(input.overPoints),
      input.commentary,
    ],
  );
  return rows[0] ?? null;
}

/** Adds lines that were not ready when their balls were stored. */
export async function addCommentary(
  matchId: string,
  lines: { seq: number; text: string }[],
): Promise<void> {
  await pool.query(
    `UPDATE balls SET commentary = line.text
     FROM unnest($2::int[], $3::text[]) AS line (seq, text)
     WHERE match_id = $1 AND balls.seq = line.seq AND commentary IS NULL`,
    [matchId, lines.map((l) => l.seq), lines.map((l) => l.text)],
  );
}

/** True if a different server has bowled this match recently. */
export async function heldByAnother(matchId: string, runnerId: string): Promise<boolean> {
  const { rows } = await pool.query<{ held: boolean }>(
    `SELECT coalesce(runner_id <> $2 AND runner_until > now(), false) AS held
     FROM matches WHERE id = $1`,
    [matchId, runnerId],
  );
  return rows[0]?.held ?? false;
}

/** Lets another server take over at once instead of waiting for the lease to end. */
export async function releaseMatch(matchId: string, runnerId: string): Promise<void> {
  await pool.query(
    "UPDATE matches SET runner_id = NULL, runner_until = NULL WHERE id = $1 AND runner_id = $2",
    [matchId, runnerId],
  );
}

export async function markLive(matchId: string): Promise<void> {
  await pool.query("UPDATE matches SET status = 'live' WHERE id = $1", [matchId]);
}

export async function deleteOldLoops(matchId: string, beforeLoop: number): Promise<void> {
  for (const table of ["balls", "innings_summaries"]) {
    await pool.query(`DELETE FROM ${table} WHERE match_id = $1 AND loop_no < $2`, [
      matchId, beforeLoop,
    ]);
  }
}

export async function liveMatchIds(): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>("SELECT id FROM matches WHERE status = 'live'");
  return rows.map((row) => row.id);
}