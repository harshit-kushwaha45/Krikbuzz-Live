import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vite";

const api = "http://localhost:4000";

/** Adds the service worker to the build, with the list of files it has to save. */
function serviceWorker(): Plugin {
  return {
    name: "service-worker",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const code = readFileSync("sw.js", "utf8");
        const page = readFileSync("index.html", "utf8");
        const extras = readdirSync("public");
        const files = [
          "/",
          ...Object.keys(bundle).filter((name) => name !== "index.html").map((name) => `/${name}`),
          ...extras.map((name) => `/${name}`),
        ];
        // Built files have a hash in their name. The others are read, so a change is noticed.
        const hash = createHash("sha256").update(files.join() + code + page);
        for (const name of extras) hash.update(readFileSync(`public/${name}`));
        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source: code
            .replace("__VERSION__", hash.digest("hex").slice(0, 12))
            .replace('["__FILES__"]', JSON.stringify(files)),
        });
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  server: {
    proxy: { "/api": api, "/ws": { target: api, ws: true } },
    // The web app shares the scoring engine in ../server/src/engine.
    fs: { allow: [".."] },
  },
});