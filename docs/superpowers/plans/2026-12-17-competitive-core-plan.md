# Competitive Core Implementation Plan — 2026‑12‑17

## Overview
This plan breaks the **Competitive Core Design** into concrete, testable tasks. Each phase is a vertical slice that can be demoed, tested, and shipped independently. The plan respects the existing constraints (Cloudflare Workers + D1, additive only, one new migration) and the test gate (`pnpm run test`, `pnpm run typecheck`, `pnpm run build`).

---

## Phase 1 – Rating Foundations (≈ 1 week)

| # | Task | Owner | Artifact | Verification |
|---|------|-------|----------|--------------|
| 1.1 | Add `user_ratings` table migration `0006_add_ratings.sql` | Builder | D1 migration file | `pnpm wrangler d1 migrations apply chess-db-prod --local` succeeds; `pnpm run typecheck` passes |
| 1.2 | Implement Glicko‑2 rating update helper (`app/lib/rating.ts`) | Builder | `rating.ts` with `updateRating(rating, rd, volatility, opponent, result)` | Unit test: rating changes match published Glicko‑2 formulas (within 0.01) |
| 1.3 | Wire rating storage into `GameRoom` load/persist (`game-room.ts`) | Builder | Modified `loadFromStorage` / `persistSeats` (now also `user_ratings`) | `pnpm run typecheck` passes; local migration test runs without errors |
| 1.4 | Extend `GameRoom.fetch("/status")` to return rated flag and current pool ratings | Builder | `status` response schema change | API test: `/api/game/:id/status` returns `rated: true` and `poolRatings` for signed‑in users |
| 1.5 | Add rating recap UI component (`app/components/PostGameRecap.tsx`) | Builder | React component showing “You gained/lost X rating” | Visual test in dev server; no TypeScript errors |
| 1.6 | Wire post‑game `game_over` payload to include both players’ before/after ratings and deltas | Builder | `protocol.ts` `GameOverPayload` extended; `game-room.ts` computes and sends deltas | End‑to‑end: after a rated Quick Play game, the recap screen shows correct delta |

### Phase 1 Deliverables
- Migration `0006_add_ratings.sql` creates `user_ratings` table and adds rating columns to `games`.
- `app/lib/rating.ts` exports pure Glicko‑2 update function.
- `GameRoom` stores/loads per‑user per‑pool ratings from D1 storage.
- Post‑game recap UI appears after every rated Quick Play game and shows the correct delta.
- All existing tests pass; typecheck and build succeed.

---

## Phase 2 – Matchmaking (≈ 1 week)

| # | Task | Owner | Artifact | Verification |
|---|------|-------|----------|--------------|
| 2.1 | Extend `MatchQueue.join` with rating‑aware pairing logic (`app/lib/match-queue.ts`) | Builder | Modified `join` method: rating tolerance, pool‑specific waiters | Unit test: same‑pool waiters within ±100 rating pair; after 30s tolerance widens to ±200 |
| 2.2 | Add `MatchQueue.status` enrichment with wait‑time elapsed | Builder | `status` response includes `waitTimeMs` | API test: polling shows elapsed seconds since join |
| 2.3 | Rewire `/play` picker to use shared time‑control module (already in `time-controls.ts`) | Builder | `Play` component uses `TIME_CONTROLS.filter(isQuickPlayEligible)` | Visual: picker shows 1+0 … 15+10 cards; Unlimited disabled |
| 2.4 | Add MatchQueue DO storage keys for per‑pool waiters (`match-queue.ts`) | Builder | `WAITERS_KEY` now includes `pool_key` | `pnpm run typecheck` passes; migration test runs |
| 2.5 | Implement cold‑DO recovery: waiters persisted in `state.storage` (already partially present) | Builder | Verify `load()` filters by `WAIT_TTL_MS` and persists | Local test: simulate DO evict/recreate; waiter survives |

### Phase 2 Deliverables
- `MatchQueue.join` uses pool‑specific waiters and rating tolerance that widens with wait time.
- `/play` picker displays eligible time controls; Unlimited is excluded from matchmaking.
- `MatchQueue.status` returns wait‑time information.
- Cold‑DO recovery preserves waiter state.

---

## Phase 3 – Game‑Lifecycle Polish (≈ 1 week)

| # | Task | Owner | Artifact | Verification |
|---|------|-------|----------|--------------|
| 3.1 | Harden draw‑offer/accept/decline: only seated players may offer/decline; decline notifies the offerer (`game-room.ts`, `protocol.ts`) | Builder | New protocol messages `draw_offer`, `draw_accept`, `draw_decline` carry `from: 'w' | 'b'`; UI shows per‑player offer state | Unit test: spectator cannot offer draw; decline sends WS event to offerer |
| 3.2 | Harden resign: seated‑only, broadcasts result, updates rating, ends game (`game-room.ts`) | Builder | `handleResign` guards with `seats[color]` check; calls rating update; broadcasts `game_over` | Unit test: only player on turn can resign; rating delta appears in recap |
| 3.3 | Add `rematchLock` promise chain to serialize concurrent rematch clicks (`game-room.ts`) | Builder | `rematchLock` initialized as `Promise.resolve()`; awaited at start of `handleRematch` | Test: two simultaneous clicks queue; only first proceeds, second re‑queues for new game |
| 3.4 | Replace all `alert()` calls with `Toast` component (`Toast.tsx` already exists) | Builder | Search/replace `window.alert(` with toast calls in `game-room.ts`, `play.tsx`, `game.$id.tsx` | Lint rule: no `alert` in source; all toasts have dismiss after 4s |
| 3.5 | Promotion picker fully wired (already present, now with rating‑aware behavior) | Builder | No changes needed if already functional; add test coverage | Test: pawn reaching last rank shows picker; selecting a piece sends move |

