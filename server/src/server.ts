import http from "node:http";
import { createApp } from "./app.js";
import { makePool, migrate } from "./db.js";
import { listen } from "./events.js";
import { Hub } from "./hub.js";

/** Builds a full instance (HTTP + WebSocket + LISTEN). Tests start two of these to prove fan-out. */
export async function startServer(port: number, dbUrl = process.env.DATABASE_URL!) {
  const pool = makePool(dbUrl);
  await migrate(pool);
  const server = http.createServer(createApp(pool));
  const hub = new Hub(server, pool);
  const stopListening = await listen(dbUrl, (ev) => hub.deliver(ev));
  await new Promise<void>((resolve) => server.listen(port, resolve));
  const actualPort = (server.address() as { port: number }).port;
  return {
    port: actualPort,
    pool,
    async close() {
      hub.close();
      await stopListening();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
    },
  };
}
