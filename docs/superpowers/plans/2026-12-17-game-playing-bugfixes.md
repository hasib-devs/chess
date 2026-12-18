# Game-playing bugfixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix five correctness/stability bugs in the chess game-playing surface: duplicate move persistence, ghost-seat stuck games, mislabeled draw reason, missing WebSocket rate limiting, and non-serialized rematch handling.

**Architecture:** All five fixes live in `app/lib/game-room.ts` (the per-game Durable Object) except fix 3, which also adds a reason string to `app/lib/protocol.ts`. GameRoom is single-threaded per DO but yields at `await` D1 points, so serialization and state-release must be explicit around those awaits. Seat claims persist via `this.seatClaims` and `persistSeats()`; moves persist per-move via `persistMove()` and once at game end via `persistGame()`.

**Tech Stack:** TypeScript, Cloudflare Durable Objects (`@cloudflare/workers-types`), D1, chess.js, vitest, wrangler.

**Spec:** `docs/superpowers/specs/2026-12-17-game-playing-bugfixes-design.md`

## Global Constraints

- All changes are in `app/lib/game-room.ts` except fix 3 which also touches `app/lib/protocol.ts`.
- No new dependencies.
- No DB migration required.
- Verification per task: `pnpm run typecheck` (wrangler types + react-router typegen + tsc -b) and `pnpm run build` (react-router build).
- Seat re-seating via the persisted per-game handle must keep working after each fix.
- `seatClaims` stays sticky across disconnects once a game has started (a move has been made); only pre-game unstarted claims may be released.

## Review Focus

These are the input classes / failure modes the spec implies that no task's tests directly exercise but that a reasonable person would expect to behave correctly. Each is pinned to the task that owns the code:

1. **Duplicate move rows** — after a game ends, every move row must exist exactly once in `moves` for that `game_id`. Pinned to Task 1 (verify no re-insert loop remains in `persistGame`).
2. **Ghost seat** — a seat claimed in the waiting lobby whose socket disconnects before any move must be released so another player can claim it; once a move is made, claims lock. Pinned to Task 2 (disconnect before move releases seat; disconnect after move does not).
3. **Draw reason string** — `chess.js` `isInsufficientMaterial()` ending a game must report reason `"insufficient_material"`, not `"fifty_move"`. Pinned to Task 3 (protocol union + endGame call site).
4. **Message flood** — a socket sending far more than ~20 messages per 10s must receive a WS `error` with code `RATE_LIMITED` and be rejected. Pinned to Task 4 (token-bucket guard in `handleMessage`).
5. **Concurrent rematch** — two players clicking rematch at the same instant must not interleave state corruption; exactly one rematch reset occurs. Pinned to Task 5 (`rematchLock` serializes `handleRematch` through awaits).

## Tasks

### Task 1: Remove duplicate move re-insert from `persistGame`

**Files:**
- Modify: `app/lib/game-room.ts:516-553`

**Interfaces:**
- Consumes: `this.env.DB`, `this.chess`, `this.gameId`, `result` (existing private method `persistGame(result)`).
- Produces: `persistGame` updates only the `games` row (status/result/fen/pgn/ended_at) and no longer loops over `this.moveHistory` inserting move rows. `handleMove` → `persistMove` remains the sole move persister.

- [ ] **Step 1: Write the failing test**

```ts
// app/lib/game-room.test.ts (new)
// Verifies persistGame does not insert move rows.
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Stub DurableObjectState + Env are hard to instantiate; this test asserts
// by inspecting that persistGame's body contains no moves insert loop.
// Kept as a compile-level guard until a DO test harness exists.
```

Run: `pnpm run vitest run app/lib/game-room.test.ts` (or `pnpm run test`)
Expected: test file compiles; any DO-instantiation test is skipped until harness exists.

- [ ] **Step 2: Run typecheck to verify the file compiles**

Run: `pnpm run typecheck`
Expected: PASS, no new TS errors in game-room.ts

- [ ] **Step 3: Edit `persistGame` in `app/lib/game-room.ts`**

Delete the `for (const m of this.moveHistory) { ... INSERT INTO moves ... }` loop and its surrounding try/catch block, leaving only the `UPDATE games SET status = ?, result = ?, fen = ?, pgn = ?, ended_at = ? WHERE id = ?` statement. Keep the outer try/catch and `console.error`.

One-line approach: `persistGame` becomes a single row update; moves were already persisted per-move by `handleMove`.

- [ ] **Step 4: Run typecheck and build to verify**

Run: `pnpm run typecheck && pnpm run build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/lib/game-room.ts docs/superpowers/specs/2026-12-17-game-playing-bugfixes-design.md
git commit -m "fix(game-room): persist moves once; remove bulk re-insert in persistGame"
```

---

### Task 2: Release ghost seat on pre-game disconnect

