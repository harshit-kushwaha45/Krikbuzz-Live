import { useAlerts } from "./useAlerts.js";

/** Turns wicket alerts on or off. Not shown in browsers that can't do it. */
export function AlertsCard({ matchId, loop }: { matchId: string; loop: number }) {
  const { supported, needsHomeScreen, status, error, turnOn, turnOff } = useAlerts(matchId, loop);

  if (needsHomeScreen) {
    return (
      <p className="card quiet">
        For wicket alerts, tap Share, then Add to Home Screen, and open the app from there.
      </p>
    );
  }
  // Without a service worker, as in development, there is nothing to receive the alerts.
  if (!supported || !import.meta.env.PROD) return null;
  const on = status === "on";
  return (
    <section className="card alerts">
      <p>{on ? "You'll get an alert for each wicket in this match." : "Get an alert when a wicket falls"}</p>
      <button type="button" disabled={status === "busy"} onClick={on ? turnOff : turnOn}>
        {status === "busy" ? "One moment" : on ? "Turn off" : "Turn on"}
      </button>
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );
}