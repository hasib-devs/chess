// POST /api/quickplay/join — join the Quick Play queue (authenticated only).
import { env } from "cloudflare:workers";
import type { Route } from "./+types/join";
import { queueReply } from "../../../lib/quickplay";
import { getUserIdFromRequest } from "../../../lib/auth";
import { isQuickPlayEligible, parseTimeControl } from "../../../lib/time-controls";

export async function action({ request }: Route.ActionArgs) {
  // Auth first: an unauthenticated join is a 401 whatever the body says.
  const userId = await getUserIdFromRequest(request, env.AUTH_SECRET);
  if (userId === null) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as { timeControl?: string };
  const key = String(body.timeControl ?? "");
  if (!isQuickPlayEligible(key)) {
    return Response.json({ error: "Invalid time control" }, { status: 400 });
  }
  const { baseMs, incrementMs } = parseTimeControl(key)!;
  return queueReply(env, request, "/join", { timeControlMs: baseMs, incrementMs });
}