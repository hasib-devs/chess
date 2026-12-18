// app/routes/auth/google.tsx
// GET /auth/google — start the Google OAuth flow (CSRF state + redirect target in cookies).
import { redirect } from "react-router";
import { env } from "cloudflare:workers";
import type { Route } from "./+types/google";
import { getSessionFromCookie, verifySession } from "../../lib/auth";
import {
  generateState,
  getAuthUrl,
  setRedirectCookie,
  setStateCookie,
} from "../../lib/google-oauth";

function safeTarget(raw: string | null): string {
  if (raw && raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return "/profile";
}

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const target = safeTarget(url.searchParams.get("redirect"));

  // Already signed in? Go straight to the target.
  const token = getSessionFromCookie(request.headers.get("Cookie"));
  if (token) {
    try {
      await verifySession(token, env.AUTH_SECRET);
      return redirect(target);
    } catch {
      // invalid/expired token — fall through to a fresh OAuth flow
    }
  }

  const state = generateState();
  const headers = new Headers();
  setStateCookie(headers, state);
  setRedirectCookie(headers, target);
  headers.set("Location", getAuthUrl(state, env, url.origin));
  return new Response(null, { status: 302, headers });
}
