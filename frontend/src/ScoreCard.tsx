import { useState } from "react";
import type { InningsView } from "../../server/src/engine/view.js";
import type { LiveBall, Summary } from "./liveMatch.js";
import { OverBars } from "./OverBars.js";
import { SummaryCard } from "./SummaryCard.js";

type Batter = InningsView["batters"][number];

const outText = {
  bowled: "bowled", caught: "caught, bowler", lbw: "lbw", stumped: "stumped, bowler",
  run_out: "run out",
} as const;

function howOut(b: Batter, innings: InningsView): string {
  if (b.out) return b.outBowler ? `${outText[b.out]} ${b.outBowler}` : outText[b.out];
  return b.name === innings.striker || b.name === innings.nonStriker ? "batting" : "not out";
}

/** One innings at a time. Starts on the innings being played. */
export function Scorecard({ innings: all, balls, overs, summaries }: {
  innings: InningsView[];
  balls: LiveBall[];
  overs: number;
  summaries: Summary[];
}) {
  const [chosen, setChosen] = useState<number | null>(null);
  const innings = all.find((i) => i.number === chosen) ?? all.at(-1);
  if (!innings) return null;
  const { extras } = innings;
  const summary = summaries.find((s) => s.innings === innings.number);
  const totalExtras = extras.wide + extras.no_ball + extras.bye + extras.leg_bye;

  return (
    <div className="scorecard">
      {all.length > 1 && (
        <div className="switch" role="group" aria-label="Choose an innings">
          {all.map((i) => (
            <button
              key={i.number}
              type="button"
              aria-pressed={i === innings}
              onClick={() => setChosen(i.number)}
            >
              {i.battingTeam}
              <span>{i.runs}/{i.wickets}</span>
            </button>
          ))}
        </div>
      )}

      {summary && <SummaryCard summary={summary} title="Innings summary" />}

      <OverBars key={innings.number} balls={balls} innings={innings.number} overs={overs} />

      <table>
        <caption className="sr-only">{innings.battingTeam} batting</caption>
        <thead>
          <tr>
            <th scope="col">Batting</th>
            <th scope="col">Runs</th>
            <th scope="col">Balls</th>
            <th scope="col" className="wide"><abbr title="Fours">4s</abbr></th>
            <th scope="col" className="wide"><abbr title="Sixes">6s</abbr></th>
            <th scope="col" className="wide">Rate</th>
          </tr>
        </thead>
        <tbody>
          {innings.batters.map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}<span className="quiet">{howOut(b, innings)}</span></th>
              <td className="figure">{b.runs}</td>
              <td>{b.balls}</td>
              <td className="wide">{b.fours}</td>
              <td className="wide">{b.sixes}</td>
              <td className="wide strike-rate">{b.strikeRate.toFixed(1)}</td>
            </tr>
          ))}
          <tr>
            <th scope="row">
              Extras
              <span className="quiet">
                {extras.wide} wide, {extras.no_ball} no ball, {extras.bye + extras.leg_bye} bye
              </span>
            </th>
            <td className="figure">{totalExtras}</td>
            <td /><td className="wide" /><td className="wide" /><td className="wide" />
          </tr>
        </tbody>
      </table>

      {innings.bowlers.length > 0 && (
        <table>
          <caption className="sr-only">{innings.bowlingTeam} bowling</caption>
          <thead>
            <tr>
              <th scope="col">Bowling</th>
              <th scope="col">Wickets</th>
              <th scope="col">Runs</th>
              <th scope="col">Overs</th>
              <th scope="col" className="wide">Maidens</th>
              <th scope="col" className="wide">Economy</th>
            </tr>
          </thead>
          <tbody>
            {innings.bowlers.map((b) => (
              <tr key={b.name}>
                <th scope="row">{b.name}</th>
                <td className="figure">{b.wickets}</td>
                <td>{b.runs}</td>
                <td>{b.overs}</td>
                <td className="wide">{b.maidens}</td>
                <td className="wide">{b.economy.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}