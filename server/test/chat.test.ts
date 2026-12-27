import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createApp } from "../src/app.js";
import type { ChatMessage } from "../src/chat/store.js";
import { config } from "../src/config.js";
import { pool } from "../src/db.js";
import { LiveHub } from "../src/live/hub.js";

const server = createServer(createApp());
const hub = new LiveHub(server);
const DOMAIN = "chat.example.com";
let matchId: string;
let port: number;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, resolve));
  port = (server.address() as AddressInfo).port;
});
beforeEach(async () => {
  matchId = `test-${randomUUID()}`;
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b)
     VALUES ($1, 'Test', 'Mumbai Monsoons', 'Delhi Thunder')`,
    [matchId],
  );
});
afterEach(() => pool.query("DELETE FROM matches WHERE id = $1", [matchId]));
afterAll(async () => {
  await pool.query("DELETE FROM users WHERE email LIKE $1", [`%@${DOMAIN}`]);
  await hub.close();
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

async function addFan(name = "Asha") {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO users (email, name, password_hash) VALUES ($1, $2, 'x') RETURNING id",
    [`${randomUUID()}@${DOMAIN}`, name],
  );
  const id = rows[0]!.id;
  const token = jwt.sign({}, config.JWT_SECRET, { subject: id });
  return {
    id,
    say: (text: unknown, match = matchId) =>
      request(server).post(`/api/matches/${match}/chat`)
        .set("Authorization", `Bearer ${token}`).send({ text }),
  };
}

const history = async (after?: number) =>
  (await request(server).get(`/api/matches/${matchId}/chat`)
    .query(after === undefined ? {} : { after })).body.messages as ChatMessage[];

async function watch(match = matchId) {
  const socket = new WebSocket(`ws://localhost:${port}/ws?matchId=${match}`);
  const heard: ChatMessage[] = [];
  socket.on("message", (data) => heard.push(JSON.parse(data.toString())));
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  return { socket, heard };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(check: () => boolean) {
  const end = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > end) throw new Error("Timed out.");
    await pause(10);
  }
}

it("sends a message to every fan of the match, and only that match", async () => {
  const fan = await addFan();
  const watchers = await Promise.all([watch(), watch(), watch()]);
  const elsewhere = await watch("kolkata-chennai");
  const res = await fan.say("  What a   shot!  ");
  expect(res.status).toBe(201);
  expect(res.body.message).toMatchObject({
    type: "chat", matchId, userId: fan.id, name: "Asha", text: "What a shot!",
  });
  await waitFor(() => watchers.every((w) => w.heard.length === 1));
  for (const watcher of watchers) expect(watcher.heard).toEqual([res.body.message]);
  expect(await history()).toEqual([res.body.message]);
  expect(elsewhere.heard).toEqual([]);
  for (const { socket } of [...watchers, elsewhere]) socket.terminate();
});

it("blocks abuse with 422, and shows it to nobody", async () => {
  const fan = await addFan();
  const watcher = await watch();
  expect((await fan.say("you are a bastard")).status).toBe(422);
  expect((await fan.say("f u c k off")).status).toBe(422);
  await fan.say("nice ball");
  await waitFor(() => watcher.heard.length > 0);
  expect(watcher.heard.map((m) => m.text)).toEqual(["nice ball"]);
  expect((await history()).map((m) => m.text)).toEqual(["nice ball"]);
  watcher.socket.terminate();
});

it("allows 5 messages in 10 seconds, also when they are sent at once", async () => {
  const [fan, other] = [await addFan(), await addFan("Ravi")];
  const results = await Promise.all(Array.from({ length: 12 }, () => fan.say("six")));
  expect(results.filter((r) => r.status === 201)).toHaveLength(5);
  const refused = results.filter((r) => r.status === 429);
  expect(refused).toHaveLength(7);
  expect(refused[0]!.body.retryAfter).toBeGreaterThan(0);
  expect(refused[0]!.body.retryAfter).toBeLessThanOrEqual(10);
  expect(refused[0]!.headers["retry-after"]).toBe(String(refused[0]!.body.retryAfter));
  expect((await other.say("four")).status).toBe(201); // Each fan has their own limit
});

it("counts blocked messages, and lets a fan send again after the window", async () => {
  const fan = await addFan();
  for (let i = 0; i < 5; i++) expect((await fan.say("you bastard")).status).toBe(422);
  expect((await fan.say("nice ball")).status).toBe(429);
  // One message leaves the window, which makes room for exactly one more.
  await pool.query(
    "UPDATE chat_limits SET sent[1] = now() - interval '11 seconds' WHERE user_id = $1",
    [fan.id],
  );
  expect((await fan.say("nice ball")).status).toBe(201);
  expect((await fan.say("nice ball")).status).toBe(429);
});

it("returns only newer messages with after", async () => {
  const fan = await addFan();
  for (const text of ["one", "two", "three"]) await fan.say(text);
  const all = await history();
  expect(all.map((m) => m.text)).toEqual(["one", "two", "three"]);
  expect((await history(all[0]!.id)).map((m) => m.text)).toEqual(["two", "three"]);
});

it("rejects visitors, bad input and unknown matches", async () => {
  const fan = await addFan();
  const path = `/api/matches/${matchId}/chat`;
  expect((await request(server).post(path).send({ text: "hi" })).status).toBe(401);
  for (const text of [undefined, 5, "", "   ", "x".repeat(301), "a\u0000b"]) {
    expect((await fan.say(text)).status).toBe(400);
  }
  expect((await fan.say("hi", "no-such-match")).status).toBe(404);
  expect((await request(server).get("/api/matches/no-such-match/chat")).status).toBe(404);
  expect((await request(server).get(`${path}?after=x`)).status).toBe(400);
});

it("refuses an abusive name at signup", async () => {
  const res = await request(server).post("/api/auth/signup")
    .send({ email: `${randomUUID()}@${DOMAIN}`, password: "password-1", name: "F*ck you" });
  expect(res.status).toBe(400);
});