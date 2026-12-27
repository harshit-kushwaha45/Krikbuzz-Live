import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Fact } from "../src/commentary/facts.js";
import { planFacts } from "../src/commentary/facts.js";
import { lineIsGrounded } from "../src/commentary/grounding.js";
import { inningsFacts, latestSummaries, sentenceIsGrounded } from "../src/commentary/summary.js";
import type { LateLine } from "../src/commentary/writer.js";
import { pool } from "../src/db.js";
import { applyDelivery, createMatch } from "../src/engine/scoring.js";
import { nextDelivery } from "../src/engine/simulator.js";
import { squad } from "../src/engine/teams.js";
import { fanJoined, fanLeft } from "../src/live/audience.js";
import { MatchRunner, matchEvents } from "../src/matches/runner.js";
import type { BallMessage } from "../src/matches/store.js";
import { ballsSince } from "../src/matches/store.js";
import type { AiCall } from "./fakeAi.js";
import { startFakeAi } from "./fakeAi.js";

const teams = { teamA: "Mumbai Monsoons", teamB: "Delhi Thunder" };
const everyone = [...squad(teams.teamA), ...squad(teams.teamB)];

describe("checking a line against its ball", () => {
  const four: Fact = {
    kind: "four",
    players: ["Kunal Behrot", "Aarav Velkar"],
    text: "over 3.2 | Kunal Behrot to Aarav Velkar | FOUR | Aarav Velkar now 23 off 14 | total 45/1",
  };
  const wicket: Fact = {
    kind: "wicket",
    players: ["Kunal Behrot", "Aarav Velkar"],
    text: "over 3.3 | Kunal Behrot to Aarav Velkar | WICKET, Aarav Velkar caught | Aarav Velkar now 23 off 15 | total 45/2",
  };
  const ok = (line: string, fact = four) => lineIsGrounded(line, fact, everyone);

  it("accepts lines that stay with the data", () => {
    expect(ok("Aarav finds the boundary off Behrot and races to 23!")).toBe(true);
    expect(ok("Four more! Mumbai move to 45 for 1.")).toBe(true);
    expect(ok("Gone! Aarav Velkar is caught for 23, and Kunal Behrot has his man.", wicket)).toBe(true);
  });

  it.each([
    ["a wrong number", "Aarav finds the boundary and moves to 24!"],
    ["a wrong number in words", "Aarav has fifty after that boundary!"],
    ["a player who was not involved", "Nihal Tambde finds the boundary off Behrot!"],
    ["a six that was a four", "Aarav launches Behrot for six!"],
    ["a wicket that did not happen", "Aarav is caught off Behrot!"],
    ["an invented shot", "Aarav drives Behrot for four!"],
    ["an invented place", "Aarav sends it through the covers for four!"],
    ["an invented crowd", "The crowd loves that four from Aarav!"],
    ["two lines", "Four from Aarav!\nWhat a start."],
    ["nothing", ""],
  ])("rejects %s", (_name, line) => {
    expect(ok(line)).toBe(false);
  });

  it("rejects a wicket line that hides the wicket", () => {
    expect(ok("Behrot keeps it tight to Aarav Velkar.", wicket)).toBe(false);
  });
});

it("plans the same balls that are bowled, also from the middle of a match", () => {
  const match = createMatch({ overs: 20, ...teams });
  const balls: BallMessage[] = [];
  while (!match.result) balls.push(applyDelivery(match, nextDelivery(match, 9)) as BallMessage);
  const all = planFacts({ overs: 20, ...teams }, [], 9);
  expect(all).toHaveLength(balls.length);
  expect(planFacts({ overs: 20, ...teams }, balls.slice(0, 77), 9)).toEqual(all);
});

it("lets a summary use a player's numbers only for that player", () => {
  const match = createMatch({ overs: 20, ...teams });
  while (!match.innings[0]!.complete) applyDelivery(match, nextDelivery(match, 3));
  const facts = inningsFacts(match.innings[0]!, null);
  const [first, second] = [...facts.players.keys()];
  const runs = (name: string) => facts.players.get(name)!.match(/\d+/)![0];
  const ok = (text: string) => sentenceIsGrounded(text, facts, everyone);
  expect(runs(first!)).not.toBe(runs(second!));
  expect(ok(`${first} led the way with ${runs(first!)}.`)).toBe(true);
  expect(ok(`${second} led the way with ${runs(first!)}.`)).toBe(false);
  expect(ok(`Mumbai finished on ${match.innings[0]!.runs}.`)).toBe(true);
  expect(ok("Mumbai finished on 999.")).toBe(false);
});

