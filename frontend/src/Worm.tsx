import type { ScorePoint } from "../../server/src/engine/insights.js";
import { runLine } from "../../server/src/engine/insights.js";
import { formatOvers } from "../../server/src/engine/scoring.js";
import type { InningsView } from "../../server/src/engine/view.js";
import { gridValues, useScrub, useSize } from "./chart.js";
import type { LiveBall } from "./liveMatch.js";

const LEFT = 32;
const RIGHT = 8;
const TOP = 8;
const BOTTOM = 22;

/** Runs through the innings, a "worm" in cricket. In a chase, the first innings is behind it. */
export function Worm({ balls, innings, overs }: {
  balls: LiveBall[];
  innings: InningsView[];
  overs: number;
}) {
  const [ref, { width, height }] = useSize();
  const now = innings.at(-1)!;
  const line = runLine(balls, now.number);
  const chasing = now.number === 2;
  const earlier = chasing ? runLine(balls, 1) : [];
  const total = overs * 6;
  // Room for at least six an over, so a new innings does not start as a steep line.
  const max = 1.06 * Math.max(total, line.at(-1)!.runs, earlier.at(-1)?.runs ?? 0);

  const x = (ball: number) => LEFT + (ball / total) * (width - LEFT - RIGHT);
  const y = (runs: number) => height - BOTTOM - (runs / max) * (height - TOP - BOTTOM);
  const path = (points: ScorePoint[]) =>
    points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)} ${y(p.runs).toFixed(1)}`).join("");

  const score = (points: ScorePoint[], ball: number) => {
    const p = points[Math.min(ball, points.length - 1)]!;
    return `${p.runs}/${p.wickets}`;
  };
  const { active, handlers } = useScrub({
    count: Math.max(line.length, earlier.length),
    indexAt: (px) => Math.round(((px - LEFT) / (width - LEFT - RIGHT)) * total),
    label: "Runs through the innings",
    textFor: (ball) =>
      `After ${formatOvers(ball)} overs: ${now.battingTeam} ${score(line, ball)}` +
      (chasing ? `, ${now.bowlingTeam} ${score(earlier, ball)}` : ""),
  });
  // Beyond the ball being bowled, only the first innings has a score to show.
  const reached = active === null || active < line.length;
  const end = line.length - 1;

  return (
    <figure className="chart worm">
      <figcaption>
        {active !== null && <strong>{formatOvers(active)} overs</strong>}
        {active === null && !chasing ? <span>Runs by over</span> : (
          <span className="key" data-line="now">
            {active !== null && reached && <strong>{score(line, active)}</strong>}
            {now.battingTeam}
          </span>
        )}
        {chasing && (
          <span className="key" data-line="earlier">
            {active !== null && <strong>{score(earlier, active)}</strong>}
            {now.bowlingTeam}
          </span>
        )}
      </figcaption>
      <div className="plot" ref={ref} {...handlers}>
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            {gridValues(max).map((runs) => (
              <g key={runs}>
                <line className="grid" x1={LEFT} x2={width - RIGHT} y1={y(runs)} y2={y(runs)} />
                <text x={LEFT - 8} y={y(runs) + 4} textAnchor="end">{runs}</text>
              </g>
            ))}
            <line className="grid" x1={LEFT} x2={width - RIGHT} y1={y(0)} y2={y(0)} />
            {Array.from({ length: Math.floor(overs / 5) }, (_, i) => (i + 1) * 5).map((over) => (
              <text key={over} x={x(over * 6)} y={height - 4} textAnchor={over === overs ? "end" : "middle"}>
                {over === overs && width >= 300 ? `${over} overs` : over}
              </text>
            ))}
            {active !== null && (
              <line className="crosshair" x1={x(active)} x2={x(active)} y1={TOP} y2={y(0)} />
            )}
            {chasing && <path className="run-line earlier" d={path(earlier)} />}
            <path className="wash" d={`${path(line)}L${x(end)} ${y(0)}L${x(0)} ${y(0)}Z`} />
            <path className="run-line" d={path(line)} />
            {line.map((p, i) =>
              i > 0 && p.wickets > line[i - 1]!.wickets
                ? <circle key={i} className="fall" cx={x(i)} cy={y(p.runs)} r="4.5" />
                : null)}
            <circle key={balls.at(-1)?.seq} className="pulse" cx={x(end)} cy={y(line[end]!.runs)} r="5" />
            <circle className="tip" cx={x(end)} cy={y(line[end]!.runs)} r="5" />
          </svg>
        )}
      </div>
    </figure>
  );
}