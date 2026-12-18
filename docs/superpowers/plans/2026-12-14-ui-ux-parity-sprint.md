# UI/UX Parity Sprint Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Production-grade invite flow (Unlimited + real-time presets, side choice, server-side seat claim) and board/game-page polish matching chess.com/lichess parity, shipped as six slices on a shared time-control foundation.

**Architecture:** One shared `app/lib/time-controls.ts` replaces every hardcoded time-control site; `increment_ms` migrates onto `games` (Unlimited = `time_control_ms = 0`). Seat selection moves server-side: `GameRoom.handleJoin` seats by userId → claimed handle → the single open seat, so a creator who chose Black is always Black. UI work is component-local (player cards, promotion picker, Web-Audio sounds) behind existing chessground/chess.js.

**Tech Stack:** Cloudflare Workers + Durable Objects, React Router v8 (SSR routes), TypeScript strict, vitest (mocked `cloudflare:workers` + DO stubs, pattern from `test/game-user-integration.test.ts`).

**Spec:** docs/superpowers/specs/2026-12-14-ui-ux-parity-sprint.md

## Global Constraints

- Single source of truth: all time-control parsing/formatting lives in `app/lib/time-controls.ts`; the old hardcoded sites (`app/routes/api/games.ts`, `app/routes/play.tsx`, `app/components/CreateGameForm.tsx`, `history.tsx:86`, `app/lib/share.ts`) all consume it
- One migration max: `migrations/0004_add_increment_ms.sql` — `ALTER TABLE games ADD COLUMN increment_ms INTEGER NOT NULL DEFAULT 0`; existing rows default to 0
- Unlimited games are clockless end-to-end: every clock code path guards `timeControlMs === 0` (never start, never timeout, never broadcast/persist a clock)
- Additive only; the guest share-link flow's mechanics stay (guests: full time picker, no side choice, forced White)
- No new dependencies; sounds are synthesized with Web Audio (`app/lib/sounds.ts`), icons are inline SVG
- Chessground 8 stays the board engine; never send `promotion: undefined` — a pawn reaching the last rank must open a picker
- Gates per slice: `pnpm run test` → `pnpm run typecheck` → `pnpm run build`, all green before commit
- Migrations must also run locally before manual verification: `pnpm migrate:local`

## Review Focus

1. **Fresh visitor opening an invite link mid-game** — must join as a spectator and never steal a live seat, even when a seat's holder disconnected (Task 3, tests "third visitor stays spectator", "seat stays sticky while both seats claimed")
2. **Creator who chose Black reloading** — handled by a fresh browser (no sessionStorage handle) must be seated Black via userId, and never overwrite a seat FK owned by another user (Task 3, tests "creator seated by userId in fresh session", "does not reassign seat user id")
3. **Unlimited game surviving DO eviction and reload** — with `time_control_ms = 0`, no clock may appear, start, or end the game on the first move (Task 2, tests "unlimited never starts clock", "unlimited survives reload without timeout")
4. **Promotion on touch with a running clock** — a pawn on the last rank must open a picker and send the chosen piece, never `undefined` (silent queen) (Task 6, test "pawn reaching last rank opens picker", "picked promotion is sent")
5. **Increment math on 15+10** — the mover gains 10s each move and a flagged game only ends when the budget actually runs out (Task 2, tests "increment added to mover", "no timeout before budget exhausted")

---

### Task 1: Shared time-control module, migration, and ingestion

**Files:**
- Create: `app/lib/time-controls.ts`, `test/time-controls.test.ts`, `migrations/0004_add_increment_ms.sql`
- Modify: `app/lib/game-create.ts`, `app/routes/api/games.ts`, `app/lib/share.ts`, `app/lib/game-history.ts`, `app/routes/history.tsx:86`, `app/routes/api/quickplay/join.ts`, `app/lib/match-queue.ts`, plus their tests (`test/game-create.test.ts`, `test/quickplay-routes.test.ts`, `test/match-queue.test.ts`, `test/share.test.ts`, `test/game-history.test.ts`)

