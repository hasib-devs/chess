# UI/UX Parity Sprint — Challenge-a-Friend & Production Board

**Date:** 2026-12-14
**Status:** Approved 2026-12-14
**Scope:** One sprint, fully UI/UX. Chess.com/lichess parity for the challenge-a-friend flow plus production-grade board feel. No ratings, no chat.

---

## Intent & Why

The app works but plays like a prototype: exactly two hardcoded time controls (10min / 15min), the creator is forced to be White, the game page is a vertical stack (clock row → board → status → moves) with no player identity, no sounds, no resignation control, and an `alert()` for errors. Users coming from chess.com or lichess.org expect an invite flow (time control + side choice) and a board that feels alive.

This sprint ships **both halves** of that gap: functional parity for how games are created (time controls incl. Unlimited, side choice) and the visual/interaction polish of the game screen, built as vertical slices on a deliberately thin foundation so every slice is independently demoable and testable.

## Goals

**Must (slices 1–4):**

1. **Shared time-control model** — one module (`app/lib/time-controls.ts`) as the single source of truth for presets and formatting: Unlimited, 1+0, 3+0, 5+0, 10+0, 15+10, plus custom (minutes + optional increment). Consumed by `POST /api/games`, `CreateGameForm`, the `/play` picker, quick-play join, and every display site (`timeControlText`, live/history rows). Unlimited = `time_control_ms = 0`, no clock UI, casual. Increments get a new `games.increment_ms` column.
2. **Side choice in challenge-a-friend** — a signed-in creator picks White / Black / Random before creating; the link carries the seat (first-come claim, second player gets the remaining color). Guests keep today's behavior (default time control, forced White).
3. **Game page layout** — player cards beside the board: name/avatar, "You" badge, seat-attached clock, captured pieces + material advantage. Two columns on desktop, board-first stack on mobile (board visible without scrolling).
4. **Board feel** — move/capture/check/game-end sounds with a persisted mute toggle, last-move + check highlights (chessground defaults already on), promotion picker dialog, flip-board button.

**Stretch (slices 5–7):** resign + draw offer/accept/decline controls wired to the existing protocol messages; toasts replacing `alert()`; quick-play picker parity with time-control cards; home page redesign.

## Non-Goals

- Ratings / ELO / win-loss records in the UI
- Day-based correspondence timers (Unlimited is clockless casual; `created_at` already supports adding deadlines later with no migration)
- Chat, engine analysis, spectator-mode upgrades
- New board engine — chessground 8 stays
- Guest creators getting side choice
- Unlimited games entering the quick-play pools

## Anti-Goals (failure even if it "works")

- Any unlimited game showing or ticking a clock
- The three hardcoded time-control sites (`api/games.ts`, `play.tsx`, `CreateGameForm`) reappearing — one source of truth only
- Mobile layout where the board requires scrolling to see
- The second player of a link getting White when the inviter chose Black (seat claim must be deterministic)
- Regressions in existing vitest / typecheck / build gates
- Promotion defaults to queen silently (current bug) instead of a picker

## Constraints

- Cloudflare Workers + D1 + Durable Objects; one new migration max (`increment_ms`)
- Existing JWT session cookie; no new auth surface
- Additive only: new module/components/routes; existing guest flow internals untouched
- No new dependencies; sounds synthesized with Web Audio (`app/lib/sounds.ts`, no assets) — this supersedes the earlier `public/sounds/` + `Audio()` plan; icons via inline SVG
- Test style unchanged: vitest, mocked `cloudflare:workers` + DO stubs; pure logic (time-control parsing, seat assignment, material counting) gets unit tests
- Gates: `pnpm run test`, `pnpm run typecheck`, `pnpm run build` must pass

## Approaches

| # | Approach | Trade-off |
|---|---|---|
| 1 | **Vertical slices on a thin foundation** — shared time-control module + migration first, then each feature ships complete (backend + polished UI) in priority order | Every slice demoable/testable/shippable; foundation must be right or slices wobble |
| 2 | Design-system first (full token/component kit, then re-skin everything) | Cleanest end state, but nothing user-visible for ~half the sprint; new flows wait on the kit |
| 3 | Features now, polish next sprint | Contradicts "both this sprint" |

**Picked: #1** — the user explicitly wants both halves in this sprint; the thin foundation (one module, one migration) is small enough to get right, and #2's big-bang redesign is the classic way UI sprints die. Slices 1–4 are must, 5–7 stretch, per scope decision.

## The How (decided with the user)

