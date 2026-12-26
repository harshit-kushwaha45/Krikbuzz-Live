import { expect, it } from "vitest";
import type { Ball } from "../src/engine/scoring.js";
import { applyDelivery, createMatch } from "../src/engine/scoring.js";
import { nextDelivery } from "../src/engine/simulator.js";

function playMatch(seed: number, overs = 20) {
  const match = createMatch({ overs, teamA: "Mumbai Monsoons", teamB: "Delhi Thunder" });
  const balls: Ball[] = [];
  while (!match.result) balls.push(applyDelivery(match, nextDelivery(match, seed)));
  return { match, balls };
}

// applyDelivery rejects illegal balls, so finishing a match proves every ball was legal.
it("plays 300 complete matches where every total adds up", () => {
  for (let seed = 0; seed < 300; seed++) {
    const { match } = playMatch(seed);
    expect(match.innings).toHaveLength(2);
    for (const innings of match.innings) {
      const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
      const extras = innings.extras;
      expect(sum(innings.batters.map((b) => b.runs)) + sum(Object.values(extras))).toBe(innings.runs);
      expect(sum(innings.bowlers.map((b) => b.runs)) + extras.bye + extras.leg_bye).toBe(innings.runs);
      expect(sum(innings.bowlers.map((b) => b.balls))).toBe(innings.legalBalls);
      expect(innings.batters.filter((b) => b.out)).toHaveLength(innings.wickets);
      expect(innings.legalBalls).toBeLessThanOrEqual(120);
      expect(Math.max(...innings.bowlers.map((b) => b.balls))).toBeLessThanOrEqual(24);
    }
  }
});

it("never runs out of bowlers in a short or long match", () => {
  for (const overs of [1, 2, 5, 7, 10, 50]) {
    for (let seed = 0; seed < 50; seed++) expect(playMatch(seed, overs).match.result).toBeTruthy();
  }
});

it("scores like a real T20", () => {
  const totals = Array.from({ length: 300 }, (_, seed) => playMatch(seed).match.innings[0]!.runs);
  const average = totals.reduce((a, b) => a + b, 0) / totals.length;
  expect(average).toBeGreaterThan(135);
  expect(average).toBeLessThan(185);
});

it("gives the same match for the same seed, and a different one for another", () => {
  expect(playMatch(7).balls).toEqual(playMatch(7).balls);
  expect(playMatch(7).balls).not.toEqual(playMatch(8).balls);
});