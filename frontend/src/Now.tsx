import { partnership } from "../../server/src/engine/insights.js";
import { isLegal } from "../../server/src/engine/scoring.js";
import { AlertsCard } from "./AlertsCard.js";
import { describe, groupByOver } from "./ballText.js";
import type { Snapshot } from "./liveMatch.js";
import { Marks } from "./Marks.js";
import { SummaryCard } from "./SummaryCard.js";
import type { Predictions } from "./usePredictions.js";
import { openOverId } from "./usePredictions.js";

const runsText = (n: number) => `${n} ${n === 1 ? "run" : "runs"}`;
const ballsText = (n: number) => `${n} ${n === 1 ? "ball" : "balls"}`;

/** The live view: the last ball, this over, who is batting, and a way into the game. */
export function Now({ matchId, snapshot, predictions }: {
  matchId: string;
  snapshot: Snapshot;
  predictions: Predictions;
}) {
  const innings = snapshot.innings.at(-1);
  const ball = snapshot.balls.at(-1);
  const over = groupByOver(snapshot.balls).at(-1);
  if (!innings || !ball || !over) {
    return <p className="quiet">The first ball is on its way.</p>;
  }
  const batters = [innings.striker, innings.nonStriker].flatMap(
    (name) => innings.batters.find((b) => b.name === name) ?? [],
  );
  const pair = partnership(snapshot.balls, innings.number);
  const bowler = innings.bowlers.find((b) => b.name === ball.bowler);
  const summary = snapshot.summaries[0];
  // Keep the same order, so names don't swap places when the strike changes.
  batters.sort((a, b) => innings.batters.indexOf(a) - innings.batters.indexOf(b));

  return (
    <div className="now-view">
      <section className="card" aria-label="Last ball">
        <p className="last-ball">{describe(ball)}</p>
        <p className="quiet">{ball.commentary ?? `${ball.bowler} to ${ball.striker}`}</p>
        <div className="row-heading">
          <h2>Over {over.over + 1}</h2>
          <p className="quiet">{runsText(over.runs)}</p>
        </div>
        <Marks balls={over.balls} slots={6 - over.balls.filter(isLegal).length} />
      </section>

      {batters.length > 0 && (
        <section className="card">
          <h2 className="sr-only">Batting</h2>
          <ul className="batters">
            {batters.map((b) => (
              <li key={b.name} data-strike={b.name === innings.striker}>
                <span className="name">
                  {b.name}
                  {b.name === innings.striker && <span className="sr-only"> on strike</span>}
                </span>
                <span className="figure">{b.runs}</span>
                <span className="quiet">{ballsText(b.balls)}</span>
              </li>
            ))}
          </ul>
          <dl className="facts">
            <div>
              <dt>Partnership</dt>
              <dd>{pair.runs} <span className="quiet">from {ballsText(pair.balls)}</span></dd>
            </div>
            {bowler && (
              <div>
                <dt>{bowler.name}</dt>
                <dd>{bowler.wickets}/{bowler.runs} <span className="quiet">in {bowler.overs}</span></dd>
              </div>
            )}
          </dl>
        </section>
      )}
      {snapshot.open && snapshot.match?.status !== "completed" && (
        <a className="card teaser" href="#predict">
          <span>Over {snapshot.open.over + 1}: how many runs?</span>
          <strong>{predictions.find(openOverId(snapshot)) ? "You're in" : "Predict"}</strong>
        </a>
      )}
      <a className="card teaser" href="#ask">
        <span>Have a question about the match?</span>
        <strong className="secondary">Ask</strong>
      </a>
      {snapshot.match?.status === "live" && <AlertsCard matchId={matchId} loop={snapshot.loop} />}
      {summary && (
        <SummaryCard
          summary={summary}
          title={summary.loop === snapshot.loop ? "Innings summary" : "The last match"}
        />
      )}
      {!summary && snapshot.previousResult && (
        <p className="quiet">Previous match: {snapshot.previousResult}</p>
      )}
    </div>
  );
}