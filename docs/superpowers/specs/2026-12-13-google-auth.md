# Google OAuth Auth — Design Doc

**Date:** 2026-12-13  
**Status:** Implemented (2026-12-14) — see [progress ledger](../../../.superpowers/sdd/2026-12-13-google-auth/progress.md)  
**Scope:** Single auth provider (Google), no passwords

---

## Intent & Why

Add **Google OAuth** as the sole authentication method. Users sign in with Google → get session cookie → access protected routes (profile, matchmaking, ratings). No email/password, no account linking complexity.

---

## Goals

- **Sign in with Google** button on landing page
- **Session management** via HTTP-only cookie (secure, SameSite=Lax)
- **User profile** page (`/profile`) with avatar, email, display name
- **Protected routes** — redirect to `/` if unauthenticated
- **Logout** endpoint
- **Persist user** in D1: `users` table (google_id, email, name, avatar_url, created_at)
- **Link games to user** — update `games` table with `white_user_id`, `black_user_id` (nullable FK to users)

---

## Non-Goals

- Multiple OAuth providers (GitHub, Apple, etc.)
- Email/password fallback
- Account linking / merging
- 2FA / MFA
- Admin dashboard

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                      Cloudflare Workers                          │
├─────────────────────────────────────────────────────────────────┤
│  React Router (SSR)                                              │
│  ├── GET  /auth/google     → Redirect to Google OAuth           │
│  ├── GET  /auth/callback   → Exchange code, create session      │
│  ├── POST /auth/logout     → Clear session cookie               │
│  ├── GET  /profile         → Protected, shows user info         │
│  └── GET  /game/:id        → Protected (optional for MVP)       │
│                                                                  │
│  Durable Object: GameRoom                                        │
│  ├── Stores userId (not just playerId) for authenticated users  │
│  └── On game end, writes userId to D1 games table               │
│                                                                  │
│  D1 Database                                                     │
│  ├── users: id, google_id, email, name, avatar_url, created_at  │
│  └── games: add white_user_id, black_user_id (FK → users.id)    │
└─────────────────────────────────────────────────────────────────┘
```

### OAuth Flow

1. User clicks "Sign in with Google" → `GET /auth/google`
2. Redirect to Google: `https://accounts.google.com/o/oauth2/v2/auth?client_id=...&redirect_uri=...&scope=openid%20email%20profile&response_type=code&state=...`
3. Google redirects to `/auth/callback?code=...&state=...`
4. Worker exchanges `code` for tokens via `https://oauth2.googleapis.com/token`
5. Fetch user info from `https://www.googleapis.com/oauth2/v2/userinfo`
6. Upsert user in D1 (by `google_id`)
7. Create session: `Set-Cookie: session=<jwt>; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`
8. Redirect to `/profile` or intended destination

### Session Format

JWT (HS256) stored in cookie:
```json
{
  "sub": "<user_id>",
  "email": "<user_email>",
  "name": "<display_name>",
  "avatar": "<avatar_url>",
  "iat": 1234567890,
  "exp": 1234567890 + 30*24*3600
}
```

Secret: `AUTH_SECRET` (Wrangler secret, 32+ bytes)

---

## Data Model

### users table
```sql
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

### games table (migration)
```sql
-- Add nullable FK columns
ALTER TABLE games ADD COLUMN white_user_id INTEGER REFERENCES users(id);
ALTER TABLE games ADD COLUMN black_user_id INTEGER REFERENCES users(id);
```

---

## Constraints & Decisions

| Area | Decision | Rationale |
|------|----------|-----------|
| **Provider** | Google only | Simplicity, wide adoption |
| **Session** | JWT in HttpOnly cookie | Stateless, works with Workers, no KV/Redis needed |
| **Secret** | `AUTH_SECRET` Wrangler secret | Rotatable, not in code |
| **Cookie** | `Secure; SameSite=Lax; HttpOnly` | CSRF protection, XSS mitigation |
| **Expiry** | 30 days | Standard for "remember me" |
| **State param** | Random, stored in cookie | CSRF protection on OAuth flow |
| **Protected routes** | Middleware in `root.tsx` loader | Centralized, SSR-friendly |

---

## Open Questions

1. **Guest play vs Auth play:** Allow unauthenticated "Play vs Friend" (current flow) + authenticated "Quick Play"? → *Recommend: Keep guest play, add Quick Play for authenticated*
2. **Avatar storage:** Use Google's `picture` URL directly or cache in R2? → *Recommend: Direct URL (Google CDN, no cost)*
3. **Username/handle:** Use Google name or allow custom? → *Recommend: Google name for MVP, add handle later*
4. **Account deletion:** GDPR/privacy? → *Recommend: POST /auth/delete endpoint, cascade delete games*

---

## Sprint Breakdown

### Sprint 1: OAuth Core (~3-4 days)
- [ ] Add `AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` to Wrangler secrets
- [ ] Create `users` table migration
- [ ] Implement `GET /auth/google` (redirect to Google)
- [ ] Implement `GET /auth/callback` (exchange code, create session cookie)
- [ ] Implement `POST /auth/logout` (clear cookie)
- [ ] Add JWT helper (sign/verify with `AUTH_SECRET`)
- [ ] Add session middleware (parse cookie, attach user to request)

### Sprint 2: Protected Routes & Profile (~2-3 days)
- [ ] Add `requireAuth` wrapper for loaders
- [ ] Protect `/profile` route
- [ ] Create `/profile` page (avatar, name, email, logout button)
- [ ] Update landing page: show "Sign in with Google" if unauthenticated
- [ ] Redirect authenticated users from `/` to `/profile` or `/play`

### Sprint 3: Game Integration (~2-3 days)
- [ ] Add `white_user_id`, `black_user_id` to `games` table (migration)
- [ ] Update `GameRoom` to accept `userId` on join (in addition to `playerId`)
- [ ] On game end, write `userId` to D1 games table
- [ ] Update `/game/:id` to show user names/avatars if authenticated
- [ ] Add "Quick Play" button (authenticated only) — stub for matchmaking

---

## Approval

Review and approve to proceed to implementation planning.