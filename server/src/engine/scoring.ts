import { squad } from "./teams.js";

// The rules of scoring, with no database or network code.

export type ExtraType = "wide" | "no_ball" | "bye" | "leg_bye";
export type WicketKind = "bowled" | "caught" | "lbw" | "stumped" | "run_out";

/** What happened on one ball. */
export interface Delivery {
  bowler: string;
  runsBat: number;
  runsExtra: number;
  extraType: ExtraType | null;
  wicketKind: WicketKind | null;
  playerOut: string | null;
}

/** A delivery placed in the match, with the innings score after it. */
export interface Ball extends Delivery {
  innings: number;
  /** Starts at 0. */
  over: number;
  /** Legal balls bowled in this over so far, so a wide or no-ball does not add one. */
  ball: number;
  striker: string;
  nonStriker: string;
  scoreRuns: number;
  scoreWickets: number;
  scoreBalls: number;
}

export interface BatterLine {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: WicketKind | null;
  /** The bowler who took the wicket. Empty for a run out. */
  outBowler: string | null;
}

export interface BowlerLine {
  name: string;
  balls: number;
  runs: number;
  wickets: number;
  maidens: number;
}

export interface Innings {
  number: number;
  battingTeam: string;
  bowlingTeam: string;
  target: number | null;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: Record<ExtraType, number>;
  batters: BatterLine[];
  bowlers: BowlerLine[];
  fallOfWickets: { player: string; runs: number; wicket: number; overs: string }[];
  striker: string;
  nonStriker: string;
  /** Set during an over, null between overs. */
  bowler: string | null;
  previousBowler: string | null;
  /** Runs charged to the bowler in this over, used to spot a maiden. */
  overConceded: number;
  /** All runs in this over, extras included. Kept until the next over starts. */
  overRuns: number;
  freeHit: boolean;
  complete: boolean;
}

export interface MatchState {
  overs: number;
  teamA: string;
  teamB: string;
  innings: Innings[];
  /** Every ball bowled, including wides and no-balls. */
  ballCount: number;
  result: string | null;
}

export const isLegal = (d: Pick<Delivery, "extraType">) =>
  d.extraType !== "wide" && d.extraType !== "no_ball";

