import { describe, expect, it } from "vitest";
import { milestone, overTotals, partnership, runLine } from "../src/engine/insights.js";
import type { Ball, Delivery } from "../src/engine/scoring.js";
import { applyDelivery, createMatch } from "../src/engine/scoring.js";
import { nextDelivery } from "../src/engine/simulator.js";

const teams = { teamA: "Mumbai Monsoons", teamB: "Delhi Thunder" };

function bowl(deliveries: Partial<Delivery>[]): Ball[] {
  const match = createMatch({ overs: 20, ...teams });
  return deliveries.map((d, i) =>
    applyDelivery(match, {
      bowler: Math.floor(i / 6) % 2 === 0 ? "Kunal Behrot" : "Harshil Negwal",
      runsBat: 0, runsExtra: 0, extraType: null, wicketKind: null, playerOut: null, ...d,
    }));
}

describe("a whole simulated match", () => {
  it("has charts that end at the score, for many matches", () => {
    for (let seed = 0; seed < 40; seed++) {
      const match = createMatch({ overs: 20, ...teams });
      const balls: Ball[] = [];
      while (!match.result) balls.push(applyDelivery(match, nextDelivery(match, seed)));

      for (const innings of match.innings) {
        const line = runLine(balls, innings.number);
        expect(line).toHaveLength(innings.legalBalls + 1);
        expect(line.every((p) => p !== undefined)).toBe(true);
        expect(line.at(-1)).toEqual({ runs: innings.runs, wickets: innings.wickets });

        const overs = overTotals(balls).filter((o) => o.innings === innings.number);
        expect(overs.reduce((n, o) => n + o.runs, 0)).toBe(innings.runs);
        expect(overs.reduce((n, o) => n + o.wickets, 0)).toBe(innings.wickets);
        expect(overs.map((o) => o.over)).toEqual(overs.map((_, i) => i));
      }
    }
  });

  it("celebrates each fifty and hundred once, on the right ball", () => {
    let found = 0;
    for (let seed = 0; seed < 60; seed++) {
      const match = createMatch({ overs: 20, ...teams });
      const balls: Ball[] = [];
      const reached: string[] = [];
      while (!match.result) {
        balls.push(applyDelivery(match, nextDelivery(match, seed)));
        const m = milestone(balls);
        if (m) reached.push(`${m.player} ${m.runs}`);
      }
      const expected = match.innings.flatMap((i) => i.batters).flatMap((b) =>
        [50, 100].filter((runs) => b.runs >= runs).map((runs) => `${b.name} ${runs}`));
      expect(reached.sort()).toEqual(expected.sort());
      found += reached.length;
    }
    expect(found).toBeGreaterThan(0);
  });
});

it("adds a wide to the point before it", () => {
  const balls = bowl([{ extraType: "wide", runsExtra: 1 }, { runsBat: 4 }]);
  expect(runLine(balls, 1)).toEqual([{ runs: 1, wickets: 0 }, { runs: 5, wickets: 0 }]);
});

it("starts a new partnership after a wicket, and does not count a wide as a ball", () => {
  const balls = bowl([
    { runsBat: 4 },
    { wicketKind: "bowled", playerOut: "Aarav Velkar" },
    { runsBat: 2 },
    { extraType: "wide", runsExtra: 1 },
  ]);
  expect(partnership(balls, 1)).toEqual({ runs: 3, balls: 1 });
  expect(partnership(balls, 2)).toEqual({ runs: 0, balls: 0 });
});