/**
 * Cross-instance fan-out with Postgres LISTEN/NOTIFY.
 *
 * Writes call `notify(client, ...)` INSIDE their transaction. Postgres delivers the notification
 * only if the transaction commits, and to every listening API instance, so clients connected to
 * any replica see the change and nobody sees a change that was rolled back.
 */
import pg from "pg";
import type { Client } from "./db.js";

export const CHANNEL = "board_events";
const MAX_PAYLOAD = 7500; // NOTIFY payloads are limited to 8000 bytes

export interface BoardEvent {
  boardId: number;
  type: string;
  data: Record<string, unknown>;
  actorId: number;
  origin?: string;   // client id of the tab that made the change (so it can ignore its own echo)
}

export async function notify(c: Client, ev: BoardEvent) {
  let payload = JSON.stringify(ev);
  if (payload.length > MAX_PAYLOAD) {
    // too big to inline: tell clients to refetch that entity instead
    payload = JSON.stringify({ ...ev, data: { id: ev.data.id, refetch: true } });
  }
  await c.query("SELECT pg_notify($1, $2)", [CHANNEL, payload]);
}

/** Dedicated connection that LISTENs and hands events to `onEvent`. Reconnects if dropped. */
export async function listen(url: string, onEvent: (ev: BoardEvent) => void): Promise<() => Promise<void>> {
  let client: pg.Client | null = null;
  let stopped = false;
  const connect = async () => {
    client = new pg.Client({ connectionString: url });
    client.on("notification", (m) => {
      if (m.channel === CHANNEL && m.payload) onEvent(JSON.parse(m.payload));
    });
    client.on("error", () => {
      if (!stopped) setTimeout(() => void connect().catch(() => undefined), 1000);
    });
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
  };
  await connect();
  return async () => {
    stopped = true;
    await client?.end();
  };
}
