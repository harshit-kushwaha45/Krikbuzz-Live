import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { pool } from "../src/db.js";
import type { Bucket } from "../src/engine/predictions.js";
import { BUCKETS, bucketFor, finishedOver, openOver, pointsFor } from "../src/engine/predictions.js";
import { applyDelivery, createMatch } from "../src/engine/scoring.js";
import { nextDelivery } from "../src/engine/simulator.js";
import { MatchRunner } from "../src/matches/runner.js";
import type { BallMessage } from "../src/matches/store.js";

const app = createApp();
const DOMAIN = "predictions.example.com";
const teams = { teamA: "Mumbai Monsoons", teamB: "Delhi Thunder" };
let matchId: string;

async function addFan(name: string) {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO users (email, name, password_hash) VALUES ($1, $2, 'x') RETURNING id",
    [`${randomUUID()}@${DOMAIN}`, name],
  );
  const id = rows[0]!.id;
  const token = jwt.sign({}, config.JWT_SECRET, { subject: id });
  return {
    id,
    predict: (body: object, match = matchId) =>
      request(app).post(`/api/matches/${match}/predictions`)
        .set("Authorization", `Bearer ${token}`).send(body),
    get: (path: string) =>
      request(app).get(`/api/matches/${matchId}/${path}`).set("Authorization", `Bearer ${token}`),
  };
}

