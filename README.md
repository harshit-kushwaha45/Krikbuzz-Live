# Krikbuzz Live

A real-time cricket match centre with AI. So far: auth and roles, the scoring engine, an always-live `demo` match, a scoreboard that updates on every ball, and a prediction game with a live leaderboard.

## Run it locally

You need Node 22 or newer, and a Postgres 13+ database. For a local one, run `docker compose up -d`.

```bash
npm install --prefix server
npm install --prefix frontend
cp server/.env.example server/.env
```

Fill in `DATABASE_URL`, `JWT_SECRET` and `ADMIN_PASSWORD` in `server/.env`, then:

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
| POST | `/api/matches/:id/simulate` | Admin only. Starts a match |
| WebSocket | `/ws?matchId=<id>&since=<seq>` | Public. Missed balls first, then live ones |

Without `since`, the WebSocket sends only new balls.

## How it works

- **The balls are the source of truth.** The score is rebuilt by replaying stored balls through one scoring engine (`server/src/engine/scoring.ts`). The API and the web app both use it, so they cannot disagree.
- **Sequence numbers have no gaps.** Storing a ball and moving `last_seq` forward happen in one SQL statement.
- **Every client has its own position.** The hub sends a live ball only if it is the next one for that client. Otherwise it reads the missing balls from the database first, so a replay, a lost event and a slow phone are all handled by the same code.
- **One server bowls each match.** It holds a 6-second lease. Other servers read new balls from the database every 500 ms and pass them to their own fans.
- **Predictions lock exactly.** `matches` stores the first over that has not started, and every ball updates it. A prediction locks that row while it checks it, so it waits for a ball that is being stored and then sees the result.
- **Points appear with the last ball of the over.** The SQL statement that stores the ball also scores the predictions, so an over is scored once, even if the server restarts.
- **The demo loops forever.** `seq` keeps rising and `loop` counts the replays. The last 5 loops are kept, about an hour of balls.

## Test the live link

This connects 50 clients, checks that every ball reaches all of them within a second, then drops and reconnects one:

```bash
npm --prefix server run loadtest -- https://your-app.onrender.com
```

## Deploy

`render.yaml` describes the web service and its database. In Render, choose **New > Blueprint** and pick this repo. The server also serves the built web app, so there is one link for everything.

## Prediction rules

- One prediction per fan per over, for an over that has not started. It cannot be changed.
- 10 points for the right bucket, 3 for the bucket next to it, 0 otherwise. All runs count, extras included.
- If an innings ends part way through an over, that over is scored with the runs it had. An over that is never bowled gives no points.
- During the last over of the demo, the next over is over 0 of the next match.
- A late or repeated prediction gets HTTP 409, with `reason` set to `locked` or `duplicate`.

## Conventions

- `over` starts at 0, as in cricket scoring: the first over is over 0. The web app shows it as over 1.
- `ball` counts legal balls, so a wide or no-ball does not increase it.
- After a run out, the new batter takes the place of the batter who is out.