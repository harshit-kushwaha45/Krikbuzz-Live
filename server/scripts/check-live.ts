import { WebSocket } from "ws";
import { BUCKETS, openOver, pointsFor } from "../src/engine/predictions.js";
import type { Ball, MatchState } from "../src/engine/scoring.js";
import { applyDelivery, createMatch, currentInnings } from "../src/engine/scoring.js";

// Tries every feature in the brief on a running server, like a fan would. Takes about a
// minute, and adds one fan and up to five chat messages to the demo match.
//   npm --prefix server run check:live -- https://your-app.onrender.com

const base = (process.argv[2] ?? "http://localhost:4000").replace(/\/$/, "");
const demo = "/api/matches/demo";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type StoredBall = Ball & { type: string; seq: number };
let failed = 0;
function report(ok: boolean, text: string, detail: unknown = "") {
  if (!ok) failed += 1;
  const more = ok || detail === "" ? "" : `\n      Got: ${JSON.stringify(detail).slice(0, 300)}`;
  console.log(`${ok ? "PASS" : "FAIL"}  ${text}${more}`);
}

async function call(method: "GET" | "POST", path: string, body?: unknown, token?: string) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body !== undefined && { "Content-Type": "application/json" }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  // Any shape can come back, and each check looks at the parts it needs.
  const data = (await res.json().catch(() => null)) as any;
  return { status: res.status, data };
}

/** The match rebuilt from its stored balls, without trusting the server's own score. */
async function replay(): Promise<{ state: MatchState; balls: StoredBall[] }> {
  const { match } = (await call("GET", demo)).data;
  const { balls } = (await call("GET", `${demo}/balls?since=${match.loopStartSeq}`)).data;
  let state = createMatch(match);
  let mine: StoredBall[] = [];
  for (const ball of balls as (StoredBall & { loop: number })[]) {
    if (ball.loop !== match.loop) {
      state = createMatch(match); // The demo started again between the two requests.
      match.loop = ball.loop;
      mine = [];
    }
    applyDelivery(state, ball);
    mine.push(ball);
  }
  return { state, balls: mine };
}

console.log(`Checking ${base}. If the server was asleep, waking it takes about a minute.\n`);

const health = await call("GET", "/api/health");
report(health.status === 200 && health.data?.status === "ok", 'Health answers { "status": "ok" }', health);
const page = await fetch(base);
report(
  page.ok && (await page.text()).includes('id="root"'),
  "The web app opens",
  "no web app here. On your computer, run: npm --prefix frontend run build",
);

console.log("\nAccounts");
const fan = {
  email: `check-${Date.now()}@example.com`,
  password: `check-${Math.random().toString(36).slice(2)}`,
  name: "Live check",
};
const signup = await call("POST", "/api/auth/signup", fan);
report(Boolean(signup.data?.token && signup.data?.user), "Signup answers a token and a user", signup);
const login = await call("POST", "/api/auth/login", { email: fan.email, password: fan.password });
report(Boolean(login.data?.token && login.data?.user), "Login answers a token and a user", login.status);
const token: string = login.data?.token;
const wrong = await call("POST", "/api/auth/login", { email: fan.email, password: "not-it" });
report(wrong.status === 401, "A wrong password is refused", wrong.status);
const visitor = await call("POST", `${demo}/chat`, { text: "hello" });
report(visitor.status === 401, "Chat without a login is refused", visitor.status);
const notAdmin = await call("POST", `${demo}/simulate`, {}, token);
report(notAdmin.status === 403, "A fan cannot start a simulation", notAdmin.status);

console.log("\nLive feed");
const list = await call("GET", "/api/matches");
report(list.data?.matches?.some((m: any) => m.id === "demo"), "The match list has the demo match");
const { match } = (await call("GET", demo)).data;
const all: StoredBall[] = (await call("GET", `${demo}/balls?since=${match.loopStartSeq}`)).data.balls;
report(
  all.every((b, i) => b.type === "ball" && b.seq === match.loopStartSeq + 1 + i),
  `${all.length} stored balls, with no gap in seq`,
);
const half = all[Math.floor(all.length / 2)]?.seq ?? match.loopStartSeq;
const url = new URL(`${base.replace(/^http/, "ws")}/ws`);
url.searchParams.set("matchId", "demo");
url.searchParams.set("since", String(half));
const socket = new WebSocket(url);
const seen: number[] = [];
socket.on("message", (data) => {
  const message = JSON.parse(data.toString());
  if (message.type === "ball") seen.push(message.seq);
});
socket.on("error", (error) => console.log(`      WebSocket: ${error.message}`));
await sleep(8000);
socket.close();
report(
  seen.length > 0 && seen.every((seq, i) => seq === half + 1 + i) && seen.at(-1)! > all.at(-1)!.seq,
  "The WebSocket replays the missed balls and goes on with live ones",
  seen.slice(0, 5),
);

