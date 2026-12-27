import { useEffect, useState } from "react";
import { api } from "./session.js";

type Status = "off" | "busy" | "on";

const KEY = "krikbuzz-alerts";
const supported =
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
/** iPhones and iPads allow alerts only after the app is added to the Home Screen. */
const needsHomeScreen =
  !supported && /iPhone|iPad/.test(navigator.userAgent) && !("standalone" in navigator && navigator.standalone);

function savedRun(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
function saveRun(run: string | null): void {
  try {
    if (run) localStorage.setItem(KEY, run);
    else localStorage.removeItem(KEY);
  } catch {
    // The alerts still work. Only the button forgets that they are on.
  }
}

async function subscribe(publicKey: string): Promise<PushSubscription> {
  const { pushManager } = await navigator.serviceWorker.ready;
  const options = { userVisibleOnly: true, applicationServerKey: publicKey };
  try {
    return await pushManager.subscribe(options);
  } catch (error) {
    // An older subscription was made with another key, for example before a new database.
    const old = await pushManager.getSubscription();
    if (!old) throw error;
    await old.unsubscribe();
    return pushManager.subscribe(options);
  }
}

/** Wicket alerts for the match being played now. They end with the match. */
export function useAlerts(matchId: string, loop: number) {
  const run = `${matchId}:${loop}`;
  const [status, setStatus] = useState<Status>("off");
  const [error, setError] = useState<string | null>(null);

  // Alerts for an earlier match have ended.
  useEffect(() => {
    const isOn = supported && Notification.permission === "granted" && savedRun() === run;
    setStatus(isOn ? "on" : "off");
    setError(null);
  }, [run]);

  async function turnOn() {
    setStatus("busy");
    setError(null);
    try {
      // The browser shows its question only as the direct result of a click.
      if ((await Notification.requestPermission()) !== "granted") {
        throw new Error("Alerts are blocked. Allow notifications for this site in your browser.");
      }
      const path = `/matches/${encodeURIComponent(matchId)}/alerts`;
      const { publicKey } = await api<{ publicKey: string }>(path);
      const subscription = await subscribe(publicKey).catch(() => {
        throw new Error("Your browser couldn't turn on alerts. Check your internet and try again.");
      });
      const answer = await api<{ loop: number }>(path, subscription.toJSON());
      saveRun(`${matchId}:${answer.loop}`);
      setStatus("on");
    } catch (err) {
      setError((err as Error).message);
      setStatus("off");
    }
  }

  async function turnOff() {
    saveRun(null);
    setStatus("off");
    // The server hears about it from the push service with the next wicket.
    const registration = await navigator.serviceWorker.getRegistration();
    await (await registration?.pushManager.getSubscription())?.unsubscribe();
  }

  return { supported, needsHomeScreen, status, error, turnOn, turnOff };
}