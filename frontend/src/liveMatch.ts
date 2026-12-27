import type { OpenOver } from "../../server/src/engine/predictions.js";
import { finishedOver, openOver } from "../../server/src/engine/predictions.js";
import type { Ball, MatchState } from "../../server/src/engine/scoring.js";
import { applyDelivery, createMatch } from "../../server/src/engine/scoring.js";
import type { InningsView } from "../../server/src/engine/view.js";
import { inningsView } from "../../server/src/engine/view.js";
import { forgetMatch, readMatch, saveMatch } from "./savedMatch.js";
import type { ChatMessage } from "./useChat.js";

export interface LiveBall extends Ball {
  type: "ball";
  seq: number;
  loop: number;
  commentary: string | null;
  /** When the ball was stored, in UTC. */
  at: string;
}

export interface Summary {
  type: "summary";
  loop: number;
  innings: number;
  headline: string;
  highlights: string[];
  byAi: boolean;
}

/** Commentary that was not ready when its balls were sent. */
interface LateCommentary {
  type: "commentary";
  lines: { seq: number; text: string }[];
}

export interface MatchInfo {
  title: string;
  teamA: string;
  teamB: string;
  overs: number;
  status: "scheduled" | "live" | "completed";
  loop: number;
  loopStartSeq: number;
  lastSeq: number;
}

export interface FinishedOver {
  loop: number;
  innings: number;
  over: number;
  runs: number;
}

export interface Snapshot {
  phase: "loading" | "ready" | "not-found" | "unreachable";
  connected: boolean;
  match: MatchInfo | null;
  innings: InningsView[];
  /** Balls of the match being played now, oldest first. */
  balls: LiveBall[];
  result: string | null;
  /** The result of the match before this one, once the demo has started again. */
  previousResult: string | null;
  /** Which run of the looping match this is. Predictions belong to one run. */
  loop: number;
  /** The first over that has not started, which fans can predict. */
  open: OpenOver | null;
  lastOver: FinishedOver | null;
  /** Finished innings, newest first. */
  summaries: Summary[];
}

/** No news for this long on a live match means the connection is dead. */
const SILENCE_MS = 10_000;
const MAX_RETRY_MS = 8000;
/** How often the match is written to the device while it goes on. */
const SAVE_MS = 5000;

/**
 * Follows one match. Keeps the last sequence number it has scored, so after a lost
 * connection it asks only for the balls it missed.
 */
export class LiveMatch {
  private snapshot: Snapshot = {
    phase: "loading", connected: false, match: null, innings: [], balls: [],
    result: null, previousResult: null, loop: 0, open: null, lastOver: null,
    summaries: [],
  };
  private readonly listeners = new Set<() => void>();
  private readonly chatListeners = new Set<(message: ChatMessage) => void>();
  private state: MatchState | null = null;
  private balls: LiveBall[] = [];
  private loop = 0;
  private lastSeq = 0;
  /** The sequence number before the first ball of this run. */
  private firstSeq = 0;
  /** False while showing a match from the device that the server has not confirmed yet. */
  private confirmed = false;
  private saveTimer: number | undefined;
  private previousResult: string | null = null;
  private lastOver: FinishedOver | null = null;
  private socket: WebSocket | null = null;
  private attempts = 0;
  private retryTimer: number | undefined;
  private silenceTimer: number | undefined;
  private frame: number | undefined;
  private stopped = true;
  /** Goes up with each attempt to connect, so an older attempt can tell it is out of date. */
  private turn = 0;

  constructor(private readonly matchId: string) {}

  readonly getSnapshot = () => this.snapshot;