**Interfaces:**
- Consumes: `Env` bindings `CHESS_ROOM`, `DB`, `MATCH_QUEUE` (as today)
- Produces, in `app/lib/time-controls.ts`:
  - `export interface TimeControl { key: string; label: string; baseMs: number; incrementMs: number }`
  - `export const TIME_CONTROLS: readonly TimeControl[]` = five presets `1+0, 3+0, 5+0, 10+0, 15+10` + `unlimited` (`baseMs: 0, incrementMs: 0`, label "Unlimited")
  - `export function parseTimeControl(key: string): { baseMs: number; incrementMs: number } | null` — preset keys, else `null`
  - `export function parseCustomTimeControl(baseMinutes: number, incrementSeconds: number): { baseMs: number; incrementMs: number } | null` — 1–60 minutes, 0–60 seconds, integers only
  - `export function formatTimeControl(baseMs: number, incrementMs: number): string` — `"Unlimited"` when `baseMs === 0`, else `"10+0"` style
  - `export function isQuickPlayEligible(key: string): boolean` — true only for the five timed presets
- Produces, in `app/lib/game-create.ts`: `createGame(env, opts: { timeControlMs: number; incrementMs?: number; creatorUserId?: number | null; creatorColor?: 'w' | 'b' }): Promise<CreatedGame>` where `CreatedGame` gains `incrementMs: number` and `yourColor: 'w' | 'b'` (the creator's seat; Task 3 uses these, defaults `incrementMs = 0`, `creatorColor = 'w'` preserve today's behavior). The `/init` fetch body gains `incrementMs`; the D1 insert binds `increment_ms`; the response JSON from `POST /api/games` gains `incrementMs` and `yourColor`.
- Produces: `POST /api/games` accepts `{ timeControl: string; baseMinutes?: number; incrementSeconds?: number; side?: 'white' | 'black' | 'random' }`; `timeControl: "custom"` requires `baseMinutes`. Invalid input → 400 `Response.json({ error: ... })`. `side` is honored in Task 3 (this task only validates and passes it through; default `'white'`).
- Produces: `/api/quickplay/join` accepts preset keys only (`isQuickPlayEligible`), forwards `{ timeControlMs, incrementMs }` to `MatchQueue`; pool key becomes `` `${timeControlMs}+${incrementMs}` `` so increments never cross-pair.

- [ ] **Step 1: Write the failing tests**

`test/time-controls.test.ts`, table-driven:
1. `parseTimeControl('unlimited')` → `{ baseMs: 0, incrementMs: 0 }`; `('10+0')` → `{ baseMs: 600000, incrementMs: 0 }`; `('15+10')` → `{ baseMs: 900000, incrementMs: 10000 }`; `('10min')` → `null` (old keys rejected)
2. `parseCustomTimeControl(7, 5)` → `{ baseMs: 420000, incrementMs: 5000 }`; `(0, 0)` → `null` (below 1 min); `(61, 0)`, `(10, 61)`, `(2.5, 0)` → `null`
3. `formatTimeControl(0, 0)` → `"Unlimited"`; `(600000, 0)` → `"10+0"`; `(900000, 10000)` → `"15+10"`
4. `isQuickPlayEligible('unlimited')` → `false`; `('10+0')` → `true`

