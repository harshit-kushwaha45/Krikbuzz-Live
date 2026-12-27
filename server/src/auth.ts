import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { isAbusive } from "./chat/wordRules.js";
import { config } from "./config.js";
import { pool } from "./db.js";

export type Role = "fan" | "admin";
export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
}

declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

// ---------- Passwords ----------

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  length: number,
) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [saltHex = "", keyHex = ""] = stored.split(":");
  const expected = Buffer.from(keyHex, "hex");
  const actual = await scryptAsync(password, Buffer.from(saltHex, "hex"), 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// Compared against when the email is unknown, so both cases take the same time.
const dummyHash = await hashPassword(randomBytes(16).toString("hex"));

// ---------- Tokens ----------

function signToken(user: User): string {
  return jwt.sign({}, config.JWT_SECRET, {
    subject: user.id,
    algorithm: "HS256",
    expiresIn: "7d",
  });
}

/** Returns the current user for a token, or null. Reused by the WebSocket later. */
export async function userFromToken(token: string): Promise<User | null> {
  let id: string | undefined;
  try {
    const payload = jwt.verify(token, config.JWT_SECRET, { algorithms: ["HS256"] });
    id = typeof payload === "string" ? undefined : payload.sub;
  } catch {
    return null;
  }
  if (!id) return null;
  // The role comes from the database, never from the token.
  const { rows } = await pool.query<User>(
    "SELECT id, email, name, role FROM users WHERE id = $1",
    [id],
  );
  return rows[0] ?? null;
}

// ---------- Middleware ----------

/** The logged-in user, or null for a visitor. For routes that work for both. */
export async function userFromRequest(req: Request): Promise<User | null> {
  const [scheme, token] = (req.headers.authorization ?? "").split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? userFromToken(token) : null;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const user = await userFromRequest(req);
  if (!user) {
    res.status(401).json({ error: "Please log in." });
    return;
  }
  req.user = user;
  next();
}

/** Use after requireAuth. */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== "admin") {
    res.status(403).json({ error: "Admins only." });
    return;
  }
  next();
}

// ---------- Routes ----------

const email = z.string().trim().toLowerCase().max(254).pipe(z.email("Enter a valid email."));

const signupBody = z.object({
  email,
  password: z.string().min(8, "Password needs at least 8 characters.").max(128),
  // Names appear in the chat and on the leaderboard.
  name: z.string().trim().min(1, "Enter your name.").max(60)
    .refine((name) => !isAbusive(name), "Choose a different name."),
});

const loginBody = z.object({
  email,
  password: z.string().min(1, "Enter your password.").max(128),
});

// Counts failed logins only, per address and email.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    `${ipKeyGenerator(req.ip ?? "")}|${String(req.body?.email ?? "").trim().toLowerCase()}`,
  message: { error: "Too many failed logins. Try again in 15 minutes." },
});

export const authRouter = Router();

authRouter.post("/signup", async (req, res) => {
  // Unknown fields such as "role" are dropped here, so nobody can sign up as admin.
  const body = signupBody.parse(req.body);
  const { rows } = await pool.query<User>(
    `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING
     RETURNING id, email, name, role`,
    [body.email, body.name, await hashPassword(body.password)],
  );
  const user = rows[0];
  if (!user) {
    res.status(409).json({ error: "This email is already registered." });
    return;
  }
  res.status(201).json({ token: signToken(user), user });
});

authRouter.post("/login", loginLimiter, async (req, res) => {
  const body = loginBody.parse(req.body);
  const { rows } = await pool.query<User & { password_hash: string }>(
    "SELECT id, email, name, role, password_hash FROM users WHERE email = $1",
    [body.email],
  );
  const row = rows[0];
  const ok = await verifyPassword(body.password, row?.password_hash ?? dummyHash);
  if (!row || !ok) {
    res.status(401).json({ error: "Wrong email or password." });
    return;
  }
  const { password_hash: _hidden, ...user } = row;
  res.json({ token: signToken(user), user });
});