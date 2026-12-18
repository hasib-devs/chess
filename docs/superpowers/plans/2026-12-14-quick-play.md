# Quick Play Matchmaking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authenticated users get paired into a random 10/15-minute game in one click, via a `MatchQueue` Durable Object.

**Architecture:** One new `MatchQueue` DO owns the queue (DO storage, not memory): FIFO per time-control pool, one entry per user, atomic pairing on the second arrival. On pair it reuses the extracted game-creation helper (D1 row + `GameRoom` init) and records both users' matches. `/play` is the entry page (time-control picker → "Searching…" + Cancel, polling `/api/quickplay/status`); the landing gets a Quick Play link for authed users.

**Tech Stack:** Cloudflare Workers + Durable Objects, React Router v8 (SSR routes), TypeScript strict, vitest (with the `cloudflare:workers` alias already in `vitest.config.ts`).

**Spec:** docs/superpowers/specs/2026-12-14-quick-play.md

## Global Constraints

- Auth: existing JWT session cookie (`getSessionFromCookie` + `verifySession`, `AUTH_SECRET`); no new auth surface
- No new migrations — queue and match records live in DO storage only
- Additive only: new DO class, new routes, new page, new landing link; the guest share-link flow is untouched
- Match state must survive DO eviction: persist waiters and match records to `state.storage`; never re-queue a user holding an unexpired match record
- Match-record TTL: 2 hours (plan's call — spec leaves the value to the builder)
- Tests follow `test/game-user-integration.test.ts`: mocked `cloudflare:workers` env, DB mocks via `prepare/bind/first/run`, DO stubs via `idFromName`/`get`/`fetch`

## Review Focus

1. **Same user, two tabs / double join** — must never queue twice nor pair with themselves; re-join returns the existing match (Task 2, tests "single entry per user", "re-join returns existing match")
2. **Evicted or cold DO** — a matched user must be returned their existing match, never silently re-queued into a second game (Task 2, test "recover match from storage on cold DO")
3. **Cross time-control pairing** — a 10min waiter must never pair with a 15min waiter (Task 2, test "does not pair across time controls")
4. **Unauthenticated API calls** — join/status/cancel without a valid session return 401, and `/play` redirects to sign-in (Task 3 + Task 4 loader tests)
5. **Pair integrity** — both matched users must receive the same `gameId` and opposite colors (Task 2, test "second join pairs both users")

---

### Task 1: Extract game-creation helper

**Files:**
- Create: `app/lib/game-create.ts`
- Create: `test/game-create.test.ts`
- Modify: `app/routes/api/games.ts` (use the helper; behavior unchanged)

**Interfaces:**
- Consumes: `Env` bindings `CHESS_ROOM`, `DB` (as used by `app/routes/api/games.ts:33-69`)
- Produces: `createGame(env: Env, opts: { timeControlMs: number; whiteUserId?: number | null; blackUserId?: number | null }): Promise<{ gameId: string; whitePlayerId: string; blackPlayerId: string; timeControlMs: number; whiteUserId: number | null; blackUserId: number | null }>` — generates ids, awaits `GameRoom` init, inserts the D1 row, returns all ids. Used by Task 2's MatchQueue.

- [ ] **Step 1: Write the failing test**

```typescript
// test/game-create.test.ts
it('inserts D1 row with both user ids and awaits DO init', async () => {
  const { db, bind } = makeDbMock();
  const doFetch = vi.fn().mockResolvedValue(new Response('OK'));
  useEnv({ DB: db, CHESS_ROOM: { idFromName: vi.fn().mockReturnValue('do-id'), get: vi.fn().mockReturnValue({ fetch: doFetch }) } });
  const g = await createGame(cfEnv as any, { timeControlMs: 600000, whiteUserId: 7, blackUserId: 9 });
  expect(g.gameId).not.toBe(g.whitePlayerId);
  const insert = bind.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO games'))!;
  expect(insert[8]).toBe(7); // white_user_id bind
  const init = doFetch.mock.calls[0];
  expect(init[0]).toBe('https://internal/init');
  const body = JSON.parse(init[1].body);
  expect(body.whiteUserId).toBe(7);
  expect(body.blackUserId).toBe(9);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/game-create.test.ts`
Expected: FAIL — `createGame` not exported.

- [ ] **Step 3: Implement `app/lib/game-create.ts`**

Move the body of `app/routes/api/games.ts:29-71` into `createGame` (id generation, awaited `/init` fetch, D1 insert). `whiteUserId`/`blackUserId` default to `null`. In `games.ts`, keep the session resolution, then `return Response.json(await createGame(env, { timeControlMs, whiteUserId }))`.

- [ ] **Step 4: Run tests to verify it passes**

Run: `pnpm run test`
Expected: all pass (new test + existing suite incl. `game-user-integration`).

- [ ] **Step 5: Commit**

```bash
git add app/lib/game-create.ts app/routes/api/games.ts test/game-create.test.ts
git commit -m "refactor: extract createGame helper from POST /api/games"
```

---

### Task 2: MatchQueue DO

**Files:**
- Create: `app/lib/match-queue.ts`
- Create: `test/match-queue.test.ts`
- Modify: `workers/durable-objects.ts` (re-export `MatchQueue`), `workers/app.ts` (export `MatchQueue`), `wrangler.jsonc` (binding `MATCH_QUEUE` + exports entry)

**Interfaces:**
- Consumes: `createGame` (Task 1), `Env` bindings `CHESS_ROOM`, `DB`, `MATCH_QUEUE`
- Produces: `class MatchQueue` with fetch API: `POST /join` `{ userId, timeControlMs }` → `{ status: 'queued' } | { status: 'matched', gameId, yourPlayerId, yourColor }`; `POST /status` `{ userId }` → `{ status: 'waiting' }` (queued) | `{ status: 'matched', ... }` | `{ status: 'none' }`; `POST /cancel` `{ userId }` → `{ status: 'cancelled' }`. Plus `matchQueueStub(env): DurableObjectStub` (`idFromName('global')`).

- [ ] **Step 1: Write the failing tests**

Mock `DurableObjectState` with a Map-backed `storage` (`get`/`put`/`delete`), `id: { name: 'matchqueue' }`, `blockConcurrencyWhile: (fn) => fn()`; env with `DB`/`CHESS_ROOM` mocks as in `game-user-integration.test.ts`. Tests, in order:

1. `first join queues` — join(1, 600000) → `{ status: 'queued' }`; status(1) → `'waiting'`
2. `second join pairs both users` — join(1), join(2) → both `{ status: 'matched', gameId: G }` with `yourColor` `'w'`/`'b'` distinct; `createGame` reached via DO init fetch (DB insert binds white/black user ids 1 and 2)
3. `does not pair across time controls` — join(1, 600000), join(2, 900000) → second `'queued'`; join(3, 600000) → matched with user 1
4. `single entry per user` — join(1) twice → still one waiter; join(2) pairs, and user 1's second response is the existing match, no second game created
5. `re-join returns existing match` — after pair(1,2): `join(1)` again → `'matched'` with the same `gameId`, and `doFetch` call count unchanged (no second game); meanwhile `join(3, 600000)` → `'queued'` (a new third user is not matched-into an existing pair)
6. `cancel removes waiter` — join(1), join(2, cross) stays, cancel(1) → status(1) `'none'`; cancel(2) → status(2) `'none'`
7. `recover match from storage on cold DO` — pair 1+2, construct a **new** `MatchQueue` over the same storage mock, status(1) → `'matched'` with the same gameId, and no new DO init fetch

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/match-queue.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `app/lib/match-queue.ts`**

`MatchQueue` constructor: `gameId`-style id parse not needed; state name is `matchqueue`. On each request, `await this.load()` (`state.storage.get('waiters')`, `get('matches')` — arrays/maps of plain objects), then hydrate. Constants: `MATCH_TTL_MS = 2 * 60 * 60 * 1000`.

Handler rules (one line each, tests above pin them):
- `/join`: if `matches[userId]` exists and unexpired → return it (status `'matched'`). If `waiters` already contains `userId` → `'queued'`. Else find the **oldest** waiter with the same `timeControlMs` and different `userId`: call `old = waiters[i]`, coin-flip who is white (`first = Math.random() < 0.5 ? userId : old.userId`), `second` the other; `createGame(env, { timeControlMs, whiteUserId: first, blackUserId: second })`; write `matches` for both users (each with their own `gameId`, `yourPlayerId` from the created pair, `yourColor`), drop both waiters, `state.storage.put` both keys, return `'matched'` to the joiner. No compatible waiter → append `{ userId, timeControlMs, joinedAt: Date.now() }`, persist, return `'queued'`.
- `/status`: unexpired `matches[userId]` → its `'matched'` payload; `waiters` contains `userId` → `'waiting'`; else `'none'`. Never mutates on read.
- `/cancel`: remove from `waiters`; also drop an expired `matches` entry if present; persist. Return `'cancelled'`.

`matchQueueStub(env)` = `env.MATCH_QUEUE.get(env.MATCH_QUEUE.idFromName('global'))`.

- [ ] **Step 4: Run tests to verify it passes**

Run: `pnpm run test`
Expected: all pass (7 new + existing suite).

- [ ] **Step 5: Wire the DO and commit**

`workers/durable-objects.ts`: `export { GameRoom, MatchQueue }`. `workers/app.ts`: `export { GameRoom, MatchQueue }`. `wrangler.jsonc`: add `{ "name": "MATCH_QUEUE", "class_name": "MatchQueue" }` to `durable_objects.bindings` and `"MatchQueue": { "type": "durable-object", "storage": "sqlite" }` to `exports`.

Run: `pnpm run typecheck` → clean; `pnpm run build` → clean.

```bash
git add app/lib/match-queue.ts workers/ wrangler.jsonc test/match-queue.test.ts
git commit -m "feat: add MatchQueue Durable Object (FIFO pairing per time control, storage-backed)"
```

---

### Task 3: Quick Play API routes

**Files:**
- Create: `app/routes/api/quickplay/join.ts`, `app/routes/api/quickplay/status.ts`, `app/routes/api/quickplay/cancel.ts`
- Create: `test/quickplay-routes.test.ts`
- Modify: `app/routes.ts` (register the three routes + `route("play", "routes/play.tsx")`)

**Interfaces:**
- Consumes: `matchQueueStub` (Task 2), `getSessionFromCookie`/`verifySession` (app/lib/auth.ts)
- Produces: routes `/api/quickplay/join|status|cancel` consumed by the `/play` page (Task 4). `join` action: body `{ timeControl: '10min' | '15min' }`.

- [ ] **Step 1: Write the failing tests**

Env mock: `MATCH_QUEUE: { idFromName: vi.fn().mockReturnValue('q'), get: vi.fn().mockReturnValue({ fetch: doFetch }) }`; `AUTH_SECRET` set; `sessionCookie(42)` helper as in existing tests. Tests:
1. `join without session returns 401` — POST, no cookie → 401
2. `join passes userId and timeControlMs to the DO` — `'15min'` → doFetch called with `'https://internal/join'`, body `{ userId: 42, timeControlMs: 900000 }`; response body is the DO's JSON
3. `status without session returns 401`; with session → forwards `{ userId: 42 }` and returns the DO payload (`{ status: 'matched', gameId: 'g1', yourPlayerId: 'p', yourColor: 'w' }`)
4. `cancel calls the DO and returns its payload`

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/quickplay-routes.test.ts`
Expected: FAIL — routes not found.

- [ ] **Step 3: Implement the routes**

Each route: resolve session (401 `Response.json({ error: 'unauthorized' }, { status: 401 })` when missing/invalid), then call the stub (`join` parses `timeControl` to ms: `'15min'` → `15 * 60 * 1000`, default 10min; `status`/`cancel` POST `{ userId: Number(payload.sub) }`), return `Response.json(await stub.fetch(...).then(r => r.json()))`. `join` sends POST to `'https://internal/join'`.

- [ ] **Step 4: Run tests to verify it passes**

Run: `pnpm run test` → all pass. Then `pnpm run typecheck` → clean (route types appear after `react-router typegen` runs inside typecheck).

- [ ] **Step 5: Commit**

```bash
git add app/routes/api/quickplay/ app/routes.ts test/quickplay-routes.test.ts
git commit -m "feat: add /api/quickplay join, status, cancel routes"
```

---

### Task 4: /play page

**Files:**
- Create: `app/routes/play.tsx`
- Create: `test/play-page.test.ts`

**Interfaces:**
- Consumes: session from cookie; the Task 3 endpoints
- Produces: `/play` — entry page authed users reach from the landing's Quick Play link

- [ ] **Step 1: Write the failing loader tests**

1. `redirects unauthenticated users to sign-in` — no cookie → throws redirect 302 to `/auth/google?redirect=%2Fplay`
2. `returns the session user when the cookie is valid` — `{ user: { sub, email, name, avatar } }`
3. `redirects when the token is tampered`

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/play-page.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `app/routes/play.tsx`**

Loader: same session resolution as `profile.tsx` (throw `redirect('/auth/google?redirect=/play')` when no user). Component state machine: `'picker' | 'searching'`. Picker: two buttons ("10 min", "15 min") → POST `/api/quickplay/join` → set `searching`. Searching: show "Searching…" + Cancel button (POST `/api/quickplay/cancel` → back to picker) and `setInterval` polling `GET /api/quickplay/status` every 1500ms; on `{ status: 'matched' }`: clear the timer, `sessionStorage.setItem('playerId', yourPlayerId)`, `location.href = '/game/' + gameId` (same handoff as the guest flow in `CreateGameForm.tsx`). Clean the interval on unmount.

- [ ] **Step 4: Run tests to verify it passes**

Run: `pnpm run test` → all pass. `pnpm run typecheck` → clean. `pnpm run build` → clean.

- [ ] **Step 5: Commit**

```bash
git add app/routes/play.tsx test/play-page.test.ts
git commit -m "feat: add /play quick-play waiting page with picker, poll, and cancel"
```

---

### Task 5: Landing Quick Play entry

**Files:**
- Modify: `app/components/AuthButton.tsx` (add the link for authed users; guests keep the sign-in CTA)

- [ ] **Step 1: Add the link**

In the authed branch of `AuthButton`, add a `Link to="/play"` "Quick Play" beside the existing `/profile` link (same inline styling). No loader change — `home.tsx` already supplies the user.

- [ ] **Step 2: Verify the gates**

Run: `pnpm run test` (full suite, all pass) · `pnpm run typecheck` → clean · `pnpm run build` → clean.

- [ ] **Step 3: Commit**

```bash
git add app/components/AuthButton.tsx
git commit -m "feat: add Quick Play link on landing for authed users"
```

---

## Execution Handoff

**Plan complete and saved to `docs/superpowers/plans/2026-12-14-quick-play.md`.** Which execution approach do you want?

- **Subagent-driven** — a fresh subagent per task, fresh reviewer per task, whole-branch review at the end. Most thorough; costs a fresh context per task.
- **Native** — I implement every task in this session, one reviewer pass at the end. Cheapest; the plan carries the design.

**For this plan I recommend Native**: the tasks are tightly interface-coupled (`createGame` shape, DO payload shapes thread through all five), so a subagent per task would re-derive the interfaces each time; and the suite plus a real browser pass at the end covers the risk. Does the plan capture what you want, and which approach should we use?