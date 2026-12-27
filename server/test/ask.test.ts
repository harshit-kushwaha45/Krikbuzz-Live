import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { Lookup, LookupName } from "../src/ask/lookups.js";
import { LOOKUPS, lookUp } from "../src/ask/lookups.js";
import { fixNames, understandLocally } from "../src/ask/understand.js";
import { numbersIn } from "../src/commentary/grounding.js";
import { pool } from "../src/db.js";
import type { Ball } from "../src/engine/scoring.js";
import { applyDelivery, createMatch } from "../src/engine/scoring.js";
import { nextDelivery } from "../src/engine/simulator.js";
import { MatchRunner } from "../src/matches/runner.js";
import { startFakeAi } from "./fakeAi.js";

const teams = { teamA: "Mumbai Monsoons", teamB: "Delhi Thunder" };
const names = Object.keys(LOOKUPS) as LookupName[];

function play(seed: number, stopAfter = Infinity) {
  const state = createMatch({ overs: 20, ...teams });
  const balls: Ball[] = [];
  while (!state.result && balls.length < stopAfter) {
    balls.push(applyDelivery(state, nextDelivery(state, seed)));
  }
  return { state, balls };
}

describe("names that are almost right", () => {
  const { state } = play(1, 1);

  it("are corrected, as after a voice question", () => {
    const player = (question: string) => understandLocally(question, state)?.[0]?.player;
    expect(player("How many runs did Nihal Tambe score?")).toBe("Nihal Tambde");
    expect(player("how is velker doing")).toBe("Aarav Velkar");
    expect(player("Harshal Negval wickets")).toBe("Harshil Negwal");
  });

  it("leaves every word of the known questions alone", () => {
    for (const words of [
      "who is the best bowler", "how many runs in the last over",
      "what is the required run rate", "tell me about the partnership", "will it rain today",
      "who won the toss", "which stadium is this", "how old is the captain",
    ]) {
      expect(fixNames(words, state)).toBe(words);
    }
  });

  it("does not turn a real star into one of our players", () => {
    for (const name of ["kohli", "virat", "rohit", "bumrah", "dhoni", "sachin", "hardik", "jadeja"]) {
      expect(fixNames(name, state)).toBe(name);
    }
  });
});

describe("lookups", () => {
  it("agree with a separate count of the balls", () => {
    for (let seed = 0; seed < 60; seed++) {
      const data = play(seed, 20 + seed * 4);
      const { balls } = data;
      const count = (test: (b: Ball) => boolean) => balls.filter(test).length;
      const runsBy = new Map<string, number>();
      for (const b of balls) runsBy.set(b.striker, (runsBy.get(b.striker) ?? 0) + b.runsBat);
      const most = Math.max(...runsBy.values());

      const top = lookUp(data, { name: "top_scorer" })!;
      expect(numbersIn(top)).toContain(String(most));
      for (const [name, runs] of runsBy) expect(top.includes(name)).toBe(runs === most);
      expect(lookUp(data, { name: "sixes" })).toMatch(
        count((b) => b.runsBat === 6) === 0 ? /^No sixes/ : new RegExp(`^${count((b) => b.runsBat === 6)} six`),
      );
      const last = balls.at(-1)!;
      expect(lookUp(data, { name: "score", innings: last.innings as 1 | 2 })).toContain(
        `${last.scoreRuns}/${last.scoreWickets}`,
      );
      const over = balls.filter((b) => b.innings === last.innings && b.over === last.over);
      const overRuns = over.reduce((n, b) => n + b.runsBat + b.runsExtra, 0);
      expect(numbersIn(lookUp(data, { name: "last_over" })!)).toContain(String(overRuns));
    }
  });

  it("give a sentence at any moment of a match, without broken values", () => {
    for (const stop of [0, 1, 6, 7, 60, 119, 125, 130, 200, 239, Infinity]) {
      for (const seed of [1, 2, 3]) {
        const data = play(seed, stop);
        for (const name of names) {
          for (const extra of [{}, { innings: 2 }, { team: "Delhi Thunder" }, { player: "Aarav" }]) {
            const answer = lookUp(data, { name, ...extra } as Lookup);
            if (answer !== null) {
              expect(answer).toMatch(/^[A-Z0-9].*\.$/);
              expect(answer).not.toMatch(/undefined|NaN|Infinity|null|\.\./);
            }
          }
        }
      }
    }
  });
});

