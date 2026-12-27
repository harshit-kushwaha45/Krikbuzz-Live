import type { Summary } from "./liveMatch.js";

/** The headline and highlights of a finished innings. */
export function SummaryCard({ summary, title }: { summary: Summary; title: string }) {
  return (
    <section className="card summary">
      <p className="quiet">{title}</p>
      <h2>{summary.headline}</h2>
      <ul>
        {summary.highlights.map((highlight) => <li key={highlight}>{highlight}</li>)}
      </ul>
      {summary.byAi && <p className="quiet summary-by">Written by AI from the scorecard</p>}
    </section>
  );
}