import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

const KEY = "krikbuzz-theme";
const system = window.matchMedia("(prefers-color-scheme: light)");
const listeners = new Set<() => void>();

// Storage can be blocked, for example in a private window.
function savedTheme(): Theme | null {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === "light" || saved === "dark" ? saved : null;
  } catch {
    return null;
  }
}

let chosen = savedTheme();
const current = (): Theme => chosen ?? (system.matches ? "light" : "dark");

function apply(): void {
  document.documentElement.dataset.theme = current();
  for (const listener of listeners) listener();
}

system.addEventListener("change", apply);
apply();

/** Follows the device until the person picks a theme. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  const theme = useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, current);
  return [theme, choose];
}

function choose(theme: Theme): void {
  chosen = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // The choice still works until the page is closed.
  }
  apply();
}