import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { NextFunction, Request, Response } from "express";
import express from "express";
import helmet from "helmet";
import { ZodError } from "zod";
import { alertsRouter } from "./alerts/routes.js";
import { askRouter } from "./ask/routes.js";
import { authRouter } from "./auth.js";
import { chatRouter } from "./chat/routes.js";
import { config } from "./config.js";
import { matchesRouter } from "./matches/routes.js";

// The built web app. It is missing in development, where Vite serves it instead.
const WEB_DIR = fileURLToPath(new URL("../../frontend/dist/", import.meta.url));

export function createApp() {
  const app = express();
  app.set("trust proxy", config.TRUST_PROXY);
  app.use(helmet());
  app.use(express.json({ limit: "20kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/matches/:id/chat", chatRouter);
  app.use("/api/matches/:id/ask", askRouter);
  app.use("/api/matches/:id/alerts", alertsRouter);
  app.use("/api/matches", matchesRouter);

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  if (existsSync(WEB_DIR)) {
    // Files in /assets have a hash in their name, so browsers can keep them for good.
    app.use("/assets", express.static(`${WEB_DIR}assets`, { immutable: true, maxAge: "1y" }));
    app.use(express.static(WEB_DIR));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? "Invalid request." });
      return;
    }
    // Errors from express.json(), such as broken JSON or a body that is too large.
    // 22021 is Postgres refusing text it cannot store, such as a null character.
    const { status: httpStatus, code } = (err ?? {}) as { status?: number; code?: string };
    const status = code === "22021" ? 400 : httpStatus;
    if (status && status >= 400 && status < 500) {
      res.status(status).json({ error: "Invalid request." });
      return;
    }
    console.error(err);
    res.status(500).json({ error: "Something went wrong." });
  });

  return app;
}