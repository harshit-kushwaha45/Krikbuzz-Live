import type { KeyboardEvent, PointerEvent } from "react";
import { useCallback, useState } from "react";

/** The size of a chart's box in pixels, so text and lines are never stretched. */
export function useSize() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  // Runs when the box is added to the page, which can be later than the first render.
  const ref = useCallback((box: HTMLDivElement) => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      setSize({ width, height });
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

/**
 * Lets people read one position of a chart, with a mouse, a finger or the arrow keys.
 * Screen readers get it as a slider, with the values as text.
 */
export function useScrub({ count, indexAt, label, textFor }: {
  count: number;
  /** The position under a point `x` pixels from the left of the chart. */
  indexAt: (x: number) => number;
  label: string;
  textFor: (index: number) => string;
}) {
  const [chosen, setChosen] = useState<number | null>(null);
  const last = Math.max(0, count - 1);
  const clamp = (index: number) => Math.min(last, Math.max(0, index));
  const active = chosen === null ? null : clamp(chosen);

  const point = (event: PointerEvent<HTMLDivElement>) => {
    setChosen(clamp(indexAt(event.clientX - event.currentTarget.getBoundingClientRect().left)));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const now = active ?? last;
    const next = {
      ArrowLeft: now - 1, ArrowDown: now - 1, ArrowRight: now + 1, ArrowUp: now + 1,
      Home: 0, End: last,
    }[event.key];
    if (event.key === "Escape") setChosen(null);
    if (next === undefined) return;
    event.preventDefault();
    setChosen(clamp(next));
  };

  return {
    active,
    handlers: {
      role: "slider",
      tabIndex: 0,
      "aria-label": label,
      "aria-valuemin": 0,
      "aria-valuemax": last,
      "aria-valuenow": active ?? last,
      "aria-valuetext": textFor(active ?? last),
      onPointerDown: point,
      onPointerMove: point,
      onPointerLeave: () => setChosen(null),
      onPointerCancel: () => setChosen(null),
      onBlur: () => setChosen(null),
      onKeyDown,
    },
  };
}

/** Round grid values up to `max`, at most three of them. */
export function gridValues(max: number): number[] {
  const step = [2, 5, 10, 20, 50, 100, 200].find((s) => max / s < 4) ?? 500;
  return Array.from({ length: Math.floor(max / step) }, (_, i) => (i + 1) * step);
}