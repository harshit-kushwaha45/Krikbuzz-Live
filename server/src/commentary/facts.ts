import type { Ball, Delivery, MatchState } from "../engine/scoring.js";
import { applyDelivery, createMatch, currentInnings, isLegal } from "../engine/scoring.js";
import { nextDelivery } from "../engine/simulator.js";

// Turns balls into the plain facts that the AI writes from. It sees nothing else.

export interface Fact {
  kind: "wicket" | "six" | "four" | "other";
  /** The players who took part in this ball. */
  players: string[];
  /** One line of text with everything the AI may use. */
  text: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const outText = {
  bowled: "bowled", caught: "caught", lbw: "lbw", stumped: "stumped", run_out: "run out",
} as const;

function outcomeText(ball: Ball): string {
  if (ball.wicketKind) return `WICKET, ${ball.playerOut} ${outText[ball.wicketKind]}`;
  switch (ball.extraType) {
    case "wide": return `wide, ${plural(ball.runsExtra, "run")}`;
    case "no_ball": return `no ball, ${plural(ball.runsBat, "run")} off the bat, free hit next`;
    case "bye": return `${plural(ball.runsExtra, "bye")}`;
    case "leg_bye": return `${plural(ball.runsExtra, "leg bye")}`;
  }
  if (ball.runsBat === 4) return "FOUR";
  if (ball.runsBat === 6) return "SIX";
  return ball.runsBat === 0 ? "no run" : plural(ball.runsBat, "run");
}

/** Describes a ball that has just been applied to `match`. */
export function factOf(ball: Ball, match: MatchState): Fact {
  const innings = currentInnings(match);
  const batter = innings.batters.find((b) => b.name === ball.striker);
  const parts = [
    `over ${ball.over}.${ball.ball + (isLegal(ball) ? 0 : 1)}`,
    `${ball.bowler} to ${ball.striker}`,
    outcomeText(ball),
    `${ball.striker} now ${batter?.runs ?? 0} off ${batter?.balls ?? 0}`,
    `total ${ball.scoreRuns}/${ball.scoreWickets}`,
  ];
  if (innings.target !== null && !innings.complete) {
    const ballsLeft = match.overs * 6 - innings.legalBalls;
    parts.push(`need ${innings.target - innings.runs} from ${ballsLeft}`);
  }
  if (innings.complete) parts.push(match.result ?? "end of the innings");
  return {
    kind: ball.wicketKind
      ? "wicket"
      : ball.runsBat === 6 ? "six" : ball.runsBat === 4 ? "four" : "other",
    players: [...new Set([ball.bowler, ball.striker, ball.playerOut ?? ball.striker])],
    text: parts.join(" | "),
  };
}

/**
 * The facts for a whole match: the balls already bowled, then the ones the simulator will
 * bowl next. Knowing them early lets commentary be ready when the ball is.
 */
export function planFacts(
  setup: { overs: number; teamA: string; teamB: string },
  bowled: Delivery[],
  seed: number,
): Fact[] {
  const match = createMatch(setup);
  const facts = bowled.map((delivery) => factOf(applyDelivery(match, pickDelivery(delivery)), match));
  while (!match.result) {
    facts.push(factOf(applyDelivery(match, nextDelivery(match, seed)), match));
  }
  return facts;
}

/** Drops everything from a stored ball that is not part of the delivery itself. */
export const pickDelivery = (d: Delivery): Delivery => ({
  bowler: d.bowler,
  runsBat: d.runsBat,
  runsExtra: d.runsExtra,
  extraType: d.extraType,
  wicketKind: d.wicketKind,
  playerOut: d.playerOut,
});