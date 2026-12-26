import { beforeEach, describe, expect, it } from "vitest";
import type { Delivery, MatchState } from "../src/engine/scoring.js";
import {
  applyDelivery, createMatch, currentInnings, formatOvers, runRate,
} from "../src/engine/scoring.js";

const AARAV = "Aarav Velkar";
const NIHAL = "Nihal Tambde";
const KABIR = "Kabir Sonavle";
const KUNAL = "Kunal Behrot";
const HARSHIL = "Harshil Negwal";

let match: MatchState;
beforeEach(() => {
  match = createMatch({ overs: 2, teamA: "Mumbai Monsoons", teamB: "Delhi Thunder" });
});

const bowl = (d: Partial<Delivery> = {}) =>
  applyDelivery(match, {
    bowler: KUNAL, runsBat: 0, runsExtra: 0, extraType: null, wicketKind: null, playerOut: null,
    ...d,
  });
const innings = () => currentInnings(match);
const batter = (name: string) => innings().batters.find((b) => b.name === name);
const over = (bowler: string, runs = 0) => {
  for (let i = 0; i < 6; i++) bowl({ bowler, runsBat: runs });
};

it("matches a scorecard worked out by hand", () => {
  bowl({ runsBat: 4 });
  bowl({ extraType: "wide", runsExtra: 1 });
  bowl({ runsBat: 1 });
  bowl({ extraType: "no_ball", runsExtra: 1, runsBat: 6 });
  bowl({ extraType: "leg_bye", runsExtra: 1 });
  bowl({ wicketKind: "bowled", playerOut: AARAV });
  bowl({ runsBat: 3 });
  const last = bowl();

  expect(innings()).toMatchObject({
    runs: 17, wickets: 1, legalBalls: 6,
    extras: { wide: 1, no_ball: 1, bye: 0, leg_bye: 1 },
    striker: KABIR, nonStriker: NIHAL,
    fallOfWickets: [{ player: AARAV, runs: 14, wicket: 1, overs: "0.4" }],
  });
  expect(batter(AARAV)).toMatchObject({ runs: 5, balls: 3, fours: 1, out: "bowled", outBowler: KUNAL });
  expect(batter(NIHAL)).toMatchObject({ runs: 6, balls: 3, sixes: 1, out: null });
  expect(batter(KABIR)).toMatchObject({ runs: 3, balls: 1 });
  expect(innings().bowlers).toEqual([{ name: KUNAL, balls: 6, runs: 16, wickets: 1, maidens: 0 }]);
  expect(last).toMatchObject({ over: 0, ball: 6, scoreRuns: 17, scoreWickets: 1, scoreBalls: 6 });
});

describe("overs and run rate", () => {
  it("counts legal balls only", () => {
    expect(bowl({ extraType: "wide", runsExtra: 1 })).toMatchObject({ over: 0, ball: 0 });
    expect(bowl({ extraType: "no_ball", runsExtra: 1 })).toMatchObject({ over: 0, ball: 0 });
    expect(bowl()).toMatchObject({ over: 0, ball: 1 });
  });

  it("formats overs and rounds the run rate", () => {
    expect([0, 5, 6, 20, 120].map(formatOvers)).toEqual(["0.0", "0.5", "1.0", "3.2", "20.0"]);
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(50, 40)).toBe(7.5);
    expect(runRate(10, 7)).toBe(8.57);
  });
});

describe("strike", () => {
  it("changes on odd runs, and at the end of an over", () => {
    bowl({ runsBat: 1 });
    expect(innings().striker).toBe(NIHAL);
    bowl({ runsBat: 2 });
    expect(innings().striker).toBe(NIHAL);
    for (let i = 0; i < 4; i++) bowl();
    expect(innings().striker).toBe(AARAV);
  });

  it("counts only the runs actually run on a wide or no-ball", () => {
    bowl({ extraType: "wide", runsExtra: 1 });
    expect(innings().striker).toBe(AARAV);
    bowl({ extraType: "wide", runsExtra: 2 });
    expect(innings().striker).toBe(NIHAL);
    bowl({ extraType: "no_ball", runsExtra: 1, runsBat: 1 });
    expect(innings().striker).toBe(AARAV);
  });
});

describe("bowlers", () => {
  it("charges wides and no-balls, but not byes and leg byes", () => {
    bowl({ extraType: "wide", runsExtra: 5 });
    bowl({ extraType: "no_ball", runsExtra: 1 });
    bowl({ extraType: "bye", runsExtra: 4 });
    bowl({ extraType: "leg_bye", runsExtra: 1 });
    expect(innings().bowlers[0]).toMatchObject({ runs: 6, balls: 2 });
  });

  it("records a maiden", () => {
    over(KUNAL);
    expect(innings().bowlers[0]?.maidens).toBe(1);
  });

  it("cannot change mid-over or bowl two overs in a row", () => {
    bowl();
    expect(() => bowl({ bowler: HARSHIL })).toThrow("during an over");
    for (let i = 0; i < 5; i++) bowl();
    expect(() => bowl()).toThrow("two overs in a row");
  });
});

describe("wickets", () => {
  it("gives a run out to nobody, and can remove the non-striker", () => {
    bowl({ wicketKind: "run_out", playerOut: NIHAL });
    expect(innings()).toMatchObject({ wickets: 1, striker: AARAV, nonStriker: KABIR });
    expect(innings().bowlers[0]?.wickets).toBe(0);
    expect(batter(NIHAL)).toMatchObject({ out: "run_out", outBowler: null });
  });

  it("allows only a run out on a free hit, even after a wide", () => {
    bowl({ extraType: "no_ball", runsExtra: 1 });
    bowl({ extraType: "wide", runsExtra: 1 });
    expect(() => bowl({ wicketKind: "caught", playerOut: AARAV })).toThrow("cannot be out");
    bowl();
    bowl({ wicketKind: "caught", playerOut: AARAV });
    expect(innings().wickets).toBe(1);
  });

  it("ends the innings when ten are out", () => {
    match = createMatch({ overs: 5, teamA: "Mumbai Monsoons", teamB: "Delhi Thunder" });
    for (let i = 0; i < 10; i++) {
      bowl({
        bowler: i < 6 ? KUNAL : HARSHIL, wicketKind: "bowled", playerOut: innings().striker,
      });
    }
    expect(innings()).toMatchObject({ complete: true, wickets: 10, legalBalls: 10 });
    expect(bowl().innings).toBe(2);
  });
});

describe("result", () => {
  const firstInnings = () => {
    over(KUNAL, 2);
    over(HARSHIL);
  };

  it("sets a target and ends the match when it is reached", () => {
    firstInnings();
    bowl({ bowler: "Tanish Bhorkar", runsBat: 6 });
    expect(innings()).toMatchObject({ number: 2, target: 13 });
    expect(match.result).toBeNull();
    bowl({ bowler: "Tanish Bhorkar", runsBat: 6 });
    bowl({ bowler: "Tanish Bhorkar", runsBat: 1 });
    expect(match.result).toBe("Delhi Thunder won by 10 wickets");
    expect(() => bowl({ bowler: "Tanish Bhorkar" })).toThrow("match is over");
  });

  it("names the winner by runs, and recognises a tie", () => {
    firstInnings();
    over("Tanish Bhorkar");
    over("Yash Mirande");
    expect(match.result).toBe("Mumbai Monsoons won by 12 runs");

    match = createMatch({ overs: 2, teamA: "Mumbai Monsoons", teamB: "Delhi Thunder" });
    firstInnings();
    over("Tanish Bhorkar", 2);
    over("Yash Mirande");
    expect(match.result).toBe("Match tied");
  });
});