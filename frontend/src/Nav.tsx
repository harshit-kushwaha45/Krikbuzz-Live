import { useSyncExternalStore } from "react";

export const views = { live: "Live", balls: "Balls", scorecard: "Scorecard" } as const;
export type View = keyof typeof views;

function currentView(): View {
  const name = window.location.hash.slice(1);
  return name in views ? (name as View) : "live";
}

/** The view is kept in the address, so links and the back button work. */
export function useView(): View {
  return useSyncExternalStore((onChange) => {
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, currentView);
}

export function Nav({ view }: { view: View }) {
  return (
    <nav className="dock" aria-label="Match">
      {Object.entries(views).map(([name, label]) => (
        <a key={name} href={`#${name}`} aria-current={view === name ? "page" : undefined}>
          {label}
        </a>
      ))}
    </nav>
  );
}