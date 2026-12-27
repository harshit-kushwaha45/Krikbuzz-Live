import type { LiveBall, MatchInfo, Summary } from "./liveMatch.js";

/** The last known match, kept on the device so it can be read without internet. */
export interface SavedMatch {
  match: MatchInfo;
  balls: LiveBall[];
  summaries: Summary[];
  previousResult: string | null;
}

// Change the number when the shape changes, so an old copy is not read.
const keyFor = (matchId: string) => `krikbuzz-match-1-${matchId}`;

export function readMatch(matchId: string): SavedMatch | null {
  try {
    return JSON.parse(localStorage.getItem(keyFor(matchId)) ?? "null") as SavedMatch | null;
  } catch {
    return null;
  }
}

export function saveMatch(matchId: string, saved: SavedMatch): void {
  try {
    localStorage.setItem(keyFor(matchId), JSON.stringify(saved));
  } catch {
    // Storage is full or blocked. Everything except the offline view still works.
  }
}

export function forgetMatch(matchId: string): void {
  try {
    localStorage.removeItem(keyFor(matchId));
  } catch {
    // Nothing was saved either.
  }
}