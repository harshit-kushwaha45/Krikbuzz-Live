import type { Request, Response } from "express";
import { Router } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { z } from "zod";
import { findMatch, loadState } from "../matches/store.js";
import { lookUp } from "./lookups.js";
import { understandLocally, understandWithAi } from "./understand.js";

const questionBody = z.object({
  question: z.string("Ask a question.")
    .transform((text) => text.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(2, "Ask a question.").max(200, "Keep it under 200 characters.")),
});

const REFUSAL =
  "The match data can't answer that. Try asking about the score, a player, the wickets or the overs.";

// Protects the free AI requests. Open to visitors, so it counts by address.
const limiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "That's a lot of questions. Try again in a minute." },
});

/** Mounted at /api/matches/:id/ask */
export const askRouter = Router({ mergeParams: true });

askRouter.post("/", limiter, async (req: Request<{ id: string }>, res: Response) => {
  const { question } = questionBody.parse(req.body);
  const match = await findMatch(req.params.id);
  if (!match) {
    res.status(404).json({ error: "Match not found." });
    return;
  }
  const before = await loadState(match);
  const lookups =
    understandLocally(question, before.state) ??
    (await understandWithAi(question, before.state)) ??
    [];
  // The AI can take seconds, so read the match again to answer with the latest score.
  const data = lookups.length > 0 ? await loadState((await findMatch(match.id)) ?? match) : before;
  const answers = lookups.flatMap((lookup) => lookUp(data, lookup) ?? []);
  res.json({
    answer: answers.length > 0 ? [...new Set(answers)].join(" ") : REFUSAL,
    answered: answers.length > 0,
  });
});