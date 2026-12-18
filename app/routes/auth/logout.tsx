// app/routes/auth/logout.tsx
// POST /auth/logout — clear the session cookie and redirect home.
import { redirect } from "react-router";
import type { Route } from "./+types/logout";
import { clearSessionCookie } from "../../lib/auth";

export async function action(_args: Route.ActionArgs) {
  const headers = new Headers();
  clearSessionCookie(headers);
  return redirect("/", { status: 302, headers });
}

export async function loader() {
  return redirect("/");
}