const addMatch = (overs: number, loops = false) =>
  pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, overs, loops)
     VALUES ($1, 'Test', $2, $3, $4, $5)`,
    [matchId, teams.teamA, teams.teamB, overs, loops],
  );

/** Bowls until `check` is true, then stops. */
async function bowlUntil(check: (ball: BallMessage) => boolean, intervalMs = 1) {
  const runner: MatchRunner = new MatchRunner(matchId, intervalMs, (ball) => {
    if (check(ball)) void runner.stop();
  });
  await runner.start();
}

beforeEach(() => {
  matchId = `test-${randomUUID()}`;
});
afterEach(() => pool.query("DELETE FROM matches WHERE id = $1", [matchId]));
afterAll(async () => {
  await pool.query("DELETE FROM users WHERE email LIKE $1", [`%@${DOMAIN}`]);
  await pool.end();
});

describe("rules", () => {
  it("puts runs in the right bucket", () => {
    expect([0, 5, 6, 10, 11, 36].map(bucketFor)).toEqual([
      "0-5", "0-5", "6-10", "6-10", "11+", "11+",
    ]);
  });

  it("gives 10 for the right bucket, 3 for the next one and 0 for the far one", () => {
    expect(BUCKETS.map((b) => pointsFor(b, 3))).toEqual([10, 3, 0]);
    expect(BUCKETS.map((b) => pointsFor(b, 8))).toEqual([3, 10, 3]);
    expect(BUCKETS.map((b) => pointsFor(b, 15))).toEqual([0, 3, 10]);
  });

  it("always opens an over before it starts, and finishes each over once", () => {
    for (let seed = 0; seed < 200; seed++) {
      const match = createMatch({ overs: 20, ...teams });
      const runs = [0, 0];
      const finished: string[] = [];
      const started: string[] = [];
      while (!match.result) {
        const open = openOver(match);
        const ball = applyDelivery(match, nextDelivery(match, seed));
        const key = `${ball.innings}-${ball.over}`;
        if (started.at(-1) !== key) {
          // The over that just started was the open one, and it is no longer open.
          expect(`${open.innings}-${open.over}`).toBe(key);
          expect(open.ballsToLock).toBe(0);
          started.push(key);
        }
        const now = openOver(match);
        expect(now.nextMatch || now.innings > ball.innings || now.over > ball.over).toBe(true);
        const over = finishedOver(match);
        if (over) {
          finished.push(`${over.innings}-${over.over}`);
          runs[over.innings - 1]! += over.runs;
        }
      }
      expect(finished).toEqual(started);
      expect(runs).toEqual(match.innings.map((i) => i.runs));
      expect(openOver(match)).toMatchObject({ innings: 1, over: 0, nextMatch: true });
    }
  });
});

describe("placing a prediction", () => {
  it("accepts the next over once, and lists it", async () => {
    await addMatch(5);
    const fan = await addFan("Asha");
    const first = await fan.predict({ innings: 1, over: 0, bucket: "6-10" });
    expect(first.status).toBe(201);
    expect(first.body.prediction).toEqual({
      loop: 1, innings: 1, over: 0, bucket: "6-10", points: null,
    });
    const second = await fan.predict({ innings: 1, over: 0, bucket: "11+" });
    expect(second.status).toBe(409);
    expect(second.body.reason).toBe("duplicate");
    expect((await fan.get("predictions")).body.predictions).toEqual([first.body.prediction]);
  });

  it("stores only one when the same fan sends many at once", async () => {
    await addMatch(5);
    const fan = await addFan("Quick");
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        fan.predict({ innings: 1, over: 0, bucket: BUCKETS[i % 3] })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(9);
  });

  it("locks an over from its first ball", async () => {
    await addMatch(5);
    const fan = await addFan("Late");
    await bowlUntil((ball) => ball.over === 1);
    for (const over of [0, 1]) {
      const res = await fan.predict({ innings: 1, over, bucket: "0-5" });
      expect(res.status).toBe(409);
      expect(res.body.reason).toBe("locked");
    }
    expect((await fan.predict({ innings: 2, over: 0, bucket: "0-5" })).body.reason).toBe("not-open");
    expect((await fan.predict({ innings: 1, over: 2, bucket: "0-5" })).status).toBe(201);
  });

  it("waits for a ball that is being stored, then sees the lock", async () => {
    await addMatch(5);
    const fan = await addFan("Racer");
    const client = await pool.connect();
    try {
      // The first ball of over 0 is on its way, but has not been committed.
      await client.query("BEGIN");
      await client.query("UPDATE matches SET open_over = 1 WHERE id = $1", [matchId]);
      let answered = false;
      const late = fan.predict({ innings: 1, over: 0, bucket: "6-10" }).then((res) => {
        answered = true;
        return res;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(answered).toBe(false);
      await client.query("COMMIT");
      expect((await late).body.reason).toBe("locked");
    } finally {
      client.release();
    }
  });

  it("rejects bad input, visitors, unknown matches and finished matches", async () => {
    await addMatch(1);
    const fan = await addFan("Tester");
    const good = { innings: 1, over: 0, bucket: "0-5" };
    for (const bad of [
      {}, { ...good, bucket: "7-9" }, { ...good, innings: 3 }, { ...good, over: -1 },
      { ...good, over: 1.5 }, { ...good, over: 1 }, { ...good, over: "0" },
    ]) {
      expect((await fan.predict(bad)).status).toBe(400);
    }
    expect((await request(app).post(`/api/matches/${matchId}/predictions`).send(good)).status)
      .toBe(401);
    expect((await fan.predict(good, "no-such-match")).status).toBe(404);
    await bowlUntil(() => false);
    expect((await fan.predict(good)).body.reason).toBe("match-over");
  });
});

describe("scoring and leaderboard", () => {
  it("scores each over from its real runs and ranks the fans", async () => {
    await addMatch(3);
    const fans = await Promise.all(["Low", "Middle", "High"].map(addFan));
    const board = async (scope = "") =>
      (await fans[0]!.get(`leaderboard${scope}`)).body as {
        leaderboard: { name: string; points: number; rank: number; you: boolean }[];
        you: { name: string } | null;
      };
    const total: Record<string, number> = { Low: 0, Middle: 0, High: 0 };

    for (let over = 0; over < 3; over++) {
      await Promise.all(
        fans.map((fan, i) => fan.predict({ innings: 1, over, bucket: BUCKETS[i] })),
      );
      if (over === 0) expect((await board()).leaderboard).toEqual([]);
      await bowlUntil((ball) => ball.over === over && ball.ball === 6);
      const { rows } = await pool.query<{ runs: number }>(
        `SELECT sum(runs_bat + runs_extra)::int AS runs FROM balls
         WHERE match_id = $1 AND innings = 1 AND over_no = $2`,
        [matchId, over],
      );
      ["Low", "Middle", "High"].forEach((name, i) => {
        total[name]! += pointsFor(BUCKETS[i] as Bucket, rows[0]!.runs);
      });
    }

    const result = await board();
    expect(Object.fromEntries(result.leaderboard.map((r) => [r.name, r.points]))).toEqual(total);
    const points = result.leaderboard.map((r) => r.points);
    expect(points).toEqual([...points].sort((a, b) => b - a));
    expect(result.leaderboard[0]!.rank).toBe(1);
    expect(result.you?.name).toBe("Low");
    expect(result.leaderboard.filter((r) => r.you)).toHaveLength(1);
    expect((await board("?scope=match")).leaderboard).toEqual(result.leaderboard);
    // Visitors can read it too.
    const visitor = await request(app).get(`/api/matches/${matchId}/leaderboard`);
    expect(visitor.body.you).toBeNull();
    expect(visitor.body.leaderboard).toHaveLength(3);
  });

  it("keeps points when the match loops, and accepts the same over again", async () => {
    await addMatch(1, true);
    const fan = await addFan("Regular");
    expect((await fan.predict({ innings: 1, over: 0, bucket: "6-10" })).status).toBe(201);
    await bowlUntil((ball) => ball.innings === 2);
    // In the last over of a match, the next over is the first one of the next match.
    const again = await fan.predict({ innings: 1, over: 0, bucket: "6-10" });
    expect(again.body.prediction).toMatchObject({ loop: 2, innings: 1, over: 0 });
    // An impossible score, to show that the next match leaves the first one alone.
    await pool.query("UPDATE predictions SET points = 99 WHERE match_id = $1 AND loop_no = 1", [matchId]);
    await bowlUntil((ball) => ball.loop === 2 && ball.innings === 2);

    const { predictions } = (await fan.get("predictions")).body;
    expect(predictions).toHaveLength(2);
    expect(predictions[1]).toMatchObject({ loop: 1, points: 99 });
    const all = (await fan.get("leaderboard")).body.you;
    expect(all.predictions).toBe(2);
    expect(all.points).toBe(predictions[0].points + predictions[1].points);
    expect((await fan.get("leaderboard?scope=match")).body.you.predictions).toBe(1);
  });

  it("rejects an unknown scope and an unknown match", async () => {
    await addMatch(1);
    expect((await request(app).get(`/api/matches/${matchId}/leaderboard?scope=x`)).status).toBe(400);
    expect((await request(app).get("/api/matches/no-such-match/leaderboard")).status).toBe(404);
  });
});