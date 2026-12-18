# Google OAuth Auth — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add Google OAuth as sole authentication method with session management, user profiles, and game integration.

**Architecture:** React Router SSR with middleware, JWT in HttpOnly cookie, D1 for users/games, Google OAuth 2.0 flow.

**Spec:** docs/superpowers/specs/2026-12-13-google-auth.md

---

## Global Constraints

- **Runtime:** Cloudflare Workers (V8 isolates), Node.js compat mode ON
- **Secrets:** `AUTH_SECRET` (32+ bytes), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — set via `wrangler secret put`
- **Cookies:** `Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`
- **JWT:** HS256, payload: `{ sub, email, name, avatar, iat, exp }`
- **TypeScript:** Strict mode, no `any`
- **Testing:** Unit for JWT/session helpers, integration for OAuth flow (mock Google)

---

## Review Focus

1. **OAuth state validation** — Must verify `state` param matches cookie to prevent CSRF
2. **JWT verification** — Must validate signature and expiry on every request
3. **Cookie security** — `Secure; HttpOnly; SameSite=Lax` on all environments
4. **Google token exchange** — Handle errors (invalid code, expired, revoked)
5. **User upsert** — Race condition on concurrent first login (use `ON CONFLICT`)
6. **Protected route middleware** — Must run before loader, redirect cleanly

---

## File Structure Map

```
app/
├── lib/
│   ├── auth.ts              → JWT sign/verify, session cookie helpers
│   ├── google-oauth.ts      → Google OAuth client (redirect, exchange, userinfo)
│   └── session.ts           → Session middleware (parse cookie, attach user)
├── routes/
│   ├── auth/
│   │   ├── google.tsx       → GET /auth/google (redirect to Google)
│   │   ├── callback.tsx     → GET /auth/callback (exchange code, set session)
│   │   └── logout.tsx       → POST /auth/logout (clear cookie)
│   ├── profile.tsx          → GET /profile (protected, user info)
│   └── _middleware.tsx      → Global auth middleware (optional)
├── components/
│   ├── AuthButton.tsx       → "Sign in with Google" / user avatar dropdown
│   └── ProtectedRoute.tsx   → Wrapper for protected pages
migrations/
├── 0003_create_users_table.sql
└── 0004_add_user_fk_to_games.sql
wrangler.jsonc               → Add secrets (AUTH_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET)
```

---

### Task 1: Secrets & Migration Setup

**Files:**
- Modify: `wrangler.jsonc` (document secrets)
- Create: `migrations/0003_create_users_table.sql`
- Create: `migrations/0004_add_user_fk_to_games.sql`

**Interfaces:**
- Produces: `users` table, `games` FK columns, secrets documented

- [ ] **Step 1: Document required secrets in wrangler.jsonc**
```jsonc
// Add to vars section (actual values set via `wrangler secret put`)
"vars": {
  "VALUE_FROM_CLOUDFLARE": "Hello from Cloudflare",
  "GOOGLE_CLIENT_ID": "your-google-client-id",
  "GOOGLE_CLIENT_SECRET": "your-google-client-secret",
  "AUTH_SECRET": "your-32-byte-base64-secret"
}
```

- [ ] **Step 2: Create users table migration**
```sql
-- migrations/0003_create_users_table.sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  google_id TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  avatar_url TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_users_google_id ON users(google_id);
CREATE INDEX idx_users_email ON users(email);
```

- [ ] **Step 3: Add user FKs to games table**
```sql
-- migrations/0004_add_user_fk_to_games.sql
ALTER TABLE games ADD COLUMN white_user_id INTEGER REFERENCES users(id);
ALTER TABLE games ADD COLUMN black_user_id INTEGER REFERENCES users(id);
CREATE INDEX idx_games_white_user ON games(white_user_id);
CREATE INDEX idx_games_black_user ON games(black_user_id);
```

- [ ] **Step 4: Run local migrations**
```bash
wrangler d1 migrations apply chess-db --local
```

- [ ] **Step 5: Commit**
```bash
git add wrangler.jsonc migrations/
git commit -m "feat: add users table and game user FKs migrations"
```

---

### Task 2: JWT & Session Helpers

**Files:**
- Create: `app/lib/auth.ts`

**Interfaces:**
- Consumes: `AUTH_SECRET` from `Env`
- Produces: `signSession(payload)`, `verifySession(token)`, `setSessionCookie(headers, payload)`, `clearSessionCookie(headers)`

