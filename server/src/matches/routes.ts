import type { Request, Response } from "express";
import { Router } from "express";
import { z } from "zod";
import { requireAdmin, requireAuth, userFromRequest } from "../auth.js";
import { BUCKETS } from "../engine/predictions.js";
import { latestSummaries } from "../commentary/summary.js";
import type { MatchState } from "../engine/scoring.js";
import { inningsView } from "../engine/view.js";
import type { PlaceResult } from "./predictions.js";
import { leaderboard, placePrediction, predictionsOf } from "./predictions.js";
import { startMatch } from "./runner.js";
import type { MatchRow } from "./store.js";
import { ballsSince, findMatch, listMatches, loadState, sinceSchema } from "./store.js";

const sinceQuery = z.object({ since: sinceSchema.default(0) });

const predictionBody = z.object({
  innings: z.union([z.literal(1), z.literal(2)], "innings must be 1 or 2."),
  over: z.number("over must be a number.").int().min(0, "over starts at 0.").max(49),
  bucket: z.enum(BUCKETS, `bucket must be ${BUCKETS.join(", ")}.`),
});

const refusals: Record<Extract<PlaceResult, { ok: false }>["reason"], [number, string]> = {
  "no-match": [404, "Match not found."],
  "no-such-over": [400, "There is no such over in this match."],
  "match-over": [409, "This match is over."],
  locked: [409, "This over has started, so predictions are locked."],
  "not-open": [409, "Predictions for the second innings open when the first one is ending."],
  duplicate: [409, "You have already predicted this over."],
};

const leaderboardQuery = z.object({ scope: z.enum(["all", "match"]).default("all") });

/** Finds the match in the URL, or answers 404 and returns null. */
async function matchFrom(req: Request<{ id: string }>, res: Response): Promise<MatchRow | null> {
  const match = await findMatch(req.params.id);
  if (!match) res.status(404).json({ error: "Match not found." });
  return match;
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
    /** Pass this as "since" to get every ball of the match being played now. */
    loopStartSeq: lastSeq - state.ballCount,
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

/** The latest finished innings, newest first: a headline and three highlights each. */
matchesRouter.get("/:id/summaries", async (req, res) => {
  const match = await matchFrom(req, res);
  if (!match) return;
  res.json({ summaries: await latestSummaries(match.id) });
});

matchesRouter.post(
  "/:id/predictions",
  requireAuth,
  async (req: Request<{ id: string }>, res) => {
    const body = predictionBody.parse(req.body);
    const result = await placePrediction({
      ...body, userId: req.user!.id, matchId: req.params.id,
    });
    if (!result.ok) {
      const [status, error] = refusals[result.reason];
      res.status(status).json({ error, reason: result.reason });
      return;
    }
    res.status(201).json({ prediction: result.prediction });
  },
);

matchesRouter.get(
  "/:id/predictions",
  requireAuth,
  async (req: Request<{ id: string }>, res) => {
    const match = await matchFrom(req, res);
    if (!match) return;
    res.json({ predictions: await predictionsOf(req.user!.id, match.id) });
  },
);

/** All matches by default. "?scope=match" counts only the one being played now. */
matchesRouter.get("/:id/leaderboard", async (req, res) => {
  const { scope } = leaderboardQuery.parse(req.query);
  const [match, user] = await Promise.all([matchFrom(req, res), userFromRequest(req)]);
  if (!match) return;
  res.json(
    await leaderboard(match.id, {
      loop: scope === "match" ? match.loopNo : null,
      userId: user?.id ?? null,
    }),
  );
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