- **Time controls**: Unlimited (`time_control_ms = 0`, clock UI hidden, casual only) and real-time presets 1+0 / 3+0 / 5+0 / 10+0 / 15+10, plus a custom picker (minutes, optional increment in seconds). Keys are strings shared across UI and API (e.g. `"unlimited"`, `"10+0"`). Quick play pools use only the timed presets; unlimited never enters matchmaking.
- **Side choice**: `POST /api/games` accepts `side: 'white' | 'black' | 'random'` (default `'white'`, preserving today's behavior for guests). The creator's `userId` lands on the chosen seat; the seat player IDs stay the claim handles, so `yourColor` derivation on the game page is unchanged. Signed-in creators only — guests keep the current default form. Random resolves server-side at creation.
- **Clock**: hide entirely for unlimited. For timed games keep server-authoritative clock state; format `m:ss` and add tenths (`s.d`) under 10 seconds; active player's clock is visually emphasized; low/critical thresholds unchanged.
- **Layout**: `lg` breakpoint = two columns (board left/center, right rail: opponent card, your card, move list). Below `lg`: board first, then compact clock + status row, then move list. Board keeps `aspect-square` and `touch-action: none`.
- **Player cards**: Google session avatar + name when `*_user_id` is set; "You" badge on your seat; captured-piece glyph row and material diff (`+N`) derived from the FEN via a small tested helper.
- **Sounds**: one `Audio` per sound, muted state in `localStorage`, played on every move broadcast (both players), plus check and game-end cues. No autoplay before first user gesture.
- **Promotion**: picker overlay (Q/R/B/N) on a pawn reaching the last rank; illegal/duplicate pick closes picker per existing pattern.
- **Flip board**: button toggles orientation; orientation still defaults to `yourColor`.

## Decisions settled at design review

*(settled by builder check, 2026-12-14 — six items below; each is the builder-call noted)*

- **Seat claim is net-new server logic (review rank 1–2)** — verified: `handleJoin` (`app/lib/game-room.ts:222`) only colors a socket whose sessionStorage `playerId` equals a seat handle; a fresh visitor is a spectator. New rule, in precedence order: **(1)** a join whose `userId` equals a seat's `*_user_id` is seated there (this is how a creator who chose Black is seated Black even in a fresh tab); **(2)** else if the claimed `playerId` equals a seat handle, seat there; **(3)** else claim the single seat with no live holder and no `*_user_id` owner — the second player of a link always lands on the inviter's non-chosen seat. Once both seats have holders, further joins stay spectators. Seats are **sticky for the game's life**: a disconnected seat can be re-seated only via handle/userId match (no mid-game theft). Seat `*_user_id` writes keep the existing null-only guard — never reassign a seat owned by another user.
- **Guest create flow (review rank 3)** — guests get the **same shared time-control picker and presets (incl. Unlimited and custom)**; the only guest restriction is no side choice (forced White, today's default). A crippled guest form would be a UX regression this sprint exists to kill. *(Confirmed by user.)*
- **Unlimited is server-gated, not just hidden UI (review rank 5)** — with `time_control_ms = 0`, `checkGameOver`'s timeout branch (`game-room.ts:352`) and `startClock`'s interval would flag-fall the game on the first move. Unlimited games: `maybeStartClock`/`startClock` never run, the timeout branch is skipped, no clock persists/broadcasts; the client hides the clock UI for `timeControlMs === 0`. Real-time behavior unchanged.
- **Stretch draw/resign ships only hardened (review rank 4)** — verified bugs: `draw_accept` ends the game from any socket (spectator or the offerer themself), `draw_decline` is dropped silently, `handleResign` seats a spectator as White's loss (`game-room.ts:490`), and `draw_offer` broadcasts the raw seat handle. Slice 5 hardens first: seated-players-only resign/accept, decline notification to the offerer, offer state per player, and broadcasts carry **color, not socket playerId**. New protocol messages allowed; the UI wires only after hardening lands. If the slice is cut, both controls ship nothing.
- **Quick-play picker joins the must slices (review rank 6)** — slice 1's "consumed by `/play` picker" means the picker is rewired to the shared module **now** (all timed presets as cards, one pool per preset — exact-`timeControlMs` pooling stays, fragmentation is intended, lichess-style). Unlimited never enters a pool. Stretch slices renumber: **5** draw/resign hardening + UI + toasts replacing `alert()`; **6** home redesign. (`history.tsx:86`'s inline `Math.round(timeControlMs/60000)` and `timeControlText` also fold into the single source — unlimited currently renders "0 min".)

## Left to the builder

- Exact preset list values and custom-picker bounds (e.g. 1–60 min, 0–60 s increment)
- Sound asset sourcing (public-domain set or synthesized) and file naming
- Exact breakpoints, card styling, captured-piece rendering details
- Toast component location/shape for the stretch error-state work
- Promotion picker interaction (overlay vs inline) and its tests
- `createGame` signature change for side selection and how quick-play keeps random colors
- Test layout: extend `test/` following the existing DO-mock pattern; unit tests for `time-controls`, seat assignment, material helper