import type { Request, Response } from "express";
import { Router } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { z } from "zod";
import { findMatch } from "../matches/store.js";
import { pushKeys, subscribe } from "./store.js";

/**
 * The push services of the browsers. The server later sends requests to this address, so
 * accepting any address would let a stranger aim our server at other machines.
 */
const PUSH_HOSTS =
  /^(fcm\.googleapis\.com|([a-z0-9-]+\.)+push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)$/;

function isPushService(link: string): boolean {
  const url = URL.canParse(link) ? new URL(link) : null;
  return url?.protocol === "https:" && url.port === "" && !url.username && PUSH_HOSTS.test(url.hostname);
}

const base64url = (bytes: number) =>
  z.string().refine((text) => /^[\w-]+=*$/.test(text) && Buffer.from(text, "base64url").length === bytes, "Invalid key.");

const subscriptionBody = z.object({
  endpoint: z.string().max(1000).refine(isPushService, "This browser's push service is not supported."),
  keys: z.object({ p256dh: base64url(65), auth: base64url(16) }),
});

const limiter = rateLimit({
  windowMs: 60_000,
  limit: 60, // Many phones can share one address.
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many tries. Wait a minute." },
});

/** Mounted at /api/matches/:id/alerts. Visitors can use it without an account. */
export const alertsRouter = Router({ mergeParams: true });

/** The browser needs this key to subscribe. */
alertsRouter.get("/", async (_req, res) => {
  res.json({ publicKey: (await pushKeys()).publicKey });
});

alertsRouter.post("/", limiter, async (req: Request<{ id: string }>, res: Response) => {
  const subscription = subscriptionBody.parse(req.body);
  const match = await findMatch(req.params.id);
  if (!match) {
    res.status(404).json({ error: "Match not found." });
    return;
  }
  if (match.status === "completed") {
    res.status(409).json({ error: "This match is over." });
    return;
  }
  await subscribe(match.id, match.loopNo, subscription);
  res.status(201).json({ loop: match.loopNo });
});