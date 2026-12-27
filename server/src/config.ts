import { existsSync } from "node:fs";
import { z } from "zod";

if (existsSync(".env")) process.loadEnvFile(".env");

const schema = z.object({
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.string().min(1, "is required"),
  JWT_SECRET: z.string().min(32, "must be at least 32 characters"),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  // Push services want a contact link. Render sets RENDER_EXTERNAL_URL by itself.
  PUBLIC_URL: z.url("must be a link")
    .default(process.env.RENDER_EXTERNAL_URL || "mailto:admin@example.com"),
  // Optional. Without a key, the app works with its built-in rules only.
  AI_API_KEY: z.string().trim().default(""),
  AI_BASE_URL: z.url("must be a link").default("https://api.groq.com/openai/v1")
    .transform((url) => url.replace(/\/+$/, "")),
  AI_MODELS: z.string().default("openai/gpt-oss-20b,openai/gpt-oss-120b,qwen/qwen3.8-27b")
    .transform((list) => list.split(",").map((model) => model.trim()).filter(Boolean)),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
  throw new Error(`Check your .env file:\n${problems.join("\n")}`);
}

export const config = parsed.data;