/** 20 legal balls is "3.2". */
export const formatOvers = (legalBalls: number) =>
  `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

/** Runs per over, to two decimals. */
export const runRate = (runs: number, legalBalls: number) =>
  legalBalls === 0 ? 0 : Math.round((runs * 600) / legalBalls) / 100;

const newBatter = (name: string): BatterLine => ({
  name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null, outBowler: null,
});

function newInnings(
  number: number,
  battingTeam: string,
  bowlingTeam: string,
  target: number | null,
): Innings {
  const [first, second] = squad(battingTeam);
  if (!first || !second) throw new Error(`${battingTeam} needs at least two players.`);
  return {
    number, battingTeam, bowlingTeam, target,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wide: 0, no_ball: 0, bye: 0, leg_bye: 0 },
    batters: [newBatter(first), newBatter(second)],
    bowlers: [],
    fallOfWickets: [],
    striker: first,
    nonStriker: second,
    bowler: null,
    previousBowler: null,
    overConceded: 0,
    overRuns: 0,
    freeHit: false,
    complete: false,
  };
}

export function createMatch(setup: { overs: number; teamA: string; teamB: string }): MatchState {
  return {
    ...setup,
    innings: [newInnings(1, setup.teamA, setup.teamB, null)],
    ballCount: 0,
    result: null,
  };
}

export function currentInnings(match: MatchState): Innings {
  const innings = match.innings.at(-1);
  if (!innings) throw new Error("The match has no innings.");
  return innings;
}

function checkDelivery(innings: Innings, d: Delivery): void {
  if (d.runsBat < 0 || d.runsExtra < 0) throw new Error("Runs cannot be negative.");
  if ((d.extraType === null) !== (d.runsExtra === 0)) {
    throw new Error("Extra runs need an extra type, and an extra type needs runs.");
  }
  if (d.runsBat > 0 && d.extraType !== null && d.extraType !== "no_ball") {
    throw new Error(`No runs off the bat on a ${d.extraType}.`);
  }
  if (innings.bowler && innings.bowler !== d.bowler) {
    throw new Error("The bowler cannot change during an over.");
  }
  if (!innings.bowler && innings.previousBowler === d.bowler) {
    throw new Error("A bowler cannot bowl two overs in a row.");
  }
  if ((d.wicketKind === null) !== (d.playerOut === null)) {
    throw new Error("A wicket needs both a kind and a player.");
  }
  if (d.wicketKind === null) return;

  const allowed: WicketKind[] =
    d.extraType === "no_ball" || innings.freeHit
      ? ["run_out"]
      : d.extraType === "wide"
        ? ["run_out", "stumped"]
        : ["bowled", "caught", "lbw", "stumped", "run_out"];
  if (!allowed.includes(d.wicketKind)) {
    throw new Error(`A batter cannot be out ${d.wicketKind} on this ball.`);
  }
  const canBeOut =
    d.playerOut === innings.striker ||
    (d.wicketKind === "run_out" && d.playerOut === innings.nonStriker);
  if (!canBeOut) throw new Error(`${d.playerOut} cannot be out on this ball.`);
}

/** Runs the batters actually ran, which decides who is on strike next. */
function runsRun(d: Delivery): number {
  if (d.extraType === "wide") return d.runsExtra - 1;
  if (d.extraType === "no_ball") return d.runsBat;
  return d.runsBat + d.runsExtra;
}

/** Scores one delivery. Updates the match in place and returns the finished ball. */
export function applyDelivery(match: MatchState, d: Delivery): Ball {
  if (match.result) throw new Error("The match is over.");
  let innings = currentInnings(match);
  if (innings.complete) {
    innings = newInnings(2, match.teamB, match.teamA, innings.runs + 1);
    match.innings.push(innings);
  }
  checkDelivery(innings, d);

  const { striker, nonStriker } = innings;
  const over = Math.floor(innings.legalBalls / 6);
  const legal = isLegal(d);
  const batter = innings.batters.find((b) => b.name === striker);
  if (!batter) throw new Error(`${striker} is not batting.`);
  let bowler = innings.bowlers.find((b) => b.name === d.bowler);
  if (!bowler) {
    bowler = { name: d.bowler, balls: 0, runs: 0, wickets: 0, maidens: 0 };
    innings.bowlers.push(bowler);
  }
  if (!innings.bowler) innings.overRuns = 0;
  innings.bowler = d.bowler;

  // Totals
  match.ballCount += 1;
  innings.runs += d.runsBat + d.runsExtra;
  innings.overRuns += d.runsBat + d.runsExtra;
  if (legal) innings.legalBalls += 1;
  if (d.extraType) innings.extras[d.extraType] += d.runsExtra;

  // Batter: a no-ball counts as a ball faced, a wide does not.
  batter.runs += d.runsBat;
  if (d.extraType !== "wide") batter.balls += 1;
  if (d.runsBat === 4) batter.fours += 1;
  if (d.runsBat === 6) batter.sixes += 1;

  // Bowler: byes and leg byes are not charged.
  const conceded = d.runsBat + (legal ? 0 : d.runsExtra);
  bowler.runs += conceded;
  innings.overConceded += conceded;
  if (legal) bowler.balls += 1;

  if (runsRun(d) % 2 === 1) swapStrike(innings);
  if (d.wicketKind && d.playerOut) takeWicket(innings, bowler, d.wicketKind, d.playerOut);

  innings.freeHit = d.extraType === "no_ball" || (innings.freeHit && d.extraType === "wide");

  const overDone = legal && innings.legalBalls % 6 === 0;
  if (overDone) {
    if (innings.overConceded === 0) bowler.maidens += 1;
    innings.overConceded = 0;
    innings.previousBowler = d.bowler;
    innings.bowler = null;
    swapStrike(innings);
  }

  innings.complete =
    innings.wickets === 10 ||
    innings.legalBalls === match.overs * 6 ||
    (innings.target !== null && innings.runs >= innings.target);
  if (innings.complete && innings.number === 2) match.result = describeResult(match);

  return {
    ...d,
    innings: innings.number,
    over,
    ball: innings.legalBalls - over * 6,
    striker,
    nonStriker,
    scoreRuns: innings.runs,
    scoreWickets: innings.wickets,
    scoreBalls: innings.legalBalls,
  };
}

function swapStrike(innings: Innings): void {
  [innings.striker, innings.nonStriker] = [innings.nonStriker, innings.striker];
}

// The new batter takes the place of the one who is out. For a run out this means
// the batter was sent back while trying for another run.
function takeWicket(innings: Innings, bowler: BowlerLine, kind: WicketKind, player: string): void {
  innings.wickets += 1;
  innings.fallOfWickets.push({
    player,
    runs: innings.runs,
    wicket: innings.wickets,
    overs: formatOvers(innings.legalBalls),
  });
  const line = innings.batters.find((b) => b.name === player);
  if (!line) throw new Error(`${player} is not batting.`);
  line.out = kind;
  if (kind !== "run_out") {
    line.outBowler = bowler.name;
    bowler.wickets += 1;
  }

  const next = squad(innings.battingTeam)[innings.batters.length];
  if (!next) return; // All out
  innings.batters.push(newBatter(next));
  if (innings.striker === player) innings.striker = next;
  else innings.nonStriker = next;
}

function describeResult(match: MatchState): string {
  const [first, second] = match.innings;
  if (!first || !second) throw new Error("Both innings are needed for a result.");
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (second.runs > first.runs) {
    return `${second.battingTeam} won by ${plural(10 - second.wickets, "wicket")}`;
  }
  if (second.runs < first.runs) {
    return `${first.battingTeam} won by ${plural(first.runs - second.runs, "run")}`;
  }
  return "Match tied";
}