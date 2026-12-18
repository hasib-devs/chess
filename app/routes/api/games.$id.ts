// app/routes/api/games.$id.ts
import type { Route } from "./+types/games.$id";
import { env } from "cloudflare:workers";
import { getSessionFromCookie, verifySession } from "../../lib/auth";

export async function loader({ params }: Route.LoaderArgs) {
  const gameId = params.id;
  const game = await env.DB
    .prepare("SELECT * FROM games WHERE id = ?")
    .bind(gameId)
    .first<{
      id: string;
      white_player_id: string;
      black_player_id: string;
      white_user_id: number | null;
      black_user_id: number | null;
      time_control_ms: number;
      increment_ms: number | null;
      status: string;
      fen: string;
      pgn: string;
    }>();

  if (!game) {
    return new Response("Game not found", { status: 404 });
  }

  return Response.json({
    gameId: game.id,
    whiteUserId: game.white_user_id,
    blackUserId: game.black_user_id,
    timeControlMs: game.time_control_ms,
    incrementMs: game.increment_ms ?? 0,
    status: game.status,
    fen: game.fen,
    pgn: game.pgn,
  });
}

/**
 * DELETE /api/games/:id — the lobby's CANCEL. Removes a still-waiting game so
 * no dead lobbies linger, then tells the GameRoom to close any sockets left
 * in the lobby. Authorized two ways: the verified session owns a seat (the
 * signed-in creator), or the caller holds the game's seat handle (a
 * participant's re-seat credential; spectators never receive one).
 */
export async function action({ request, params }: Route.ActionArgs) {
  if (request.method !== "DELETE") {
    return new Response("Method not allowed", { status: 405 });
  }
  const gameId = params.id;
  const body = (await request.json().catch(() => ({}))) as { playerId?: string };

  const row = await env.DB
    .prepare(
      "SELECT white_player_id, black_player_id, white_user_id, black_user_id, status FROM games WHERE id = ?",
    )
    .bind(gameId)
    .first<{
      white_player_id: string;
      black_player_id: string;
      white_user_id: number | null;
      black_user_id: number | null;
      status: string;
    }>();
  if (!row) return new Response("Game not found", { status: 404 });
  if (row.status !== "waiting") {
    return new Response("A game in play cannot be cancelled", { status: 409 });
  }

  let userId: number | null = null;
  const token = getSessionFromCookie(request.headers.get("Cookie"));
  if (token) {
    try {
      const payload = await verifySession(token, env.AUTH_SECRET);
      const id = Number(payload.sub);
      if (Number.isInteger(id)) userId = id;
    } catch {
      userId = null;
    }
  }
  const ownsSeat =
    (userId != null && (userId === row.white_user_id || userId === row.black_user_id)) ||
    (typeof body.playerId === "string" &&
      (body.playerId === row.white_player_id || body.playerId === row.black_player_id));
  if (!ownsSeat) return new Response("Not your game", { status: 403 });

  await env.DB.prepare("DELETE FROM moves WHERE game_id = ?").bind(gameId).run();
  await env.DB
    .prepare("DELETE FROM games WHERE id = ? AND status = 'waiting'")
    .bind(gameId)
    .run();

  // Best-effort: close sockets still waiting in the lobby over the DO.
  try {
    const doId = env.CHESS_ROOM.idFromName(`game:${gameId}`);
    const stub = env.CHESS_ROOM.get(doId);
    await stub.fetch("https://internal/cancel", { method: "POST" });
  } catch {
    // sockets stay until their clients navigate away — the row is gone either way
  }

  return new Response(null, { status: 204 });
}
