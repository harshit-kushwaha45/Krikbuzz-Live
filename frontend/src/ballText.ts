import { formatOvers, isLegal } from "../../server/src/engine/scoring.js";
import type { LiveBall } from "./liveMatch.js";

const outText = {
  bowled: "bowled",
  caught: "caught",
  lbw: "leg before wicket",
  stumped: "stumped",
  run_out: "run out",
} as const;

const runsText = (n: number) => (n === 0 ? "no run" : n === 1 ? "1 run" : `${n} runs`);

export type BallKind = "wicket" | "six" | "four" | "dot" | "runs" | "extra";

export function kindOf(ball: LiveBall): BallKind {
  if (ball.wicketKind) return "wicket";
  if (ball.runsBat === 6) return "six";
  if (ball.runsBat === 4) return "four";
  if (ball.extraType) return "extra";
  return ball.runsBat === 0 ? "dot" : "runs";
}

/** The mark a scorer writes in the book: 4, W, 2wd, 1lb. */
export function markOf(ball: LiveBall): string {
  if (ball.wicketKind) return "W";
  switch (ball.extraType) {
    case "wide": return ball.runsExtra === 1 ? "wd" : `${ball.runsExtra}wd`;
    case "no_ball": return ball.runsBat === 0 ? "nb" : `${ball.runsBat}nb`;
    case "bye": return `${ball.runsExtra}b`;
    case "leg_bye": return `${ball.runsExtra}lb`;
    default: return String(ball.runsBat);
  }
}

/** What happened, in words. Also read out by screen readers. */
export function describe(ball: LiveBall): string {
  if (ball.wicketKind) return `Out! ${ball.playerOut} ${outText[ball.wicketKind]}`;
  switch (ball.extraType) {
    case "wide": return ball.runsExtra === 1 ? "Wide" : `Wide, ${runsText(ball.runsExtra)}`;
    case "no_ball":
      return ball.runsBat === 0 ? "No ball" : `No ball, ${runsText(ball.runsBat)} off the bat`;
    case "bye": return `${runsText(ball.runsExtra)}, bye`;
    case "leg_bye": return `${runsText(ball.runsExtra)}, leg bye`;
  }
  if (ball.runsBat === 4) return "Four";
  if (ball.runsBat === 6) return "Six";
  const text = runsText(ball.runsBat);
  return text[0]!.toUpperCase() + text.slice(1);
}

/** 3.2 is the second legal ball of the fourth over. A wide shows the ball it delayed. */
export const labelOf = (ball: LiveBall) => `${ball.over}.${ball.ball + (isLegal(ball) ? 0 : 1)}`;

export const scoreAfter = (ball: LiveBall) =>
  `${ball.scoreRuns}/${ball.scoreWickets} after ${formatOvers(ball.scoreBalls)} overs`;

export interface OverGroup {
  key: string;
  innings: number;
  over: number;
  runs: number;
  balls: LiveBall[];
}

/** Splits balls into overs, in the order they were bowled. */
export function groupByOver(balls: LiveBall[]): OverGroup[] {
  const groups: OverGroup[] = [];
  for (const ball of balls) {
    const key = `${ball.innings}-${ball.over}`;
    let group = groups.at(-1);
    if (group?.key !== key) {
      group = { key, innings: ball.innings, over: ball.over, runs: 0, balls: [] };
      groups.push(group);
    }
    group.balls.push(ball);
    group.runs += ball.runsBat + ball.runsExtra;
  }
  return groups;
}