import { createHmac, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import type { Summary } from "../commentary/summary.js";
import { summarise } from "../commentary/summary.js";
import type { LateLine } from "../commentary/writer.js";
import { CommentaryWriter } from "../commentary/writer.js";
import { config } from "../config.js";
import type { Bucket } from "../engine/predictions.js";
import { BUCKETS, finishedOver, openOver, pointsFor } from "../engine/predictions.js";
import type { MatchState } from "../engine/scoring.js";
import { applyDelivery, createMatch, currentInnings } from "../engine/scoring.js";
import { nextDelivery } from "../engine/simulator.js";
import type { BallMessage } from "./store.js";
import {
  ballsSince, deleteOldLoops, findMatch, heldByAnother, liveMatchIds, loadState, markLive,
  releaseMatch, saveBall,
} from "./store.js";

/** The brief asks for a ball at least every 3 seconds. The gap covers database time. */
const BALL_INTERVAL_MS = 2500;
/** A server that stops without warning loses its matches after this long. */
const LEASE_MS = 6000;
/** How often a waiting server checks whether it can take over. */
const STANDBY_MS = 500;
/** Older loops are deleted, so a full replay stays small. */
const LOOPS_TO_KEEP = 5;

/**
 * Emits "ball" once for each stored ball, including balls bowled by another server.
 * The WebSocket hub listens to this.
 */
export const matchEvents = new EventEmitter<{
  ball: [BallMessage];
  /** Only on the server that bowled the ball, so an alert is sent once. */
  bowled: [ball: BallMessage, matchOver: boolean];
  /** Lines for balls that were sent without one. */
  commentary: [matchId: string, lines: LateLine[]];
  summary: [Summary];
}>();

// Seeds use a secret, so nobody can work out future balls from the public code.
function seedFor(matchId: string, loop: number): number {
  return createHmac("sha256", config.JWT_SECRET)
    .update(`simulator:${matchId}:${loop}`)
    .digest()
    .readUInt32BE(0);
}

/** The points each bucket earns for an over with this many runs. */
const pointsByBucket = (runs: number) =>
  Object.fromEntries(BUCKETS.map((b) => [b, pointsFor(b, runs)])) as Record<Bucket, number>;

/** Bowls one match, ball by ball, until it ends or is stopped. */
export class MatchRunner {
  private readonly runnerId = randomUUID();
  private readonly abort = new AbortController();
  private live: { state: MatchState; lastSeq: number; loop: number; loops: boolean } | null = null;
  private done: Promise<void> | null = null;
  private announcedSeq: number | null = null;
  private readonly writer: CommentaryWriter;

  constructor(
    readonly matchId: string,
    private readonly intervalMs = BALL_INTERVAL_MS,
    private readonly onBall = (ball: BallMessage): void => {
      matchEvents.emit("ball", ball);
    },
  ) {
    this.writer = new CommentaryWriter(matchId, (lines) =>
      matchEvents.emit("commentary", matchId, lines),
    );
  }

  /** The last ball passed on to fans, or 0 if there has been none. */
  get lastAnnounced(): number {
    return this.announcedSeq ?? 0;
  }

  /** Resolves when the match ends or the runner stops. */
  start(): Promise<void> {
    this.done ??= this.run();
    return this.done;
  }

  async stop(): Promise<void> {
    this.abort.abort();
    await this.done;
  }

  private async run(): Promise<void> {
    let nextAt = Date.now();
    while (!this.abort.signal.aborted) {
      let wait = this.intervalMs;
      try {
        const outcome = await this.bowl();
        if (outcome === "finished") break;
        if (outcome === "standby") wait = Math.min(STANDBY_MS, wait);
      } catch (err) {
        console.error(`Match ${this.matchId}: ball failed, retrying.`, err);
        this.live = null; // Reload from the database, which holds the truth.
      }
      // Counting from the planned time keeps slow queries from adding up.
      const now = Date.now();
      nextAt = Math.max(now, nextAt + wait);
      await sleep(nextAt - now, undefined, { signal: this.abort.signal }).catch(() => {});
    }
    await releaseMatch(this.matchId, this.runnerId).catch(() => {});
  }

  private async bowl(): Promise<"bowled" | "standby" | "finished"> {
    if (!this.live) {
      if (await heldByAnother(this.matchId, this.runnerId)) {
        await this.announceMissed();
        return "standby";
      }
      const match = await findMatch(this.matchId);
      if (!match) return "finished";
      const { state, balls, lastSeq } = await loadState(match);
      this.live = { state, lastSeq, loop: match.loopNo, loops: match.loops };
      this.writer.plan(
        match, lastSeq - balls.length, balls, seedFor(this.matchId, match.loopNo),
      );
      this.summariseLater(); // In case the server stopped just after an innings.
      await this.announceMissed();
    }
    const live = this.live;

    if (live.state.result) {
      const { overs, teamA, teamB } = live.state;
      live.state = createMatch({ overs, teamA, teamB });
      live.loop += 1;
      this.writer.plan(live.state, live.lastSeq, [], seedFor(this.matchId, live.loop));
    }
    const index = live.state.ballCount;
    const startsLoop = index === 0;

    const ball = applyDelivery(
      live.state,
      nextDelivery(live.state, seedFor(this.matchId, live.loop)),
    );
    const matchOver = live.state.result !== null;
    const next = openOver(live.state);
    const finished = finishedOver(live.state);
    const saved = await saveBall({
      matchId: this.matchId,
      runnerId: this.runnerId,
      leaseMs: LEASE_MS,
      seq: live.lastSeq + 1,
      loop: live.loop,
      matchOver,
      ball,
      commentary: this.writer.lineFor(index),
      open: {
        loop: next.nextMatch ? live.loop + 1 : live.loop,
        innings: next.innings,
        over: next.over,
      },
      overPoints: finished && pointsByBucket(finished.runs),
    });
    if (!saved) {
      this.live = null; // Another server is ahead of us.
      return "standby";
    }
    live.lastSeq = saved.seq;
    this.announce(saved);
    matchEvents.emit("bowled", saved, matchOver);
    this.writer.ballStored(index, saved.commentary !== null);
    if (currentInnings(live.state).complete) this.summariseLater();

    if (startsLoop) {
      deleteOldLoops(this.matchId, live.loop - LOOPS_TO_KEEP + 1).catch((err) =>
        console.error(`Match ${this.matchId}: cleanup failed.`, err),
      );
    }
    return matchOver && !live.loops ? "finished" : "bowled";
  }

  /** Summarises finished innings in the background. The next ball does not wait for it. */
  private summariseLater(): void {
    const { live } = this;
    if (!live) return;
    for (const { number, complete } of live.state.innings) {
      if (!complete) continue;
      summarise(this.matchId, live.loop, live.state, number)
        .then((summary) => summary && matchEvents.emit("summary", summary))
        .catch((err) => console.error(`Match ${this.matchId}: summary failed.`, err));
    }
  }

  private announce(ball: BallMessage): void {
    if (this.announcedSeq !== null && ball.seq <= this.announcedSeq) return;
    this.announcedSeq = ball.seq;
    this.onBall(ball);
  }

  /**
   * Announces stored balls this server has not announced yet: those bowled by another
   * server, or saved just before the database connection dropped.
   */
  private async announceMissed(): Promise<void> {
    if (this.announcedSeq === null) {
      this.announcedSeq = (await findMatch(this.matchId))?.lastSeq ?? 0;
      return;
    }
    for (const ball of await ballsSince(this.matchId, this.announcedSeq)) this.announce(ball);
  }
}

// ---------- The matches this server is running ----------

const running = new Map<string, MatchRunner>();

/** Returns false if this server is already running the match. */
export async function startMatch(matchId: string): Promise<boolean> {
  if (running.has(matchId)) return false;
  const runner = new MatchRunner(matchId);
  running.set(matchId, runner);
  try {
    await markLive(matchId);
  } catch (err) {
    running.delete(matchId);
    throw err;
  }
  void runner.start().finally(() => running.delete(matchId));
  return true;
}

/** Called once when the server starts. */
export async function resumeLiveMatches(): Promise<void> {
  for (const id of await liveMatchIds()) await startMatch(id);
}

export async function stopAllMatches(): Promise<void> {
  await Promise.all([...running.values()].map((runner) => runner.stop()));
}