Update the touched suites: `test/game-create.test.ts` — insert binds `increment_ms`; init body carries `incrementMs`; `yourColor` defaults to `'w'`. `test/quickplay-routes.test.ts` — join forwards `{ userId, timeControlMs, incrementMs }` (e.g. `'15+10'` → `900000, 10000`), and `'unlimited'` → 400. `test/match-queue.test.ts` — pool keys include increments: a `10+0` waiter never pairs with a `10+5` waiter, and pair calls `createGame` with `incrementMs`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/time-controls.test.ts test/game-create.test.ts test/quickplay-routes.test.ts test/match-queue.test.ts`
Expected: FAIL — `app/lib/time-controls.ts` not found / shape mismatches.

- [ ] **Step 3: Implement**

`app/lib/time-controls.ts` per the interface above. `game-create.ts`: add `incrementMs` (default 0) through init + insert; add `creatorUserId`/`creatorColor` mapping onto seat user ids (Task 3 consumes); return the new fields. `api/games.ts`: validate `timeControl` via `parseTimeControl`, or `timeControl === "custom"` via `parseCustomTimeControl(baseMinutes, incrementSeconds)`; map `creatorUserId` from the session cookie exactly as today's `whiteUserId` resolution; pass `side` through untouched. `share.ts`: `timeControlText(baseMs, incrementMs)` delegates to `formatTimeControl`; update its callers (`game.$id.tsx`, `live.tsx`) to pass the increment. `game-history.ts`: select `increment_ms` and carry it on the row types used by `history.tsx`/`live.tsx`; `history.tsx:86` renders `formatTimeControl(game.timeControlMs, game.incrementMs)`. `api/quickplay/join.ts`: reject non-eligible keys with 400; forward ms + increment. `match-queue.ts`: pool by the composite key; forward `incrementMs` into `createGame` (random colors unchanged).

- [ ] **Step 4: Run tests and gates**

Run: `pnpm run test` → all pass · `pnpm migrate:local` → applies `0004` · `pnpm run typecheck` → clean · `pnpm run build` → clean.

- [ ] **Step 5: Commit**

```bash
git add app/lib/time-controls.ts test/time-controls.test.ts migrations/0004_add_increment_ms.sql app/lib/game-create.ts app/routes/api/games.ts app/lib/share.ts app/lib/game-history.ts app/routes/history.tsx app/routes/api/quickplay/join.ts app/lib/match-queue.ts test/
git commit -m "feat: shared time-control module with unlimited/custom/increment, games.increment_ms"
```

---

### Task 2: Unlimited and increments in the GameRoom clock path

**Files:**
- Modify: `app/lib/game-room.ts` (init config, `updateClock`, `maybeStartClock`/`startClock`, `checkGameOver`, `loadFromStorage`), `test/game-room-clock.test.ts`

**Interfaces:**
- Consumes: `createGame`'s `/init` body field `incrementMs: number` (Task 1)
- Produces: no API shape changes — behavior only: (a) `timeControlMs === 0` → `startClock`/`maybeStartClock` never run a timer, `checkGameOver` skips the timeout branch, clock broadcasts are skipped, storage never persists a clock; (b) real-time games: `updateClock` adds `incrementMs` to the mover's remaining time at the end of their move.

- [ ] **Step 1: Write the failing tests**

In `test/game-room-clock.test.ts` (existing mocked-state pattern):
1. `unlimited never starts clock` — init with `timeControlMs: 0, incrementMs: 0`, join both seats, make one move → no `clock` message broadcast; `setInterval` never observed
2. `unlimited survives reload without timeout` — init 0, both join, move, then re-`loadFromStorage` (fresh instance over the same DB mock) and make another move → no `game_over`
3. `increment added to mover` — init `timeControlMs: 30000, incrementMs: 10000`; white plays, clock shows white ≈ 20000 (never a decrease); black's clock keeps ticking down
4. `no timeout before budget exhausted` — with a 30s budget and a normal first move, no `game_over`/`timeout`; the existing short-clock tests (positive budgets) keep passing unchanged

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/game-room-clock.test.ts`
Expected: FAIL — unlimited games get a `game_over` timeout on first move; increments ignored.

- [ ] **Step 3: Implement**

Guard clauses: in `maybeStartClock` and `startClock`, `if (this.timeControlMs === 0) return`; in `checkGameOver`, run the timeout branch only when `this.timeControlMs > 0`; in the clock interval, skip broadcast when unlimited; in `loadFromStorage`, skip restoring a persisted clock when `time_control_ms === 0`. In `handleInit`, store `incrementMs` (default 0). In `updateClock`, after switching `activeColor` to the new turn, add `incrementMs` to the color that just moved (guard `incrementMs > 0` and `timeControlMs > 0`).

- [ ] **Step 4: Run tests and gates**

Run: `pnpm run test` → all pass · `pnpm run typecheck` → clean · `pnpm run build` → clean.

- [ ] **Step 5: Commit**

```bash
git add app/lib/game-room.ts test/game-room-clock.test.ts
git commit -m "feat: unlimited games run clockless; Fischer increments applied on each move"
```

---

### Task 3: Side choice and server-side seat claim

**Files:**
- Modify: `app/lib/game-create.ts` (honor `creatorColor`/`side`), `app/routes/api/games.ts` (resolve `side`), `app/lib/game-room.ts` (`handleJoin`), `app/lib/protocol.ts` (no new messages — document), `test/game-room-rematch.test.ts` (no change expected), new `test/seat-claim.test.ts`, extend `test/game-create.test.ts`

