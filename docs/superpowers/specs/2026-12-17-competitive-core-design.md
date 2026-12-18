# Competitive Core Design — 2026‑12‑17

## Product Direction
**Production competitive core** – a dependable rated‑play loop that feels like a modern online chess service (Lichess‑style) while staying grounded in the existing Durable‑Object + D1 architecture. The goal is a complete, trustworthy competitive experience for signed‑in users, with a clean upgrade path to richer features later.

## Scope Overview
| Phase | What’s delivered | Why it matters |
|------|------------------|----------------|
| **Phase 1 – Rated Foundations** | • Glicko‑2 rating state stored per user **and time‑control pool**<br>• Rating change after every finished **rated Quick Play** game<br>• Visible rating delta on the post‑game recap screen<br>• “Play again / Find new opponent” flow that re‑queues the player with their current rating | Gives every competitive game meaning; players can see progress and return for more. |
| **Phase 2 – Matchmaking** | • Quick‑Play picker rewired to the shared time‑control module (Unlimited excluded)<br>• One rating-aware pool per time‑control (1+0, 3+0, 5+0, 10+0, 15+10)<br>• Search window widens with wait time; colors assigned after pairing<br>• On‑match creation mirrors `POST /api/games` (DO init + D1 row)<br>• Both players redirected to `/game/:id` | Replaces the ad‑hoc polling with a production‑grade queue. |
| **Phase 3 – Game‑Lifecycle Polish** | • Server‑authoritative clock with low‑/critical‑color warnings<br>• Promotion picker overlay on pawn promotion (already present, now fully wired)<br>• Draw‑offer/accept/decline flow hardened: only seated players may offer/decline, UI shows per‑player state, decline notifies the offerer<br>• Resign flow: seated‑only, broadcasts result, updates rating, ends game<br>• Rematch flow: serialized via `rematchLock` promise, resets board, re‑queues both players if desired<br>• Toast messages replace `alert()` for all transient UI errors | Improves reliability, reduces bugs, and matches the polish of established services. |
| **Phase 4 – Discovery & Retention** | • Profile page showing total games, wins/losses/draws, win‑rate, recent games, abandonments<br>• History page with filters (all / wins / losses / draws), date range, search opponent name<br>• Live games list showing opponent name, connected count, time control, moves<br>• “Challenges” (invite‑link) flow unchanged for guests; signed‑in creators may pick side and optionally set a rating‑appropriate time control | Keeps players informed, helps them find new opponents, and encourages repeat play. |
| **Phase 5 – Trust & Safety** | • Per‑socket sliding‑window rate‑limit (20 msgs / 10 s) in `game-room.ts`<br>• Draw‑reason enrichment: add `"insufficient_material"` to `GameOverPayload.reason` union<br>• Graceful handling of cold‑DO recovery: match records stored in DO storage, never re‑queue an unexpired match<br>• Seat‑claim persistence: `seatClaims` survive disconnects; re‑seating only via handle/userId match | Protects the service from abuse and ensures a stable experience across reconnects. |

## Goals (non‑exhaustive)
1. **Every finished rated Quick Play game updates both signed-in players’ pool ratings**, and the UI reflects each player’s change immediately.
2. **Quick‑Play pairs users of similar skill** (via Glicko‑2) within the same time‑control pool, widening the acceptable rating range as wait time grows.
3. **The game‑page feels production‑ready**: clocks, sounds, promotion, draw/resign, flip board, and all transient UI uses toasts.
4. **Discovery tools** (profile, history, live list) let players find opponents, review past games, and track progress.
5. **Trust & safety primitives** (rate limits, draw reasons, DO‑storage recovery) keep the service robust as usage grows.

## Non‑Goals
- Full tournament system, team modes, or puzzle rush (deferred to later sprints).
- Guest rating or ELO (only signed‑in users have ratings).
- Rated challenge links, unlimited games, cancellations, abandoned games, or games without two signed‑in players. These are explicitly **unrated** and never change a rating.
- Real‑time chat or emotes (Phase 4 adds only text‑based discovery).
- New DB schema beyond the existing `games`, `moves`, `users` tables.