### Phase 3 Deliverables
- Draw/resign/rematch flows are seat‑guarded and rating‑aware.
- No `alert()` calls remain; all transient errors use `Toast`.
- Rematch serialization prevents state corruption.
- Promotion picker test coverage added.

---

## Phase 4 – Discovery & Retention (≈ 1 week)

| # | Task | Owner | Artifact | Verification |
|---|------|-------|----------|--------------|
| 4.1 | Extend `Profile` page with wins/losses/draws/abandonments, win‑rate, recent games (`app/routes/profile.tsx`) | Builder | Profile shows stats from `getGameStats`; recent games list from `getHistoryPage` | Visual test: profile page renders correctly for signed‑in user |
| 4.2 | Enhance `History` page with filters (all / wins / losses / draws), date range, search opponent name (`app/routes/history.tsx`) | Builder | Filter state, URL params, `filterHistorySearch` usage | Test: filtering by “wins” only shows won games; date range narrows list |
| 4.3 | Add `Live` page showing opponent name, connected count, time control, moves (`app/routes/live.tsx`) | Builder | `enrichLiveGames` integration; connected count from DO `CHESS_ROOM` stub | Visual: live list shows games with “3 connected” badge |
| 4.4 | Wire profile stats to rating system: total games, wins/losses/draws per pool (`getGameStats`) | Builder | `getGameStats` now includes `gamesPlayed` per pool from `user_ratings` | API test: `/api/profile` returns correct pool‑specific stats |

### Phase 4 Deliverables
- Profile page displays per‑pool rating stats and recent games.
- History page filters and search work correctly.
- Live list shows connected opponent count and basic game info.

---

## Phase 5 – Trust & Safety (≈ 3 days)

| # | Task | Owner | Artifact | Verification |
|---|------|-------|----------|--------------|
| 5.1 | Implement per‑socket sliding‑window rate limit (20 msgs / 10s) in `GameRoom.handleMessage` (`game-room.ts`) | Builder | `messageTimestamps` map per socket; reject with WS `error` code beyond budget | Test: >20 messages in 10s triggers error code; toast appears; clock stays running |
| 5.2 | Add `"insufficient_material"` draw reason to `GameOverPayload.reason` union (`protocol.ts`) | Builder | New reason string; client UI shows it alongside other draw reasons | Test: insufficient material game over shows correct reason |
| 5.3 | Verify cold‑DO recovery: MatchQueue and GameRoom persist waiters/seats in `state.storage` | Builder | Simulate DO eviction/recreation; waiter/match survives | Test: after restart, player retains queue position |

### Phase 5 Deliverables
- Rate limit enforced; abusive sockets get error + toast; game continues.
- Draw reason “insufficient_material” appears correctly.
- Cold‑DO recovery tested and working.

---

## Migration Script (`0006_add_ratings.sql`)

```sql
-- 1. Create user_ratings table
CREATE TABLE IF NOT EXISTS user_ratings (
  user_id INTEGER NOT NULL REFERENCES users(id),
  pool_key TEXT NOT NULL,
  rating REAL NOT NULL DEFAULT 1500,
  rd REAL NOT NULL DEFAULT 350,
  volatility REAL NOT NULL DEFAULT 0.06,
  games_played INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, pool_key)
);

-- 2. Add rating audit columns to games
ALTER TABLE games ADD COLUMN IF NOT EXISTS rated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN IF NOT EXISTS rating_pool TEXT;
ALTER TABLE games ADD COLUMN IF NOT EXISTS white_rating_before REAL;
ALTER TABLE games ADD COLUMN IF NOT EXISTS black_rating_before REAL;
ALTER TABLE games ADD COLUMN IF NOT EXISTS white_rating_after REAL;
ALTER TABLE games ADD COLUMN IF NOT EXISTS black_rating_after REAL;
ALTER TABLE games ADD COLUMN IF NOT EXISTS white_rating_delta INTEGER;
ALTER TABLE games ADD COLUMN IF NOT EXISTS black_rating_delta INTEGER;

-- 3. Backfill existing games: rated = 0 (unrated), rating_pool = NULL
-- (No data migration needed for existing games; new games set on creation.)
```

### Verification Checklist (run after each phase)
- `pnpm run test` — all Vitest suites pass
- `pnpm run typecheck` — no TypeScript errors
- `pnpm run build` — production build succeeds
- Local migration test: `pnpm wrangler d1 migrations apply chess-db-prod --local` succeeds
- Manual dev‑server check: Quick Play → match → post‑game recap shows rating delta; draw/resign/rematch behave correctly.

---

## Rollout Sequence
1. **M1** – Phase 1 (rating foundations) merged → deploy to preview → verify rating recap appears.
2. **M2** – Phase 2 (matchmaking) merged → deploy → verify Quick Play pairs players and rating tolerance widens.
3. **M3** – Phase 3 (game‑lifecycle polish) merged → deploy → verify draw/resign/rematch/toast changes.
4. **M4** – Phase 4 (discovery & retention) merged → deploy → verify profile/history/live pages.
5. **M5** – Phase 5 (trust & safety) merged → deploy → verify rate limit and draw reason.

After each milestone, the full test/typecheck/build gate must pass before proceeding.
