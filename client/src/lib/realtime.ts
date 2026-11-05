import { useEffect, useRef, useState } from "react";
import { clientId, token } from "./api";

export type Status = "connecting" | "live" | "reconnecting";
export interface ServerEvent { type: string; data: any; actorId: number; origin?: string }

/** Board subscription with exponential backoff + jitter. After any reconnect the caller gets
 *  `onResync()` so it can refetch: events sent while we were offline are gone. */
export function useBoardSocket(boardId: number, onEvent: (e: ServerEvent) => void, onResync: () => void) {
  const [status, setStatus] = useState<Status>("connecting");
  const [present, setPresent] = useState<{ id: number; name: string }[]>([]);
  const handlers = useRef({ onEvent, onResync });
  handlers.current = { onEvent, onResync };

  useEffect(() => {
    let ws: WebSocket | null = null;
    let attempt = 0;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/ws?token=${token.get()}&clientId=${clientId}`);
      ws.onopen = () => ws!.send(JSON.stringify({ type: "join", boardId }));
      ws.onmessage = (m) => {
        const msg = JSON.parse(m.data);
        if (msg.type === "joined") {
          if (attempt > 0) handlers.current.onResync();
          attempt = 0;
          setStatus("live");
        } else if (msg.type === "presence") setPresent(msg.users);
        else if (msg.type === "event" && msg.event.origin !== clientId) handlers.current.onEvent(msg.event);
      };
      ws.onclose = (e) => {
        if (closed || e.code === 4401) return;
        setStatus("reconnecting");
        attempt += 1;
        const delay = Math.min(15000, 500 * 2 ** attempt) * (0.5 + Math.random() / 2);
        timer = setTimeout(connect, delay);
      };
    };
    connect();
    return () => { closed = true; clearTimeout(timer); ws?.close(); };
  }, [boardId]);

  return { status, present };
}
