# Challenge Lobby — Implementation Plan

**Date:** 2026-12-15
**Spec:** `docs/superpowers/specs/2026-12-15-challenge-lobby.md`
**Status:** Active

## Slices

### Slice 1 — Per-game seat handle
- `app/lib/game-seat.ts`: `playerIdKey(gameId)`, `readPlayerId(gameId)`, `writePlayerId(gameId, handle)`, `ensurePlayerId(gameId)`. Exported and unit-tested.
- `app/components/CreateGameForm.tsx`: write handle under per-game key; redirect to `/challenge/:id`.
- `app/routes/play.tsx` quick play: write handle under per-game key.
- `app/routes/game.$id.tsx`: read/write per-game handle instead of bare `playerId`.
- Test: `test/game-seat.test.ts` (key shape, generate-if-absent, isolation between games).

### Slice 2 — DO occupancy field + hook connect gate
- `app/lib/protocol.ts`: `GameState.seats: { w: boolean; b: boolean }`.
- `app/lib/game-room.ts` `buildStateMessage`: derive seats from sticky `seatClaims`.
- `app/hooks/useGameWebSocket.ts`: `enabled?: boolean` option; when false, no socket connects (cleanup-safe).
- `test/seat-claim.test.ts`: assert seats flags at initial state (exactly the creator seat true) and after invitee join (both true).

### Slice 3 — Challenge route
- `app/routes/challenge.$id.tsx`: loader (game row + user join + session user → `gameId`, `yourColor`, names/avatars, `timeControlMs`, `incrementMs`, `status`); page with two modes:
  - **Seat holder** (loader `yourColor` or stored handle): invite view — share URL input + copy, `QrCode`, seat slots (you / opponent), time control, CANCEL.
  - **Seatless visitor**: join view — opponent name, time control, JOIN THE GAME (gates the WS connect).
- `useGameWebSocket` connects only on join (seatless) or immediately (holder). Auto-advance when `seats.w && seats.b && yourColor != null && status !== 'finished'`: close WS, ~250 ms, `navigate('/game/:id?from=lobby')`.
- Finished → replace-redirect `/game/:id`. Seatless + both full → spectating notice + Open board link. CANCEL → `DELETE /api/games/:id` then home.
- Register route in `app/routes.ts`.
- `app/components/QrCode.tsx` + `app/lib/qr.ts` (lazy `QRCode.toDataURL`, one mount render, error fallback).
- Test: `test/challenge-lobby.test.ts` (loader SQL shape + seat-derived fields).

### Slice 4 — Board gate on the game page
- First WS state before rendering the board (loading screen, no flash).
- Not full + not finished → `replace` to `/challenge/:id`.
- Handoff: `?from=lobby` + still unseated after first state → re-join once after ~700 ms; still unseated → spectator notice.
- "Copy link" copies `/challenge/:id`.

### Slice 5 — Cancel endpoint
- `app/routes/api/games.$id.ts` action: `DELETE` with per-game handle (or session match) → `DELETE FROM games WHERE id=? AND status='waiting'` (+ moves rows), 404 if absent, 403 if unauthorized, 409 if not waiting.
- Test in `test/challenge-lobby.test.ts` or a focused route test.

## Gates

Per slice: `pnpm run test`, `pnpm run typecheck`, `pnpm run build`. Manual: local wrangler dev (`--local --persist-to .wrangler/state`) create → lobby → second browser invitee join → board; solo-move attempt blocked; cancel deletes; finished game still opens.