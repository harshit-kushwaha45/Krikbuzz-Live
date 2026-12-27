import "@fontsource-variable/mona-sans/wdth.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { ErrorScreen } from "./ErrorScreen.js";
import "./styles.css";

// Development has no service worker, so a change is always visible at once.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {
    // The app works without it. Only the offline view and the alerts are missing.
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorScreen>
      <App />
    </ErrorScreen>
  </StrictMode>,
);