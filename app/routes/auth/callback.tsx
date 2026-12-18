// app/routes/auth/callback.tsx
// GET /auth/callback — verify state, exchange code, upsert user in D1, set session cookie.
import { env } from "cloudflare:workers";
import type { Route } from "./+types/callback";
import { setSessionCookie } from "../../lib/auth";
import {
  clearRedirectCookie,
  clearStateCookie,
  exchangeCodeForTokens,
  getRedirectFromCookie,
  getStateFromCookie,
  getUserInfo,
} from "../../lib/google-oauth";

function safeTarget(raw: string | null): string {
  if (raw && raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return "/profile";
}

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieHeader = request.headers.get("Cookie");
  const storedState = getStateFromCookie(cookieHeader);

  if (!code) {
    return new Response("Missing authorization code", { status: 400 });
  }
  if (!state || !storedState || state !== storedState) {
    return new Response("Invalid OAuth state", { status: 400 });
  }

  let accessToken: string;
  let googleUser: Awaited<ReturnType<typeof getUserInfo>>;
  try {
    const tokens = await exchangeCodeForTokens(code, env, url.origin);
    accessToken = tokens.access_token;
    googleUser = await getUserInfo(accessToken);
  } catch (error) {
    console.error("OAuth callback error:", error);
    return new Response("Authentication failed", { status: 500 });
  }

  // Upsert user by google_id (race-safe on UNIQUE constraint)
  const existing = await env.DB
    .prepare("SELECT id FROM users WHERE google_id = ?")
    .bind(googleUser.sub)
    .first<{ id: number }>();
  let userId: number;
  if (existing) {
    await env.DB
      .prepare("UPDATE users SET email = ?, name = ?, avatar_url = ? WHERE google_id = ?")
      .bind(googleUser.email, googleUser.name, googleUser.picture ?? null, googleUser.sub)
      .run();
    userId = existing.id;
  } else {
    const result = await env.DB
      .prepare(
        "INSERT INTO users (google_id, email, name, avatar_url, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(googleUser.sub, googleUser.email, googleUser.name, googleUser.picture ?? null, Date.now())
      .run();
    userId = Number(result.meta.last_row_id);
  }

  const headers = new Headers();
  clearStateCookie(headers);
  clearRedirectCookie(headers);
  await setSessionCookie(
    headers,
    {
      sub: String(userId),
      email: googleUser.email,
      name: googleUser.name,
      avatar: googleUser.picture ?? "",
    },
    env.AUTH_SECRET,
  );
  headers.set("Location", safeTarget(getRedirectFromCookie(cookieHeader)));
  return new Response(null, { status: 302, headers });
}
