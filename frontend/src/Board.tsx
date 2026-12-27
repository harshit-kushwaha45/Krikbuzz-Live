import { useEffect, useRef, useState } from "react";
import { kindOf } from "./ballText.js";
import type { LiveBall, Snapshot } from "./liveMatch.js";
import { useTheme } from "./theme.js";

const bigWords: Partial<Record<string, string>> = { wicket: "Out", four: "Four", six: "Six" };

/** Fills the score area for a second after a boundary or a wicket. */
function Moment({ ball }: { ball: LiveBall | undefined }) {
  const [shown, setShown] = useState<LiveBall | null>(null);
  const previousSeq = useRef<number | null>(null);

  useEffect(() => {
    if (!ball) return;
    // Balls arriving one by one are live. A jump means a replay, which stays quiet.
    const isLive = previousSeq.current !== null && ball.seq === previousSeq.current + 1;
    previousSeq.current = ball.seq;
    setShown(isLive && bigWords[kindOf(ball)] ? ball : null);
  }, [ball]);

  if (!shown) return null;
  return (
    <p className="moment" key={shown.seq} data-kind={kindOf(shown)} aria-hidden="true">
      <span>{bigWords[kindOf(shown)]}</span>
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
  if (!innings) return null;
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
        <h1>{innings.battingTeam}</h1>
        <p className="score">
          <span className="sr-only">
            {innings.runs} for {innings.wickets}, {innings.overs} overs
          </span>
          <span aria-hidden="true" className="runs">{innings.runs}</span>
          <span aria-hidden="true" className="wickets">/{innings.wickets}</span>
        </p>
        <p className="overs">
          <span>{innings.overs}<span className="overs-word"> overs</span></span>
          <span className="rate">{innings.runRate.toFixed(2)} an over</span>
        </p>
        {text && <p className="headline">{text}</p>}
      </div>
      <Moment ball={snapshot.balls.at(-1)} />
    </section>
  );
}