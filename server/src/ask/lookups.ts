import type { Ball, BatterLine, BowlerLine, Innings, MatchState } from "../engine/scoring.js";
import { formatOvers, runRate } from "../engine/scoring.js";
import { normalise } from "../chat/wordRules.js";
import { squad } from "../engine/teams.js";

// Every answer of "Ask the match" is put together here, from the stored balls. The AI only
// chooses which lookup fits a question. It never writes a number.

export const LOOKUPS = {
  score: "the score of an innings, or of the match now",
  run_rate: "the run rate",
  chase: "the target, the runs still needed, balls left, required run rate, overs left",
  result: "who won or is winning, the result, how the match stands",
  top_scorer: "the batter with the most runs",
  best_bowler: "the bowler with the most wickets",
  player: "everything about one named player: runs, balls, fours, sixes, how out, bowling",
  at_crease: "who is batting now and who is on strike",
  bowling_now: "who is bowling now",
  last_wicket: "the latest wicket: who, how, and the score then",
  wickets: "how many wickets have fallen, and the list of batters who are out",
  sixes: "how many sixes, and who hit them",
  fours: "how many fours, and who hit them",
  extras: "wides, no balls, byes and leg byes",
  last_over: "the runs in the latest over",
  best_over: "the over with the most runs",
  partnership: "the current partnership",
  teams: "which teams are playing and how many overs the match has",
} as const;
export type LookupName = keyof typeof LOOKUPS;

export interface Lookup {
  name: LookupName;
  player?: string;
  team?: string;
  innings?: 1 | 2;
}

