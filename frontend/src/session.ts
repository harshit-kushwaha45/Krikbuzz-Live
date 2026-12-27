import { useSyncExternalStore } from "react";

export interface User {
  id: string;
  email: string;
  name: string;
  role: "fan" | "admin";
}

interface Session {
  token: string;
  user: User;
}

const KEY = "krikbuzz-session";
const listeners = new Set<() => void>();

function read(): Session | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") as Session | null;
  } catch {
    return null;
  }
}

let session = read();

function change(next: Session | null): void {
  session = next;
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage can be blocked. The login then lasts until the page is closed.
  }
  for (const listener of listeners) listener();
}

// Log in or out in every open tab.
window.addEventListener("storage", (event) => {
  if (event.key !== KEY) return;
  session = read();
  for (const listener of listeners) listener();
});

/** The logged-in fan, or null. */
export function useUser(): User | null {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => session?.user ?? null);
}

export const logOut = () => change(null);

/** Calls the API. Throws an error with a message that can be shown to the fan. */
export async function api<T>(path: string, body?: object): Promise<T> {
  const usedToken = session?.token;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        ...(body && { "Content-Type": "application/json" }),
        ...(usedToken && { Authorization: `Bearer ${usedToken}` }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error("No connection. Check your internet and try again.");
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (res.ok && data) return data;
  // The login has expired. A wrong password also gives 401, but sends no token.
  if (res.status === 401 && usedToken && usedToken === session?.token) logOut();
  throw new Error(data?.error ?? "Something went wrong. Try again.");
}

export async function logIn(email: string, password: string): Promise<void> {
  change(await api<Session>("/auth/login", { email, password }));
}

export async function signUp(name: string, email: string, password: string): Promise<void> {
  change(await api<Session>("/auth/signup", { name, email, password }));
}