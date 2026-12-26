# Krikbuzz Live

A real-time cricket match centre with AI. So far: auth and roles, the scoring engine, and a simulator that keeps the `demo` match live.

## Run it locally

You need Node 22 or newer, and a Postgres 13+ database. For a local one, run `docker compose up -d`.

```bash
npm install --prefix server
cp server/.env.example server/.env
```

Fill in `DATABASE_URL`, `JWT_SECRET` and `ADMIN_PASSWORD` in `server/.env`, then:

```bash
npm --prefix server run setup
npm --prefix server test
npm --prefix server run dev
```

The API runs on http://localhost:4000. Open http://localhost:4000/api/matches/demo to see the live scorecard.

## Endpoints

| Method | Path | Access |
|---|---|---|
| GET | `/api/health` | Public |
| POST | `/api/auth/signup` | Public |
| POST | `/api/auth/login` | Public |
| GET | `/api/matches` | Public |
| GET | `/api/matches/:id` | Public. Full scorecard |
| GET | `/api/matches/:id/balls?since=<seq>` | Public. Every stored ball after `seq` |
| POST | `/api/matches/:id/simulate` | Admin only. Starts a match |

## How the live match works

- **The balls are the source of truth.** The score is rebuilt by replaying stored balls through one scoring engine (`server/src/engine/scoring.ts`), so the scorecard and the feed cannot disagree.
- **Sequence numbers have no gaps.** Storing a ball and moving `last_seq` forward happen in one SQL statement.
- **One server bowls each match.** It holds a 6-second lease. If it stops, another server continues from the last stored ball.
- **The demo loops forever.** `seq` keeps rising and `loop` counts the replays. The last 5 loops are kept, about an hour of balls.

## Conventions

- `over` starts at 0, as in cricket scoring: the first over is over 0.
- `ball` counts legal balls, so a wide or no-ball does not increase it.
- After a run out, the new batter takes the place of the batter who is out.