// POST /api/quickplay/cancel — leave the Quick Play queue (authenticated only).
import { env } from "cloudflare:workers";
import type { Route } from "./+types/cancel";
import { queueReply } from "../../../lib/quickplay";

export async function action({ request }: Route.ActionArgs) {
  return queueReply(env, request, "/cancel");
}