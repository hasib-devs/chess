# Chess — Realtime Multiplayer Chess

Realtime multiplayer chess on Cloudflare Workers. Create a game, share the link, play with live move sync and chess clocks. Sign in with Google to carry your identity across games.

- **Live:** https://chess.talash.workers.dev
- **Stack:** React Router v8 (SSR) · TypeScript (strict) · Tailwind CSS v4 · chess.js (rules) · chessground (board) · Cloudflare Workers + Durable Objects + D1

## Features

- **Guest play** — create a game (Unlimited, presets 1+0 … 15+10, or custom) and share the link; no account required
- **Realtime gameplay** — moves, clocks, checkmate/draw detection synced over WebSocket, with reconnect support
- **Google sign-in** — OAuth (sole auth method), session in an HttpOnly cookie, protected `/profile`
- **Games linked to users** — authenticated players are recorded as `white_user_id` / `black_user_id` on the game
- **Persistence** — game state (FEN/PGN, status) in D1, active rooms in Durable Object storage

## Getting Started

Install dependencies (this repo uses pnpm):

```bash
pnpm install
```

### Local Secrets

Local runs read secrets from `.dev.vars` (git-ignored). Copy the committed example and fill in values:

```bash
cp .dev.vars.example .dev.vars
```

Production values live in Wrangler secrets — set them with `pnpm wrangler secret put <NAME>` for each of:

| Name | Purpose |
|---|---|
| `AUTH_SECRET` | HS256 signing key for session JWTs (32+ bytes, base64) |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret |

### Development

Start the dev server with HMR:

```bash
pnpm run dev
```

Available at `http://localhost:5173`.

## Commands

| Command | What it does |
|---|---|
| `pnpm run dev` | Dev server on `:5173` (Workers runtime) |
| `pnpm run test` | Vitest suite (`test/`) |
| `pnpm run typecheck` | Wrangler types + React Router typegen + `tsc -b` |
| `pnpm run build` | Production build |
| `pnpm run deploy` | Build and deploy to Cloudflare |

## Architecture

```
Browser ──HTTP──> Worker (workers/app.ts)
   │                ├── React Router SSR routes (app/routes/)
   │                │     /            create game + sign-in entry
   │                │     /auth        sign-in page · /auth/google · /auth/callback · /auth/logout
   │                │     /profile     protected user page
   │                │     /game/:id    game client (board, clocks, WebSocket)
   │                │     /api/games   game create / read
   │                └── WS upgrades proxied to GameRoom (workers/ws-proxy.ts)
   └──WebSocket──> GameRoom Durable Object (app/lib/game-room.ts)
                    per-game room: chess.js state, clocks, player socket map
   D1 (chess-db-prod): games · moves · users + white_user_id / black_user_id FKs
```

Schema migrations live in `migrations/` (0001–0005). Apply locally with:

```bash
pnpm wrangler d1 migrations apply chess-db-prod --local
```

## Deployment

```bash
pnpm run deploy
```

Preview a version before promoting:

```bash
pnpm exec wrangler versions upload
pnpm exec wrangler versions deploy
```

## Docs

- [Google OAuth design (spec)](docs/superpowers/specs/2026-12-13-google-auth.md) — implemented; decisions and non-goals
- [Google OAuth implementation plan](docs/superpowers/plans/2026-12-13-google-auth.md) — task-by-task plan
- [SDD progress ledger](.superpowers/sdd/2026-12-13-google-auth/progress.md) — per-task completion evidence

---

Built with ❤️ using React Router and Cloudflare Workers.