export interface MatchData {
  state: MatchState;
  balls: Ball[];
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const overs = (balls: number) => plural(Number(formatOvers(balls)), "over");
const list = (items: string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const outText = {
  bowled: "bowled", caught: "caught", lbw: "lbw", stumped: "stumped", run_out: "run out",
} as const;

const current = (state: MatchState) => state.innings.at(-1)!;
const scoreText = (i: Innings) =>
  `${i.battingTeam} ${i.complete ? "made" : "are"} ${i.runs}/${i.wickets} ${i.complete ? "in" : "after"} ${overs(i.legalBalls)}`;
const batterText = (b: BatterLine) => `${b.name} with ${b.runs} off ${plural(b.balls, "ball")}`;

/** Finds a player by full name, or by a first or last name that only one player has. */
export function findPlayer(state: MatchState, name: string): string | null {
  const wanted = normalise(name);
  const all = [...squad(state.teamA), ...squad(state.teamB)];
  const full = all.find((p) => normalise(p) === wanted);
  if (full) return full;
  const partial = all.filter((p) => normalise(p).split(" ").includes(wanted));
  return partial.length === 1 ? partial[0]! : null;
}

/** The innings a question is about. Without a hint, all of them. */
function inningsFor({ state }: MatchData, lookup: Lookup, side: "batting" | "bowling" = "batting") {
  return state.innings.filter(
    (i) =>
      (lookup.innings === undefined || i.number === lookup.innings) &&
      (lookup.team === undefined ||
        (side === "batting" ? i.battingTeam : i.bowlingTeam) === lookup.team),
  );
}

function boundaryAnswer(data: MatchData, lookup: Lookup, key: "fours" | "sixes"): string | null {
  const innings = inningsFor(data, lookup);
  if (innings.length === 0) return null;
  const hitters = innings.flatMap((i) => i.batters).filter((b) => b[key] > 0)
    .sort((a, b) => b[key] - a[key]);
  const total = hitters.reduce((sum, b) => sum + b[key], 0);
  const word = key === "sixes" ? "six" : "four";
  const where = innings.length === 1 ? ` by ${innings[0]!.battingTeam}` : " in this match";
  if (total === 0) return `No ${key} have been hit${where} so far.`;
  const top = hitters.slice(0, 3).map((b) => `${b.name} ${b[key]}`);
  return `${plural(total, word, key)} ${total === 1 ? "has" : "have"} been hit${where}. ${hitters.length > 3 ? "Most: " : ""}${list(top)}.`;
}

function playerAnswer({ state }: MatchData, lookup: Lookup): string | null {
  const name = lookup.player && findPlayer(state, lookup.player);
  if (!name) return "I can't find that player in this match.";
  const parts: string[] = [];
  for (const innings of state.innings) {
    const bat = innings.batters.find((b) => b.name === name);
    if (bat) {
      const out = bat.out
        ? `out ${outText[bat.out]}${bat.outBowler ? `, bowler ${bat.outBowler}` : ""}`
        : innings.complete ? "not out" : "still batting";
      parts.push(
        `${name} has ${bat.runs} off ${plural(bat.balls, "ball")}, with ${plural(bat.fours, "four")} and ${plural(bat.sixes, "six", "sixes")}, ${out}.`,
      );
    }
    const bowl = innings.bowlers.find((b) => b.name === name);
    if (bowl) {
      parts.push(
        `${name} has bowled ${overs(bowl.balls)}, taking ${plural(bowl.wickets, "wicket")} for ${plural(bowl.runs, "run")}.`,
      );
    }
  }
  return parts.length > 0 ? parts.join(" ") : `${name} has not batted or bowled yet.`;
}

function overRuns(balls: Ball[]) {
  const totals: { innings: number; over: number; bowler: string; runs: number; wickets: number }[] = [];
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

function chaseAnswer(state: MatchState): string {
  const now = current(state);
  if (state.result) return `The chase is over. ${state.result}.`;
  if (now.complete) return `${now.bowlingTeam} need ${now.runs + 1} to win.`;
  if (now.target === null) {
    const left = state.overs * 6 - now.legalBalls;
    return `There is no target yet. ${scoreText(now)}, with ${plural(left, "ball")} left in the innings.`;
  }
  const left = state.overs * 6 - now.legalBalls;
  const needed = now.target - now.runs;
  return `${now.battingTeam} need ${plural(needed, "run")} from ${plural(left, "ball")}, which is ${runRate(needed, left).toFixed(2)} an over. The target is ${now.target}.`;
}

/** Answers one lookup, or returns null if the match has no data for it. */
export function lookUp(data: MatchData, lookup: Lookup): string | null {
  const { state, balls } = data;
  const now = current(state);
  if (lookup.name === "teams") {
    return `${state.teamA} are playing ${state.teamB}, with ${state.overs} overs each.`;
  }
  if (balls.length === 0) return "The match has not started yet.";

  switch (lookup.name) {
    case "score": {
      const innings = inningsFor(data, lookup);
      return innings.length > 0 ? `${innings.map(scoreText).join(". ")}.` : null;
    }
    case "run_rate": {
      const innings = inningsFor(data, lookup).at(-1);
      return innings
        ? `${innings.battingTeam} ${innings.complete ? "scored" : "are scoring"} at ${runRate(innings.runs, innings.legalBalls).toFixed(2)} an over.`
        : null;
    }
    case "chase":
      return chaseAnswer(state);
    case "result":
      if (state.result) return `${state.result}.`;
      return now.target === null
        ? `The match is still going on. ${scoreText(now)}.`
        : `The match is still going on. ${chaseAnswer(state)}`;
    case "top_scorer": {
      const all = inningsFor(data, lookup).flatMap((i) => i.batters);
      const best = Math.max(...all.map((b) => b.runs));
      if (all.length === 0) return null;
      if (best === 0) return "Nobody has scored a run yet.";
      const top = all.filter((b) => b.runs === best);
      const where = lookup.team ? ` for ${lookup.team}` : "";
      return top.length === 1
        ? `The top scorer${where} is ${batterText(top[0]!)}.`
        : `${list(top.map((b) => b.name))} share the top score${where}, with ${best} each.`;
    }
    case "best_bowler": {
      const all: BowlerLine[] = inningsFor(data, lookup, "bowling").flatMap((i) => i.bowlers);
      if (all.length === 0) return null;
      const [top] = [...all].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
      if (top!.wickets === 0) return "No bowler has taken a wicket yet.";
      const same = all.filter((b) => b.wickets === top!.wickets);
      const others = same.length > 1 ? `, ahead of others on ${plural(top!.wickets, "wicket")} because of fewer runs` : "";
      return `The best bowler${lookup.team ? ` for ${lookup.team}` : ""} is ${top!.name}, with ${plural(top!.wickets, "wicket")} for ${plural(top!.runs, "run")} in ${overs(top!.balls)}${others}.`;
    }
    case "player":
      return playerAnswer(data, lookup);
    case "at_crease": {
      if (now.complete) return "Nobody is batting at the moment, because the innings is over.";
      const lines = [now.striker, now.nonStriker].map(
        (name) => now.batters.find((b) => b.name === name)!,
      );
      return `${batterText(lines[0]!)} is on strike, and ${batterText(lines[1]!)} is at the other end.`;
    }
    case "bowling_now": {
      const last = balls.at(-1)!;
      if (now.complete) return "Nobody is bowling at the moment, because the innings is over.";
      const line = now.bowlers.find((b) => b.name === last.bowler)!;
      const figures = `${plural(line.wickets, "wicket")} for ${plural(line.runs, "run")}`;
      return now.bowler
        ? `${line.name} is bowling, with ${figures}.`
        : `${line.name} has just finished an over, with ${figures}.`;
    }
    case "last_wicket": {
      const wicket = balls.findLast(
        (b) => b.wicketKind && (!lookup.innings || b.innings === lookup.innings),
      );
      if (!wicket) return "No wicket has fallen yet.";
      const bowler = wicket.wicketKind === "run_out" ? "" : `, bowler ${wicket.bowler}`;
      return `The last wicket was ${wicket.playerOut}, ${outText[wicket.wicketKind!]}${bowler}, at ${wicket.scoreRuns}/${wicket.scoreWickets}.`;
    }
    case "wickets": {
      const innings = inningsFor(data, lookup);
      if (innings.length === 0) return null;
      return innings.map((i) => {
        const names = i.fallOfWickets.map((w) => w.player);
        const lost = `${i.battingTeam} ${i.complete ? "lost" : "have lost"} ${plural(i.wickets, "wicket")}`;
        return names.length > 0 ? `${lost}: ${list(names)}.` : `${lost}.`;
      }).join(" ");
    }
    case "sixes":
    case "fours":
      return boundaryAnswer(data, lookup, lookup.name);
    case "extras": {
      const innings = inningsFor(data, lookup);
      if (innings.length === 0) return null;
      const sum = (key: keyof Innings["extras"]) => innings.reduce((n, i) => n + i.extras[key], 0);
      const parts = [sum("wide"), sum("no_ball"), sum("bye"), sum("leg_bye")] as const;
      const total = parts.reduce((a, b) => a + b, 0);
      return `${plural(total, "run")} ${total === 1 ? "has" : "have"} come from extras: ${parts[0]} from wides, ${parts[1]} from no balls, ${parts[2]} from byes and ${parts[3]} from leg byes.`;
    }
    case "last_over": {
      const last = overRuns(balls).at(-1)!;
      const live = now.bowler !== null && !now.complete;
      const wickets = last.wickets > 0 ? ` and ${plural(last.wickets, "wicket")}` : "";
      return `Over ${last.over + 1} ${live ? "has gone for" : "went for"} ${plural(last.runs, "run")}${wickets}${live ? " so far" : ""}, bowled by ${last.bowler}.`;
    }
    case "best_over": {
      const all = overRuns(balls).filter(
        (o) => inningsFor(data, lookup).some((i) => i.number === o.innings),
      );
      if (all.length === 0) return null;
      const best = all.reduce((a, b) => (b.runs > a.runs ? b : a));
      const team = state.innings[best.innings - 1]!.battingTeam;
      return `The most runs in an over is ${best.runs}, scored by ${team} in over ${best.over + 1}, bowled by ${best.bowler}.`;
    }
    case "partnership": {
      if (now.complete) return "There is no partnership at the moment, because the innings is over.";
      const mine = balls.filter((b) => b.innings === now.number);
      const start = mine.findLastIndex((b) => b.wicketKind !== null) + 1;
      const together = mine.slice(start);
      const runs = together.reduce((n, b) => n + b.runsBat + b.runsExtra, 0);
      const faced = together.filter((b) => b.extraType !== "wide").length;
      return `${now.striker} and ${now.nonStriker} have added ${plural(runs, "run")} off ${plural(faced, "ball")}.`;
    }
  }
}