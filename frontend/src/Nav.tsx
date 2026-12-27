import { useSyncExternalStore } from "react";

const menu = {
  live: "Live", balls: "Balls", scorecard: "Scores", predict: "Predict", chat: "Chat",
} as const;
/** "Ask" opens from the Live screen and is not in the menu. */
export const views = { ...menu, ask: "Ask the match" } as const;
export type View = keyof typeof views;

/** Simple line icons, 24 by 24. */
const icons: Record<keyof typeof menu, string> = {
  live: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M7 7a7 7 0 0 0 0 10M17 7a7 7 0 0 1 0 10",
  balls: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9 4a12 12 0 0 1 0 16M15 4a12 12 0 0 0 0 16",
  scorecard: "M4 5h16v14H4zM4 10h16M10 10v9",
  chat: "M4 5h16v11H10l-4 4v-4H4z",
  predict: "M12 3a9 9 0 1 0 9 9M12 8a4 4 0 1 0 4 4M12 12l8-8M17 4v3h3",
};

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

export function Nav({ view, newMessages }: { view: View; newMessages: boolean }) {
  const names = Object.keys(menu) as (keyof typeof menu)[];
  const index = names.findIndex((name) => name === view);
  return (
    <nav className="dock" aria-label="Match">
      {index >= 0 && <span className="pill" style={{ translate: `${index * 100}%` }} />}
      {names.map((name) => (
        <a key={name} href={`#${name}`} aria-current={view === name ? "page" : undefined}>
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
            <path d={icons[name]} />
          </svg>
          {menu[name]}
          {name === "chat" && newMessages && (
            <span className="unread"><span className="sr-only">, new messages</span></span>
          )}
        </a>
      ))}
    </nav>
  );
}