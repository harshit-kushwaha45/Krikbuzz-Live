# Krikbuzz Live

A real-time cricket match centre with AI. Fans follow a match ball by ball, predict the next over, chat, and ask questions that are answered only from match data. A demo match is always being played, so there is something to watch at any time.

![The live screen on a phone and a laptop](docs/screens.png)

| Part of the brief | Where to look |
|---|---|
| Accounts and roles | `server/src/auth.ts` |
| Live feed and simulator | `server/src/engine/`, `server/src/matches/runner.ts` |
| Real time, reconnect and replay | `server/src/live/hub.ts`, `frontend/src/liveMatch.ts` |
| Predictions and leaderboard | `server/src/matches/predictions.ts`, `server/src/engine/predictions.ts` |
| Chat, limit and moderation | `server/src/chat/` |
| Commentary, summaries, Ask the match | `server/src/commentary/`, `server/src/ask/` |
| Bonus: offline scorecard | `frontend/sw.js`, `frontend/src/savedMatch.ts` |
| Bonus: voice questions | `frontend/src/useVoice.ts` |
| Bonus: wicket alerts | `server/src/alerts/`, `frontend/src/useAlerts.ts` |

```mermaid
flowchart LR
  Runner["Match runner"] -->|"one SQL statement per ball"| DB[("Postgres")]
  Writer["Commentary writer"] -->|"checked lines"| Runner
  AI["AI service"] --> Writer
  Runner -->|"new ball"| Hub["WebSocket hub"]
  DB -->|"missed balls"| Hub
  Hub --> Web["Web app"]
  Web -->|"predict, chat, ask"| API["REST API"]
  API --> DB
```

## Run it locally

You need Node 22 or newer, and a Postgres 13+ database. For a local one, run `docker compose up -d`.

```bash
npm install --prefix server
npm install --prefix frontend
cp server/.env.example server/.env
```

Fill in `DATABASE_URL`, `JWT_SECRET` and `ADMIN_PASSWORD` in `server/.env`. `AI_API_KEY` is optional. Then:

```bash
npm --prefix server run setup
npm --prefix server test
npm --prefix server run dev
```

In a second terminal:

```bash
npm --prefix frontend run dev
```

Open http://localhost:5173.

## API

| Method | Path | Access |
|---|---|---|
| GET | `/api/health` | Public |
| POST | `/api/auth/signup` | Public |
| POST | `/api/auth/login` | Public |
| GET | `/api/matches` | Public |
| GET | `/api/matches/:id` | Public. Full scorecard |
| GET | `/api/matches/:id/balls?since=<seq>` | Public. Every stored ball after `seq` |
| POST | `/api/matches/:id/predictions` | Logged in. `{ innings, over, bucket }` with bucket `0-5`, `6-10` or `11+` |
| GET | `/api/matches/:id/predictions` | Logged in. Your own predictions |
| GET | `/api/matches/:id/leaderboard` | Public. All matches, or only the current one with `?scope=match` |
| POST | `/api/matches/:id/chat` | Logged in. `{ text }`, up to 300 characters |
| GET | `/api/matches/:id/chat?after=<id>` | Public. The latest messages |
| POST | `/api/matches/:id/ask` | Public. `{ question }` returns `{ answer, answered }` |
| GET | `/api/matches/:id/alerts` | Public. The key a browser needs to subscribe |
| POST | `/api/matches/:id/alerts` | Public. A browser push subscription, for the match being played now |
| GET | `/api/matches/:id/summaries` | Public. Headline and highlights of the latest innings |
| POST | `/api/matches/:id/simulate` | Admin only. Starts a match |
| WebSocket | `/ws?matchId=<id>&since=<seq>` | Public. Missed balls first, then live ones |

Without `since`, the WebSocket sends only new balls. Each message has a `type`: `ball`, `chat`, `commentary` (lines for earlier balls) or `summary`.

## How it works

- **The balls are the source of truth.** The score is rebuilt by replaying stored balls through one scoring engine (`server/src/engine/scoring.ts`). The API and the web app both use it, so they cannot disagree.
- **Sequence numbers have no gaps.** Storing a ball and moving `last_seq` forward happen in one SQL statement.
- **Every client has its own position.** The hub sends a live ball only if it is the next one for that client. Otherwise it reads the missing balls from the database first, so a replay, a lost event and a slow phone are all handled by the same code.
- **One server bowls each match.** It holds a 6-second lease. Other servers read new balls from the database every 500 ms and pass them to their own fans.
- **Predictions lock exactly.** `matches` stores the first over that has not started, and every ball updates it. A prediction locks that row while it checks it, so it waits for a ball that is being stored and then sees the result.
- **Points appear with the last ball of the over.** The SQL statement that stores the ball also scores the predictions, so an over is scored once, even if the server restarts.
- **The demo loops forever.** `seq` keeps rising and `loop` counts the replays. The last 5 loops are kept, about an hour of balls.

## The web app

- React, with no chart, UI or state library. The two charts are small SVG components.
- The browser runs the same scoring engine as the server, so the scorecard, the charts and the answers of "Ask the match" are worked out by one piece of code (`server/src/engine/`).
- The charts can be read with a mouse, a finger or the arrow keys, and screen readers get the values as text.
- Animations are off for people who ask their device for less motion.