  /** Starts with the first listener, and stops with the last. */
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.start();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.stop();
    };
  };

  /** Calls the listener for each new chat message. Returns a function that stops it. */
  onChat(listener: (message: ChatMessage) => void): () => void {
    this.chatListeners.add(listener);
    return () => {
      this.chatListeners.delete(listener);
    };
  }

  readonly retryNow = () => {
    if (this.stopped || this.socket) return;
    window.clearTimeout(this.retryTimer);
    void this.connect();
  };

  /** Without this, an open connection takes seconds to notice that the network is gone. */
  private readonly lostNetwork = () => this.retryLater();

  private start(): void {
    this.stopped = false;
    if (!this.state) this.showSaved();
    window.addEventListener("online", this.retryNow);
    window.addEventListener("offline", this.lostNetwork);
    window.addEventListener("pagehide", this.save);
    void this.connect();
  }

  private stop(): void {
    this.stopped = true;
    this.turn += 1;
    window.removeEventListener("online", this.retryNow);
    window.removeEventListener("offline", this.lostNetwork);
    window.removeEventListener("pagehide", this.save);
    this.save();
    window.clearTimeout(this.retryTimer);
    this.disconnect();
  }

  private async connect(): Promise<void> {
    const turn = ++this.turn;
    if (!this.confirmed && !(await this.loadMatch(turn))) return;

    const url = new URL("/ws", window.location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("matchId", this.matchId);
    url.searchParams.set("since", String(this.lastSeq));
    const socket = new WebSocket(url);
    this.socket = socket;
    this.watchForSilence();

    socket.onopen = () => {
      if (socket !== this.socket) return;
      this.attempts = 0;
      this.publish({ connected: true });
      void this.loadSummaries();
    };
    socket.onmessage = (event) => {
      if (socket !== this.socket) return;
      this.watchForSilence();
      const message = JSON.parse(event.data as string) as
        LiveBall | ChatMessage | LateCommentary | Summary;
      if (message.type === "ball") this.onBall(message);
      else if (message.type === "commentary") this.onCommentary(message);
      else if (message.type === "summary") this.addSummaries([message]);
      else if (message.type === "chat") {
        for (const listener of this.chatListeners) listener(message);
      }
    };
    socket.onclose = () => {
      if (socket === this.socket) this.retryLater();
    };
  }

  private async loadMatch(turn: number): Promise<boolean> {
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(this.matchId)}`, {
        signal: AbortSignal.timeout(90_000), // A sleeping server needs about a minute.
      });
      if (turn !== this.turn) return false;
      if (res.status === 404) {
        forgetMatch(this.matchId);
        this.publish({ phase: "not-found" });
        return false;
      }
      if (!res.ok) throw new Error(`Server answered ${res.status}.`);
      const { match } = (await res.json()) as { match: MatchInfo };
      if (turn !== this.turn) return false;
      // Go on from the match on the device if it is still the one being played.
      const goesOn = this.state !== null && this.loop === match.loop &&
        this.firstSeq === match.loopStartSeq && this.lastSeq <= match.lastSeq;
      if (!goesOn) {
        this.state = createMatch(match);
        this.balls = [];
        this.loop = match.loop;
        this.firstSeq = match.loopStartSeq;
        this.lastSeq = match.loopStartSeq;
        this.lastOver = null;
      }
      this.confirmed = true;
      this.publish({ phase: "ready", match });
      return true;
    } catch {
      if (turn === this.turn) {
        if (!this.snapshot.match) this.publish({ phase: "unreachable" });
        this.retryLater();
      }
      return false;
    }
  }

  /** Shows the match kept on this device at once, before the server has answered. */
  private showSaved(): void {
    const saved = readMatch(this.matchId);
    const first = saved?.balls[0];
    if (!saved || !first) return;
    try {
      const state = createMatch(saved.match);
      for (const ball of saved.balls) applyDelivery(state, ball);
      const finished = finishedOver(state);
      this.state = state;
      this.balls = saved.balls;
      this.loop = first.loop;
      this.firstSeq = first.seq - 1;
      this.lastSeq = saved.balls.at(-1)!.seq;
      this.previousResult = saved.previousResult;
      this.lastOver = finished && { loop: first.loop, ...finished };
      this.publish({ phase: "ready", match: saved.match, summaries: saved.summaries });
    } catch {
      forgetMatch(this.matchId); // A copy that cannot be read is of no use.
    }
  }

  private readonly save = () => {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const { match, summaries } = this.snapshot;
    if (!this.confirmed || !match || this.balls.length === 0) return;
    const { balls, previousResult } = this;
    saveMatch(this.matchId, { match, balls, summaries, previousResult });
  };

  private onBall(ball: LiveBall): void {
    if (!this.state || ball.seq <= this.lastSeq) return;
    if (ball.seq !== this.lastSeq + 1) {
      // Away for so long that the server no longer has the next ball. Start fresh.
      this.state = null;
      this.confirmed = false;
      this.disconnect();
      void this.connect();
      return;
    }
    if (ball.loop !== this.loop) {
      this.previousResult = this.state.result;
      this.state = createMatch(this.state);
      this.balls = [];
      this.loop = ball.loop;
      this.firstSeq = ball.seq - 1;
    }
    applyDelivery(this.state, ball);
    const finished = finishedOver(this.state);
    if (finished) this.lastOver = { loop: this.loop, ...finished };
    this.balls.push(ball);
    this.lastSeq = ball.seq;
    this.publishSoon();
  }

  /** A replay brings hundreds of balls at once, so draw at most once per frame. */
  private publishSoon(): void {
    this.frame ??= requestAnimationFrame(() => {
      this.frame = undefined;
      this.publish({});
      this.saveTimer ??= window.setTimeout(this.save, SAVE_MS);
    });
  }

  private onCommentary({ lines }: LateCommentary): void {
    const texts = new Map(lines.map((line) => [line.seq, line.text]));
    this.balls = this.balls.map((ball) => {
      const commentary = texts.get(ball.seq);
      return commentary ? { ...ball, commentary } : ball;
    });
    this.publishSoon();
  }

  /** Asked again on each connection, because summaries are not part of the replay. */
  private async loadSummaries(): Promise<void> {
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(this.matchId)}/summaries`);
      if (res.ok) this.addSummaries(((await res.json()) as { summaries: Summary[] }).summaries);
    } catch {
      // The match works without them.
    }
  }

  private addSummaries(added: Summary[]): void {
    const order = (s: Summary) => s.loop * 2 + s.innings;
    const all = new Map([...this.snapshot.summaries, ...added].map((s) => [order(s), s]));
    const summaries = [...all.values()].sort((a, b) => order(b) - order(a)).slice(0, 4);
    this.publish({ summaries });
  }

  private publish(change: Partial<Snapshot>): void {
    const { state } = this;
    this.snapshot = {
      ...this.snapshot,
      ...(state && {
        innings: state.innings.map((innings) => inningsView(innings, state.overs)),
        balls: [...this.balls],
        result: state.result,
        previousResult: this.previousResult,
        loop: this.loop,
        open: openOver(state),
        lastOver: this.lastOver,
      }),
      ...change,
    };
    for (const listener of this.listeners) listener();
  }

  private watchForSilence(): void {
    window.clearTimeout(this.silenceTimer);
    if (this.snapshot.match?.status !== "live" || this.state?.result) return;
    this.silenceTimer = window.setTimeout(() => this.retryLater(), SILENCE_MS);
  }

  private disconnect(): void {
    window.clearTimeout(this.silenceTimer);
    const { socket } = this;
    this.socket = null;
    socket?.close();
  }

  private retryLater(): void {
    this.disconnect();
    if (this.stopped) return;
    if (this.snapshot.connected) this.publish({ connected: false });
    // The random part stops every phone from reconnecting at the same moment.
    const wait = Math.min(MAX_RETRY_MS, 500 * 2 ** this.attempts) * (0.5 + Math.random() / 2);
    this.attempts += 1;
    window.clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => void this.connect(), wait);
  }
}