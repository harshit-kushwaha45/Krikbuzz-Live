# Krikbuzz Live

A real-time cricket match centre with AI. Phase 1 covers the database schema, auth and roles.

## Run it locally

You need Node 22 or newer, and Docker or any Postgres 13+ database.

```bash
docker compose up -d
cd server
npm install
cp .env.example .env
```

Fill in `JWT_SECRET` and `ADMIN_PASSWORD` in `server/.env`, then:

```bash
npm run setup
npm test
npm run dev
```

The API runs on http://localhost:4000.

## Endpoints so far

| Method | Path | Access |
|---|---|---|
| GET | `/api/health` | Public |
| POST | `/api/auth/signup` | Public |
| POST | `/api/auth/login` | Public |
| GET | `/api/matches` | Public |
| POST | `/api/matches/:id/simulate` | Admin only (returns 501 until Phase 2) |