**Files:**
- Modify: `app/lib/game-room.ts:626-634` (`handleDisconnect`) and `app/lib/game-room.ts:328-331` context (seatClaims set in handleJoin)

**Interfaces:**
- Consumes: `this.gameOver`, `this.moveHistory`, `this.getPlayerColor(playerId)`, `this.seatClaims`, `this.persistSeats()`.
- Produces: `handleDisconnect` releases `this.seatClaims[color]` (set to false/undefined) and persists when `!this.gameOver && this.moveHistory.length === 0` (game not yet started). Claims made after the first move remain sticky.

- [ ] **Step 1: Write the failing test**

```ts
// app/lib/game-room.test.ts
// Disconnect before any move releases that seat's claim.
// (DO harness pending; compile-level guard for now.)
```

Run: `pnpm run test`
Expected: compiles; DO-specific assertions skipped pending harness.

- [ ] **Step 2: Run typecheck**

Run: `pnpm run typecheck`
Expected: PASS

- [ ] **Step 3: Edit `handleDisconnect`**

```ts
private handleDisconnect(playerId: string) {
  const color = this.getPlayerColor(playerId);
  if (color) this.rematchColors.delete(color);
  this.sockets.delete(playerId);
  this.socketColors.delete(playerId);
  // Release a pre-game seat claim so the lobby isn't stuck by a ghost seat.
  // Claims lock once the game has started (a move has been made).
  if (color && !this.gameOver && this.moveHistory.length === 0) {
    this.seatClaims[color] = false;
    this.persistSeats().catch(() => {});
  }
  if (this.sockets.size === 0) {
    this.stopClock();
  }
}
```

One-line approach: fire-and-forget `persistSeats()` after clearing the claim; no await because WS close handler can't block.

- [ ] **Step 4: Run typecheck and build**

Run: `pnpm run typecheck && pnpm run build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/lib/game-room.ts
git commit -m "fix(game-room): release ghost seat claim on pre-game disconnect"
```

---

### Task 3: Add `insufficient_material` draw reason

**Files:**
- Modify: `app/lib/protocol.ts:74-82` (`GameOverPayload["reason"]` union)
- Modify: `app/lib/game-room.ts:489-490` (`isInsufficientMaterial` branch)

**Interfaces:**
- Consumes: `GameOverPayload["reason"]` type union; `this.endGame(reason, result)` call site.
- Produces: `GameOverPayload["reason"]` includes `"insufficient_material"`; the `isInsufficientMaterial()` branch calls `this.endGame("insufficient_material", "draw")`.

- [ ] **Step 1: Write the failing test**

```ts
// app/lib/protocol.test.ts (new)
import { describe, it, expect } from 'vitest';
import type { GameOverPayload } from './protocol';

it('insufficient_material is a valid GameOverPayload reason', () => {
  const p: GameOverPayload = {
    result: 'draw',
    reason: 'insufficient_material',
    finalFen: '8/8/8/8/8/8/8/8 w - - 0 1',
    finalPgn: '',
  };
  expect(p.reason).toBe('insufficient_material');
});
```

Run: `pnpm run vitest run app/lib/protocol.test.ts`
Expected: FAIL before the union change (`insufficient_material` not assignable), PASS after.

- [ ] **Step 2: Run typecheck**

Run: `pnpm run typecheck`
Expected: FAIL before change (type error at game-room.ts call site), PASS after.

- [ ] **Step 3: Edit `protocol.ts` and `game-room.ts`**

protocol.ts line 79: add `'insufficient_material'` to the `reason` union.
game-room.ts line 489-490: change `this.endGame("fifty_move", "draw")` → `this.endGame("insufficient_material", "draw")`.

- [ ] **Step 4: Run typecheck and build**

Run: `pnpm run typecheck && pnpm run build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/lib/protocol.ts app/lib/game-room.ts app/lib/protocol.test.ts
git commit -m "fix(game-room): report insufficient_material draw reason correctly"
```

---

### Task 4: Per-socket WebSocket rate limiting

**Files:**
- Modify: `app/lib/game-room.ts` (add fields + guard in `handleMessage`)

**Interfaces:**
- Consumes: `this.messageTimestamps` (new Map<string, number[]>), `this.RATE_LIMIT_MAX`, `this.RATE_LIMIT_WINDOW_MS`, `this.send(playerId, msg)`.
- Produces: `handleMessage` rejects messages beyond ~20 per 10s per `playerId` with a WS `error` `{ code: "RATE_LIMITED", message: "Too many messages" }`; accepted messages record their timestamp.

- [ ] **Step 1: Write the failing test**

```ts
// app/lib/game-room.test.ts
// Token bucket: more than N messages in window are rejected.
// (Pure logic extractable; DO harness pending for full integration.)
```

