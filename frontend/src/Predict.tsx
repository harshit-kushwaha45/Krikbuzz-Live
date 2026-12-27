import { useEffect, useState } from "react";
import type { Bucket } from "../../server/src/engine/predictions.js";
import { BUCKETS, bucketFor } from "../../server/src/engine/predictions.js";
import { groupByOver } from "./ballText.js";
import { Leaderboard } from "./Leaderboard.js";
import type { Snapshot } from "./liveMatch.js";
import { SignIn } from "./SignIn.js";
import { logOut, useUser } from "./session.js";
import type { Predictions } from "./usePredictions.js";
import { lastOverKey, openOverId, sameOver } from "./usePredictions.js";

/** "0-5" with a proper dash, for reading. */
const bucketText = (bucket: Bucket) => bucket.replace("-", "\u2013");
const runsText = (n: number) => `${n} ${n === 1 ? "run" : "runs"}`;

function lockText(ballsToLock: number): string {
  if (ballsToLock === 0) return "Locks with the next ball";
  return `Locks in ${ballsToLock} ${ballsToLock === 1 ? "ball" : "balls"}`;
}

/** How often each bucket has come up, from the finished overs of this innings or match. */
function bucketCounts(snapshot: Snapshot) {
  const overs = groupByOver(snapshot.balls);
  const last = overs.at(-1);
  const finished = overs.filter(
    (o) => o !== last ||
      (snapshot.lastOver?.innings === o.innings && snapshot.lastOver.over === o.over),
  );
  const innings = finished.filter((o) => o.innings === snapshot.open?.innings);
  const used = innings.length > 0 ? innings : finished;
  return {
    total: used.length,
    of: (bucket: Bucket) => used.filter((o) => bucketFor(o.runs) === bucket).length,
  };
}

function NextOver({ snapshot, predictions }: { snapshot: Snapshot; predictions: Predictions }) {
  const user = useUser();
  const [chosen, setChosen] = useState<Bucket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const { open, match } = snapshot;
  const id = openOverId(snapshot);
  const key = id && `${id.loop}-${id.innings}-${id.over}`;

  // A new over starts with a clean choice.
  useEffect(() => {
    setChosen(null);
    setError(null);
  }, [key]);

  if (!open || !id || !match) return null;
  if (open.nextMatch && match.status === "completed") {
    return <section className="card"><p>This match is over. Predictions are closed.</p></section>;
  }

  const placed = predictions.find(id);
  const counts = bucketCounts(snapshot);
  const team = open.innings === 1 ? match.teamA : match.teamB;

  async function lockIn() {
    if (!chosen || !id) return;
    if (!user) return setSigningIn(true);
    setBusy(true);
    setError(null);
    try {
      await predictions.place(id, chosen);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card next-over">
      <p className="lock" data-close={open.ballsToLock <= 1}>
        <span className="lock-pips" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => <i key={i} data-left={i < open.ballsToLock} />)}
        </span>
        {placed ? "Your prediction is in" : lockText(open.ballsToLock)}
      </p>
      <h2>How many runs in over {open.over + 1}?</h2>
      <p className="quiet">{open.nextMatch ? "Next match, " : ""}{team} batting</p>

      <div className="buckets" role="group" aria-label={`Runs in over ${open.over + 1}`}>
        {BUCKETS.map((bucket) => {
          const picked = (placed?.bucket ?? chosen) === bucket;
          const count = counts.of(bucket);
          return (
            <button
              key={bucket}
              type="button"
              aria-pressed={picked}
              disabled={placed !== null || busy}
              onClick={() => setChosen(bucket)}
            >
              <span className="bucket-range">{bucketText(bucket)}</span>
              <span className="bucket-bar" aria-hidden="true">
                <i style={{ width: `${counts.total ? (count / counts.total) * 100 : 0}%` }} />
              </span>
              <span className="bucket-count">
                {counts.total ? `${count} of ${counts.total} overs` : "No overs yet"}
              </span>
            </button>
          );
        })}
      </div>

      {!placed && (
        <button type="button" className="primary" disabled={!chosen || busy} onClick={lockIn}>
          {!chosen ? "Choose a range" : busy ? "Sending" : `Lock in ${bucketText(chosen)} runs`}
        </button>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="quiet">10 points for the right range, 3 for the one next to it.</p>
      {signingIn && <SignIn onClose={() => setSigningIn(false)} />}
    </section>
  );
}

/** The over being bowled, or the last finished one, with the fan's own prediction. */
function OverResult({ snapshot, predictions }: { snapshot: Snapshot; predictions: Predictions }) {
  const { lastOver, loop } = snapshot;
  const over = groupByOver(snapshot.balls).at(-1);
  if (!over) return null;
  const id = { loop, innings: over.innings, over: over.over };
  const finished = lastOver !== null && sameOver(lastOver, id);
  const current = predictions.find(id);
  const last = finished ? null : predictions.find(lastOver);
  if (!current && !last) return null;

  return (
    <section className="card results" aria-label="Your predictions">
      {current && !finished && (
        <p>
          <span>Over {over.over + 1} so far: <strong>{runsText(over.runs)}</strong></span>
          <span className="quiet">You said {bucketText(current.bucket)}</span>
        </p>
      )}
      {[finished ? current : null, last].map((p) => p && lastOver && (
        <p key={`${p.innings}-${p.over}`}>
          <span>Over {p.over + 1}: <strong>{runsText(lastOver.runs)}</strong></span>
          <span className="quiet">You said {bucketText(p.bucket)}</span>
          {p.points !== null && (
            <span className="points" data-points={p.points}>
              {p.points === 0 ? "No points" : `+${p.points}`}
            </span>
          )}
        </p>
      ))}
    </section>
  );
}

export function Predict({ matchId, snapshot, predictions }: {
  matchId: string;
  snapshot: Snapshot;
  predictions: Predictions;
}) {
  const user = useUser();
  return (
    <div className="predict">
      <NextOver snapshot={snapshot} predictions={predictions} />
      <OverResult snapshot={snapshot} predictions={predictions} />
      <Leaderboard matchId={matchId} overKey={lastOverKey(snapshot)} />
      {user && (
        <p className="account quiet">
          Playing as {user.name}
          <button type="button" className="text-button" onClick={logOut}>Log out</button>
        </p>
      )}
    </div>
  );
}