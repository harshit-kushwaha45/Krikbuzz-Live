import { z } from "zod";
import { aiIsConfigured, askAi } from "../ai/client.js";
import { squad } from "../engine/teams.js";
import { hasAudience } from "../live/audience.js";
import type { BallMessage } from "../matches/store.js";
import { addCommentary } from "../matches/store.js";
import type { Fact } from "./facts.js";
import { planFacts } from "./facts.js";
import { lineIsGrounded } from "./grounding.js";

/** Balls in one AI request. Big batches make the free requests last. */
const BATCH = 60;
/** Ask for more when fewer than this many balls ahead have a line. */
const AHEAD = 40;
const AI_TIMEOUT_MS = 45_000;
const REST_AFTER_FAILURE_MS = 60_000;

export const INSTRUCTIONS = `You write live cricket commentary. The user sends numbered balls as data, one per line.

Write one short, lively sentence (5 to 18 words) for every ball.

Use ONLY what the line says. The data does not tell you the shot, where the ball went, the type of delivery, fielders, the crowd, the pitch or the weather, so never mention any of these.
Name only players from that ball's line. Use only numbers from that ball's line.
Say "six", "four" or "wicket" only when the line says SIX, FOUR or WICKET. For a WICKET, make clear that the batter is out and how.
Vary the wording from ball to ball. No emoji and no hashtags.

Answer with only this JSON, with the ball numbers as keys: {"lines": {"0": "sentence", "1": "sentence"}}`;

const answerSchema = z.object({ lines: z.record(z.string(), z.string()) });

export interface LateLine {
  seq: number;
  text: string;
}

/**
 * Writes the commentary for one match. The runner never waits for it: a ball takes its line
 * if that is ready, and gets it a little later if not.
 */
export class CommentaryWriter {
  private facts: Fact[] = [];
  private players: string[] = [];
  /** undefined: not written yet. null: tried twice, and neither line was good enough. */
  private lines: (string | null | undefined)[] = [];
  /** Balls whose first line was refused. They get one more try, in the next batch. */
  private refused = new Set<number>();
  /** Balls that were stored without a line. */
  private waiting = new Set<number>();
  private startSeq = 0;
  private current = -1;
  private busy = false;
  private restUntil = 0;

  constructor(
    private readonly matchId: string,
    private readonly onLateLines: (lines: LateLine[]) => void,
  ) {}

  /** Starts a match. `startSeq` is the sequence number before its first ball. */
  plan(
    setup: { overs: number; teamA: string; teamB: string },
    startSeq: number,
    bowled: BallMessage[],
    seed: number,
  ): void {
    this.startSeq = startSeq;
    this.current = bowled.length - 1;
    this.refused = new Set();
    this.lines = bowled.map((ball) => ball.commentary ?? undefined);
    this.waiting = new Set(bowled.flatMap((ball, i) => (ball.commentary ? [] : [i])));
    this.facts = aiIsConfigured() ? planFacts(setup, bowled, seed) : [];
    this.players = [...squad(setup.teamA), ...squad(setup.teamB)];
  }

  /** The line for a ball of this match, counted from 0, or null. */
  lineFor(index: number): string | null {
    return this.lines[index] ?? null;
  }

  /** Call after a ball is stored. */
  ballStored(index: number, hadLine: boolean): void {
    this.current = index;
    if (!hadLine) this.waiting.add(index);
    void this.work().catch((err) => {
      this.busy = false;
      console.error(`Match ${this.matchId}: commentary failed.`, err);
    });
  }

  private async work(): Promise<void> {
    if (this.busy || !aiIsConfigured()) return;
    this.busy = true;
    await this.sendLateLines(); // A line may have arrived while its ball was being stored.
    while (hasAudience(this.matchId) && Date.now() >= this.restUntil) {
      const batch = this.nextBatch();
      if (batch.length === 0) break;
      await this.write(batch);
      await this.sendLateLines();
    }
    this.busy = false;
  }

  private nextBatch(): number[] {
    const open = this.facts.flatMap((_, i) => (this.lines[i] === undefined ? [i] : []));
    const firstNew = open.find((i) => !this.refused.has(i));
    // Second tries travel with new balls, so they cost no extra request until the last batch.
    if (firstNew !== undefined && firstNew > this.current + AHEAD) return [];
    return open.slice(0, BATCH);
  }

  private async write(batch: number[]): Promise<void> {
    const { facts, lines, players, refused } = this; // A new match replaces these while we wait.
    const answer = await askAi({
      system: INSTRUCTIONS,
      user: batch.map((i) => `${i}: ${facts[i]!.text}`).join("\n"),
      maxTokens: 6000,
      timeoutMs: AI_TIMEOUT_MS,
      json: true,
      background: true,
    });
    const parsed = answerSchema.safeParse(answer);
    if (!parsed.success) {
      this.restUntil = Date.now() + REST_AFTER_FAILURE_MS;
      return;
    }
    for (const i of batch) {
      const line = parsed.data.lines[String(i)]?.trim();
      if (line && lineIsGrounded(line, facts[i]!, players)) lines[i] = line;
      else if (refused.has(i)) lines[i] = null;
      else refused.add(i);
    }
  }

  private async sendLateLines(): Promise<void> {
    const late: LateLine[] = [];
    for (const index of this.waiting) {
      const text = this.lines[index];
      if (text) late.push({ seq: this.startSeq + index + 1, text });
      if (text !== undefined) this.waiting.delete(index);
    }
    if (late.length === 0) return;
    await addCommentary(this.matchId, late);
    this.onLateLines(late);
  }
}