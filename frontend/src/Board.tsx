import { useEffect, useRef, useState } from "react";
import { milestone } from "../../server/src/engine/insights.js";
import { Badge } from "./Badge.js";
import { kindOf } from "./ballText.js";
import type { LiveBall, Snapshot } from "./liveMatch.js";
import { useTheme } from "./theme.js";
import { Worm } from "./Worm.js";

const bigWords: Partial<Record<string, string>> = { wicket: "Out", four: "Four", six: "Six" };

interface Big {
  seq: number;
  kind: string;
  word: string;
  name?: string;
}

/** A fifty or hundred beats the boundary that completed it. */
function bigMoment(balls: LiveBall[]): Big | null {
  const ball = balls.at(-1)!;
  const reached = milestone(balls);
  if (reached) {
    return { seq: ball.seq, kind: "milestone", word: String(reached.runs), name: reached.player };
  }
  const kind = kindOf(ball);
  const word = bigWords[kind];
  return word ? { seq: ball.seq, kind, word } : null;
}

/** Fills the score area for a moment after a boundary, a wicket, a fifty or a hundred. */
function Moment({ balls }: { balls: LiveBall[] }) {
  const [shown, setShown] = useState<Big | null>(null);
  const previousSeq = useRef<number | null>(null);
  const seq = balls.at(-1)?.seq;

  useEffect(() => {
    if (seq === undefined) return;
    // Balls arriving one by one are live. A jump means a replay, which stays quiet.
    const isLive = previousSeq.current !== null && seq === previousSeq.current + 1;
    if (seq === previousSeq.current) return; // Only the commentary changed.
    previousSeq.current = seq;
    setShown(isLive ? bigMoment(balls) : null);
  }, [seq, balls]);

  if (!shown) return null;
  return (
    <p className="moment" key={shown.seq} data-kind={shown.kind} aria-hidden="true">
      <span>{shown.word}</span>
      {shown.name && <strong>{shown.name}</strong>}
    </p>
  );
}

function ThemeButton() {
  const [theme, choose] = useTheme();
  const other = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      className="theme"
      aria-label={`Switch to ${other} mode`}
      onClick={() => choose(other)}
    >
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M10 2.5a7.5 7.5 0 0 1 0 15z" fill="currentColor" />
      </svg>
    </button>
  );
}

function headline({ innings, result }: Snapshot): string | null {
  if (result) return result;
  const now = innings.at(-1);
  if (!now || now.runsNeeded === null) return null;
  return `Need ${now.runsNeeded} from ${now.ballsLeft} ${now.ballsLeft === 1 ? "ball" : "balls"}`;
}

export function Board({ snapshot, connection, compact }: {
  snapshot: Snapshot;
  connection: string;
  /** On a phone, the other views show a small score at the top. */
  compact: boolean;
}) {
  const innings = snapshot.innings.at(-1);
  if (!innings || !snapshot.match) return null;
  const first = innings.number === 2 ? snapshot.innings[0] : undefined;
  const text = headline(snapshot);

  return (
    <section className="field" data-compact={compact} aria-label="Score">
      <header>
        <a href="/">Krikbuzz Live</a>
        <p role="status" className="connection" data-state={connection}>{connection}</p>
        <ThemeButton />
      </header>
      <p className="tagline">The game, in real time.</p>
      <div className="now">
        <div className="sides">
          <Badge team={innings.battingTeam} away={innings.number === 2} />
          <h1>{innings.battingTeam}</h1>
          <p className="other-side">
            <span className="sr-only">
              {innings.bowlingTeam} {first ? `made ${first.runs} for ${first.wickets}` : "bowling"}
            </span>
            {first && <span aria-hidden="true">{first.runs}/{first.wickets}</span>}
            <Badge team={innings.bowlingTeam} away={innings.number === 1} quiet />
          </p>
        </div>
        <p className="score">
          <span className="sr-only">
            {innings.runs} for {innings.wickets}, {innings.overs} overs
          </span>
          <span aria-hidden="true" className="runs" key={innings.runs}>{innings.runs}</span>
          <span aria-hidden="true" className="wickets">/{innings.wickets}</span>
        </p>
        <p className="overs">
          <span>{innings.overs}<span className="overs-word"> overs</span></span>
          <span className="rate">{innings.runRate.toFixed(2)} an over</span>
          {innings.requiredRate !== null && !snapshot.result && (
            <span className="rate">{innings.requiredRate.toFixed(2)} needed</span>
          )}
        </p>
        {text && <p className="headline">{text}</p>}
      </div>
      <Worm balls={snapshot.balls} innings={snapshot.innings} overs={snapshot.match.overs} />
      <Moment balls={snapshot.balls} />
    </section>
  );
}