# Game-playing bugfixes — design doc

Date: 2026-12-17
Status: Proposed (awaiting approval)

## Intent

Fix five correctness/stability bugs in the chess game-playing surface identified in the deep review: duplicate move persistence, ghost-seat stuck games, mislabeled draw reason, missing WebSocket rate limiting, and non-serialized rematch handling.

## Goals

- Each finished game persists its moves exactly once.
- A seat claimed but never connected in a pre-game lobby releases so the game isn't stuck.
- Draw-by-insufficient-material reports the correct reason string.
- WebSocket message floods cannot trivially disrupt a game.
- Concurrent rematch clicks cannot corrupt game state.

## Non-goals

- New UI features, new game modes, or lobby redesign.
- Changing the DB schema (all fixes work within existing tables).
- Full abandonment/timeout cleanup mid-game (out of scope; handled separately).

## Constraints

- GameRoom Durable Object is single-threaded per DO but yields at `await` DB points — serialization must be explicit.
- Seat handles are persisted client-side in sessionStorage scoped per game; re-seating must keep working.
- `seatClaims` remains sticky across disconnects for re-seating; only pre-game unstarted claims may be released.

## Approaches considered

### Fix 1 — Duplicate move rows (`game-room.ts:532-549`)
**Approach A (chosen)**: Remove the bulk `INSERT INTO moves ... SELECT`-style loop from `persistGame`. `persistGame` updates only the `games` row. Moves are already persisted per-move via `handleMove` → `persistMove`.
**Approach B (rejected)**: Keep the bulk insert but dedupe via `INSERT OR IGNORE` on a unique `(game_id, move_number)` constraint. Requires a schema migration; more invasive than needed.

### Fix 2 — Ghost seat / abandonment (`game-room.ts:626-634` + `328-331`)
**Approach A (chosen)**: On `handleDisconnect`, if `!gameOver && moveHistory.length === 0` (game not started), release that seat's `seatClaims[color]` and persist. Claims lock once a move is made. Re-seating via handle still works if the original player returns first.
**Approach B (rejected)**: Add a grace-period timer before releasing. More complex, and a disconnect during the waiting lobby is effectively an abandon anyway.

### Fix 3 — Mislabeled draw reason (`game-room.ts:489-490`, `protocol.ts`)
**Approach A (chosen)**: Add `"insufficient_material"` to `GameOverPayload["reason"]` union; use it in the `isInsufficientMaterial` branch.
**Approach B (rejected)**: Keep `"fifty_move"` and document it as catch-all. Loses diagnostic fidelity.

### Fix 4 — Rate limiting (`game-room.ts:263-297`)
**Approach A (chosen)**: Per-socket token bucket in `handleMessage`: track timestamps per `playerId`, reject beyond N messages in a rolling window with a WS `error` message.
**Approach B (rejected)**: Middleware-level rate limiting at the Worker route. Harder to scope per-game/socket; DO-level is more targeted.

### Fix 5 — Rematch serialization (`game-room.ts:688-757`)
**Approach A (chosen)**: Add a `rematchLock: Promise<unknown>` chain (like MatchQueue's `serialize`) and await it at the start of `handleRematch`.
**Approach B (rejected)**: A boolean `rematchInProgress` flag. Not safe across `await` points (two calls can both see `false` before either sets `true`).

## Implementation notes

- All changes are in `app/lib/game-room.ts` except fix 3 which also touches `app/lib/protocol.ts`.
- No new dependencies.
- No DB migration required.
- No test files exist for these modules; verification via `tsc` typecheck and existing build.

## Open questions (needed before build)

None — the five fixes each have one sensible approach. Proceed if you approve.

---

Approval: reply "approved" and I'll write the implementation plan and start fixing.
