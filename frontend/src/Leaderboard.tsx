import { useEffect, useState } from "react";
import { api, useUser } from "./session.js";

interface Row {
  rank: number;
  name: string;
  points: number;
  predictions: number;
  correct: number;
  you: boolean;
}

interface Board {
  leaderboard: Row[];
  you: Row | null;
}

const scopes = { match: "This match", all: "All matches" } as const;
type Scope = keyof typeof scopes;

/** `overKey` changes when an over ends, which is when the points change. */
export function Leaderboard({ matchId, overKey }: { matchId: string; overKey: string | null }) {
  const userId = useUser()?.id;
  const [scope, setScope] = useState<Scope>("match");
  const [board, setBoard] = useState<Board | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    // A short random wait, so all fans don't ask at the same moment.
    const timer = window.setTimeout(() => {
      api<Board>(`/matches/${encodeURIComponent(matchId)}/leaderboard?scope=${scope}`)
        .then((next) => {
          if (!current) return;
          setBoard(next);
          setFailed(false);
        })
        .catch(() => current && setFailed(true));
    }, Math.random() * 400);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [matchId, scope, userId, overKey]);

  const rows = board?.leaderboard ?? [];
  const youAreListed = rows.some((row) => row.you);
  return (
    <section className="card leaderboard">
      <div className="row-heading">
        <h2>Leaderboard</h2>
        <div className="scope" role="group" aria-label="Choose which points to count">
          {(Object.keys(scopes) as Scope[]).map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={scope === name}
              onClick={() => setScope(name)}
            >
              {scopes[name]}
            </button>
          ))}
        </div>
      </div>
      {!board && !failed && <p className="quiet" role="status">Getting the leaderboard</p>}
      {failed && <p className="quiet" role="alert">Can't load the leaderboard. We'll try again after this over.</p>}
      {board && rows.length === 0 && !failed && (
        <p className="quiet">No points yet. Predict the next over to take the lead.</p>
      )}
      {rows.length > 0 && (
        <ol>
          {rows.map((row, i) => <Place key={i} row={row} />)}
          {board?.you && !youAreListed && <Place row={board.you} />}
        </ol>
      )}
    </section>
  );
}

function Place({ row }: { row: Row }) {
  return (
    <li data-you={row.you} data-rank={row.rank}>
      <span className="rank"><span className="sr-only">Place </span>{row.rank}</span>
      <span className="who">
        <span className="fan-name">{row.name}</span>
        <span className="quiet">
          {row.you && "You, "}{row.correct} of {row.predictions} exactly right
        </span>
      </span>
      <span className="figure">{row.points}<span className="sr-only"> points</span></span>
    </li>
  );
}