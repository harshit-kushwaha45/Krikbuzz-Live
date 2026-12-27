import type { Ball } from "./scoring.js";

// Views of a match that need every ball, not only the score. The server uses them to answer
// questions and the web app to draw charts, so both always show the same numbers.

export interface OverTotal {
  innings: number;
  /** Starts at 0. */
  over: number;
  bowler: string;
  runs: number;
  wickets: number;
}

/** Runs and wickets in each over, in the order they were bowled. */
export function overTotals(balls: Ball[]): OverTotal[] {
  const totals: OverTotal[] = [];
  for (const ball of balls) {
    let last = totals.at(-1);
    if (last?.innings !== ball.innings || last.over !== ball.over) {
      last = { innings: ball.innings, over: ball.over, bowler: ball.bowler, runs: 0, wickets: 0 };
      totals.push(last);
    }
    last.runs += ball.runsBat + ball.runsExtra;
    last.wickets += ball.wicketKind ? 1 : 0;
  }
  return totals;
}

/** Runs and balls since the last wicket. A wide does not count as a ball faced. */
export function partnership(balls: Ball[], innings: number): { runs: number; balls: number } {
  const mine = balls.filter((b) => b.innings === innings);
  const together = mine.slice(mine.findLastIndex((b) => b.wicketKind !== null) + 1);
  return {
    runs: together.reduce((n, b) => n + b.runsBat + b.runsExtra, 0),
    balls: together.filter((b) => b.extraType !== "wide").length,
  };
}

export interface ScorePoint {
  runs: number;
  wickets: number;
}

/** The score after each legal ball. Index 0 is the start of the innings. */
export function runLine(balls: Ball[], innings: number): ScorePoint[] {
  const line: ScorePoint[] = [{ runs: 0, wickets: 0 }];
  for (const ball of balls) {
    // A wide or no-ball has the same count as the ball before it, so it updates that point.
    if (ball.innings === innings) {
      line[ball.scoreBalls] = { runs: ball.scoreRuns, wickets: ball.scoreWickets };
    }
  }
  return line;
}

export interface Milestone {
  player: string;
  runs: 50 | 100;
}

/** The fifty or hundred that the last ball completed, or null. */
export function milestone(balls: Ball[]): Milestone | null {
  const last = balls.at(-1);
  if (!last || last.runsBat === 0) return null;
  const after = balls
    .filter((b) => b.innings === last.innings && b.striker === last.striker)
    .reduce((n, b) => n + b.runsBat, 0);
  const before = after - last.runsBat;
  for (const runs of [100, 50] as const) {
    if (before < runs && after >= runs) return { player: last.striker, runs };
  }
  return null;
}