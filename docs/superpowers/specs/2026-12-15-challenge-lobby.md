# Challenge Lobby — Share Link, Then Board

**Date:** 2026-12-15
**Status:** Draft — pending approval
**Scope:** Add a waiting-room route between "create game" and the board: share/copy link, both seats, auto-advance once both players are in. `/game/:id` stops being interactive while the game is not full.

---

## Intent & Why

`CreateGameForm` POSTs `/api/games` and immediately navigates to `/game/:id` (`app/components/CreateGameForm.tsx:60`). The game page renders the board on load, and the board is movable whenever it is your turn (`app/components/Board.tsx:55-70` sets `movable.color` to the turn color with no waiting guard), so the creator can move alone before the opponent ever opens the link — the DO accepts the move and the game is effectively live with one player. There is no screen where the creator copies a share link before play, and the invitee's only signal is a board reading "Waiting for opponent...".

This adds a proper lobby that owns the invite moment and only hands off to the board when both players are in.

## Goals
1. **Create → lobby.** After `POST /api/games`, land on `/challenge/:id` with the canonical share link (copy + native share), a QR code of the invite URL, your seat, the opponent slot, and the time control — the lichess-style challenge page.
2. **Invitee lands on a join screen.** A visitor to `/challenge/:id` with no seat (no handle, no session match) sees the opponent, time control, and a **JOIN THE GAME** button; their seat is claimed only when they click, so merely opening the link never consumes a seat.
3. **Lobby seats through the same path as the board.** The lobby joins with the existing WS protocol and the existing seat-claim precedence (verified session → claimed handle → open seat → spectator). No new seating rules.
4. **Auto-advance when both players are in.** The lobby navigates to `/game/:id` only when both seats are filled (and the lobby user is seated, not spectating).
5. **No interactive board while waiting.** `/game/:id` renders no playable board until both seats are filled (or the game is finished); otherwise it replace-redirects to the lobby after the first WS state. This kills the solo-move path, including old direct links and refreshes.
6. **Canonical link.** `/challenge/:id` is the invite/rejoin link; the game page's "Copy link" uses it, and the lobby routes finished games to `/game/:id`.
7. **Cancel deletes.** The lobby's CANCEL removes the waiting game (so no zombie waiting lobbies) and returns home; it is authorized by the caller's seat handle, which only participants hold.

## Non-Goals

- Chat, rematch UX, ratings/ELO, spectator-mode upgrades, email invites. QR codes ARE in scope (goal 1, via the `qrcode` dep rendered client-side — no external image service).
- Changes to quick play (it still goes straight to `/game/:id`, which is already full because both seats have user ids).
- New seat-claim rules; the lobby must not become a second source of truth for seating.

## Anti-Goals (failure even if it "works")

- A solo move by one player before the other joins (the current bug).
- The lobby advancing when only the creator's reserved seat is claimed: `handleInit` marks the creator's seat at creation, so "both claimed" must mean the invitee also claimed theirs — a fresh game must read as one-seat-filled.
- A handoff where the lobby's WebSocket still holds the seat when the board page connects, leaving the board page a spectator.
- The invitee landing on an interactive board while waiting.

## Constraints

- Cloudflare Workers + D1 + Durable Object `GameRoom`; React Router 8; chessground/chess.js unchanged.
- Additive changes only; existing seat-claim precedence and persistence (`seats` storage key) unchanged.
- No schema migration needed (occupancy is read from DO storage, not D1).
- Gates: `pnpm run test`, `pnpm run typecheck`, `pnpm run build`. Local `wrangler dev --local` for manual checks; never `migrate:remote` unasked.

## Approaches

| # | Approach | Trade-off |
|---|---|---|
| 1 | **Lobby as a first-class route with its own WS join + a `seats` field in the state payload; handoff closes the lobby socket and navigates with a one-shot re-join on the board page.** | Realtime, reuses seat claims and the existing hook; costs one protocol field and a small handoff-race guard. |
| 2 | **Poll-only lobby** (`GET /api/games/:id/status` every ~2s, lobby never joins; a "Join" button opens the board page). | Simpler protocol, but the creator isn't seated until they click, the lobby can't show a live seat state without a new endpoint, and the handoff still needs the board page to join. Worse UX. |
| 3 | **Keep `/game/:id` as the lobby** (hide the board, show a waiting card). | No new route, but the URL/share semantics stay wrong, "Invite" points at a game URL, and the game page would duplicate lobby logic. Rejected. |

**Picked: #1** — the lobby is the invite surface users expect to land on, it needs live seat state, and reusing the WS + seat claims avoids a parallel seating path.

## The How (decided with the user)

