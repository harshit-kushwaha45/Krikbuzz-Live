import { createECDH, randomBytes, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Subscription } from "../src/alerts/store.js";
import { subscribers } from "../src/alerts/store.js";
import { alertFans } from "../src/alerts/wickets.js";
import { createApp } from "../src/app.js";
import { pool } from "../src/db.js";
import { MatchRunner, matchEvents } from "../src/matches/runner.js";
import type { BallMessage } from "../src/matches/store.js";

const app = createApp();
let matchId: string;

/** A subscription like the one a browser makes. */
function browser(endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`): Subscription {
  return {
    endpoint,
    keys: {
      p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
  };
}
const turnOn = (subscription: unknown, id = matchId) =>
  request(app).post(`/api/matches/${id}/alerts`).send(subscription as object);

const ball = (change: Partial<BallMessage> = {}) => ({
  type: "ball", matchId, loop: 1, seq: 9, innings: 1, playerOut: "Aarav Velkar", wicketKind: "caught",
  scoreRuns: 45, scoreWickets: 2, scoreBalls: 39, ...change,
}) as BallMessage;

beforeEach(async () => {
  matchId = `test-${randomUUID()}`;
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, overs, loops, status)
     VALUES ($1, 'Test', 'Mumbai Monsoons', 'Delhi Thunder', 2, true, 'live')`,
    [matchId],
  );
});
afterEach(() => pool.query("DELETE FROM matches WHERE id = $1", [matchId]));
afterAll(() => pool.end());

it("gives every browser the same key", async () => {
  const keys = await Promise.all([1, 2, 3].map(() => request(app).get(`/api/matches/${matchId}/alerts`)));
  expect(new Set(keys.map((res) => res.body.publicKey)).size).toBe(1);
  expect(Buffer.from(keys[0]!.body.publicKey, "base64url")).toHaveLength(65);
  expect(JSON.stringify(keys[0]!.body)).not.toMatch(/private/i);
});

it("sends one alert per fan for a wicket, and none for other balls", async () => {
  const fans = [browser(), browser()];
  for (const fan of fans) expect((await turnOn(fan)).status).toBe(201);
  await turnOn(fans[0]); // Turning it on twice is still one alert.

  const send = vi.fn(async () => {});
  await alertFans(ball({ loop: (await turnOn(fans[0])).body.loop }), false, send);
  expect(send).toHaveBeenCalledTimes(2);
  const [, payload] = send.mock.calls[0] as unknown as [Subscription, string];
  expect(JSON.parse(payload)).toMatchObject({
    title: "Wicket! Aarav Velkar caught",
    body: "Mumbai Monsoons 45/2 after 6.3 overs",
  });

  await alertFans(ball({ wicketKind: null, playerOut: null }), false, send);
  expect(send).toHaveBeenCalledTimes(2);
});

it("forgets a fan who turned alerts off, but keeps one after a passing error", async () => {
  const [gone, busy, fine] = [browser(), browser(), browser()];
  let loop = 0;
  for (const fan of [gone, busy, fine]) loop = (await turnOn(fan)).body.loop;
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const reached: string[] = [];
  await alertFans(ball({ loop }), false, async ({ endpoint }) => {
    if (endpoint === gone.endpoint) throw Object.assign(new Error(), { statusCode: 410 });
    if (endpoint === busy.endpoint) throw Object.assign(new Error(), { statusCode: 503 });
    reached.push(endpoint);
  });
  errors.mockRestore();
  expect(reached).toEqual([fine.endpoint]);
  const left = (await subscribers(matchId, loop)).map((s) => s.endpoint);
  expect(left.sort()).toEqual([busy.endpoint, fine.endpoint].sort());
});

it("ends the alerts with the match", async () => {
  const { loop } = (await turnOn(browser())).body;
  const send = vi.fn(async () => {});
  await alertFans(ball({ loop }), true, send);
  expect(send).toHaveBeenCalledTimes(1);
  expect(await subscribers(matchId, loop)).toEqual([]);
});

it("refuses addresses that are not a browser's push service", async () => {
  for (const endpoint of [
    "http://fcm.googleapis.com/x", "https://localhost/x", "https://169.254.169.254/latest",
    "https://fcm.googleapis.com.evil.example/x", "https://evil.example/fcm.googleapis.com",
    "https://user@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "nonsense",
  ]) {
    expect((await turnOn(browser(endpoint))).status, endpoint).toBe(400);
  }
  for (const endpoint of [
    "https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/x",
    "https://sg2p.notify.windows.com/w/?token=x",
  ]) {
    expect((await turnOn(browser(endpoint))).status, endpoint).toBe(201);
    await pool.query("DELETE FROM alert_subscriptions WHERE endpoint = $1", [endpoint]);
  }
});

it("refuses broken keys, unknown matches and finished matches", async () => {
  expect((await turnOn({ ...browser(), keys: { p256dh: "abc", auth: "abc" } })).status).toBe(400);
  expect((await turnOn(browser(), "no-such-match")).status).toBe(404);
  await pool.query("UPDATE matches SET status = 'completed' WHERE id = $1", [matchId]);
  expect((await turnOn(browser())).status).toBe(409);
});

it("reports each ball once when two servers follow the match", async () => {
  const bowled: number[] = [];
  const announced: number[] = [];
  const onBowled = (b: BallMessage) => void (b.matchId === matchId && bowled.push(b.seq));
  const onBall = (b: BallMessage) => void (b.matchId === matchId && announced.push(b.seq));
  matchEvents.on("bowled", onBowled).on("ball", onBall);
  const runners = [new MatchRunner(matchId, 20), new MatchRunner(matchId, 20)];
  for (const runner of runners) void runner.start();
  await vi.waitFor(() => expect(bowled.length).toBeGreaterThan(20), 20_000);
  await Promise.all(runners.map((runner) => runner.stop()));
  matchEvents.off("bowled", onBowled).off("ball", onBall);
  expect(new Set(bowled).size).toBe(bowled.length);
  expect(announced.length).toBeGreaterThan(bowled.length); // Both servers told their own fans.
});