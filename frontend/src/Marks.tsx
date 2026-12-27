import { describe, kindOf, markOf } from "./ballText.js";
import type { LiveBall } from "./liveMatch.js";

/** One over as a row of marks. `slots` adds empty circles for balls still to come. */
export function Marks({ balls, slots = 0 }: { balls: LiveBall[]; slots?: number }) {
  return (
    <ol className="marks">
      {balls.map((ball) => (
        <li key={ball.seq} className="mark" data-kind={kindOf(ball)}>
          <span aria-hidden="true">{markOf(ball)}</span>
          <span className="sr-only">{describe(ball)}</span>
        </li>
      ))}
      {Array.from({ length: slots }, (_, i) => (
        <li key={`slot-${i}`} className="mark" data-kind="empty" aria-hidden="true" />
      ))}
    </ol>
  );
}