**Interfaces:**
- Consumes: `createGame` from Task 1
- Produces: `POST /api/games` response includes `yourColor`; `handleJoin` seats sockets by this precedence:
  1. `userId` equals the seat's stored `*_user_id` → that seat (creator-who-chose-Black is Black from any browser)
  2. claimed `playerId` equals a seat handle → that seat (today's behavior)
  3. otherwise, claim the single seat with no live holder and no `*_user_id` owner — the second player of a link always gets the inviter's non-chosen seat
  4. otherwise spectator (`yourColor: null`)
  Seat claims are sticky for the game's life: track claimed seats in DO storage under key `'seats'` (`{ w?: boolean; b?: boolean }`), written on claim, loaded with the game; a seat once claimed is not re-claimable by a new anonymous socket even after its holder disconnects. Seat writes to `*_user_id` keep today's null-only guard and must never overwrite a seat owned by a different user.

- [ ] **Step 1: Write the failing tests**

`test/seat-claim.test.ts` (GameRoom with mocked state + DB, seats via `handleJoin` over a fake join message):
1. `creator seated by userId in fresh session` — init white seat with `whiteUserId: 7, blackUserId: null`; join with `playerId: 'random', userId: 7` → state `yourColor: 'w'`
2. `second player of link gets remaining seat` — game with `whiteUserId: 7`; a join with `playerId: 'random2', userId: null` → `yourColor: 'b'`
3. `creator who chose black stays black` — init `whiteUserId: null, blackUserId: 7`; join `playerId: 'random', userId: 7` → `'b'`; a later join `playerId: 'other'` → `'w'`
4. `third visitor stays spectator` — both seats claimed (persist `'seats'` `{ w: true, b: true }`); a fresh join → `yourColor: null` and no seat FK write
5. `seat sticky after holder disconnect` — claim both, disconnect white's socket, fresh join → still spectator
6. `does not reassign seat user id` — white owned by 7, a join claiming white's handle with `userId: 9` → no `white_user_id` UPDATE to 9
7. `yourColor honored by createGame` — `createGame(env, { timeControlMs, creatorUserId: 7, creatorColor: 'b' })` binds `black_user_id = 7`, and the API `side: 'black'`/`'random'` produce `yourColor` `'b'`/`'w'|'b'`

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/seat-claim.test.ts`
Expected: FAIL — fresh visitors get `yourColor: null`; no seat persistence.

- [ ] **Step 3: Implement**

`game-create.ts`: `creatorColor` (default `'w'`) picks which seat receives `creatorUserId`. `api/games.ts`: `side?: 'white'|'black'|'random'` — `'random'` resolves server-side (`Math.random() < 0.5 ? 'w' : 'b'`), passed as `creatorColor`; ignored for guests (default `'w'`). `game-room.ts` `handleJoin`: seed `socketColors` from rule 1 and 2 as today, add rule 3 using the `seats` map (load lazily in `loadFromStorage`, write on claim), keep the null-only `persistUserId` guard. Quick-play paths are untouched (both seats user-owned at creation → rule 3 can never fire).

- [ ] **Step 4: Run tests and gates**

Run: `pnpm run test` → all pass · `pnpm run typecheck` → clean · `pnpm run build` → clean.

- [ ] **Step 5: Commit**

```bash
git add app/lib/game-room.ts app/lib/game-create.ts app/routes/api/games.ts test/seat-claim.test.ts test/game-create.test.ts
git commit -m "feat: creator side choice with server-side seat claim (userId, handle, then open seat)"
```

---

### Task 4: Invite UI — time-control picker and side choice

**Files:**
- Modify: `app/components/CreateGameForm.tsx`, `app/routes/play.tsx` (picker → cards), `test/home-landing.test.ts`, `test/play-page.test.ts`

**Interfaces:**
- Consumes: `TIME_CONTROLS`, `parseTimeControl`, `parseCustomTimeControl`, `isQuickPlayEligible` (Task 1)
- Produces: no library API — presentational changes only. `POST /api/games` body: `{ timeControl: "10+0" | "custom", baseMinutes?, incrementSeconds?, side? }`; `/api/quickplay/join` body: `{ timeControl: "<preset>" }`.

- [ ] **Step 1: Update the failing edge tests**

Add to `test/home-landing.test.ts` / `test/play-page.test.ts` wherever they assert the two-option shape: update assertions that shaped the old form (e.g. tests expecting only "10 min"/"15 min") to the new card list headings (`"Unlimited"`, `"1+0"` … `"15+10"`, `"Custom"`), and keep the existing loader/classifier assertions untouched. Run to confirm only these assertion updates fail first.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/home-landing.test.ts test/play-page.test.ts`
Expected: FAIL on the stale form-shape assertions only.

- [ ] **Step 3: Implement**

`CreateGameForm.tsx`: card grid from `TIME_CONTROLS` + a "Custom" row (`baseMinutes`/`incrementSeconds` number inputs, validated with `parseCustomTimeControl`, inline error text); for signed-in users (`user` prop threaded through `home.tsx`) a segmented control `White / Black / Random`; guests render the picker without the side control and send `side: 'white'`. Submit sends the new body; keep the sessionStorage handoff and redirect. `play.tsx`: replace the two buttons with the same preset cards (filtered by `isQuickPlayEligible`, unlimited hidden), join sends the preset key, keep the cancel/poll flow.

- [ ] **Step 4: Run tests and gates, verify manually**

Run: `pnpm run test` → all pass · `pnpm run typecheck` → clean · `pnpm run build` → clean. Manual (dev server): create as signed-in user with Black + 15+10 → link → second browser lands on White; guest create shows no side control; custom 7+5 accepted, `0+0` rejected inline.

- [ ] **Step 5: Commit**

```bash
git add app/components/CreateGameForm.tsx app/routes/play.tsx app/routes/home.tsx test/home-landing.test.ts test/play-page.test.ts
git commit -m "feat: shared time-control picker plus white/black/random side choice for creators"
```

---

### Task 5: Game page layout — player cards, material, responsive rails

**Files:**
- Create: `app/lib/material.ts`, `test/material.test.ts`, `app/components/PlayerCard.tsx`, `app/components/MovePanel.tsx` (extract from route)
- Modify: `app/routes/game.$id.tsx` (layout, pass session user id)

**Interfaces:**
- Consumes: `GameState` (`app/lib/protocol.ts`), `formatTimeControl`, session user from the existing loader (`initialData.userId`)
- Produces:
  - `materialFromFen(fen: string): { captured: { w: string[]; b: string[] }; advantage: number }` — pieces captured off each side (glyph letters `PNBRQK`), material advantage in pawns from White's view (positive = White up)
  - `PlayerCard` props: `{ seat: 'w' | 'b'; name: string; avatarUrl?: string; isYou: boolean; clock?: ClockState; timeControlMs: number; captured: string[]; advantage: number; active: boolean; }`
  - `GameState` unchanged; the route renders `<Clock>` inside each `PlayerCard` (single `Clock` instance per seat instead of the shared top row)

- [ ] **Step 1: Write the failing tests**

`test/material.test.ts`:
1. start position → no captures, `advantage === 0`
2. after `1. e4 d5 2. exd5` → black's pawn captured → `captured.w` contains `'P'`, `advantage === 1`
3. FEN after White loses a queen → `captured.b` contains `'Q'`, `advantage === -9`
4. `formatTimeControl` renders each card's control (already covered in Task 1; assert the unlimited card shows no clock when `timeControlMs === 0`)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/material.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`material.ts`: parse the FEN's first field, count remaining pieces per color vs the starting army (8P 2N 2B 2R 1Q 1K), derive captured glyphs and the pawn-point advantage. `PlayerCard.tsx`: avatar (`whiteUserId`/`blackUserId` present → Google avatar URL, else a neutral circle with the seat letter), name (opponent's session name when known, else "White/Black"), "You" badge, the seat's `Clock` with `yourColor` set to the seat color, captured-piece glyph row, `+N` when `advantage` favors that seat, and an `active` highlight matching `turn`. `game.$id.tsx`: `lg:` two columns — left board (`flex-1`, `max-w-[560px]`), right rail (opponent card → move panel → your card), compact `lg:` single column board-first; remove the old top clock row; spectators get both cards without "You"/clock emphasis.

- [ ] **Step 4: Run tests and gates, verify manually**

Run: `pnpm run test` → all pass · `pnpm run typecheck` → clean · `pnpm run build` → clean. Manual: at `lg+` the board needs no scroll; at mobile width the board is fully visible above the fold; captured pieces update after a capture.

- [ ] **Step 5: Commit**

```bash
git add app/lib/material.ts test/material.test.ts app/components/PlayerCard.tsx app/components/MovePanel.tsx app/routes/game.$id.tsx
git commit -m "feat: game page player cards with clocks, captured pieces, and material advantage"
```

---

### Task 6: Board feel — promotion picker, flip, sounds, tenths

**Files:**
- Create: `app/lib/promotion.ts`, `test/promotion.test.ts`, `app/lib/sounds.ts`
- Modify: `app/components/Board.tsx`, `app/components/Clock.tsx`, `app/routes/game.$id.tsx` (sound triggers, flip control)

**Interfaces:**
- Consumes: chess.js, `GameState`
- Produces:
  - `promotionNeeded(fen: string, from: string, to: string): boolean` — true when a pawn of the side to move reaches the last rank
  - `export type SoundName = 'move' | 'capture' | 'check' | 'gameEnd'`; `playSound(name: SoundName, muted: boolean): void` — Web Audio oscillator tick; no-op when muted; safe when `AudioContext` is unavailable
  - `Board` gains `onFlip?: () => void` and internal pending-promotion state; its `events.after` handler must NOT call `onMove` while a promotion is pending, and the chosen piece is sent as the existing `promotion` field of the move message (protocol unchanged)
  - `Clock` renders tenths (`s.d`) below 10s and emphasizes the active player's clock (spec: format and emphasis)

- [ ] **Step 1: Write the failing tests**

`test/promotion.test.ts`: `promotionNeeded(fen, 'e7', 'e8')` → `true`; a non-promoting pawn push `('e2','e4')` → `false`; a rook move → `false`; a pawn pushing to the 5th rank → `false`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/promotion.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`promotion.ts`: load the FEN with chess.js, check the moving piece and destination rank. `Board.tsx`: in `events.after`, if `promotionNeeded` open a four-button overlay (Q R B N, inline SVG glyphs) centered on the board; clicking sends `onMove(from, to, piece)` and closes; clicking the board backdrop or moving another piece cancels back to the pre-move position (existing `set({ fen })` reset pattern). Add a flip button above the board toggling orientation (still defaults to `yourColor`). `Clock.tsx`: under 10s render tenths; active seat's time gets a highlighted container (the page passes the active seat). `sounds.ts`: one lazy `AudioContext`, short envelopes per sound name. `game.$id.tsx`: on each `onMove` payload play `capture` when `san` contains `x`, `move` otherwise, `check` when the resulting FEN's side to move is in check (chess.js `inCheck`), `gameEnd` in `onGameOver`; mute toggle (speaker icon) in the board header persisted in `localStorage` under `chess.sounds.muted`.

- [ ] **Step 4: Run tests and gates, verify manually**

Run: `pnpm run test` → all pass · `pnpm run typecheck` → clean · `pnpm run build` → clean. Manual: promote to a knight via the picker and confirm the move lands as a knight; sounds play for both players after first interaction; mute persists across reloads; flip works for both colors.

- [ ] **Step 5: Commit**

```bash
git add app/lib/promotion.ts test/promotion.test.ts app/lib/sounds.ts app/components/Board.tsx app/components/Clock.tsx app/routes/game.$id.tsx
git commit -m "feat: promotion picker, board flip, move sounds with mute, tenths on low clocks"
```

---

### Task 7 (stretch): Resign and draw flow, hardened server + UI + toasts

**Files:**
- Modify: `app/lib/protocol.ts` (new messages), `app/lib/game-room.ts` (draw state, resign rules), `app/hooks/useGameWebSocket.ts` (route new messages), `app/components/Toast.tsx` (new), `app/routes/game.$id.tsx` (controls + error toasts), `test/game-room-draw.test.ts` (new), `test/ws-route.test.ts` (extend)

**Interfaces:**
- Consumes: existing `ClientMessage` resign/draw_* (Today: `draw_accept` fires from any socket incl. spectators, `draw_decline` dropped, `handleResign` seats null as White's loss, `draw_offer` broadcasts the raw seat handle)
- Produces: `ServerMessage` gains `| { type: 'draw_offer'; from: 'w' | 'b' } | { type: 'draw_accept' } | { type: 'draw_decline'; from: 'w' | 'b' } | { type: 'draw_cancel'; from: 'w' | 'b' }`; `ClientMessage` gains `{ type: 'draw_cancel' }`. Rules: resign/accept only from a seated socket; `draw_offer` only from a seated socket and only one open offer per pair; `draw_accept` ends only when an offer to the acceptor exists (not the offerer self-accepting); accept/decline/cancel notify both sockets; broadcasts carry colors, never socket handles.

- [ ] **Step 1: Write the failing tests**

`test/game-room-draw.test.ts`:
1. `spectator cannot resign` — spectator socket sends `resign` → no `game_over`
2. `spectator cannot accept a draw` — white offers, spectator sends `draw_accept` → no `game_over`; white's offerer sees nothing
3. `offerer cannot self-accept` — white offers then white sends `draw_accept` → no `game_over`
4. `black accept ends as draw` — white offers, black sends `draw_accept` → `game_over` `agreement/draw`, both sockets notified
5. `decline notifies offerer` — white offers, black declines → white receives `draw_decline` `from: 'b'`, no end
6. `only one open offer` — white offers, black offers → white receives the second `draw_offer` `from: 'b'` (or an error), state stays consistent
7. `toast replaces alert on error` — a forced `NOT_YOUR_TURN` error renders a toast in the page (component-level assert on `Toast` presence, no `alert` call)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/game-room-draw.test.ts`
Expected: FAIL — current handlers end games from spectator sockets / drop declines.

- [ ] **Step 3: Implement**

`game-room.ts`: `drawOffer: { from: 'w' | 'b' } | null` (memory, cleared on end/decline/cancel); `handleResign` returns early unless the socket has a color; `handleDraw('draw_offer')` refuses spectators, broadcasts `{ from: color }`; `draw_accept` requires `drawOffer` and a *different* color than the acceptor; `draw_decline` broadcasts `{ from: color }` to both and clears the offer; `draw_cancel` (new client message) broadcasts and clears. `useGameWebSocket.ts`: route the four new message types to callbacks. `game.$id.tsx`: resign button (confirm inline), Draw offer/accept/decline/cancel buttons driven by `yourColor` + offer state, `Toast.tsx` for transient messages, `onError` renders a toast instead of `alert()`.

- [ ] **Step 4: Run tests and gates**

Run: `pnpm run test` → all pass · `pnpm run typecheck` → clean · `pnpm run build` → clean.

- [ ] **Step 5: Commit**

```bash
git add app/lib/protocol.ts app/lib/game-room.ts app/hooks/useGameWebSocket.ts app/components/Toast.tsx app/routes/game.$id.tsx test/game-room-draw.test.ts test/ws-route.test.ts
git commit -m "feat: resign and draw offer/accept/decline/cancel, seated-players-only, with toasts"
```

---

### Task 8 (stretch): Home redesign

**Files:**
- Modify: `app/routes/home.tsx`, `app/components/CreateGameForm.tsx` (visual restructure only — logic from Task 4), `app/components/AuthButton.tsx` (nav links)

**Interfaces:**
- Consumes: `TIME_CONTROLS` (Tasks 1, 4)
- Produces: no API changes.

- [ ] **Step 1: Restructure the landing**

Hero ("Play chess with a friend"), two primary CTAs (Create a challenge / Quick Play for authed users), the invite form as the main card (preset cards + custom + side choice), a recent-games strip using the existing `getLiveGamesPage`/history helpers when signed in, footer links (History, Profile, Live). Tailwind tokens already in use; dark mode from existing classes; inline SVG icons.

- [ ] **Step 2: Verify the gates + manual**

Run: `pnpm run test` → all pass · `pnpm run typecheck` → clean · `pnpm run build` → clean. Manual: guest landing shows create + sign-in; signed-in landing shows both CTAs and recent games; form still creates and redirects as in Task 4.

- [ ] **Step 3: Commit**

```bash
git add app/routes/home.tsx app/components/CreateGameForm.tsx app/components/AuthButton.tsx
git commit -m "feat: home page redesign with dual CTAs and recent games strip"
```

---

## Execution Handoff

**Plan complete and saved to `docs/superpowers/plans/2026-12-14-ui-ux-parity-sprint.md`.** Which execution approach do you want?

- **Subagent-driven** — a fresh subagent per task, fresh reviewer per task, whole-branch review at the end. Most thorough; costs a fresh context per task.
- **Native** — I implement every task in this session, one reviewer pass at the end. Cheapest; the plan carries the design.

**For this plan I recommend Native**: six slices with tightly threaded interfaces (time-control keys, `createGame` shape, seat-claim precedence), and I'm already holding the full context — a fresh subagent per task would re-derive these interfaces each time. The gates per task keep it honest. Does the plan capture what you want, and which approach should we use?