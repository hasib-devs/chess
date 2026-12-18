# Quick Play — Matchmaking Design

**Date:** 2026-12-14
**Status:** Draft — pending approval
**Scope:** Authenticated one-click pairing. No ratings.

---

## Intent & Why

Signed-in users currently get nothing over guests beyond a profile. Quick Play turns the account into a way to **get a game immediately**: one click, get paired with another signed-in user, play. This is spec open question #1 from the Google OAuth design ("Add Quick Play button ( authenticated only) — stub for matchmaking").

## Goals

- **Quick Play button** for authenticated users (landing + `/play`); guests get a sign-in prompt instead
- **Lobby DO** (`MatchQueue`) pairs waiters FIFO **per time control** (10min / 15min pools, never cross-matched)
- **`/play` page**: time-control picker → "Searching…" state (poll ~1.5s) with Cancel; redirects to `/game/:id` on match
- **On match**: game created exactly like `POST /api/games` (DO init + D1 row) with both `white_user_id`/`black_user_id` set; colors assigned randomly; both players redirected
- **Single-device guard**: one queue entry per user; a user with a live match is returned that match, never queued twice

## Non-Goals

- Ratings / ELO / win-loss records exposed in UI
- Guest quick play (guests keep the share-link flow)
- WebSocket push for matches (polling for now)
- Cross-time-control matching, team modes, friend invitations
- A D1-backed queue or cross-DO registry — one DO owns the queue; no migrations

## Anti-Goals (failure even if it "works")

- Two queue tabs for the same user pairing with each other
- A 10min player matched against a 15min player
- A waiter left paired but never told (silent hang on `/play`)
- An evicted/cold DO re-queueing an already-matched player into a second game

## Constraints

- Auth: existing JWT session cookie; no new auth surface
- No new migrations (queue lives in the DO's own storage; `games`/`users` schemas already carry user FKs)
- Cloudflare Workers + Durable Objects only; same test style as the rest of the suite (vitest, mocked `cloudflare:workers` + DO stubs)
- Additive only: new DO class, new routes, new page; existing guest flow untouched

## Approaches

| # | Approach | Trade-off |
|---|---|---|
| 1 | **Lobby DO** — one `MatchQueue` DO holds waiters (memory + `state.storage`); join/status/cancel over HTTP | Atomic pairing for free; new DO class + binding; queue is per-DO (no global registry) |
| 2 | D1 table + worker pairing | No new DO, but stale rows + join races need hand-rolled mutual exclusion |
| 3 | WebSocket lobby | Instant match push, but new protocol surface before ratings exist |

**Picked: #1** — smallest new surface that gets correct pairing; the repo already runs DOs per game, and (2)'s race/cleanup bugs are exactly what a single-writer DO eliminates. (3) is premature.

## The How (decided with the user)

- **Pairing**: FIFO within a time-control pool; DO pairs the newest compatible waiter with the oldest one. `userId` is the queue identity (one entry per user).
- **On pair**: DO generates `gameId` + `whitePlayerId`/`blackPlayerId`, calls `GameRoom` init via `CHESS_ROOM` stub, inserts the D1 `games` row with both user IDs, returns `{ gameId, yourPlayerId, yourColor }` to both pollers.
- **Color**: random per match.
- **Routes**: `GET /play` (loader requires session, redirects to `/auth/google?redirect=/play` if absent; hosts the time-control picker); `POST /api/quickplay/join` (body: timeControl), `GET /api/quickplay/status`, `POST /api/quickplay/cancel`.
- **UX flow**: landing "Quick Play" → `/play` picker → join → same page flips to "Searching…" + Cancel, polls status; on `matched` the client stores `playerId` in sessionStorage (same as guest flow) and navigates to `/game/:id`.
- **Guests**: Quick Play entry point shows a sign-in CTA instead of the picker (they keep the share-link flow).

## Decisions settled at design review

- **Match durability (review rank 1)**: waiters and match records are written to the DO's `state.storage`, not memory only. `status` checks storage before memory and **never re-queues a user holding an unexpired match record** — on a cold/evicted DO the record survives and the waiter lands in their existing game. This is what keeps the "paired but never told" and "second game" anti-goals dead.
- **Re-join semantics (review rank 2)**: `join` with an existing unexpired match record returns that match (client redirects into the live game) instead of erroring or double-queueing. Match records carry a **TTL** so memory/storage can't grow forever — builder's call on the value (e.g. 2h), and the record is cleared when a game ends if that plumbing turns out cheap.
- **Time control choice (review rank 3)**: one "Quick Play" entry on the landing; `/play` hosts the picker as a pre-join step and becomes the searching page after join. No default pool, no separate buttons.

## Left to the builder

- Exact DO method shape and internal maps; match-record TTL value
- Poll interval and "Searching…"/"Cancel"/picker copy
- Empty-queue and DO-cold-start states on `/play` (storage-backed recovery is specified, UX copy is not)
- Test layout (extend `test/` following `game-user-integration.test.ts` DO-mock pattern)