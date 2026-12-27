import { overTotals } from "../../server/src/engine/insights.js";
import { gridValues, useScrub, useSize } from "./chart.js";
import type { LiveBall } from "./liveMatch.js";

const LEFT = 28;
const TOP = 26;
const BOTTOM = 22;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Runs in each over as columns, with a dot above for each wicket. */
export function OverBars({ balls, innings, overs }: {
  balls: LiveBall[];
  innings: number;
  overs: number;
}) {
  const [ref, { width, height }] = useSize();
  const totals = overTotals(balls).filter((over) => over.innings === innings);
  const slot = (width - LEFT) / overs;
  const { active, handlers } = useScrub({
    count: totals.length,
    indexAt: (px) => Math.floor((px - LEFT) / slot),
    label: "Runs in each over",
    textFor: (i) => {
      const over = totals[i];
      return over
        ? `Over ${over.over + 1}, ${over.bowler}: ${plural(over.runs, "run")}, ${plural(over.wickets, "wicket")}`
        : "";
    },
  });
  if (totals.length === 0) return null;

  const best = Math.max(...totals.map((over) => over.runs));
  const max = Math.max(12, best);
  const y = (runs: number) => height - BOTTOM - (runs / max) * (height - TOP - BOTTOM);
  const bar = Math.min(24, slot - 3);
  const shown = active === null ? undefined : totals[active];

  return (
    <figure className="card chart">
      <figcaption>
        {shown ? (
          <>
            <strong>{plural(shown.runs, "run")}</strong>
            {shown.wickets > 0 && <strong>{plural(shown.wickets, "wicket")}</strong>}
            <span>Over {shown.over + 1}, {shown.bowler}</span>
          </>
        ) : (
          <>
            <span>Runs in each over</span>
            {totals.some((over) => over.wickets > 0) && (
              <span className="key" data-line="wicket">Wicket</span>
            )}
          </>
        )}
      </figcaption>
      <div className="plot" ref={ref} {...handlers}>
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            {gridValues(max).map((runs) => (
              <g key={runs}>
                <line className="grid" x1={LEFT} x2={width} y1={y(runs)} y2={y(runs)} />
                <text x={LEFT - 8} y={y(runs) + 4} textAnchor="end">{runs}</text>
              </g>
            ))}
            {totals.map((over, i) => {
              const left = LEFT + over.over * slot + (slot - bar) / 2;
              const top = y(over.runs);
              const round = Math.min(4, y(0) - top, bar / 2);
              return (
                <g key={over.over} data-dim={active !== null && active !== i}>
                  <path
                    className="column"
                    d={`M${left} ${y(0)}V${top + round}q0 ${-round} ${round} ${-round}h${bar - 2 * round}q${round} 0 ${round} ${round}V${y(0)}z`}
                  />
                  {Array.from({ length: over.wickets }, (_, w) => (
                    <circle key={w} className="fall" cx={left + bar / 2} cy={top - 9 - w * 11} r="4" />
                  ))}
                </g>
              );
            })}
            <line className="grid" x1={LEFT} x2={width} y1={y(0)} y2={y(0)} />
            {[1, 5, 10, 15, 20].filter((over) => over <= overs).map((over) => (
              <text
                key={over}
                x={over === overs ? width : LEFT + (over - 0.5) * slot}
                y={height - 4}
                textAnchor={over === overs ? "end" : "middle"}
              >
                {over === overs && width >= 300 ? `${over} overs` : over}
              </text>
            ))}
          </svg>
        )}
      </div>
    </figure>
  );
}