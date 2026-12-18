// app/lib/quickplay.ts
// Pure outcome classification for the /play client. Every non-matched outcome
// must end the search (with a message) instead of hanging the spinner — the
// spec's "waiting but never told" anti-goal. The component wires these
// classifiers to effects (fetch, sessionStorage, navigation).
// queueReply is the shared auth-gated proxy the /api/quickplay routes delegate to.
import { getUserIdFromRequest } from "./auth"
import { matchQueueStub } from "./match-queue"

export interface MatchPayload {
  gameId: string;
  yourPlayerId: string;
}

export type JoinOutcome =
  | { kind: "searching" }
  | ({ kind: "matched" } & MatchPayload)
  | { kind: "stop"; message: string };

export type StatusOutcome =
  | ({ kind: "retry"; waitTimeMs: number })
  | ({ kind: "matched" } & MatchPayload)
  | { kind: "stop"; message: string };

export interface QueuePayload {
  status?: string;
  gameId?: string;
  yourPlayerId?: string;
  waitTimeMs?: number;
}

const SESSION_ENDED = "Your session ended — sign in again to keep playing.";

function matchedPayload(data: QueuePayload): MatchPayload | null {
  return data.status === "matched" && data.gameId && data.yourPlayerId
    ? { gameId: data.gameId, yourPlayerId: data.yourPlayerId }
    : null;
}

export function classifyJoin(status: number, data: QueuePayload | null): JoinOutcome {
  if (status === 401) return { kind: "stop", message: SESSION_ENDED };
  if (status !== 200 || !data?.status) {
    return { kind: "stop", message: "Could not start the search — try again." };
  }
  const matched = matchedPayload(data);
  if (matched) return { kind: "matched", ...matched };
  if (data.status === "queued") return { kind: "searching" };
  return { kind: "stop", message: "Search ended — try again." };
}

export function classifyStatus(status: number, data: QueuePayload | null): StatusOutcome {
  if (status === 401) return { kind: "stop", message: SESSION_ENDED };
  if (status !== 200 || !data?.status) {
    return { kind: "stop", message: "Lost contact with the server — try again." };
  }
  const matched = matchedPayload(data);
  if (matched) return { kind: "matched", ...matched };
  if (data.status === "waiting") return { kind: "retry", waitTimeMs: data.waitTimeMs ?? 0 };
  return { kind: "stop", message: "Search ended — nobody paired with you. Try again." };
}

/**
 * Auth-gated proxy to the MatchQueue DO, shared by /api/quickplay/{join,status,cancel}.
 * 401 for guests, the DO's own status for errors, otherwise its JSON payload.
 * `env` is passed in by the routes: lib modules must not import `cloudflare:workers`
 * (the vite plugin only resolves it on the route/server graph).
 */
export async function queueReply(env: Env, request: Request, path: string, payload?: Record<string, unknown>): Promise<Response> {
  const userId = await getUserIdFromRequest(request, env.AUTH_SECRET)
  if (userId === null) return Response.json({ error: "unauthorized" }, { status: 401 })

  const res = await matchQueueStub(env).fetch(`https://internal${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload === undefined ? { userId } : { userId, ...payload }),
  })
  if (!res.ok) return new Response(null, { status: res.status })
  return Response.json(await res.json())
}