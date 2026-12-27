import { describe, groupByOver, labelOf } from "./ballText.js";
import type { LiveBall } from "./liveMatch.js";
import { Marks } from "./Marks.js";

/** Every over as one line. Open an over to read its balls. */
export function Feed({ balls, teams }: { balls: LiveBall[]; teams: string[] }) {
  const overs = groupByOver(balls).reverse();
  if (overs.length === 0) return <p className="quiet">The first ball is on its way.</p>;

  return [2, 1].map((innings) => {
    const list = overs.filter((over) => over.innings === innings);
    if (list.length === 0) return null;
    return (
      <section key={innings} className="feed">
        <h2>{teams[innings - 1]}</h2>
        {list.map((over) => (
          <details key={over.key} open={over === overs[0] || undefined}>
            <summary>
              <span className="over-number">
                <span className="sr-only">Over </span>{over.over + 1}
              </span>
              <Marks balls={over.balls} />
              <span className="over-runs">
                {over.runs}<span className="sr-only"> runs</span>
              </span>
            </summary>
            <ol className="balls">
              {[...over.balls].reverse().map((ball) => (
                <li key={ball.seq}>
                  <span className="quiet">{labelOf(ball)}</span>
                  <p>
                    {describe(ball)}
                    <span className="quiet">
                      {ball.commentary ?? `${ball.bowler} to ${ball.striker}`}
                    </span>
                  </p>
                </li>
              ))}
            </ol>
          </details>
        ))}
      </section>
    );
  });
}