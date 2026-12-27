import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth.js";
import { findMatch } from "../matches/store.js";
import { moderate } from "./moderation.js";
import { CHAT_LIMIT, CHAT_WINDOW_SECONDS, addMessage, messagesAfter, takeChatTurn } from "./store.js";

const messageBody = z.object({
  text: z.string("Write a message.")
    .transform((text) => text.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1, "Write a message.").max(300, "Keep it under 300 characters.")),
});

const historyQuery = z.object({
  after: z.coerce.number().int().min(0).max(2_147_483_647).default(0),
});

type MatchRequest = Request<{ id: string }>;

async function requireMatch(req: MatchRequest, res: Response, next: NextFunction) {
  if (await findMatch(req.params.id)) next();
  else res.status(404).json({ error: "Match not found." });
}

/** Mounted at /api/matches/:id/chat */
export const chatRouter = Router({ mergeParams: true });

chatRouter.get("/", requireMatch, async (req: MatchRequest, res: Response) => {
  const { after } = historyQuery.parse(req.query);
  res.json({ messages: await messagesAfter(req.params.id, after) });
});

chatRouter.post("/", requireAuth, requireMatch, async (req: MatchRequest, res: Response) => {
  const { text } = messageBody.parse(req.body);
  const user = req.user!;

  // The limit comes before moderation, so nobody can use up the AI requests.
  const wait = await takeChatTurn(user.id);
  if (wait > 0) {
    res.status(429).set("Retry-After", String(wait)).json({
      error: `You can send ${CHAT_LIMIT} messages every ${CHAT_WINDOW_SECONDS} seconds. Try again in ${wait}.`,
      retryAfter: wait,
    });
    return;
  }

  if (!(await moderate(text)).allowed) {
    res.status(422).json({ error: "That message breaks the chat rules. Keep it friendly." });
    return;
  }

  const message = await addMessage(req.params.id, user.id, text);
  if (!message) {
    res.status(404).json({ error: "Match not found." });
    return;
  }
  res.status(201).json({ message });
});