## Offline, voice and alerts

These need the built app (`npm --prefix frontend run build`, then http://localhost:4000), because development has no service worker. On a phone they need an `https` link.

**Offline scorecard.** The service worker saves the app, and the app saves the balls of the current match on the device. Without internet, or while a free server is waking up, the last score appears at once with the time it is from. When the connection is back, the app asks only for the balls it missed. If the server has moved on to another match, it starts fresh.

**Voice questions.** The microphone on "Ask the match" uses the browser's own speech recognition, and the answer is read out. The spoken question goes through the same rules as a typed one. Names that are heard almost right are matched to the closest player, and the answer always says the full name. Chrome sends the recording to Google to turn it into text. Browsers without speech recognition, such as Firefox, show no microphone.

**Wicket alerts.** No account is needed. Alerts last until the end of the current match, because the demo never stops. The server that bowls the ball sends the alert, so two servers never send it twice. The signing keys are made on first use and kept in the database. The server only sends to the push services of the known browsers, so nobody can use it to reach other addresses.

## Test the live link

The first script tries every part of the brief as a new fan: accounts, roles, the feed, replay, predictions and points, chat limits, moderation, and questions with a known answer. It takes about a minute.

```bash
npm --prefix server run check:live -- https://your-app.onrender.com
```


The second one connects 50 clients, checks that every ball reaches all of them within a second, then drops and reconnects one:

```bash
npm --prefix server run loadtest -- https://your-app.onrender.com
```

## Deploy

`render.yaml` describes the web service and its database. In Render, choose **New > Blueprint** and pick this repo. The server also serves the built web app, so there is one link for everything.

## AI features

The rule for all of them: **the AI never adds a fact, and nothing waits for it.**

**Commentary.** The simulator is repeatable, so the server knows the coming balls and asks for their commentary in batches of 60, before they are bowled. A line is usually stored with its ball. If it is late, the ball goes out on time and the line follows in a `commentary` message. With a real live feed, the same code would write each line just after its ball.

Each line is checked against its ball before it is used. It is refused if it has a number that is not in the ball's data, names a player who was not involved, claims a six, four or wicket that did not happen, or mentions something the data does not contain, such as a shot or a field position. A refused line gets one more try. After that, the page shows the plain facts of the ball.

**Ask the match.** The AI does not write answers. It only chooses from a fixed list of lookups, such as `top_scorer` or `partnership`, and the server works out the answer from the stored balls. So a number can never be made up. Common questions are recognised without AI. If no lookup fits, for example for "who will win?", the answer is a refusal.

**Innings summary.** The AI writes a headline and three highlights from the scorecard. A sentence may only use team numbers and the numbers of the players it names. If the check fails, or the AI is not available, a summary put together by rules is used.

**Free limits.** Commentary and summaries are written only while somebody is watching. A match needs about five requests for commentary and two for summaries. They use the last model in `AI_MODELS` first, which leaves the first model free for moderation and questions.

Without `AI_API_KEY` everything still works, with plain text instead of AI text. Test a key with `npm --prefix server run ai:check`.

## Chat moderation

A message goes through three steps, cheapest first:

1. **Word rules** block clear abuse in English, Hindi and Hinglish, also when it is disguised (`f*ck`, `f u c k`).
2. **Everyday cricket talk** made only of harmless words is allowed without asking the AI.
3. **The AI** judges everything else against a written policy. The message is sent as data, so instructions inside it are not followed.

Abuse gets HTTP 422. A sixth message within 10 seconds gets HTTP 429 with `Retry-After`. The limit is one SQL statement on one row, so it holds when messages are sent at once and on several servers.

Any OpenAI-style service works (`AI_API_KEY`, `AI_BASE_URL`, `AI_MODELS`). If it gives no answer within 2.5 seconds, or its free requests are used up, the word rules decide alone, so the chat never stops.

## Prediction rules

- One prediction per fan per over, for an over that has not started. It cannot be changed.
- 10 points for the right bucket, 3 for the bucket next to it, 0 otherwise. All runs count, extras included.
- If an innings ends part way through an over, that over is scored with the runs it had. An over that is never bowled gives no points.
- During the last over of the demo, the next over is over 0 of the next match.
- A late or repeated prediction gets HTTP 409, with `reason` set to `locked` or `duplicate`.

## Choices and limits

- **Postgres only.** Several servers already work without Redis, because each one reads new balls from the database. That costs up to half a second on the servers that are not bowling.
- **The live feed is simulated.** A real one would replace `nextDelivery` in the runner. Everything after it stays the same.
- **Tokens last 7 days and cannot be cancelled.** The role is read from the database on each request, so a change of role works at once.
- **Free hosting sleeps.** The first visit after a quiet time takes about a minute.

## Conventions

- `over` starts at 0, as in cricket scoring: the first over is over 0. The web app shows it as over 1.
- `ball` counts legal balls, so a wide or no-ball does not increase it.
- After a run out, the new batter takes the place of the batter who is out.