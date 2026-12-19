import { useEffect, useRef, useState } from 'react';
import type { WsEventMessage } from '@saathi/shared';

export interface RealtimeState {
  connected: boolean;
  usingPollingFallback: boolean;
  lastEvent: WsEventMessage | null;
}

/**
 * WebSocket hook with automatic reconnect (exponential backoff) and graceful
 * polling fallback when the socket URL is not configured or drops on weak networks.
 */
export function useRealtimeSocket(
  wsUrl: string | undefined,
  onEvent?: (msg: WsEventMessage) => void,
): RealtimeState {
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<WsEventMessage | null>(null);
  const attemptRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!wsUrl) {
      setConnected(false);
      return;
    }

    let cancelled = false;
    let socket: WebSocket | null = null;

    const connect = () => {
      if (cancelled) return;
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      socket.onopen = () => {
        attemptRef.current = 0;
        setConnected(true);
      };

      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as WsEventMessage;
          setLastEvent(parsed);
          onEvent?.(parsed);
        } catch {
          // ignore malformed frames
        }
      };

      socket.onclose = () => {
        setConnected(false);
        scheduleReconnect();
      };

      socket.onerror = () => {
        socket?.close();
      };
    };

    const scheduleReconnect = () => {
      if (cancelled) return;
      const delayMs = Math.min(30_000, 1000 * 2 ** attemptRef.current);
      attemptRef.current += 1;
      timerRef.current = window.setTimeout(connect, delayMs);
    };

    connect();

    return () => {
      cancelled = true;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      socket?.close();
    };
  }, [wsUrl, onEvent]);

  return {
    connected,
    usingPollingFallback: !connected,
    lastEvent,
  };
}