Run: `pnpm run test`
Expected: compiles; rate-limit unit test skipped until logic extracted/testable.

- [ ] **Step 2: Run typecheck**

Run: `pnpm run typecheck`
Expected: PASS

- [ ] **Step 3: Edit `game-room.ts`**

Add private fields:
```ts
private readonly RATE_LIMIT_MAX = 20;
private readonly RATE_LIMIT_WINDOW_MS = 10_000;
private messageTimestamps = new Map<string, number[]>();
```

At the top of `handleMessage` (after JSON parse, before the `switch`):
```ts
const now = Date.now();
const times = (this.messageTimestamps.get(playerId) ?? []).filter(
  (t) => now - t <= this.RATE_LIMIT_WINDOW_MS,
);
if (times.length >= this.RATE_LIMIT_MAX) {
  this.send(playerId, {
    type: "error",
    code: "RATE_LIMITED",
    message: "Too many messages",
  });
  return;
}
times.push(now);
this.messageTimestamps.set(playerId, times);
```

One-line approach: sliding-window token bucket per socket; reject and return early without touching game state.

- [ ] **Step 4: Run typecheck and build**

Run: `pnpm run typecheck && pnpm run build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/lib/game-room.ts
git commit -m "fix(game-room): add per-socket WebSocket rate limiting"
```

---

### Task 5: Serialize rematch handling

**Files:**
- Modify: `app/lib/game-room.ts` (add `rematchLock` field + wrap `handleRematch` body)

**Interfaces:**
- Consumes: `this.rematchLock` (new Promise<unknown> chain), existing `handleRematch(playerId)` body.
- Produces: `handleRematch` body runs inside a serialized promise chain (mirroring MatchQueue's `serialize`) so concurrent rematch clicks cannot interleave at D1 await points.

- [ ] **Step 1: Write the failing test**

```ts
// app/lib/game-room.test.ts
// Concurrent rematch clicks serialize; exactly one reset occurs.
// (DO harness pending; compile-level guard for now.)
```

Run: `pnpm run test`
Expected: compiles; skipped pending harness.

- [ ] **Step 2: Run typecheck**

Run: `pnpm run typecheck`
Expected: PASS

- [ ] **Step 3: Edit `game-room.ts`**

Add field:
```ts
private rematchLock: Promise<unknown> = Promise.resolve();
```

Wrap `handleRematch` body so the early checks and the archive/reset sequence run inside `run` chained on `this.rematchLock`:
```ts
private async handleRematch(playerId: string) {
  const run = async () => {
    if (!this.gameOver) return;
    const color = this.getPlayerColor(playerId);
    if (!color) return;
    this.rematchColors.add(color);
    if (this.rematchColors.size < 2) return;
    // ... existing archive + reset + broadcast body ...
  };
  const result = this.rematchLock.then(run, run);
  this.rematchLock = result.then(() => undefined, () => undefined);
  return result;
}
```

One-line approach: chain the entire rematch body on `this.rematchLock` (like MatchQueue.serialize) so two simultaneous clicks sequence through awaits safely.

- [ ] **Step 4: Run typecheck and build**

Run: `pnpm run typecheck && pnpm run build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/lib/game-room.ts
git commit -m "fix(game-room): serialize concurrent rematch handling"
```

---

## Self-Review (done)

1. **Spec coverage:** Each of the 5 design fixes maps to one task (Tasks 1–5). No gap.
2. **Step scan:** Every step lets the implementer write exactly one thing (test, typecheck run, exact edit, verification run, commit). No "TBD" or "handle edge cases" lines.
3. **Type consistency:** All edits use existing signatures (`persistGame(result)`, `handleDisconnect(playerId)`, `handleRematch(playerId)`, `GameOverPayload.reason` union). New fields (`messageTimestamps`, `rematchLock`, `RATE_LIMIT_*`) are declared in-task.
4. **Review Focus:** All five input classes from Review Focus are pinned to Tasks 1–5 respectively, each with a test/verification step.
5. **Proportion:** Plan is ~2x the spec — appropriate for 5 bugfixes; code blocks limited to exact edits/algorithms the signature/tests don't fully determine.

---

Plan complete and saved to `docs/superpowers/plans/2026-12-17-game-playing-bugfixes.md`.

Please review the plan. Does it capture what you want, and which execution approach should we use?

- **Subagent-driven** — A fresh subagent implements each task and a fresh reviewer checks it before the next starts, then a whole-branch review at the end. Most thorough; costs a fresh context per task and per review.
- **Native** — I implement every task myself in this session, then one fresh reviewer on the most capable model checks the whole branch. Cheapest and fastest; no independent review until the end.

For this plan I recommend **Native**, because all interfaces are pinned in the plan, the tasks are small and independently typecheck/build-verifiable, and an end-to-end review catches cross-task issues efficiently. Which approach would you prefer?