## Constraints
- **Cloudflare Workers + Durable Objects + D1** – no external databases.
- **Existing JWT session cookie** – no new auth surface.
- **Additive only** – new modules, routes, and pages; existing guest flow untouched.
- **One new migration** (`0006_add_ratings.sql`) for rating state and per-game rating audit fields.
- **No new runtime dependencies** – all logic stays in existing TS/TSX, using `chess.js`, `chessground`, and Web Audio for sounds.
- **Test gate**: `pnpm run test`, `pnpm run typecheck`, `pnpm run build` must pass unchanged.

## Data Model Evolution
### New table: `user_ratings` (migration `0006_add_ratings.sql`)
```sql
CREATE TABLE user_ratings (
  user_id INTEGER NOT NULL REFERENCES users(id),
  pool_key TEXT NOT NULL,
  rating REAL NOT NULL DEFAULT 1500,
  rd REAL NOT NULL DEFAULT 350,
  volatility REAL NOT NULL DEFAULT 0.06,
  games_played INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, pool_key)
);
```
`pool_key` is the canonical time-control key (`1+0`, `3+0`, `5+0`, `10+0`, `15+10`). Ratings are pool-specific, so playing Bullet does not change a Rapid rating.

### New columns on `games` (migration `0006_add_ratings.sql`)
```sql
ALTER TABLE games ADD COLUMN rated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN rating_pool TEXT;
ALTER TABLE games ADD COLUMN white_rating_before REAL;
ALTER TABLE games ADD COLUMN black_rating_before REAL;
ALTER TABLE games ADD COLUMN white_rating_after REAL;
ALTER TABLE games ADD COLUMN black_rating_after REAL;
ALTER TABLE games ADD COLUMN white_rating_delta INTEGER;
ALTER TABLE games ADD COLUMN black_rating_delta INTEGER;
```
Separate white/black fields preserve each participant’s exact change. `games` is the durable audit record, so recap deltas remain visible after reconnects and in history.

### Rating-change computation (Glicko‑2)
- Use the standard Glicko‑2 formulas (published, no external lib needed).
- A game is rated only when it was created by Quick Play, uses a supported timed pool, both players are signed in, and it finishes with a decisive result or an agreement draw. Timeout, resignation, and mutual agreement are rated according to normal chess scoring; abandonment/cancellation is not rated.
- After a rated game, both players’ ratings, RD, and volatility are updated from their pre-game state and the opponent’s state.
- The update and game audit fields are committed atomically in one D1 batch. A repeated game-over notification must not apply the rating update twice.
- The client receives both players’ before/after values and deltas in the `game_over` payload; the UI shows “You gained/lost X rating”.

## Architecture Overview
```
Browser ──HTTP──> Worker (app.ts)
   │                ├─ /play          → time‑control picker → Quick‑Play queue (MatchQueue DO)
   │                ├─ /api/quickplay/join / status / cancel   (HTTP to MatchQueue DO)
   │                ├─ /game/:id      → GameRoom DO (per‑game state, clocks, moves)
   │                ├─ /profile        → protected page (user stats, history, live games)
   │                └─ /history        → protected page (filtered game list)
   └─ WS upgrades proxied to GameRoom DO (ws-proxy.ts)
```
- **MatchQueue DO** (new class, similar pattern to `GameRoom`) holds waiters per time‑control pool, selects compatible opponents using pool ratings, and returns `{gameId, yourPlayerId, yourColor}` to both pollers. (It extends the existing `MatchQueue` rather than introducing a second queue class.)
- **Matchmaking window**: initial tolerance is ±100 rating points. After 30 seconds it widens to ±200, after 60 seconds to ±400, and after 120 seconds to ±800. A waiter must still match within the same time-control pool; if no compatible opponent exists, the queue keeps searching and shows the elapsed wait time. Color is assigned only after the pair is found, so a player’s White/Black rating does not affect whether they can pair.
- **Rematch semantics**: a rematch creates a **new rated game ID**, swaps colors, appears separately in history, and gets an independent rating update. The existing same-room reset may remain only as an internal preparation step; it is not the durable game identity.
- **Challenge time controls**: challenges remain unrated and impose no rating restriction. The picker may later recommend a time control from the creator’s pool ratings, but recommendation is advisory only.
- **GameRoom DO** unchanged except for the new rate‑limit, draw‑reason, and rematch‑lock additions.
- **D1** stores games, moves, users; rating state lives in `users` table (updated via DO `state.storage`).
- **Client** unchanged except for new UI components (rating recap, matchmaking picker, toast‑based errors).

