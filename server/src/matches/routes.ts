import type { Request, Response } from "express";
import { Router } from "express";
import { z } from "zod";
import { requireAdmin, requireAuth } from "../auth.js";
import type { MatchState } from "../engine/scoring.js";
import { inningsView } from "../engine/view.js";
import { startMatch } from "./runner.js";
import type { MatchRow } from "./store.js";
import { ballsSince, findMatch, listMatches, loadState, sinceSchema } from "./store.js";

const sinceQuery = z.object({ since: sinceSchema.default(0) });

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