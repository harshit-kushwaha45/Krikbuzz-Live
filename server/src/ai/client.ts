import { config } from "../config.js";

// Talks to any AI service with an OpenAI-style API: Groq, Gemini, OpenRouter and others.

export interface AiRequest {
  system: string;
  user: string;
  maxTokens: number;
  timeoutMs: number;
  /** Ask for a JSON object as the answer. */
  json: true;
  /**
   * For work no fan is waiting for. It uses the last model first, so it does not use up
   * the requests of the first one, which moderation and questions need.
   */
  background?: boolean;
}

/** After a "too many requests" answer, a model rests until this time. */
const restingUntil = new Map<string, number>();
const DEFAULT_REST_MS = 60_000;

export const aiIsConfigured = () => config.AI_API_KEY !== "";

/**
 * Some models think before they answer, which costs time and tokens. These tasks need very
 * little of it. Each family has its own lowest setting, and other models reject the option.
 */
function thinkingFor(model: string): string | null {
  if (model.includes("gpt-oss")) return "low";
  if (model.startsWith("gemini-2.5-flash")) return "none";
  if (model.startsWith("gemini-3")) return "minimal";
  return null;
}

/**
 * Returns the answer as parsed JSON, or null if no model could give one in time. Callers must always
 * have a way to carry on without AI. Models are tried in order, because free plans
 * limit each model separately.
 */
export async function askAi(request: AiRequest): Promise<unknown> {
  if (!aiIsConfigured()) return null;
  const deadline = AbortSignal.timeout(request.timeoutMs);
  const models = request.background ? config.AI_MODELS.toReversed() : config.AI_MODELS;
  for (const model of models) {
    if ((restingUntil.get(model) ?? 0) > Date.now()) continue;
    if (deadline.aborted) return null;
    const answer = await askModel(model, request, deadline);
    if (answer !== null) return answer;
  }
  return null;
}

async function askModel(
  model: string,
  { system, user, maxTokens }: AiRequest,
  signal: AbortSignal,
): Promise<unknown> {
  const thinking = thinkingFor(model);
  try {
    const res = await fetch(`${config.AI_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.AI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        temperature: 0,
        max_tokens: maxTokens,
        response_format: { type: "json_object" },
        ...(thinking && { reasoning_effort: thinking }),
      }),
      signal,
    });
    if (res.status === 429) {
      const seconds = Number(res.headers.get("retry-after"));
      restingUntil.set(model, Date.now() + (seconds > 0 ? seconds * 1000 : DEFAULT_REST_MS));
      return null;
    }
    if (!res.ok) {
      // The body can explain the problem, for example a wrong key or model name.
      console.error(`AI ${model}: ${res.status} ${(await res.text()).slice(0, 200)}`);
      return null;
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return parseJson(data.choices?.[0]?.message?.content ?? "");
  } catch (err) {
    if (!signal.aborted) console.error(`AI ${model}: ${(err as Error).message}`);
    return null;
  }
}

/** Reads a JSON answer. Some models wrap it in a code block. Returns null if it is broken. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
}

/** For tests. */
export const forgetAiLimits = () => restingUntil.clear();