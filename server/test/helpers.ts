import pg from "pg";
import request from "supertest";
import WebSocket from "ws";

export const DB = process.env.TEST_DATABASE_URL ?? "postgresql://kanban:kanban@localhost:5432/kanban_test";

export async function reset() {
  const c = new pg.Client({ connectionString: DB });
  await c.connect();
  await c.query("DO $$ BEGIN IF to_regclass('users') IS NOT NULL THEN TRUNCATE users, boards RESTART IDENTITY CASCADE; END IF; END $$");
  await c.end();
}

export async function signup(base: string, name: string) {
  const r = await request(base).post("/api/auth/register").send({ name, email: `${name.toLowerCase()}@x.io`, password: "password123" });
  return { token: r.body.token as string, id: r.body.user.id as number };
}

export const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

/** Open a socket, join a board and collect every message it receives. */
export async function socket(port: number, token: string, boardId: number, clientId = "test") {
  const ws = new WebSocket(`ws://localhost:${port}/ws?token=${token}&clientId=${clientId}`);
  const msgs: any[] = [];
  ws.on("message", (m) => msgs.push(JSON.parse(m.toString())));
  await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
  ws.send(JSON.stringify({ type: "join", boardId }));
  await waitFor(() => msgs.some((m) => m.type === "joined"));
  return { ws, msgs, events: () => msgs.filter((m) => m.type === "event").map((m) => m.event) };
}

export async function waitFor(cond: () => boolean, ms = 3000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
}
