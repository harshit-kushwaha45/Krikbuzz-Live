import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { pool } from "../src/db.js";

const app = createApp();
const DOMAIN = "vitest.example.com";
const password = "correct-horse-9";
const newEmail = () => `${randomUUID()}@${DOMAIN}`;

async function signup(email = newEmail(), extra = {}) {
  const res = await request(app)
    .post("/api/auth/signup")
    .send({ email, password, name: "Test Fan", ...extra });
  return { res, email, token: res.body.token as string };
}

// The match does not exist, so an admin gets 404 and no match is started.
const simulate = (token?: string) => {
  const req = request(app).post("/api/matches/no-such-match/simulate");
  return token ? req.set("Authorization", `Bearer ${token}`) : req;
};

afterAll(async () => {
  await pool.query("DELETE FROM users WHERE email LIKE $1", [`%@${DOMAIN}`]);
  await pool.end();
});

describe("contract", () => {
  it("reports health", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("lists the demo match", async () => {
    const res = await request(app).get("/api/matches");
    expect(res.body.matches.map((m: { id: string }) => m.id)).toContain("demo");
  });
});

describe("signup", () => {
  it("returns a token and a fan, without the password hash", async () => {
    const { res, email } = await signup();
    expect(res.status).toBe(201);
    expect(res.body.token).toBeTypeOf("string");
    expect(res.body.user).toEqual({
      id: expect.any(String), email, name: "Test Fan", role: "fan",
    });
  });

  it("ignores a role sent by the client", async () => {
    const { res } = await signup(newEmail(), { role: "admin" });
    expect(res.body.user.role).toBe("fan");
  });

  it("rejects a duplicate email in any letter case", async () => {
    const { email } = await signup();
    const { res } = await signup(email.toUpperCase());
    expect(res.status).toBe(409);
  });

  it("rejects bad input", async () => {
    expect((await signup("not-an-email")).res.status).toBe(400);
    expect((await signup(newEmail(), { password: "short" })).res.status).toBe(400);
    expect((await request(app).post("/api/auth/signup")).status).toBe(400);
  });
});

describe("login", () => {
  const login = (email: string, pw: string) =>
    request(app).post("/api/auth/login").send({ email, password: pw });

  it("accepts the right password", async () => {
    const { email } = await signup();
    const res = await login(email, password);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(email);
    expect(res.body.user).not.toHaveProperty("password_hash");
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    const { email } = await signup();
    const wrong = await login(email, "wrong-password");
    const unknown = await login(newEmail(), password);
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it("blocks repeated failures", async () => {
    const email = newEmail();
    for (let i = 0; i < 10; i++) await login(email, "wrong-password");
    expect((await login(email, "wrong-password")).status).toBe(429);
  });
});

describe("roles", () => {
  it("returns 401 without a valid token", async () => {
    expect((await simulate()).status).toBe(401);
    expect((await simulate("garbage")).status).toBe(401);
    const forged = jwt.sign({ sub: randomUUID() }, "some-other-secret-that-is-long-enough");
    expect((await simulate(forged)).status).toBe(401);
  });

  it("returns 403 for a fan", async () => {
    const { token } = await signup();
    expect((await simulate(token)).status).toBe(403);
  });

  it("lets an admin through, and applies a role change at once", async () => {
    const { token, email } = await signup();
    await pool.query("UPDATE users SET role = 'admin' WHERE email = $1", [email]);
    expect((await simulate(token)).status).toBe(404);
    await pool.query("UPDATE users SET role = 'fan' WHERE email = $1", [email]);
    expect((await simulate(token)).status).toBe(403);
  });
});