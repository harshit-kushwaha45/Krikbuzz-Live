import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { forgetAiLimits } from "../src/ai/client.js";
import { config } from "../src/config.js";

export interface AiCall {
  system: string;
  user: string;
}

/** A stand-in for the AI service. `reply` returns the answer, or null to never answer. */
export async function startFakeAi() {
  const calls: AiCall[] = [];
  const fake = {
    calls,
    reply: (_call: AiCall): unknown => ({}),
    async stop() {
      Object.assign(config, original);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { messages } = JSON.parse(body);
    const call = { system: messages[0].content, user: messages[1].content };
    calls.push(call);
    const answer = fake.reply(call);
    if (answer === null) return;
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }));
  });
  const original = { ...config };
  await new Promise<void>((resolve) => server.listen(0, resolve));
  config.AI_API_KEY = "test";
  config.AI_BASE_URL = `http://localhost:${(server.address() as AddressInfo).port}`;
  config.AI_MODELS = ["fake"];
  forgetAiLimits();
  return fake;
}