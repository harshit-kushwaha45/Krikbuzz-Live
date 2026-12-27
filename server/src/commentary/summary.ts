import { z } from "zod";
import { askAi } from "../ai/client.js";
import { pool } from "../db.js";
import type { Innings, MatchState } from "../engine/scoring.js";
import { formatOvers, runRate } from "../engine/scoring.js";
import { squad } from "../engine/teams.js";
import { hasAudience } from "../live/audience.js";
import { mentions, numbersAreFrom, numbersIn } from "./grounding.js";

export interface Summary {
  type: "summary";
  matchId: string;
  loop: number;
  innings: number;
  headline: string;
  highlights: string[];
  /** False when the AI could not be used and the summary was put together by rules. */
  byAi: boolean;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const overs = (balls: number) => formatOvers(balls).replace(/\.0$/, "");

/** The facts of an innings, about the team and about each player worth naming. */
export function inningsFacts(innings: Innings, result: string | null) {
  const batters = [...innings.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const bowlers = [...innings.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  const sum = (key: "fours" | "sixes") => innings.batters.reduce((n, b) => n + b[key], 0);
  const team = [
    `${innings.battingTeam} ${innings.runs}/${innings.wickets} in ${overs(innings.legalBalls)} overs`,
    `run rate ${runRate(innings.runs, innings.legalBalls)}`,
    `${plural(sum("fours"), "four")} and ${plural(sum("sixes"), "six").replace("sixs", "sixes")}`,
    result ?? `${innings.bowlingTeam} need ${innings.runs + 1} to win`,
  ];
  const players = new Map<string, string>();
  for (const b of batters.slice(0, 3)) {
    const sixes = `${b.sixes} ${b.sixes === 1 ? "six" : "sixes"}`;
    players.set(b.name, `${b.name} ${b.runs} off ${plural(b.balls, "ball")}, ${plural(b.fours, "four")}, ${sixes}`);
  }
  for (const b of bowlers.slice(0, 3)) {
    players.set(b.name, `${b.name} ${plural(b.wickets, "wicket")} for ${b.runs} in ${overs(b.balls)} overs`);
  }
  return { team, players, topBatter: batters[0]!, topBowler: bowlers[0]! };
}
type Facts = ReturnType<typeof inningsFacts>;

/** Used when the AI is not available. Also true to the data, only less lively. */
function plainSummary(facts: Facts) {
  const { topBatter, topBowler, team } = facts;
  const bowling = topBowler.wickets > 0
    ? `${topBowler.name} took ${plural(topBowler.wickets, "wicket")} for ${topBowler.runs}.`
    : "No bowler took a wicket.";
  return {
    headline: team[3]!,
    highlights: [
      `${topBatter.name} made ${topBatter.runs} off ${plural(topBatter.balls, "ball")}.`,
      bowling,
      `${team[0]}, with ${team[2]}.`,
    ],
  };
}

const INSTRUCTIONS = `You summarise one innings of a cricket match for fans. The user sends the facts as data.

Write a headline (at most 10 words) and exactly 3 highlights (one sentence each, at most 20 words).
Use ONLY these facts. Give each player only the numbers from that player's own line. Write numbers as digits.
Do not work out new numbers, and do not describe shots, fielders, the crowd, the pitch or anything else that is not in the facts.

Answer with only this JSON: {"headline": "...", "highlights": ["...", "...", "..."]}`;

const answerSchema = z.object({
  headline: z.string().trim().min(5).max(120),
  highlights: z.array(z.string().trim().min(10).max(200)).length(3),
});

/** A sentence may use team numbers, plus the numbers of the players it names. */
export function sentenceIsGrounded(text: string, facts: Facts, allPlayers: string[]): boolean {
  const named = allPlayers.filter((player) => mentions(text, player));
  if (named.some((player) => !facts.players.has(player))) return false;
  const allowed = numbersIn(
    [...facts.team, ...named.map((player) => facts.players.get(player)!)].join(" "),
  );
  return numbersAreFrom(text, allowed);
}

async function aiSummary(facts: Facts, allPlayers: string[]) {
  const answer = await askAi({
    system: INSTRUCTIONS,
    user: [...facts.team, ...facts.players.values()].join("\n"),
    maxTokens: 800,
    timeoutMs: 20_000,
    json: true,
    background: true,
  });
  const parsed = answerSchema.safeParse(answer);
  if (!parsed.success) return null;
  const sentences = [parsed.data.headline, ...parsed.data.highlights];
  return sentences.every((s) => sentenceIsGrounded(s, facts, allPlayers)) ? parsed.data : null;
}

/** Writes and stores the summary of an innings, once. Returns null if there is one already. */
export async function summarise(
  matchId: string,
  loop: number,
  match: MatchState,
  inningsNumber: number,
): Promise<Summary | null> {
  const innings = match.innings[inningsNumber - 1];
  if (!innings?.complete) return null;
  // Read everything now: the match moves on while the AI is writing.
  const facts = inningsFacts(innings, inningsNumber === 2 ? match.result : null);
  const existing = await pool.query(
    "SELECT 1 FROM innings_summaries WHERE match_id = $1 AND loop_no = $2 AND innings = $3",
    [matchId, loop, inningsNumber],
  );
  if (existing.rowCount) return null;

  const allPlayers = [...squad(match.teamA), ...squad(match.teamB)];
  const written = hasAudience(matchId) ? await aiSummary(facts, allPlayers) : null;
  const { headline, highlights } = written ?? plainSummary(facts);
  const { rowCount } = await pool.query(
    `INSERT INTO innings_summaries (match_id, loop_no, innings, headline, highlights, by_ai)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
    [matchId, loop, inningsNumber, headline, JSON.stringify(highlights), written !== null],
  );
  if (!rowCount) return null;
  return {
    type: "summary", matchId, loop, innings: inningsNumber, headline, highlights,
    byAi: written !== null,
  };
}

/** The latest summaries, newest first. */
export async function latestSummaries(matchId: string): Promise<Summary[]> {
  const { rows } = await pool.query<Summary>(
    `SELECT 'summary' AS type, match_id AS "matchId", loop_no AS loop, innings, headline,
            highlights, by_ai AS "byAi"
     FROM innings_summaries WHERE match_id = $1 ORDER BY loop_no DESC, innings DESC LIMIT 4`,
    [matchId],
  );
  return rows;
}