// GET /api/quickplay/status — queue/match state for the signed-in user.
import { env } from "cloudflare:workers";
import type { Route } from "./+types/status";
import { queueReply } from "../../../lib/quickplay";

export async function loader({ request }: Route.LoaderArgs) {
  return queueReply(env, request, "/status");
}