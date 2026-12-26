import type { Delivery, ExtraType, Innings, MatchState, WicketKind } from "./scoring.js";
import { createMatch, currentInnings } from "./scoring.js";
import { bowlersOf, squad } from "./teams.js";

// Invents the next ball of a match. The same seed and match state always give
// the same ball, so a restarted server carries on exactly where it stopped.

type Random = () => number;

/** mulberry32: a small, fast random number generator. */
function createRandom(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: Random, options: [T, number][]): T {
  const total = options.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = random() * total;
  for (const [value, weight] of options) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return options.at(-1)![0];
}

function chooseBowler(random: Random, innings: Innings, overs: number): string {
  if (innings.bowler) return innings.bowler;
  const maxOvers = Math.ceil(overs / 5);
  const options = bowlersOf(innings.bowlingTeam)
    .map((name) => ({
      name,
      left: maxOvers - (innings.bowlers.find((b) => b.name === name)?.balls ?? 0) / 6,
    }))
    .filter((b) => b.left > 0 && b.name !== innings.previousBowler)
    // Prefer bowlers with the most overs left, so the innings never runs out of them.
    .sort((a, b) => b.left - a.left)
    .slice(0, 3);
  const choice = options[Math.floor(random() * options.length)];
  if (!choice) throw new Error("No bowler has overs left.");
  return choice.name;
}

type Outcome = 0 | 1 | 2 | 3 | 4 | 6 | "wicket" | ExtraType;

export function nextDelivery(match: MatchState, seed: number): Delivery {
  const random = createRandom(seed + Math.imul(match.ballCount, 0x9e3779b1));

  // After the first innings the next ball starts the chase.
  let innings = currentInnings(match);
  let target = innings.target;
  if (innings.complete) {
    target = innings.runs + 1;
    innings = currentInnings(
      createMatch({ overs: match.overs, teamA: match.teamB, teamB: match.teamA }),
    );
  }

  const position = squad(innings.battingTeam).indexOf(innings.striker);
  const tail = position >= 7 ? 2 : 1; // Lower order: more wickets, fewer boundaries
  const lastOvers = innings.legalBalls >= match.overs * 6 * 0.75 ? 1.4 : 1;

  const outcome = pick<Outcome>(random, [
    [0, 34],
    [1, 36],
    [2, 7],
    [3, 0.5],
    [4, (11 * lastOvers) / tail],
    [6, (5 * lastOvers) / tail],
    ["wicket", 4.5 * lastOvers * tail],
    ["wide", 3.5],
    ["no_ball", 0.6],
    ["bye", 0.6],
    ["leg_bye", 1.6],
  ]);

  const delivery: Delivery = {
    bowler: chooseBowler(random, innings, match.overs),
    runsBat: 0,
    runsExtra: 0,
    extraType: null,
    wicketKind: null,
    playerOut: null,
  };

  if (outcome === "wicket") {
    const kind: WicketKind = innings.freeHit
      ? "run_out"
      : pick<WicketKind>(random, [
          ["caught", 60], ["bowled", 20], ["lbw", 9], ["run_out", 7], ["stumped", 4],
        ]);
    const nonStrikerOut = kind === "run_out" && random() < 0.4;
    return {
      ...delivery,
      wicketKind: kind,
      playerOut: nonStrikerOut ? innings.nonStriker : innings.striker,
    };
  }
  if (outcome === "wide") {
    const runsExtra = pick(random, [[1, 90], [2, 5], [5, 5]]);
    return { ...delivery, extraType: outcome, runsExtra };
  }
  if (outcome === "no_ball") {
    const runsBat = pick(random, [[0, 40], [1, 30], [4, 20], [6, 10]]);
    return { ...delivery, extraType: outcome, runsExtra: 1, runsBat };
  }
  if (outcome === "bye" || outcome === "leg_bye") {
    const runsExtra = pick(random, [[1, 85], [4, 15]]);
    return { ...delivery, extraType: outcome, runsExtra };
  }
  // The match stops when the winning run is completed, unless the ball was a boundary.
  const needed = target === null ? Infinity : target - innings.runs;
  return { ...delivery, runsBat: outcome >= 4 ? outcome : Math.min(outcome, needed) };
}