describe("with an AI", () => {
  let ai: Awaited<ReturnType<typeof startFakeAi>>;
  let matchId: string;
  let late: LateLine[];
  const onLate = (id: string, lines: LateLine[]) => {
    if (id === matchId) late.push(...lines);
  };
  const isCommentary = (call: AiCall) => call.system.includes("live cricket commentary");
  /** Writes an honest line for each ball it is sent. */
  const honest = (call: AiCall) => ({
    lines: Object.fromEntries(
      call.user.split("\n").map((row) => {
        const [id, rest] = [row.slice(0, row.indexOf(":")), row.slice(row.indexOf(":") + 2)];
        const [, who, what] = rest.split(" | ");
        return [id, `${who}, ${what!.toLowerCase()}.`];
      }),
    ),
  });

  beforeAll(async () => {
    ai = await startFakeAi();
  });
  afterAll(async () => {
    await ai.stop();
    await pool.end();
  });
  beforeEach(async () => {
    matchId = `test-${randomUUID()}`;
    late = [];
    ai.calls.length = 0;
    matchEvents.on("commentary", onLate);
    await pool.query(
      "INSERT INTO matches (id, title, team_a, team_b, overs) VALUES ($1, 'Test', $2, $3, 5)",
      [matchId, teams.teamA, teams.teamB],
    );
    fanJoined(matchId);
  });
  afterEach(async () => {
    fanLeft(matchId);
    matchEvents.off("commentary", onLate);
    await pool.query("DELETE FROM matches WHERE id = $1", [matchId]);
  });

  async function settle(check: () => Promise<boolean>) {
    const end = Date.now() + 10_000;
    while (!(await check()) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  }

  it("gives every ball a line, and corrects balls that went out without one", async () => {
    ai.reply = (call) => (isCommentary(call) ? honest(call) : {});
    const heard: BallMessage[] = [];
    await new MatchRunner(matchId, 20, (ball) => heard.push(ball)).start();
    await settle(async () => (await ballsSince(matchId, 0)).every((b) => b.commentary));

    const stored = await ballsSince(matchId, 0);
    expect(stored.every((b) => b.commentary?.includes(b.striker))).toBe(true);
    // Each ball reached fans with its line, or got it in a later message. Never both.
    const lateSeqs = new Set(late.map((l) => l.seq));
    for (const ball of heard) expect(ball.commentary === null).toBe(lateSeqs.has(ball.seq));
    expect(heard.filter((b) => b.commentary).length).toBeGreaterThan(heard.length / 2);
    // Batches: far fewer requests than balls.
    expect(ai.calls.filter(isCommentary).length).toBeLessThanOrEqual(3);
  });

  it("keeps bowling on time when the AI never answers", async () => {
    ai.reply = () => null;
    const times: number[] = [];
    const runner: MatchRunner = new MatchRunner(matchId, 50, () => {
      times.push(Date.now());
      if (times.length === 20) void runner.stop();
    });
    await runner.start();
    expect(times.at(-1)! - times[0]!).toBeLessThan(19 * 50 + 1000);
  });

  it("shows nothing when the AI makes things up", async () => {
    ai.reply = (call) => ({
      lines: Object.fromEntries(
        call.user.split("\n").map((_, i) => [i, "Virat smashes 99 through the covers!"]),
      ),
    });
    await new MatchRunner(matchId, 5).start();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await ballsSince(matchId, 0)).every((b) => b.commentary === null)).toBe(true);
    expect(late).toEqual([]);
  });

  it("gives a refused line a second try, together with new balls", async () => {
    const seen = new Set<string>();
    ai.reply = (call) => {
      if (!isCommentary(call)) return {};
      const { lines } = honest(call);
      for (const [id, text] of Object.entries(lines)) {
        // Every fourth ball is wrong the first time.
        if (Number(id) % 4 === 0 && !seen.has(id)) lines[id] = `${text} That makes 999.`;
        seen.add(id);
      }
      return { lines };
    };
    await new MatchRunner(matchId, 20).start();
    await settle(async () => (await ballsSince(matchId, 0)).every((b) => b.commentary));
    const stored = await ballsSince(matchId, 0);
    expect(stored.every((b) => b.commentary && !b.commentary.includes("999"))).toBe(true);
    expect(ai.calls.filter(isCommentary).length).toBeLessThanOrEqual(4);
  });

  it("does not use AI requests while nobody is watching", async () => {
    fanLeft(matchId);
    await new MatchRunner(matchId, 1).start();
    await settle(async () => (await latestSummaries(matchId)).length === 2);
    expect(ai.calls).toHaveLength(0);
    const summaries = await latestSummaries(matchId); // Still there, written by rules
    expect(summaries.map((s) => [s.innings, s.byAi])).toEqual([[2, false], [1, false]]);
    expect(summaries[0]!.highlights).toHaveLength(3);
    fanJoined(matchId);
  });

  it("summarises each innings once, and refuses a summary with a false number", async () => {
    let lie = false;
    ai.reply = (call) => {
      if (isCommentary(call)) return honest(call);
      const facts = call.user.split("\n");
      const highlights = facts.slice(0, 3).map((f) => `${f}.`);
      if (lie) highlights[1] = "They hit 987 sixes in total.";
      lie = true; // Honest for the first innings only
      return { headline: "What an innings that was", highlights };
    };
    await new MatchRunner(matchId, 15).start();
    await settle(async () => (await latestSummaries(matchId)).length === 2);
    const [second, first] = await latestSummaries(matchId);
    expect(first).toMatchObject({ innings: 1, byAi: true, headline: "What an innings that was" });
    expect(second).toMatchObject({ innings: 2, byAi: false });
    expect(JSON.stringify(second)).not.toContain("987");
  });
});