console.log("\nPredictions");
let { state } = await replay();
let open = openOver(state);
// Leave enough time to send both predictions before the over starts.
for (let i = 0; i < 20 && (open.ballsToLock < 3 || open.nextMatch); i++) {
  if (open.nextMatch) console.log("      The match is ending. Waiting for the next one.");
  await sleep(open.nextMatch ? 10_000 : 2500);
  ({ state } = await replay());
  open = openOver(state);
}
const guess = { innings: open.innings, over: open.over, bucket: BUCKETS[1] };
const placed = await call("POST", `${demo}/predictions`, guess, token);
report(placed.status === 201, `Over ${open.over} of innings ${open.innings} can be predicted`, placed);
const again = await call("POST", `${demo}/predictions`, { ...guess, bucket: BUCKETS[0] }, token);
report(again.status === 409, "A second prediction for it is refused", again.status);
const innings = currentInnings(state);
const started = { innings: innings.number, over: Math.floor((innings.legalBalls - 1) / 6), bucket: BUCKETS[0] };
const late = await call("POST", `${demo}/predictions`, started, token);
report(late.status === 409, "An over that has started is locked", late);

console.log("\nAsk the match");
for (let attempt = 1; ; attempt++) {
  const before = await replay();
  const top = Math.max(...before.state.innings.flatMap((i) => i.batters).map((b) => b.runs));
  const { data } = await call("POST", `${demo}/ask`, { question: "Who is the top scorer?" });
  const after = await replay();
  // A ball may land between the requests. Only compare when none did.
  if (before.balls.length !== after.balls.length && attempt < 5) continue;
  report(new RegExp(`\\b${top}\\b`).test(data?.answer ?? ""), "The top score matches a separate count of the balls", data);
  break;
}
const refused = await call("POST", `${demo}/ask`, { question: "What will the weather be tomorrow?" });
report(refused.status === 200 && !/\d/.test(refused.data?.answer ?? "0"), "A question it can't answer is refused", refused);
const last = await replay();
const lines = last.balls.filter((b: any) => b.commentary).length;
console.log(`INFO  ${lines} of ${last.balls.length} balls have AI commentary. It is written only while someone watches.`);

console.log("\nPhone app and alerts");
const manifest = await fetch(`${base}/manifest.webmanifest`);
const worker = await fetch(`${base}/sw.js`);
report(
  manifest.ok && /javascript/.test(worker.headers.get("content-type") ?? "") &&
    !(await worker.text()).includes("__FILES__"),
  "The app can be installed and opened offline",
);
if (!/^http:\/\/(localhost|127)/.test(base)) {
  report(base.startsWith("https:"), "The link uses https, which phones need for this", base);
}
const alerts = await call("GET", `${demo}/alerts`);
report(Boolean(alerts.data?.publicKey), "The key for wicket alerts is ready", alerts);
const aimed = await call("POST", `${demo}/alerts`, {
  endpoint: "https://localhost/x", keys: { p256dh: "x", auth: "x" },
});
report(aimed.status === 400, "Alerts can't be sent to an address that is not a push service", aimed.status);

console.log("\nChat");
const abuse = await call("POST", `${demo}/chat`, { text: "you b1tch" }, token);
report(abuse.status === 422, "Abuse is blocked with 422", abuse);
await sleep(10_500);
const statuses: number[] = [];
for (const text of ["What a match", "Good over", "Come on", "Well played", "Great game", "Nice shot"]) {
  statuses.push((await call("POST", `${demo}/chat`, { text }, token)).status);
}
report(
  statuses.slice(0, 5).every((s) => s === 201) && statuses[5] === 429,
  "Five messages are sent, and the sixth within 10 seconds is refused with 429",
  statuses,
);

console.log("\nPoints (waiting for the predicted over to finish)");
let scored: { points: number | null } | undefined;
let runs = 0;
for (let i = 0; i < 40; i++) {
  const now = await replay();
  const over = now.balls.filter((b) => b.innings === guess.innings && b.over === guess.over);
  runs = over.reduce((n, b) => n + b.runsBat + b.runsExtra, 0);
  const mine = (await call("GET", `${demo}/predictions`, undefined, token)).data?.predictions ?? [];
  scored = mine.find((p: any) => p.innings === guess.innings && p.over === guess.over && p.points !== null);
  if (scored) break;
  await sleep(2500);
}
const expected = pointsFor(guess.bucket, runs);
report(scored?.points === expected, `The over had ${runs} runs, so "${guess.bucket}" gets ${expected} points`, scored);
const board = await call("GET", `${demo}/leaderboard`);
report(Array.isArray(board.data?.leaderboard), "The leaderboard answers", board.status);

console.log(failed ? `\n${failed} checks failed.` : "\nAll checks passed.");
process.exit(failed ? 1 : 0);