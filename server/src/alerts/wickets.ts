import { sendNotification } from "web-push";
import { config } from "../config.js";
import { formatOvers } from "../engine/scoring.js";
import type { BallMessage } from "../matches/store.js";
import { findMatch } from "../matches/store.js";
import type { PushKeys, Subscription } from "./store.js";
import { endAlerts, pushKeys, subscribers, unsubscribe } from "./store.js";

const outText = {
  bowled: "bowled", caught: "caught", lbw: "lbw", stumped: "stumped", run_out: "run out",
} as const;

/** Requests at the same time, so many fans don't use up the server's connections. */
const BATCH = 50;

type Send = (to: Subscription, payload: string, keys: PushKeys) => Promise<unknown>;

const sendPush: Send = (to, payload, vapid) =>
  sendNotification(to, payload, {
    vapidDetails: { subject: config.PUBLIC_URL, ...vapid },
    // Old news is not worth an alert, and a newer wicket replaces one that is still waiting.
    TTL: 120,
    topic: "wicket",
    urgency: "high",
    timeout: 5000,
  });

/** Sends the alerts for a ball. Does nothing unless it took a wicket or ended the match. */
export async function alertFans(
  ball: BallMessage,
  matchOver: boolean,
  send: Send = sendPush,
): Promise<void> {
  if (ball.wicketKind) {
    const fans = await subscribers(ball.matchId, ball.loop);
    const match = fans.length > 0 ? await findMatch(ball.matchId) : null;
    if (match) {
      const team = ball.innings === 1 ? match.teamA : match.teamB;
      const payload = JSON.stringify({
        title: `Wicket! ${ball.playerOut} ${outText[ball.wicketKind]}`,
        body: `${team} ${ball.scoreRuns}/${ball.scoreWickets} after ${formatOvers(ball.scoreBalls)} overs`,
        url: match.id === "demo" ? "/" : `/?match=${encodeURIComponent(match.id)}`,
      });
      const keys = await pushKeys();
      for (let i = 0; i < fans.length; i += BATCH) {
        await Promise.all(fans.slice(i, i + BATCH).map(async (fan) => {
          try {
            await send(fan, payload, keys);
          } catch (err) {
            // 404 and 410 mean the fan has turned the alerts off in the browser.
            const { statusCode } = err as { statusCode?: number };
            if (statusCode === 404 || statusCode === 410) await unsubscribe(fan.endpoint);
            else console.error(`Alert not sent (${statusCode ?? (err as Error).message}).`);
          }
        }));
      }
    }
  }
  if (matchOver) await endAlerts(ball.matchId, ball.loop);
}