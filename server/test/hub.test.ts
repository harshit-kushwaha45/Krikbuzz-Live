import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createApp } from "../src/app.js";
import { pool } from "../src/db.js";
import { LiveHub } from "../src/live/hub.js";
import { MatchRunner, matchEvents } from "../src/matches/runner.js";
import type { BallMessage } from "../src/matches/store.js";

const server = createServer(createApp());
const hub = new LiveHub(server);
let base: string;
let matchId: string;
let runner: MatchRunner;
let sockets: WebSocket[];

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `ws://localhost:${(server.address() as AddressInfo).port}/ws`;
});
afterAll(async () => {
  await hub.close();
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

beforeEach(async () => {
  matchId = `test-${randomUUID()}`;
  sockets = [];
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, overs, loops)
     VALUES ($1, 'Test', 'Mumbai Monsoons', 'Delhi Thunder', 1, true)`,
    [matchId],
  );
  runner = new MatchRunner(matchId, 20);
});
afterEach(async () => {
  for (const socket of sockets) socket.terminate();
  await runner.stop();
  await pool.query("DELETE FROM matches WHERE id = $1", [matchId]);
});

async function waitFor(check: () => boolean) {
  const end = Date.now() + 25_000;
  while (!check()) {
    if (Date.now() > end) throw new Error("Timed out.");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function connect(since?: number) {
  const query = since === undefined ? "" : `&since=${since}`;
  const socket = new WebSocket(`${base}?matchId=${matchId}${query}`);
  sockets.push(socket);
  const seqs: number[] = [];
  socket.on("message", (data) => {
    const message = JSON.parse(data.toString()) as BallMessage;
    if (message.type === "ball") seqs.push(message.seq);
  });
  await new Promise((resolve, fail) => socket.once("open", resolve).once("error", fail));
  return { socket, seqs };
}

const statusOf = (path: string) =>
  new Promise<number | undefined>((resolve) => {
    const socket = new WebSocket(`${base.replace("/ws", "")}${path}`);
    socket.on("unexpected-response", (_req, res) => resolve(res.statusCode));
    socket.on("error", () => {});
  });

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

it("sends every ball to 50 fans, in order", async () => {
  const fans = await Promise.all(Array.from({ length: 50 }, () => connect(0)));
  void runner.start();
  await waitFor(() => fans.every((fan) => fan.seqs.length >= 20));
  for (const fan of fans) expect(fan.seqs).toEqual(range(1, fan.seqs.length));
});

it("replays missed balls before live ones, without gaps or repeats", async () => {
  void runner.start();
  const first = await connect(0);
  await waitFor(() => first.seqs.length >= 5);
  first.socket.terminate();
  const last = first.seqs.at(-1)!;

  const watcher = await connect();
  await waitFor(() => (watcher.seqs.at(-1) ?? 0) > last + 5);
  // Many fans come back while balls are still arriving.
  const back = await Promise.all(Array.from({ length: 20 }, () => connect(last)));
  await waitFor(() => back.every((fan) => fan.seqs.length >= 20));
  for (const fan of back) {
    expect(fan.seqs).toEqual(range(last + 1, last + fan.seqs.length));
  }
});

it("fills the gap when a ball event is lost", async () => {
  const fan = await connect(0);
  // This runner stores balls but never announces them.
  const silent = new MatchRunner(matchId, 1, () => {});
  void silent.start();
  await waitFor(() => silent.lastAnnounced >= 4);
  await silent.stop();
  expect(fan.seqs).toEqual([]);

  void runner.start();
  await waitFor(() => fan.seqs.length >= 8);
  expect(fan.seqs).toEqual(range(1, fan.seqs.length));
});

it("starts from the latest ball without since, or with one from the future", async () => {
  void runner.start();
  const early = await connect(0);
  await waitFor(() => early.seqs.length >= 5);
  const fans = [await connect(), await connect(1_000_000)];
  await waitFor(() => fans.every((fan) => fan.seqs.length >= 3));
  for (const fan of fans) {
    expect(fan.seqs[0]).toBeGreaterThan(5);
    expect(fan.seqs).toEqual(range(fan.seqs[0]!, fan.seqs.at(-1)!));
  }
});

it("does not send balls from another match", async () => {
  const fan = await connect(0);
  matchEvents.emit("ball", { matchId: "some-other-match", seq: 1 } as BallMessage);
  void runner.start();
  await waitFor(() => fan.seqs.length >= 2);
  expect(fan.seqs).toEqual(range(1, fan.seqs.length));
});

it("refuses a bad address", async () => {
  expect(await statusOf("/ws")).toBe(400);
  expect(await statusOf(`/ws?matchId=${matchId}&since=abc`)).toBe(400);
  expect(await statusOf("/ws?matchId=no-such-match")).toBe(404);
  expect(await statusOf(`/other?matchId=${matchId}`)).toBe(404);
});