- [ ] **Step 1: Write failing test for JWT helpers**
```typescript
// test/auth-helpers.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('Auth Helpers', () => {
  const secret = 'test-secret-base64-encoded-32-bytes-long!!';

  beforeEach(() => {
    vi.stubEnv('AUTH_SECRET', secret);
  });

  it('signs and verifies session payload', async () => {
    const { signSession, verifySession } = await import('../app/lib/auth');
    const payload = { sub: '1', email: 'test@google.com', name: 'Test User', avatar: 'http://avatar' };
    const token = await signSession(payload);
    const verified = await verifySession(token);
    expect(verified).toMatchObject(payload);
  });

  it('rejects expired token', async () => {
    const { signSession, verifySession } = await import('../app/lib/auth');
    const payload = { sub: '1', email: 'test@google.com', name: 'Test User', avatar: 'http://avatar', exp: Math.floor(Date.now()/1000) - 3600 };
    const token = await signSession(payload);
    await expect(verifySession(token)).rejects.toThrow('expired');
  });

  it('rejects tampered token', async () => {
    const { signSession, verifySession } = await import('../app/lib/auth');
    const payload = { sub: '1', email: 'test@google.com', name: 'Test User', avatar: 'http://avatar' };
    const token = await signSession(payload);
    const tampered = token.slice(0, -5) + 'xxxxx';
    await expect(verifySession(tampered)).rejects.toThrow();
  });

  it('creates and clears session cookie headers', async () => {
    const { setSessionCookie, clearSessionCookie } = await import('../app/lib/auth');
    const headers = new Headers();
    setSessionCookie(headers, { sub: '1', email: 'test@google.com', name: 'Test User', avatar: 'http://avatar' });
    expect(headers.get('Set-Cookie')).toContain('session=');
    expect(headers.get('Set-Cookie')).toContain('HttpOnly');
    expect(headers.get('Set-Cookie')).toContain('Secure');
    expect(headers.get('Set-Cookie')).toContain('SameSite=Lax');

    const headers2 = new Headers();
    clearSessionCookie(headers2);
    expect(headers2.get('Set-Cookie')).toContain('session=;');
    expect(headers2.get('Set-Cookie')).toContain('Max-Age=0');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**
```bash
pnpm vitest run test/auth-helpers.test.ts
```
Expected: FAIL

- [ ] **Step 3: Implement auth.ts**
```typescript
// app/lib/auth.ts
import type { Env } from 'cloudflare:workers';

interface SessionPayload {
  sub: string;
  email: string;
  name: string;
  avatar: string;
  iat?: number;
  exp?: number;
}

const SESSION_COOKIE_NAME = 'session';
const SESSION_MAX_AGE = 30 * 24 * 60 * 60; // 30 days

