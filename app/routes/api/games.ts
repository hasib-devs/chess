import type { Route } from "./+types/games";
import { env } from "cloudflare:workers";
import { getSessionFromCookie, verifySession } from "../../lib/auth";
import { createGame } from "../../lib/game-create";
import { parseCustomTimeControl, parseTimeControl } from "../../lib/time-controls";

export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    timeControl?: string;
    baseMinutes?: number;
    incrementSeconds?: number;
    side?: string;
  };

  // Preset key, or "custom" with baseMinutes + optional incrementSeconds.
  const parsed =
    body.timeControl === "custom"
      ? parseCustomTimeControl(Number(body.baseMinutes), Number(body.incrementSeconds ?? 0))
      : parseTimeControl(String(body.timeControl ?? ""));
  if (!parsed) {
    return Response.json({ error: "Invalid time control" }, { status: 400 });
  }

  const side = body.side ?? "white";
  if (side !== "white" && side !== "black" && side !== "random") {
    return Response.json({ error: "Invalid side" }, { status: 400 });
  }

  // Authenticated creator lands on the chosen seat; guests get NULL everywhere.
  let creatorUserId: number | null = null;
  const token = getSessionFromCookie(request.headers.get("Cookie"));
  if (token) {
    try {
      const payload = await verifySession(token, env.AUTH_SECRET);
      const id = Number(payload.sub);
      if (Number.isInteger(id)) creatorUserId = id;
    } catch {
      creatorUserId = null; // expired/invalid token -> guest game
    }
  }

  // Side choice is a signed-in creator privilege; guests stay on White.
  // Random resolves once at creation so the link carries a stable seat.
  const creatorColor: "w" | "b" =
    creatorUserId != null
      ? side === "black" ? "b" : side === "random" ? (Math.random() < 0.5 ? "w" : "b") : "w"
      : "w";

  return Response.json(
    await createGame(env, {
      timeControlMs: parsed.baseMs,
      incrementMs: parsed.incrementMs,
      creatorUserId,
      creatorColor,
    }),
  );
}