// app/hooks/useGameWebSocket.ts
import { useEffect, useRef, useState, useCallback } from 'react';
import type { ServerMessage, ClientMessage, GameState, MoveBroadcast, ClockState, GameOverPayload, DrawMessage } from '../lib/protocol';

export type { DrawMessage };

interface UseGameWebSocketOptions {
  gameId: string;
  playerId: string;
  userId?: number | null;
  // When false, no socket connects (and any open socket closes on cleanup).
  // The challenge lobby uses this to gate the seat claim behind the invitee's
  // JOIN click: merely opening the link must never consume the open seat.
  enabled?: boolean;
  // Changing this reopens the socket (one-shot reconnect). The game page uses
  // it for the lobby handoff race: the board page can arrive unseated because
  // the lobby's socket only just closed, and needs to re-join once.
  attempt?: number;
  onState: (state: GameState) => void;
  onMove: (move: MoveBroadcast) => void;
  onClock: (clock: ClockState) => void;
  onGameOver: (payload: GameOverPayload) => void;
  onError: (code: string, message: string) => void;
  onRematchReady: (gameId: string) => void;
  onDraw?: (msg: DrawMessage) => void;
}

const MAX_RECONNECT_ATTEMPTS = 10;
// Cap on how long close() waits for the server's close acknowledgement.
const CLOSE_TIMEOUT_MS = 600;

export function useGameWebSocket({
  gameId,
  playerId,
  userId,
  enabled = true,
  attempt = 0,
  onState,
  onMove,
  onClock,
  onGameOver,
  onError,
  onRematchReady,
  onDraw,
}: UseGameWebSocketOptions) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | number | null>(null);
  const reconnectAttempts = useRef(0);
  const isMountedRef = useRef(true);
  // Set by close(): stops reconnects so the socket stays down until unmount.
  // The lobby closes its seat before handing off to the game page, so the
  // board's join never races a still-held seat.
  const closedRef = useRef(false);

  // Keep the latest callbacks in a ref so they don't reconnect the socket.
  // Inline arrow functions from the caller would otherwise change identity on
  // every render, tearing down and reopening the connection.
  const callbacksRef = useRef({ onState, onMove, onClock, onGameOver, onError, onRematchReady, onDraw });

  useEffect(() => {
    callbacksRef.current = { onState, onMove, onClock, onGameOver, onError, onRematchReady, onDraw };
  });

  const connect = useCallback(() => {
    if (!isMountedRef.current) return;
    if (closedRef.current) return;
    if (!enabled) return;
    if (reconnectAttempts.current >= MAX_RECONNECT_ATTEMPTS) {
      callbacksRef.current.onError('WS_MAX_RETRIES', 'Could not connect to game');
      return;
    }

    const ws = new WebSocket(`${window.location.protocol.replace('http', 'ws')}//${window.location.host}/api/game/${gameId}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      reconnectAttempts.current = 0;
      const join: ClientMessage = { type: 'join', playerId };
      if (userId) join.userId = userId;
      ws.send(JSON.stringify(join));
    };

    ws.onmessage = (event) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(event.data);
      } catch (e) {
        console.error('WS message parse error', e);
        return;
      }
      const callbacks = callbacksRef.current;
      switch (msg.type) {
        case 'state': callbacks.onState(msg.payload); break;
        case 'move': callbacks.onMove(msg.payload); break;
        case 'clock': callbacks.onClock(msg.payload); break;
        case 'game_over': callbacks.onGameOver(msg.payload); break;
        case 'error': callbacks.onError(msg.code, msg.message); break;
        case 'rematch_ready': callbacks.onRematchReady(msg.gameId); break;
        case 'draw_offer':
        case 'draw_accept':
        case 'draw_decline':
        case 'draw_cancel':
          callbacks.onDraw?.(msg);
          break;
      }
    };

    ws.onclose = () => {
      wsRef.current = null;
      if (!isMountedRef.current) return;
      if (closedRef.current) return;
      if (reconnectAttempts.current >= MAX_RECONNECT_ATTEMPTS) {
        callbacksRef.current.onError('WS_CLOSED', 'Connection closed');
        return;
      }
      const delay = Math.min(1000 * 2 ** reconnectAttempts.current, 30000);
      reconnectAttempts.current++;
      reconnectTimeoutRef.current = setTimeout(connect, delay);
    };

    ws.onerror = () => {
      ws.close(1000, 'error');
    };
  }, [gameId, playerId, userId, enabled, attempt]);

  useEffect(() => {
    isMountedRef.current = true;
    connect();
    return () => {
      isMountedRef.current = false;
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      wsRef.current?.close(1000, 'cleanup');
      wsRef.current = null;
    };
  }, [connect]);

  const send = useCallback((msg: ClientMessage) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  // Drop the socket for good (no reconnect) and resolve once the server has
  // acknowledged the close — the lobby awaits this before handing off, so the
  // board page never joins while this socket still holds the seat. Capped at
  // CLOSE_TIMEOUT_MS so a silent server can never strand the navigation.
  const close = useCallback((): Promise<void> => {
    return new Promise((resolve) => {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      closedRef.current = true;
      const ws = wsRef.current;
      wsRef.current = null;
      if (!ws) {
        resolve();
        return;
      }
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      ws.addEventListener('close', done);
      window.setTimeout(done, CLOSE_TIMEOUT_MS);
      ws.close(1000, 'handoff');
    });
  }, []);

  return { send, close };
}