import { WebSocket } from "ws";

// Checks a running server the way the brief describes: every ball to every client
// within a second, and a full replay after a lost connection.
//   npm --prefix server run loadtest -- https://your-app.onrender.com

const base = (process.argv[2] ?? "http://localhost:4000").replace(/\/$/, "");
const CLIENTS = 50;
const WATCH_MS = 30_000;
const LIMIT_MS = 1000;

interface Seen {
  seq: number;
  at: string;
  receivedAt: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function connect(since?: number) {
  const url = new URL(`${base.replace(/^http/, "ws")}/ws`);
  url.searchParams.set("matchId", "demo");
  if (since !== undefined) url.searchParams.set("since", String(since));
  const socket = new WebSocket(url);
  const seen: Seen[] = [];
  socket.on("message", (data) => {
    const message = JSON.parse(data.toString());
    if (message.type === "ball") {
      seen.push({ seq: message.seq, at: message.at, receivedAt: Date.now() });
    }
  });
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  return { socket, seen };
}

const inOrder = (seqs: number[], first = seqs[0]) =>
  seqs.length > 0 && seqs.every((seq, i) => seq === first! + i);

let failed = false;
function report(ok: boolean, text: string) {
  if (!ok) failed = true;
  console.log(`${ok ? "PASS" : "FAIL"}  ${text}`);
}

console.log(`Testing ${base}. If the server was asleep, waking it takes about a minute.`);
const health = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(120_000) });
report(health.ok, "Health check");

const clients = await Promise.all(Array.from({ length: CLIENTS }, () => connect()));
report(true, `${CLIENTS} clients connected`);

// Give one client a lost connection half way through.
const leaver = clients[0]!;
const watchers = clients.slice(1);
await sleep(WATCH_MS / 2);
leaver.socket.terminate();
const lastSeq = leaver.seen.at(-1)?.seq;
await sleep(WATCH_MS / 2);

report(watchers.every((c) => inOrder(c.seen.map((s) => s.seq))), "No gaps or repeats");

const arrivals = new Map<number, Seen[]>();
for (const { seen } of watchers) {
  for (const item of seen) arrivals.set(item.seq, [...(arrivals.get(item.seq) ?? []), item]);
}
// The first and last ball may have been caught by only some of the clients.
const balls = [...arrivals.entries()].sort(([a], [b]) => a - b).slice(1, -1).map(([, v]) => v);
report(
  balls.length > 0 && balls.every((list) => list.length === watchers.length),
  `${balls.length} balls, each received by every client`,
);
const spread = Math.max(...balls.map((list) => {
  const times = list.map((item) => item.receivedAt);
  return Math.max(...times) - Math.min(...times);
}));
report(spread < LIMIT_MS, `Slowest client was ${spread} ms behind the fastest`);
const delay = Math.max(...balls.flat().map((item) => item.receivedAt - Date.parse(item.at)));
report(delay < LIMIT_MS, `Slowest delivery took ${delay} ms (relies on this computer's clock)`);

if (lastSeq === undefined) {
  report(false, "The client that left had not received a ball");
} else {
  const back = await connect(lastSeq);
  await sleep(6000);
  const seqs = back.seen.map((s) => s.seq);
  report(
    inOrder(seqs, lastSeq + 1) && seqs.at(-1)! >= watchers[0]!.seen.at(-1)!.seq - 1,
    `Reconnect replayed ${seqs.length} balls in order, starting from ${lastSeq + 1}`,
  );
}

console.log(failed ? "\nSome checks failed." : "\nAll checks passed.");
process.exit(failed ? 1 : 0);