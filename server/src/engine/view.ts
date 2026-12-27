import type { Innings } from "./scoring.js";
import { formatOvers, runRate } from "./scoring.js";

export type InningsView = ReturnType<typeof inningsView>;

/** The scorecard of one innings. The API and the web app both use this. */
export function inningsView(innings: Innings, overs: number) {
  const ballsLeft = overs * 6 - innings.legalBalls;
  const runsNeeded = innings.target === null ? null : Math.max(0, innings.target - innings.runs);
  return {
    number: innings.number,
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    runs: innings.runs,
    wickets: innings.wickets,
    overs: formatOvers(innings.legalBalls),
    runRate: runRate(innings.runs, innings.legalBalls),
    target: innings.target,
    runsNeeded,
    ballsLeft,
    requiredRate:
      runsNeeded === null || innings.complete ? null : runRate(runsNeeded, ballsLeft),
    extras: innings.extras,
    striker: innings.complete ? null : innings.striker,
    nonStriker: innings.complete ? null : innings.nonStriker,
    bowler: innings.complete ? null : innings.bowler,
    batters: innings.batters.map((b) => ({
      ...b,
      strikeRate: b.balls === 0 ? 0 : Math.round((b.runs * 10_000) / b.balls) / 100,
    })),
    bowlers: innings.bowlers.map(({ balls, ...b }) => ({
      ...b,
      overs: formatOvers(balls),
      economy: runRate(b.runs, balls),
    })),
    fallOfWickets: innings.fallOfWickets,
    complete: innings.complete,
  };
}