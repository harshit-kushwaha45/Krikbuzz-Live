import type { Request, Response } from "express";
import { Router } from "express";
import { z } from "zod";
import { requireAdmin, requireAuth } from "../auth.js";
import type { Innings, MatchState } from "../engine/scoring.js";
import { formatOvers, runRate } from "../engine/scoring.js";
import { startMatch } from "./runner.js";
import type { MatchRow } from "./store.js";
import { ballsSince, findMatch, listMatches, loadState } from "./store.js";

const sinceQuery = z.object({
  since: z.coerce
    .number("since must be a number.")
    .int("since must be a whole number.")
    .min(0, "since cannot be negative.")
    .max(2_147_483_647, "since is too large.")
    .default(0),
});

/** Finds the match in the URL, or answers 404 and returns null. */
async function matchFrom(req: Request<{ id: string }>, res: Response): Promise<MatchRow | null> {
  const match = await findMatch(req.params.id);
  if (!match) res.status(404).json({ error: "Match not found." });
  return match;
}

function inningsView(innings: Innings, overs: number) {
  const ballsLeft = overs * 6 - innings.legalBalls;
  const runsNeeded = innings.target === null ? null : Math.max(0, innings.target - innings.runs);
  return {
    number: innings.number,
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    runs: innings.runs,
    wickets: innings.wickets,
    overs: formatOvers(innings.legalBalls),
    runRate: runRate(innings.runs, innings.legalBalls),
    target: innings.target,
    runsNeeded,
    ballsLeft,
    requiredRate:
      runsNeeded === null || innings.complete ? null : runRate(runsNeeded, ballsLeft),
    extras: innings.extras,
    striker: innings.complete ? null : innings.striker,
    nonStriker: innings.complete ? null : innings.nonStriker,
    bowler: innings.complete ? null : innings.bowler,
    batters: innings.batters.map((b) => ({
      ...b,
      strikeRate: b.balls === 0 ? 0 : Math.round((b.runs * 10_000) / b.balls) / 100,
    })),
    bowlers: innings.bowlers.map(({ balls, ...b }) => ({
      ...b,
      overs: formatOvers(balls),
      economy: runRate(b.runs, balls),
    })),
    fallOfWickets: innings.fallOfWickets,
    complete: innings.complete,
  };
}

function matchView(match: MatchRow, state: MatchState, lastSeq: number) {
  return {
    id: match.id,
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    overs: match.overs,
    status: match.status,
    loop: match.loopNo,
    lastSeq,
    result: state.result,
    innings: state.innings.map((innings) => inningsView(innings, match.overs)),
  };
}

export const matchesRouter = Router();

matchesRouter.get("/", async (_req, res) => {
  res.json({ matches: await listMatches() });
});

matchesRouter.get("/:id", async (req, res) => {
  const match = await matchFrom(req, res);
  if (!match) return;
  const { state, lastSeq } = await loadState(match);
  res.json({ match: matchView(match, state, lastSeq) });
});

matchesRouter.get("/:id/balls", async (req, res) => {
  const { since } = sinceQuery.parse(req.query);
  const match = await matchFrom(req, res);
  if (!match) return;
  res.json({ balls: await ballsSince(match.id, since) });
});

matchesRouter.post(
  "/:id/simulate",
  requireAuth,
  requireAdmin,
  async (req: Request<{ id: string }>, res) => {
    const match = await matchFrom(req, res);
    if (!match) return;
    const started = await startMatch(match.id);
    res.status(started ? 202 : 200).json({ matchId: match.id, status: "live", started });
  },
);