import type { MatchState } from "./scoring.js";
import { currentInnings } from "./scoring.js";

// The rules of the prediction game, shared by the server and the web app.

export const BUCKETS = ["0-5", "6-10", "11+"] as const;
export type Bucket = (typeof BUCKETS)[number];

export const bucketFor = (runs: number): Bucket =>
  runs <= 5 ? "0-5" : runs <= 10 ? "6-10" : "11+";

/** 10 points for the right bucket, 3 for the one next to it. */
export function pointsFor(bucket: Bucket, runs: number): number {
  const distance = Math.abs(BUCKETS.indexOf(bucket) - BUCKETS.indexOf(bucketFor(runs)));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

export interface OpenOver {
  innings: number;
  over: number;
  /** True when the match is over, or in its last over, and the demo will start again. */
  nextMatch: boolean;
  /** Legal balls left before this over can start. 0 means it starts with the next ball. */
  ballsToLock: number;
}

/** The first over that has not started. Fans can predict it until its first ball. */
export function openOver(match: MatchState): OpenOver {
  const innings = currentInnings(match);
  const overs = Math.floor(innings.legalBalls / 6);
  const underway = innings.bowler !== null && !innings.complete;
  const over = underway ? overs + 1 : overs;
  const ballsToLock = underway ? 6 - (innings.legalBalls % 6) : 0;

  if (!innings.complete && over < match.overs) {
    return { innings: innings.number, over, nextMatch: false, ballsToLock };
  }
  return innings.number === 1
    ? { innings: 2, over: 0, nextMatch: false, ballsToLock }
    : { innings: 1, over: 0, nextMatch: true, ballsToLock };
}

/** The over that ended with the last ball, or null. An innings can end part way through one. */
export function finishedOver(match: MatchState) {
  const innings = currentInnings(match);
  if (innings.previousBowler === null && !innings.complete) return null;
  if (innings.bowler !== null && !innings.complete) return null;
  const overs = Math.floor(innings.legalBalls / 6);
  return {
    innings: innings.number,
    over: innings.bowler === null ? overs - 1 : overs,
    runs: innings.overRuns,
  };
}