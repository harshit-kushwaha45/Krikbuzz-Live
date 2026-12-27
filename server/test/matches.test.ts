import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { pool } from "../src/db.js";
import { applyDelivery, createMatch } from "../src/engine/scoring.js";
import { nextDelivery } from "../src/engine/simulator.js";
import { MatchRunner, matchEvents, stopAllMatches } from "../src/matches/runner.js";
import type { BallMessage } from "../src/matches/store.js";
import { saveBall } from "../src/matches/store.js";

const app = createApp();
let matchId: string;
let heard: BallMessage[];

const listen = (ball: BallMessage) => {
  if (ball.matchId === matchId) heard.push(ball);
};

async function addMatch(loops: boolean) {
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, overs, loops)
     VALUES ($1, 'Test', 'Mumbai Monsoons', 'Delhi Thunder', 1, $2)`,
    [matchId, loops],
  );
}

async function waitFor(check: () => boolean) {
  const end = Date.now() + 25_000;
  while (!check()) {
    if (Date.now() > end) throw new Error("Timed out.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const getBalls = async (since?: number | string) =>
  request(app).get(`/api/matches/${matchId}/balls`).query(since === undefined ? {} : { since });
const seqs = (balls: BallMessage[]) => balls.map((b) => b.seq);
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

beforeEach(() => {
  matchId = `test-${randomUUID()}`;
  heard = [];
  matchEvents.on("ball", listen);
});
afterEach(async () => {
  matchEvents.off("ball", listen);
  await stopAllMatches();
  await pool.query("DELETE FROM matches WHERE id = $1", [matchId]);
});
afterAll(() => pool.end());

describe("runner", () => {
  it("bowls a match to the end, storing every ball once and in order", async () => {
    await addMatch(false);
    await new MatchRunner(matchId, 1).start();

    const { body } = await getBalls();
    expect(seqs(body.balls)).toEqual(upTo(heard.length));
    expect(body.balls).toEqual(heard);

    const { match } = (await request(app).get(`/api/matches/${matchId}`)).body;
    expect(match).toMatchObject({ status: "completed", lastSeq: heard.length });
    expect(match.result).toEqual(expect.any(String));
    const last = heard.at(-1)!;
    expect(match.innings[1]).toMatchObject({ runs: last.scoreRuns, wickets: last.scoreWickets });
  });

  it("loops forever without resetting seq", async () => {
    await addMatch(true);
    const runner = new MatchRunner(matchId, 1);
    void runner.start();
    await waitFor(() => heard.at(-1)?.loop === 3);
    await runner.stop();
    expect(seqs(heard)).toEqual(upTo(heard.length));
  });

  it("carries on after a restart, in the middle of an over", async () => {
    await addMatch(true);
    for (const target of [3, 8]) {
      const runner = new MatchRunner(matchId, 1);
      void runner.start();
      await waitFor(() => heard.length >= target);
      await runner.stop();
    }
    expect(seqs(heard)).toEqual(upTo(heard.length));
    // Rebuilding the scorecard throws if any stored ball does not follow the last one.
    expect((await request(app).get(`/api/matches/${matchId}`)).status).toBe(200);
  });

  it("lets one of two servers bowl, while both announce every ball", async () => {
    await addMatch(true);
    const heardBy: number[][] = [[], []];
    const servers = heardBy.map(
      (list) => new MatchRunner(matchId, 5, (ball) => list.push(ball.seq)),
    );
    for (const server of servers) void server.start();
    await waitFor(() => heardBy.every((list) => list.length >= 6));
    await servers[0]!.stop();
    const before = heardBy[1]!.length;
    await waitFor(() => heardBy[1]!.length >= before + 3);
    await servers[1]!.stop();
    for (const list of heardBy) expect(list).toEqual(list.map((_, i) => list[0]! + i));
    const { body } = await getBalls();
    expect(seqs(body.balls)).toEqual(upTo(heardBy[1]!.at(-1)!));
  });
});

it("refuses a ball from a second server, and a skipped sequence number", async () => {
  await addMatch(true);
  const state = createMatch({ overs: 1, teamA: "Mumbai Monsoons", teamB: "Delhi Thunder" });
  const ball = applyDelivery(state, nextDelivery(state, 1));
  const save = (runnerId: string, seq: number) =>
    saveBall({
      matchId, runnerId, leaseMs: 60_000, seq, loop: 1, matchOver: false, ball,
      commentary: null,
      open: { loop: 1, innings: 1, over: 1 }, overPoints: null,
    });

  expect(await save("server-a", 1)).toMatchObject({ seq: 1 });
  expect(await save("server-b", 2)).toBeNull();
  expect(await save("server-a", 3)).toBeNull();
  expect(await save("server-a", 2)).toMatchObject({ seq: 2 });
});

describe("GET /balls", () => {
  it("returns only the balls after since", async () => {
    await addMatch(false);
    await new MatchRunner(matchId, 1).start();
    const total = heard.length;
    expect(seqs((await getBalls(5)).body.balls)).toEqual(upTo(total).slice(5));
    expect((await getBalls(total)).body).toEqual({ balls: [] });
    expect((await getBalls(0)).body.balls[0]).toMatchObject({ type: "ball", matchId, seq: 1 });
  });

  it("rejects a bad since and an unknown match", async () => {
    await addMatch(false);
    for (const since of ["abc", "-1", "1.5", "99999999999"]) {
      expect((await getBalls(since)).status).toBe(400);
    }
    expect((await request(app).get("/api/matches/no-such-match/balls")).status).toBe(404);
    expect((await request(app).get("/api/matches/no-such-match")).status).toBe(404);
  });
});

it("rejects text the database cannot store", async () => {
  expect((await request(app).get("/api/matches/%00")).status).toBe(400);
  const signup = await request(app)
    .post("/api/auth/signup")
    .send({ email: `${randomUUID()}@matches.example.com`, password: "12345678", name: "a\u0000b" });
  expect(signup.status).toBe(400);
});

it("shows an empty scorecard before the first ball", async () => {
  await addMatch(false);
  const { match } = (await request(app).get(`/api/matches/${matchId}`)).body;
  expect(match).toMatchObject({ status: "scheduled", lastSeq: 0, result: null });
  expect(match.innings).toHaveLength(1);
  expect(match.innings[0]).toMatchObject({ runs: 0, overs: "0.0", runRate: 0, target: null });
});

it("lets an admin start a match, once", async () => {
  await addMatch(false);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (email, name, password_hash, role)
     VALUES ($1, 'Test Admin', 'x', 'admin') RETURNING id`,
    [`${randomUUID()}@matches.example.com`],
  );
  const id = rows[0]!.id;
  try {
    const token = jwt.sign({}, config.JWT_SECRET, { subject: id });
    const simulate = () =>
      request(app).post(`/api/matches/${matchId}/simulate`).set("Authorization", `Bearer ${token}`);
    const first = await simulate();
    expect(first.status).toBe(202);
    expect(first.body).toEqual({ matchId, status: "live", started: true });
    expect((await simulate()).body.started).toBe(false);
    await waitFor(() => heard.length >= 1);
  } finally {
    await pool.query("DELETE FROM users WHERE id = $1", [id]);
  }
});