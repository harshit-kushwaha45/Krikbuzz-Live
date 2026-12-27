import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = "http://localhost:4000";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { "/api": api, "/ws": { target: api, ws: true } },
    // The web app shares the scoring engine in ../server/src/engine.
    fs: { allow: [".."] },
  },
});
