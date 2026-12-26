import type { NextFunction, Request, Response } from "express";
import express from "express";
import helmet from "helmet";
import { ZodError } from "zod";
import { authRouter, requireAdmin, requireAuth } from "./auth.js";
import { config } from "./config.js";
import { pool } from "./db.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", config.TRUST_PROXY);
  app.use(helmet());
  app.use(express.json({ limit: "20kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api/auth", authRouter);

  app.get("/api/matches", async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT id, title, team_a AS "teamA", team_b AS "teamB", status
       FROM matches ORDER BY created_at DESC`,
    );
    res.json({ matches: rows });
  });

  // Phase 2 replaces the 501 with the real simulator.
  app.post("/api/matches/:id/simulate", requireAuth, requireAdmin, (_req, res) => {
    res.status(501).json({ error: "The simulator arrives in Phase 2." });
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? "Invalid request." });
      return;
    }
    // Errors from express.json(), such as broken JSON or a body that is too large.
    const status = (err as { status?: number } | null)?.status;
    if (status && status >= 400 && status < 500) {
      res.status(status).json({ error: "Invalid request." });
      return;
    }
    console.error(err);
    res.status(500).json({ error: "Something went wrong." });
  });

  return app;
}