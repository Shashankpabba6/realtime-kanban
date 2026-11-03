/** WebSocket rooms (one per board) + presence, local to this instance. */
import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { decode, type AuthUser } from "./auth.js";
import type { Pool } from "./db.js";
import type { BoardEvent } from "./events.js";

interface Conn { ws: WebSocket; user: AuthUser; boardId: number | null; clientId: string; alive: boolean }

export class Hub {
  private conns = new Set<Conn>();
  private wss: WebSocketServer;
  private heartbeat: NodeJS.Timeout;

  constructor(server: Server, private pool: Pool) {
    this.wss = new WebSocketServer({ server, path: "/ws" });
    this.wss.on("connection", (ws, req) => this.onConnection(ws, req));
    // drop dead connections (laptop lid closed, flaky mobile network)
    this.heartbeat = setInterval(() => {
      for (const c of this.conns) {
        if (!c.alive) { c.ws.terminate(); continue; }
        c.alive = false;
        c.ws.ping();
      }
    }, 30000);
  }

  private onConnection(ws: WebSocket, req: IncomingMessage) {
    const url = new URL(req.url ?? "", "http://x");
    let user: AuthUser;
    try {
      user = decode(url.searchParams.get("token") ?? "");
    } catch {
      ws.close(4401, "unauthorized");
      return;
    }
    const conn: Conn = { ws, user, boardId: null, clientId: url.searchParams.get("clientId") ?? "", alive: true };
    this.conns.add(conn);
    ws.on("pong", () => { conn.alive = true; });
    ws.on("message", (raw) => void this.onMessage(conn, raw.toString()).catch(() => ws.close(1011)));
    ws.on("close", () => {
      this.conns.delete(conn);
      if (conn.boardId) this.broadcastPresence(conn.boardId);
    });
  }

  private async onMessage(conn: Conn, raw: string) {
    let msg: { type?: string; boardId?: number };
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === "join" && typeof msg.boardId === "number") {
      const ok = await this.pool.query("SELECT 1 FROM board_members WHERE board_id = $1 AND user_id = $2", [msg.boardId, conn.user.id]);
      if (!ok.rowCount) {
        conn.ws.send(JSON.stringify({ type: "error", error: "not a member of this board" }));
        return;
      }
      const prev = conn.boardId;
      conn.boardId = msg.boardId;
      conn.ws.send(JSON.stringify({ type: "joined", boardId: msg.boardId }));
      if (prev && prev !== msg.boardId) this.broadcastPresence(prev);
      this.broadcastPresence(msg.boardId);
    }
  }

  /** Called for every NOTIFY (from any instance). */
  deliver(ev: BoardEvent) {
    const msg = JSON.stringify({ type: "event", event: ev });
    for (const c of this.conns) {
      if (c.boardId === ev.boardId && c.ws.readyState === c.ws.OPEN) c.ws.send(msg);
    }
  }

  private broadcastPresence(boardId: number) {
    const users = new Map<number, string>();
    for (const c of this.conns) if (c.boardId === boardId) users.set(c.user.id, c.user.name);
    const msg = JSON.stringify({ type: "presence", boardId, users: [...users].map(([id, name]) => ({ id, name })) });
    for (const c of this.conns) if (c.boardId === boardId) c.ws.send(msg);
  }

  close() {
    clearInterval(this.heartbeat);
    for (const c of this.conns) c.ws.terminate();
    this.wss.close();
  }
}