describe("understanding without AI", () => {
  const { state } = play(1, 150);
  it.each([
    ["Who is the top scorer?", [{ name: "top_scorer" }]],
    ["who scored the most runs for Delhi", [{ name: "top_scorer", team: "Delhi Thunder" }]],
    ["What's the score?", [{ name: "score" }]],
    ["what is the required run rate", [{ name: "chase" }]],
    ["What is the current run rate?", [{ name: "run_rate" }]],
    ["How many wickets fell in the first innings", null],
    ["How many wickets in the first innings?", [{ name: "wickets", innings: 1 }]],
    ["How many runs has Aarav Velkar scored?", [{ name: "player", player: "Aarav Velkar" }]],
    ["who won?", [{ name: "result" }]],
    ["Who won the 2011 World Cup?", null],
    ["who is the top scorer in IPL history", null],
    ["who will win?", null],
    ["What's the weather like?", null],
    ["How many runs has Virat Kohli scored?", null],
    ["Compare Aarav and Nihal", null],
  ])("%s", (question, expected) => {
    expect(understandLocally(question, state)).toEqual(expected);
  });
});

describe("POST /ask", () => {
  const app = createApp();
  let ai: Awaited<ReturnType<typeof startFakeAi>>;
  let matchId: string;
  const ask = (question: unknown, id = matchId) =>
    request(app).post(`/api/matches/${id}/ask`).send({ question });

  beforeAll(async () => {
    ai = await startFakeAi();
  });
  afterAll(async () => {
    await ai.stop();
    await pool.end();
  });
  beforeEach(async () => {
    matchId = `test-${randomUUID()}`;
    ai.calls.length = 0;
    await pool.query(
      "INSERT INTO matches (id, title, team_a, team_b, overs) VALUES ($1, 'Test', $2, $3, 2)",
      [matchId, teams.teamA, teams.teamB],
    );
    await new MatchRunner(matchId, 1).start();
    ai.calls.length = 0;
  });
  afterEach(() => pool.query("DELETE FROM matches WHERE id = $1", [matchId]));

  it("answers a common question from the stored balls, without the AI", async () => {
    const res = await ask("Who is the top scorer?");
    expect(res.status).toBe(200);
    const { rows } = await pool.query<{ striker: string; runs: number }>(
      `SELECT striker, sum(runs_bat)::int AS runs FROM balls WHERE match_id = $1
       GROUP BY striker ORDER BY runs DESC LIMIT 1`,
      [matchId],
    );
    expect(res.body.answer).toContain(rows[0]!.striker);
    expect(res.body.answer).toContain(String(rows[0]!.runs));
    expect(ai.calls).toHaveLength(0);
  });

  it("uses the AI only to choose lookups for an unusual question", async () => {
    ai.reply = () => ({
      lookups: [{ name: "player", player: "Aarav" }, { name: "player", player: "Nihal", team: null }],
    });
    const res = await ask("Compare Aarav with Nihal please");
    expect(res.body.answered).toBe(true);
    expect(res.body.answer).toContain("Aarav Velkar");
    expect(res.body.answer).toContain("Nihal Tambde");
    expect(ai.calls).toHaveLength(1);
  });

  it("refuses what the data cannot answer", async () => {
    ai.reply = () => ({ lookups: [] });
    for (const question of ["Who will win tomorrow?", "What is the weather?", "Is the umpire biased?"]) {
      const res = await ask(question);
      expect(res.status).toBe(200);
      expect(res.body.answered).toBe(false);
      expect(res.body.answer).not.toMatch(/\d/);
    }
  });

  it("never shows text or numbers written by the AI", async () => {
    for (const trick of [
      { answer: "Kohli scored 183" },
      { lookups: [{ name: "kohli_183" }] },
      { lookups: "183" },
      "183",
    ]) {
      ai.reply = () => trick;
      const res = await ask(`Tell me something special ${randomUUID()}`);
      expect(res.body.answered).toBe(false);
      expect(res.body.answer).not.toContain("183");
    }
    ai.reply = () => ({ lookups: [{ name: "player", player: "Kohli 183" }] });
    expect((await ask("How did Kohli do?")).body.answer).toBe("I can't find that player in this match.");
  });

  it("rejects bad input and unknown matches", async () => {
    for (const question of [undefined, 7, " ", "x".repeat(201)]) {
      expect((await ask(question)).status).toBe(400);
    }
    expect((await ask("Who is winning?", "no-such-match")).status).toBe(404);
  });
});