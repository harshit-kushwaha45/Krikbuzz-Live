import { useEffect, useState } from "react";

/** A short break is normal on a phone, so wait before saying anything. */
const PATIENCE_MS = 3000;

function timeOf(at: string): string {
  const then = new Date(at);
  const time = then.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return then.toDateString() === new Date().toDateString()
    ? time
    : `${time} on ${then.toLocaleDateString([], { day: "numeric", month: "long" })}`;
}

/** Says how old the score is while there is no connection. */
export function OfflineNote({ connected, lastBallAt }: {
  connected: boolean;
  lastBallAt: string | undefined;
}) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    setWaited(false);
    if (connected) return;
    const timer = window.setTimeout(() => setWaited(true), navigator.onLine ? PATIENCE_MS : 0);
    return () => window.clearTimeout(timer);
  }, [connected]);

  if (connected || !waited || !lastBallAt) return null;
  return (
    <p className="offline-note" role="status">
      <strong>{navigator.onLine ? "Can't reach the match right now." : "You're offline."}</strong>{" "}
      This is how it stood at {timeOf(lastBallAt)}.
    </p>
  );
}