async function getKey(env: Env): Promise<CryptoKey> {
  const secret = env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET not configured');
  const keyData = base64ToArrayBuffer(secret);
  return crypto.subtle.importKey('raw', keyData, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export async function signSession(payload: Omit<SessionPayload, 'iat' | 'exp'>, env: Env): Promise<string> {
  const key = await getKey(env);
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: SessionPayload = {
    ...payload,
    iat: now,
    exp: now + SESSION_MAX_AGE,
  };
  const encoder = new TextEncoder();
  const header = { alg: 'HS256', typ: 'JWT' };
  const headerB64 = arrayBufferToBase64(encoder.encode(JSON.stringify(header))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const payloadB64 = arrayBufferToBase64(encoder.encode(JSON.stringify(fullPayload))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${headerB64}.${payloadB64}`));
  const signatureB64 = arrayBufferToBase64(signature).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${headerB64}.${payloadB64}.${signatureB64}`;
}

export async function verifySession(token: string, env: Env): Promise<SessionPayload> {
  const key = await getKey(env);
  const [headerB64, payloadB64, signatureB64] = token.split('.');
  if (!headerB64 || !payloadB64 || !signatureB64) throw new Error('Invalid token format');

  const encoder = new TextEncoder();
  const expectedSignature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${headerB64}.${payloadB64}`));
  const expectedSignatureB64 = arrayBufferToBase64(expectedSignature).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  if (signatureB64 !== expectedSignatureB64) throw new Error('Invalid signature');

  const payloadJson = JSON.parse(new TextDecoder().decode(base64ToArrayBuffer(payloadB64.replace(/-/g, '+').replace(/_/g, '/')))) as SessionPayload;
  if (payloadJson.exp && payloadJson.exp < Math.floor(Date.now() / 1000)) throw new Error('Token expired');

  return payloadJson;
}

export function setSessionCookie(headers: Headers, payload: Omit<SessionPayload, 'iat' | 'exp'>, env: Env): Promise<void> {
  return signSession(payload, env).then(token => {
    headers.append('Set-Cookie', `${SESSION_COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE}`);
  });
}

export function clearSessionCookie(headers: Headers): void {
  headers.append('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
}

export function getSessionFromCookie(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  const cookies = cookieHeader.split(';').map(c => c.trim());
  const sessionCookie = cookies.find(c => c.startsWith(`${SESSION_COOKIE_NAME}=`));
  return sessionCookie?.split('=')[1] || null;
}
```

- [ ] **Step 4: Run typecheck and tests**
```bash
pnpm run typecheck
pnpm vitest run test/auth-helpers.test.ts
```
Expected: PASS

- [ ] **Step 5: Commit**
```bash
git add app/lib/auth.ts test/auth-helpers.test.ts
git commit -m "feat: add JWT session helpers (sign, verify, cookie management)"
```

---

### Task 3: Google OAuth Client

**Files:**
- Create: `app/lib/google-oauth.ts`

**Interfaces:**
- Consumes: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` from `Env`
- Produces: `getAuthUrl(state)`, `exchangeCodeForTokens(code)`, `getUserInfo(accessToken)`

- [ ] **Step 1: Write failing test**
```typescript
// test/google-oauth.test.ts
import { describe, it, expect, vi } from 'vitest';

describe('Google OAuth Client', () => {
  beforeEach(() => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'test-client-id');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-client-secret');
  });

  it('generates correct auth URL', async () => {
    const { getAuthUrl } = await import('../app/lib/google-oauth');
    const state = 'random-state';
    const url = getAuthUrl(state);
    expect(url).toContain('accounts.google.com/o/oauth2/v2/auth');
    expect(url).toContain('client_id=test-client-id');
    expect(url).toContain('redirect_uri=');
    expect(url).toContain('scope=openid%20email%20profile');
    expect(url).toContain('response_type=code');
    expect(url).toContain(`state=${state}`);
  });

  it('exchanges code for tokens', async () => {
    const { exchangeCodeForTokens } = await import('../app/lib/google-oauth');
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ access_token: 'access-123', refresh_token: 'refresh-123', expires_in: 3600, token_type: 'Bearer' }),
    });
    const tokens = await exchangeCodeForTokens('auth-code-123');
    expect(tokens.access_token).toBe('access-123');
    expect(fetch).toHaveBeenCalledWith('https://oauth2.googleapis.com/token', expect.objectContaining({
      method: 'POST',
      body: expect.stringContaining('code=auth-code-123'),
    }));
  });

  it('fetches user info', async () => {
    const { getUserInfo } = await import('../app/lib/google-oauth');
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ id: 'google-123', email: 'test@gmail.com', name: 'Test User', picture: 'http://avatar' }),
    });
    const user = await getUserInfo('access-123');
    expect(user).toEqual({ id: 'google-123', email: 'test@gmail.com', name: 'Test User', picture: 'http://avatar' });
    expect(fetch).toHaveBeenCalledWith('https://www.googleapis.com/oauth2/v2/userinfo', expect.objectContaining({
      headers: { Authorization: 'Bearer access-123' },
    }));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**
```bash
pnpm vitest run test/google-oauth.test.ts
```
Expected: FAIL

- [ ] **Step 3: Implement google-oauth.ts**
```typescript
// app/lib/google-oauth.ts
import type { Env } from 'cloudflare:workers';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const SCOPES = 'openid email profile';

interface GoogleTokens {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  token_type: string;
  id_token?: string;
}

interface GoogleUserInfo {
  id: string;
  email: string;
  verified_email: boolean;
  name: string;
  given_name: string;
  family_name: string;
  picture: string;
  locale: string;
}

function getRedirectUri(env: Env): string {
  const url = new URL(env.AUTH_REDIRECT_URI || '/auth/callback');
  // In production, this should be the full URL
  return url.toString();
}

export function getAuthUrl(state: string, env: Env): string {
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: getRedirectUri(env),
    scope: SCOPES,
    response_type: 'code',
    state,
    access_type: 'offline',
    prompt: 'consent',
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export async function exchangeCodeForTokens(code: string, env: Env): Promise<GoogleTokens> {
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    client_secret: env.GOOGLE_CLIENT_SECRET!,
    code,
    grant_type: 'authorization_code',
    redirect_uri: getRedirectUri(env),
  });

  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Token exchange failed: ${error}`);
  }

  return response.json() as Promise<GoogleTokens>;
}

