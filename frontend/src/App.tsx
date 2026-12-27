import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { milestone } from "../../server/src/engine/insights.js";
import { describe, kindOf, scoreAfter } from "./ballText.js";
import { Ask } from "./Ask.js";
import { Board } from "./Board.js";
import { ChatRoom } from "./ChatRoom.js";
import { Feed } from "./Feed.js";
import type { Snapshot } from "./liveMatch.js";
import { LiveMatch } from "./liveMatch.js";
import { Nav, useView, views } from "./Nav.js";
import { Now } from "./Now.js";
import { OfflineNote } from "./OfflineNote.js";
import { Predict } from "./Predict.js";
import { Scorecard } from "./ScoreCard.js";
import { useChat } from "./useChat.js";
import { usePredictions } from "./usePredictions.js";

const matchId = new URLSearchParams(window.location.search).get("match") ?? "demo";

function connectionText({ connected, match, result }: Snapshot): string {
  if (!connected) return navigator.onLine ? "Reconnecting" : "Offline";
  return match?.status === "completed" || (result && matchId !== "demo") ? "Finished" : "Live";
}

/** Read out by screen readers. Every ball would be too much, so only the big moments. */
function announcement({ balls, result }: Snapshot): string {
  if (result) return result;
  const ball = balls.at(-1);
  if (!ball) return "";
  const reached = milestone(balls);
  if (reached) return `${reached.runs} for ${reached.player}. ${scoreAfter(ball)}.`;
  if (!["wicket", "four", "six"].includes(kindOf(ball))) return "";
  return `${describe(ball)}. ${scoreAfter(ball)}.`;
}

function Match({ live, snapshot }: { live: LiveMatch; snapshot: Snapshot }) {
  const view = useView();
  const predictions = usePredictions(matchId, snapshot);
  const chat = useChat(live, matchId, snapshot.connected);
  const lastMessage = chat.messages.at(-1)?.id ?? 0;
  const [lastRead, setLastRead] = useState(0);
  // Messages from before this visit don't count as new.
  useEffect(() => {
    if (view === "chat" || lastRead === 0) setLastRead(lastMessage);
  }, [view, lastMessage, lastRead]);
  useEffect(() => {
    if (view !== "chat") window.scrollTo(0, 0); // The chat opens at its newest message.
  }, [view]);
  const { match, balls, innings } = snapshot;
  if (!match) return null;
  if (match.status === "scheduled" && balls.length === 0) {
    return (
      <main className="message">
        <h1>{match.title}</h1>
        <p>This match hasn't started. The score will appear here with the first ball.</p>
      </main>
    );
  }
  return (
    <div className="match">
      <Board
        snapshot={snapshot}
        connection={connectionText(snapshot)}
        compact={view !== "live"}
      />
      <main aria-label={views[view]}>
        <OfflineNote connected={snapshot.connected} lastBallAt={balls.at(-1)?.at} />
        {view === "live" && <Now matchId={matchId} snapshot={snapshot} predictions={predictions} />}
        {view === "balls" && <Feed balls={balls} teams={[match.teamA, match.teamB]} />}
        {view === "scorecard" && (
          <Scorecard
            innings={innings}
            balls={balls}
            overs={match.overs}
            summaries={snapshot.summaries.filter((s) => s.loop === snapshot.loop)}
          />
        )}
        {view === "predict" && (
          <Predict matchId={matchId} snapshot={snapshot} predictions={predictions} />
        )}
        {view === "ask" && <Ask matchId={matchId} />}
        {view === "chat" && <ChatRoom chat={chat} balls={balls} />}
      </main>
      <Nav view={view} newMessages={view !== "chat" && lastMessage > lastRead} />
    </div>
  );
}

export function App() {
  const live = useMemo(() => new LiveMatch(matchId), []);
  const snapshot = useSyncExternalStore(live.subscribe, live.getSnapshot);

  return (
    <>
      {snapshot.phase === "loading" && (
        <main className="message" role="status">
          <h1>Getting the score</h1>
          <p>This can take up to a minute if nobody has been watching.</p>
        </main>
      )}
      {snapshot.phase === "unreachable" && (
        <main className="message" role="alert">
          <h1>Can't reach the match</h1>
          <p>Check your internet connection. We'll keep trying.</p>
          <button type="button" onClick={live.retryNow}>Try now</button>
        </main>
      )}
      {snapshot.phase === "not-found" && (
        <main className="message">
          <h1>There's no match here</h1>
          <p>The link may be wrong. <a href="/">Watch the live match</a></p>
        </main>
      )}
      {snapshot.phase === "ready" && <Match live={live} snapshot={snapshot} />}
      <p className="sr-only" aria-live="polite">{announcement(snapshot)}</p>
    </>
  );
}