- **QR code:** new dependency `qrcode` (pure-JS encoder). A `QrCode` client component renders `QRCode.toDataURL(inviteUrl)` into an `<img>`, lazily on mount. No external QR service, no server round-trip.
- **CANCEL:** `DELETE /api/games/:id` (`app/routes/api/games.$id.ts` action), authorized by the caller's per-game seat handle (`white_player_id`/`black_player_id` match) — the handle exists only in the creator's/invitee's own sessionStorage; refuses non-waiting games. The lobby posts its handle, then navigates home.
- New route `challenge/:id` → `app/routes/challenge.$id.tsx`, registered in `app/routes.ts`.
- `CreateGameForm` stores the creator's seat handle under a **per-game** key (`playerId:${gameId}`) and navigates to `/challenge/:id`. Quick play (`play.tsx`) stores its handle under the same per-game key so the board page keeps working.
- Lobby loader: game row joined to `users` for names, plus the session user; returns `gameId`, `yourColor` (session vs seat user ids), names/avatars, `timeControlMs`/`incrementMs`, `status`.
- Lobby connects with `useGameWebSocket` using the per-game handle (generated if absent) and the verified session `userId`. On each `state` it tracks `seats` (new field).
- `GameRoom.buildStateMessage` adds `seats: { w: boolean; b: boolean }` derived from the sticky `seatClaims`. The creator's seat is reserved at creation, so one is true from the start; the invitee's join flips the second. This is the only "both players are in" signal — D1 `status` stays `waiting` until the first move (unchanged).
- Lobby auto-advance: when `seats.w && seats.b && yourColor != null && status !== 'finished'`, close the WS, wait ~250 ms, navigate to `/game/:id?from=lobby`. If `yourColor == null` and both seats are full, show "You're spectating" with an "Open board" link instead of advancing.
- Lobby handles a finished game by replace-redirecting to `/game/:id` (so the canonical link still works after the game ends).
- Game page: gate the board on the first WS state (`connected`). Before that, show a loading screen — no interactive board flash. After the first state, if not full and not finished, replace-redirect to `/challenge/:id`. If full or finished, render normally.
- Handoff race: the lobby closes its socket before navigating; the game page, when arriving with `?from=lobby` and still unseated after the first state, re-joins once after ~700 ms. If still unseated, show a "spectating" notice rather than a dead board.
- Game page "Copy link" copies `/challenge/:id` (canonical). The lobby's share input is the same URL.
- Seat key helper (`app/lib/game-seat.ts`): `playerIdKey(gameId)` + read/write, used by create form, quick play, game page, and lobby. The lobby generates a per-game handle for an invitee who has none.
- Tests: `seats` in the DO state (`test/seat-claim.test.ts`); lobby loader (`test/challenge-lobby.test.ts`); per-game seat key helper; create-form redirect target if a DOM test is cheap — otherwise rely on the loader/route test.

## Decisions settled at design review

- 2026-12-15 (user): QR code in scope (screenshot shows one); `qrcode` dep, client-side render. CANCEL deletes the waiting game (no zombies), authorized by seat handle.
- Signed-in creators CANCEL via session match as well as handle; guests (no session) via handle only.
- The "JOIN THE GAME" screen replaces the invite surface entirely for seatless visitors — it must not leak the share URL or a copy button (they are joining, not inviting).
- A seatless visitor who joins a game whose opponent seat is empty (e.g. both guest seats open) seats on the single open seat and then waits on the same screen as everyone else — the join button is the only WS gate.
- **Handoff closes with an awaited acknowledgement.** The lobby advances only after the WS close EVENT (the server's ack, capped at 600 ms), not after a blind timeout: the DO refuses a seat claim while a socket holds the seat live, and a fire-and-forget close leaves the board page spectating its own seat. The game page keeps a bounded rejoin backstop (700/1200/1800/2600 ms) that shows "Joining the game…" instead of a spectator notice.
- **Guest loaders must never match a null seat user id** (`userId === black_user_id` is `null === null` → true on guest games): this seeded a guest as seat owner and, in the lobby, skipped the JOIN gate. Both the challenge and game-page loaders guard `userId == null` first.
- The DO broadcasts a fresh per-socket state to other sockets when a join fills a seat — a waiting lobby otherwise never learns the second seat arrived (handleJoin sends state to the joiner only).
- Wrangler-dev quirk (not fixed, accepted): a full-page navigation closes a WebSocket without a close frame and the local DO drops it late, so a stale socket can hold a seat live for a while (a creator who force-types /game/:id while waiting can land on the wrong seat). The lobby's awaited close is unaffected; the rejoin backstop covers short lags.

## Left to the builder

- Exact copy strings and button layout (copy/share/share-sheet fallback), seat-row styling, loading/spectating copy.
- Whether the lobby shows the opponent's name for signed-in seats (picked: yes, from the loader; "Opponent" for guest seats).
- Re-join retry timing (picked: ~700 ms, one attempt).
- QR size/error-correction level and its aria-label.