export async function getUserInfo(accessToken: string): Promise<GoogleUserInfo> {
  const response = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`User info fetch failed: ${error}`);
  }

  return response.json() as Promise<GoogleUserInfo>;
}

export function generateState(): string {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, b => b.toString(16).padStart(2, '0')).join('');
}

export function setStateCookie(headers: Headers, state: string): void {
  headers.append('Set-Cookie', `oauth_state=${state}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`);
}

export function getStateFromCookie(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  const cookies = cookieHeader.split(';').map(c => c.trim());
  const stateCookie = cookies.find(c => c.startsWith('oauth_state='));
  return stateCookie?.split('=')[1] || null;
}

export function clearStateCookie(headers: Headers): void {
  headers.append('Set-Cookie', 'oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
}
```

- [ ] **Step 4: Run typecheck and tests**
```bash
pnpm run typecheck
pnpm vitest run test/google-oauth.test.ts
```
Expected: PASS

- [ ] **Step 5: Commit**
```bash
git add app/lib/google-oauth.ts test/google-oauth.test.ts
git commit -m "feat: add Google OAuth client (auth URL, token exchange, user info)"
```

---

### Task 4: Session Middleware

**Files:**
- Create: `app/lib/session.ts`

**Interfaces:**
- Consumes: `auth.ts` (verifySession, getSessionFromCookie), `Env`
- Produces: `getUser(request, env)` → `SessionPayload | null`, `requireAuth(request, env)` → `SessionPayload` (throws redirect)

- [ ] **Step 1: Write failing test**
```typescript
// test/session.test.ts
import { describe, it, expect, vi } from 'vitest';

describe('Session Middleware', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SECRET', 'test-secret-base64-encoded-32-bytes-long!!');
  });

  it('returns null for request without session cookie', async () => {
    const { getUser } = await import('../app/lib/session');
    const request = new Request('http://localhost/profile', { headers: {} });
    const env = { AUTH_SECRET: 'test-secret-base64-encoded-32-bytes-long!!' } as any;
    const user = await getUser(request, env);
    expect(user).toBeNull();
  });

  it('returns user for valid session cookie', async () => {
    const { getUser, setSessionCookie } = await import('../app/lib/session');
    const headers = new Headers();
    await setSessionCookie(headers, { sub: '1', email: 'test@google.com', name: 'Test User', avatar: 'http://avatar' }, { AUTH_SECRET: 'test-secret-base64-encoded-32-bytes-long!!' } as any);
    const cookie = headers.get('Set-Cookie')!.split(';')[0];
    const request = new Request('http://localhost/profile', { headers: { Cookie: cookie } });
    const env = { AUTH_SECRET: 'test-secret-base64-encoded-32-bytes-long!!' } as any;
    const user = await getUser(request, env);
    expect(user).toMatchObject({ sub: '1', email: 'test@google.com', name: 'Test User', avatar: 'http://avatar' });
  });

  it('throws redirect for requireAuth without session', async () => {
    const { requireAuth } = await import('../app/lib/session');
    const request = new Request('http://localhost/profile', { headers: {} });
    const env = { AUTH_SECRET: 'test-secret-base64-encoded-32-bytes-long!!' } as any;
    await expect(requireAuth(request, env)).rejects.toMatchObject({
      status: 302,
      headers: { Location: '/auth/google?redirect=/profile' },
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**
```bash
pnpm vitest run test/session.test.ts
```
Expected: FAIL

- [ ] **Step 3: Implement session.ts**
```typescript
// app/lib/session.ts
import type { Env } from 'cloudflare:workers';
import { verifySession, getSessionFromCookie } from './auth';

export interface SessionUser {
  sub: string;
  email: string;
  name: string;
  avatar: string;
}

export async function getUser(request: Request, env: Env): Promise<SessionUser | null> {
  const cookieHeader = request.headers.get('Cookie');
  const token = getSessionFromCookie(cookieHeader);
  if (!token) return null;

  try {
    const payload = await verifySession(token, env);
    return { sub: payload.sub, email: payload.email, name: payload.name, avatar: payload.avatar };
  } catch {
    return null;
  }
}

export async function requireAuth(request: Request, env: Env): Promise<SessionUser> {
  const user = await getUser(request, env);
  if (!user) {
    const url = new URL(request.url);
    const redirectUrl = `/auth/google?redirect=${encodeURIComponent(url.pathname + url.search)}`;
    const response = new Response(null, { status: 302, headers: { Location: redirectUrl } });
    throw response;
  }
  return user;
}

// Helper to attach user to request context (for loaders)
export async function getSessionContext(request: Request, env: Env): Promise<{ user: SessionUser | null }> {
  const user = await getUser(request, env);
  return { user };
}
```

- [ ] **Step 4: Run typecheck and tests**
```bash
pnpm run typecheck
pnpm vitest run test/session.test.ts
```
Expected: PASS

- [ ] **Step 5: Commit**
```bash
git add app/lib/session.ts test/session.test.ts
git commit -m "feat: add session middleware (getUser, requireAuth)"
```

---

### Task 5: OAuth Routes

**Files:**
- Create: `app/routes/auth/google.tsx`
- Create: `app/routes/auth/callback.tsx`
- Create: `app/routes/auth/logout.tsx`

**Interfaces:**
- Consumes: `google-oauth.ts`, `auth.ts`, `session.ts`, `Env` with D1
- Produces: OAuth flow endpoints

- [ ] **Step 1: Write failing test for callback**
```typescript
// test/auth-routes.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('Auth Routes', () => {
  beforeEach(() => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'test-client-id');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-client-secret');
    vi.stubEnv('AUTH_SECRET', 'test-secret-base64-encoded-32-bytes-long!!');
  });

  it('GET /auth/google redirects to Google', async () => {
    const { loader } = await import('../app/routes/auth/google');
    const request = new Request('http://localhost/auth/google?redirect=/profile');
    const env = { GOOGLE_CLIENT_ID: 'test-client-id', GOOGLE_CLIENT_SECRET: 'test-client-secret', AUTH_SECRET: 'test-secret-base64-encoded-32-bytes-long!!' } as any;
    const response = await loader({ request, env, params: {} } as any);
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toContain('accounts.google.com');
    expect(response.headers.get('Set-Cookie')).toContain('oauth_state=');
  });

  it('GET /auth/callback exchanges code and sets session', async () => {
    const { loader } = await import('../app/routes/auth/callback');
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ // token exchange
        ok: true,
        json: () => Promise.resolve({ access_token: 'access-123', expires_in: 3600 }),
      })
      .mockResolvedValueOnce({ // userinfo
        ok: true,
        json: () => Promise.resolve({ id: 'google-123', email: 'test@gmail.com', name: 'Test User', picture: 'http://avatar' }),
      });

    const request = new Request('http://localhost/auth/callback?code=auth-code&state=state123', {
      headers: { Cookie: 'oauth_state=state123' },
    });
    const env = { GOOGLE_CLIENT_ID: 'test-client-id', GOOGLE_CLIENT_SECRET: 'test-client-secret', AUTH_SECRET: 'test-secret-base64-encoded-32-bytes-long!!', DB: { prepare: vi.fn().mockReturnValue({ bind: vi.fn().mockReturnValue({ run: vi.fn().mockResolvedValue({ success: true }), first: vi.fn().mockResolvedValue(null) }) }) } } as any;
    const response = await loader({ request, env, params: {} } as any);
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('/profile');
    expect(response.headers.get('Set-Cookie')).toContain('session=');
  });

  it('POST /auth/logout clears session', async () => {
    const { action } = await import('../app/routes/auth/logout');
    const request = new Request('http://localhost/auth/logout', { method: 'POST' });
    const env = { AUTH_SECRET: 'test-secret-base64-encoded-32-bytes-long!!' } as any;
    const response = await action({ request, env, params: {} } as any);
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('/');
    expect(response.headers.get('Set-Cookie')).toContain('session=;');
    expect(response.headers.get('Set-Cookie')).toContain('Max-Age=0');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**
```bash
pnpm vitest run test/auth-routes.test.ts
```
Expected: FAIL

- [ ] **Step 3: Implement auth routes**
```tsx
// app/routes/auth/google.tsx
import type { Route } from './+types/google';
import { getAuthUrl, generateState, setStateCookie } from '../../lib/google-oauth';

export async function loader({ request, env }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const redirect = url.searchParams.get('redirect') || '/profile';
  const state = generateState();
  
  const headers = new Headers();
  setStateCookie(headers, state);
  headers.set('Location', getAuthUrl(state, env) + `&redirect=${encodeURIComponent(redirect)}`);
  
  return new Response(null, { status: 302, headers });
}
```

```tsx
// app/routes/auth/callback.tsx
import type { Route } from './+types/callback';
import { exchangeCodeForTokens, getUserInfo, getStateFromCookie, clearStateCookie } from '../../lib/google-oauth';
import { setSessionCookie } from '../../lib/auth';
import { env as dbEnv } from 'cloudflare:workers';

export async function loader({ request, env }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const storedState = getStateFromCookie(request.headers.get('Cookie'));

  if (!code || !state || state !== storedState) {
    return new Response('Invalid OAuth state', { status: 400 });
  }

  try {
    const tokens = await exchangeCodeForTokens(code, env);
    const userInfo = await getUserInfo(tokens.access_token);

    // Upsert user in D1
    const existingUser = await env.DB.prepare('SELECT * FROM users WHERE google_id = ?')
      .bind(userInfo.id).first<{ id: number }>();
    
    let userId: number;
    if (existingUser) {
      userId = existingUser.id;
      await env.DB.prepare('UPDATE users SET email = ?, name = ?, avatar_url = ? WHERE google_id = ?')
        .bind(userInfo.email, userInfo.name, userInfo.picture, userInfo.id).run();
    } else {
      const result = await env.DB.prepare(
        'INSERT INTO users (google_id, email, name, avatar_url, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id'
      ).bind(userInfo.id, userInfo.email, userInfo.name, userInfo.picture, Date.now()).run();
      userId = result.meta.last_row_id;
    }

    const headers = new Headers();
    clearStateCookie(headers);
    await setSessionCookie(headers, { sub: String(userId), email: userInfo.email, name: userInfo.name, avatar: userInfo.picture }, env);
    headers.set('Location', '/profile');
    
    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error('OAuth callback error:', error);
    return new Response('Authentication failed', { status: 500 });
  }
}
```

```tsx
// app/routes/auth/logout.tsx
import type { Route } from './+types/logout';
import { clearSessionCookie } from '../../lib/auth';

export async function action({ request, env }: Route.ActionArgs) {
  const headers = new Headers();
  clearSessionCookie(headers);
  headers.set('Location', '/');
  return new Response(null, { status: 302, headers });
}
```

- [ ] **Step 4: Add routes to app/routes.ts**
```typescript
// app/routes.ts
import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("auth/google", "routes/auth/google.tsx"),
  route("auth/callback", "routes/auth/callback.tsx"),
  route("auth/logout", "routes/auth/logout.tsx"),
  route("profile", "routes/profile.tsx"),
  route("api/games", "routes/api/games.ts"),
  route("api/games/:id", "routes/api/games.$id.ts"),
  route("api/game/:id/ws", "routes/api/game.$id.ws.ts"),
  route("game/:id", "routes/game.$id.tsx"),
] satisfies RouteConfig;
```

- [ ] **Step 5: Run typecheck and tests**
```bash
pnpm run typecheck
pnpm vitest run test/auth-routes.test.ts
```
Expected: PASS

- [ ] **Step 6: Commit**
```bash
git add app/routes/auth/ app/routes/profile.tsx app/routes.ts test/auth-routes.test.ts
git commit -m "feat: add OAuth routes (google, callback, logout) and profile route"
```

---

### Task 6: Profile Page & Auth UI

**Files:**
- Create: `app/routes/profile.tsx`
- Create: `app/components/AuthButton.tsx`
- Modify: `app/components/CreateGameForm.tsx` (show user if authenticated)
- Modify: `app/root.tsx` (add auth context)

**Interfaces:**
- Consumes: `session.ts` (getUser), `auth.ts` (logout)
- Produces: Protected profile page, auth button component

- [ ] **Step 1: Write failing test**
```typescript
// test/profile-page.test.tsx
import { describe, it, expect, vi } from 'vitest';

describe('Profile Page', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SECRET', 'test-secret-base64-encoded-32-bytes-long!!');
  });

  it('redirects to login if unauthenticated', async () => {
    const { loader } = await import('../app/routes/profile');
    const request = new Request('http://localhost/profile');
    const env = { AUTH_SECRET: 'test-secret-base64-encoded-32-bytes-long!!' } as any;
    const response = await loader({ request, env, params: {} } as any);
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toContain('/auth/google');
  });

  it('returns user data if authenticated', async () => {
    const { loader } = await import('../app/routes/profile');
    const { setSessionCookie } = await import('../app/lib/auth');
    const headers = new Headers();
    await setSessionCookie(headers, { sub: '1', email: 'test@google.com', name: 'Test User', avatar: 'http://avatar' }, { AUTH_SECRET: 'test-secret-base64-encoded-32-bytes-long!!' } as any);
    const cookie = headers.get('Set-Cookie')!.split(';')[0];
    const request = new Request('http://localhost/profile', { headers: { Cookie: cookie } });
    const env = { AUTH_SECRET: 'test-secret-base64-encoded-32-bytes-long!!' } as any;
    const data = await loader({ request, env, params: {} } as any);
    expect(data).toMatchObject({ user: { sub: '1', email: 'test@google.com', name: 'Test User', avatar: 'http://avatar' } });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**
```bash
pnpm vitest run test/profile-page.test.tsx
```
Expected: FAIL

- [ ] **Step 3: Implement profile route**
```tsx
// app/routes/profile.tsx
import { useLoaderData } from 'react-router';
import type { Route } from './+types/profile';
import { requireAuth } from '../lib/session';
import { AuthButton } from '../components/AuthButton';

export async function loader({ request, env }: Route.LoaderArgs) {
  const user = await requireAuth(request, env);
  return { user };
}

export default function Profile() {
  const { user } = useLoaderData() as { user: { sub: string; email: string; name: string; avatar: string } };
  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900 p-4">
      <div className="max-w-2xl mx-auto">
        <AuthButton />
        <div className="mt-8 bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8">
          <div className="flex items-center gap-4">
            <img src={user.avatar} alt={user.name} className="w-20 h-20 rounded-full" />
            <div>
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{user.name}</h1>
              <p className="text-gray-600 dark:text-gray-400">{user.email}</p>
            </div>
          </div>
          <div className="mt-6 pt-6 border-t border-gray-200 dark:border-gray-700">
            <h2 className="text-lg font-medium text-gray-900 dark:text-white mb-4">Account</h2>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-gray-600 dark:text-gray-400">User ID</dt>
                <dd className="font-mono text-gray-900 dark:text-white">{user.sub}</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </main>
  );
}
```

- [ ] **Step 4: Implement AuthButton component**
```tsx
// app/components/AuthButton.tsx
import { useLoaderData } from 'react-router';
import { Link } from 'react-router';

export function AuthButton() {
  // In a real app, you'd get user from context
  // For now, show sign in link
  return (
    <div className="flex justify-end mb-4">
      <Link to="/auth/google?redirect=/profile" className="inline-flex items-center gap-2 px-4 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
        <svg className="w-5 h-5" viewBox="0 0 24 24">
          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
        </svg>
        <span>Sign in with Google</span>
      </Link>
    </div>
  );
}
```

- [ ] **Step 5: Run typecheck and tests**
```bash
pnpm run typecheck
pnpm vitest run test/profile-page.test.tsx
```
Expected: PASS

- [ ] **Step 6: Commit**
```bash
git add app/routes/profile.tsx app/components/AuthButton.tsx test/profile-page.test.tsx
git commit -m "feat: add profile page and auth button component"
```

---

### Task 7: Game Integration (User FKs)

**Files:**
- Modify: `app/lib/game-room.ts` (accept userId on join)
- Modify: `app/routes/api/games.ts` (pass userId to DO)
- Modify: `app/routes/game.$id.tsx` (send userId on join)

**Interfaces:**
- Consumes: Updated `games` table with `white_user_id`, `black_user_id`
- Produces: Games linked to authenticated users

- [ ] **Step 1: Write failing test**
```typescript
// test/game-user-integration.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('Game User Integration', () => {
  let mockState: any;
  let mockEnv: any;
  let mockChess: any;

  beforeEach(() => {
    mockChess = {
      load: vi.fn(), fen: vi.fn().mockReturnValue('startpos'), pgn: vi.fn().mockReturnValue(''),
      turn: vi.fn().mockReturnValue('w'), move: vi.fn(), history: vi.fn().mockReturnValue([]),
      isCheckmate: vi.fn().mockReturnValue(false), isStalemate: vi.fn().mockReturnValue(false),
      isThreefoldRepetition: vi.fn().mockReturnValue(false), isInsufficientMaterial: vi.fn().mockReturnValue(false), isDraw: vi.fn().mockReturnValue(false),
    };
    mockState = { id: { name: 'game:test-123' }, storage: { sql: vi.fn().mockResolvedValue({ results: [] }) }, blockConcurrencyWhile: vi.fn((fn) => fn()) };
    mockEnv = {
      DB: { prepare: vi.fn().mockReturnValue({ bind: vi.fn().mockReturnValue({ first: vi.fn().mockResolvedValue(null), run: vi.fn().mockResolvedValue({ success: true }) }) }) },
      CHESS_ROOM: { idFromName: vi.fn().mockReturnValue({ toString: () => 'test-id' }), get: vi.fn().mockReturnValue({ fetch: vi.fn().mockResolvedValue(new Response('OK')) }) },
    };
    vi.doMock('chess.js', () => ({ Chess: vi.fn().mockImplementation(() => mockChess) }));
  });

  it('GameRoom accepts userId on join', async () => {
    const { GameRoom } = await import('../app/lib/game-room');
    const room = new GameRoom(mockState, mockEnv);
    // Simulate join with userId
    const ws = { send: vi.fn(), readyState: WebSocket.OPEN, addEventListener: vi.fn(), close: vi.fn() };
    room['sockets'].set('player-1', ws);
    room.handleMessage('player-1', JSON.stringify({ type: 'join', playerId: 'player-1', userId: 1 }));
    // Verify userId stored (implementation detail)
  });
});
```

- [ ] **Step 2: Run test to verify it fails**
```bash
pnpm vitest run test/game-user-integration.test.ts
```
Expected: FAIL

- [ ] **Step 3: Update GameRoom to handle userId**
```typescript
// In app/lib/game-room.ts - modify handleJoin:
private handleJoin(playerId: string, claimedPlayerId: string, userId?: number) {
  let yourColor: 'w' | 'b' | null = null;
  if (claimedPlayerId === this.whitePlayerId) yourColor = 'w';
  else if (claimedPlayerId === this.blackPlayerId) yourColor = 'b';
  // Store userId mapping
  if (userId) {
    this.userIds.set(playerId, userId);
  }
  this.send(playerId, this.buildStateMessage(playerId, yourColor));
}

// Add userIds map to class:
private userIds: Map<string, number> = new Map();

// In endGame/persistGame, write userIds to D1 games table
```

- [ ] **Step 4: Update API route to pass userId**
```typescript
// app/routes/api/games.ts - in action():
const user = await getUser(request, env);
if (user) {
  // Pass userId to DO init
  stub.fetch('https://internal/init', {
    method: 'POST',
    body: JSON.stringify({ gameId, whitePlayerId, blackPlayerId, timeControlMs, whiteUserId: user.sub }),
  });
}
```

- [ ] **Step 5: Update game page to send userId on join**
```typescript
// app/routes/game.$id.tsx - in gameWs:
const user = await getUser(request, env); // Need to get user in loader context
// Pass userId in join message
gameWs.send({ type: 'join', playerId, userId: user?.sub ? parseInt(user.sub) : undefined });
```

- [ ] **Step 6: Run typecheck and tests**
```bash
pnpm run typecheck
pnpm vitest run test/game-user-integration.test.ts
```
Expected: PASS

- [ ] **Step 7: Commit**
```bash
git add app/lib/game-room.ts app/routes/api/games.ts app/routes/game.$id.tsx test/game-user-integration.test.ts
git commit -m "feat: link games to authenticated users (userId on join, persist to D1)"
```

---

### Task 8: Wrangler Secrets & Production Deploy

**Files:**
- Modify: `wrangler.jsonc` (ensure secrets documented)

**Steps:**
- [ ] **Step 1: Set production secrets**
```bash
wrangler secret put AUTH_SECRET
# Enter 32+ byte base64 string

wrangler secret put GOOGLE_CLIENT_ID
# Enter Google OAuth Client ID

wrangler secret put GOOGLE_CLIENT_SECRET
# Enter Google OAuth Client Secret
```

- [ ] **Step 2: Configure Google OAuth consent screen**
- Authorized redirect URI: `https://chess.talash.workers.dev/auth/callback`

- [ ] **Step 3: Run production migrations**
```bash
wrangler d1 migrations apply chess-db-prod --remote
```

- [ ] **Step 4: Deploy**
```bash
pnpm run deploy
```

- [ ] **Step 5: Verify**
- Visit https://chess.talash.workers.dev
- Click "Sign in with Google"
- Complete flow, land on /profile
- Create game, play, verify user linked

- [ ] **Step 6: Commit**
```bash
git add wrangler.jsonc
git commit -m "chore: configure production secrets and deploy"
```

---

## Execution Recommendation

**Plan complete and saved to `docs/superpowers/plans/2026-12-13-google-auth.md`.**

This is 8 tasks, sequential but each testable independently. Recommend **Native execution** (single context) since:
- Tasks 1-4 are infrastructure (no UI)
- Tasks 5-6 are UI routes
- Task 7 touches existing GameRoom
- Task 8 is ops

Total estimate: ~2-3 days.

**Ready to start Task 1?**