## UX Flow (Phase 1‑3)
1. **Landing** – signed‑in user sees “Quick Play” button → navigates to `/play`.
2. **Picker** – cards for each eligible time control (1+0 … 15+10). Unlimited is shown but disabled/non‑matchable.
3. **Join** – user clicks a card → `POST /api/quickplay/join {timeControl}` → MatchQueue DO adds waiter.
4. **Searching** – page polls `/api/quickplay/status` every 1.5 s; shows “Searching…” with Cancel.
5. **Match** – when a compatible waiter exists, DO creates a game, sets both seat handles, returns `{gameId, yourPlayerId, yourColor}`; client navigates to `/game/:id?from=quickplay`.
6. **Game** – standard board, clocks, sounds, promotion, draw/resign, rematch.
7. **Post‑game** – `game_over` payload contains final board, result, rating change for both players. UI shows a recap: “You won! +12 rating” / “You lost –8 rating”. Buttons: **Rematch**, **Find new opponent**, **Profile**.
8. **Rematch** – if both click “Rematch”, the `rematchLock` serialises the request, a new game ID is created with colors swapped, and both players are routed to the new game with independent history and rating records.
9. **Find new opponent** – sends a cancel + re‑queues the player with their current pool rating in the MatchQueue DO.

## Trust & Safety (Phase 4‑5)
- **Rate limit**: each socket tracks recent message timestamps; if >20 gameplay messages in 10 s, the server replies with WS `error` code and the client shows a transient toast (“Too many requests – please slow down”). The server continues applying normal game rules: the clock is **not paused**, and a rejected message has no game effect. Ping/pong and protocol keepalive traffic do not count toward the gameplay budget.
- **Draw reason**: when `isInsufficientMaterial` is true, the `GameOverPayload.reason` string is `"insufficient_material"` instead of the generic `"fifty_move"`.
- **Cold‑DO recovery**: MatchQueue and GameRoom persist their waiters/seats in `state.storage`; on DO restart the stored data is loaded, so a player’s queue position survives a cold start.
- **Seat claims**: once a seat is claimed (via userId or handle), it stays reserved for the game’s life. Re‑seating only occurs when the original holder reconnects first, or when a new handle/userId matches an empty seat.

## Rollout Plan
| Milestone | Target | Success Criteria |
|-----------|--------|------------------|
| **M1** – Rating foundation | 2 weeks after design approval | `pnpm run test` passes; rating change appears on post‑game recap; no DB schema errors. |
| **M2** – Matchmaking picker | 3 weeks after M1 | Quick‑Play page uses shared time‑control module; FIFO pool per preset; random color on match; no cross‑pool matches. |
| **M3** – Game‑lifecycle polish | 4 weeks after M2 | Promotion picker fully wired; draw/resign/rematch flows hardened; rate‑limit active; toast replaces all `alert()` calls. |
| **M4** – Discovery & retention | 5 weeks after M3 | Profile page shows wins/losses/draws, win‑rate, recent games; History page filters and search work; Live list shows connected count. |
| **M5** – Trust & safety | 6 weeks after M4 | Rate‑limit enforced; draw reason “insufficient_material” appears; cold‑DO recovery test passes. |

## Builder Checklist (what a fresh subagent would need)
- Verify that the Glicko‑2 formulas are correctly implemented without external libs.
- Confirm that the new `users` columns and migration `0006_add_rating.sql` are compatible with existing D1 migrations.
- Ensure the MatchQueue DO’s storage schema (waiter list, TTL) does not conflict with the existing GameRoom storage keys.
- Validate that the rate‑limit sliding window uses per‑socket `messageTimestamps` and does not break existing WebSocket message handling.
- Check that the draw‑reason enrichment does not clash with existing `GameOverPayload.reason` handling in `protocol.ts` and the client UI.
- Verify that the `rematchLock` promise chain pattern is safe across the `await` points in `handleRematch` and that concurrent clicks cannot corrupt game state.
- Review that all new UI components (rating recap, matchmaking picker, toast‑based error messages) respect the existing Tailwind theme and accessibility guidelines.
- Ensure that the design does not require any new npm packages or asset files.

*If any of the above items cannot be answered definitively, the design will be revised before the builder check is considered complete.*

## Approval
> **Please reply “approved”** if the design direction, scope, constraints, and rollout plan meet your expectations. Once approved, I will invoke the builder‑check subagent, then begin the implementation of Phase 1 (rating foundation) and the accompanying UI updates.
