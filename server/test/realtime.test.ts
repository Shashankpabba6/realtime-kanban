import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { startServer } from "../src/server.js";
import { auth, DB, reset, signup, socket, waitFor } from "./helpers.js";

// two independent API instances on the same database, like two replicas behind a load balancer
let s1: Awaited<ReturnType<typeof startServer>>;
let s2: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => { s1 = await startServer(0, DB); s2 = await startServer(0, DB); });
afterAll(async () => { await s1.close(); await s2.close(); });
beforeEach(reset);

it("a change made through instance 1 reaches a client connected to instance 2", async () => {
  const base1 = `http://localhost:${s1.port}`;
  const a = await signup(base1, "Asha");
  const b = await signup(base1, "Ben");
  const board = (await request(base1).post("/api/boards").set(auth(a.token)).send({ name: "Launch" })).body.board;
  await request(base1).post(`/api/boards/${board.id}/members`).set(auth(a.token)).send({ email: "ben@x.io" }).expect(201);
  const col = (await request(base1).get(`/api/boards/${board.id}`).set(auth(a.token))).body.columns[0];

  const ben = await socket(s2.port, b.token, board.id, "ben-tab");
  const asha = await socket(s1.port, a.token, board.id, "asha-tab");

  await request(base1).post(`/api/columns/${col.id}/cards`).set(auth(a.token)).set("X-Client-Id", "asha-tab")
    .send({ title: "ship it" }).expect(201);
  await waitFor(() => ben.events().some((e) => e.type === "card.created"));
  const ev = ben.events().find((e) => e.type === "card.created");
  expect(ev.data.title).toBe("ship it");
  expect(ev.origin).toBe("asha-tab");          // so Asha's own tab can skip its echo

  // presence: Ben's instance only knows its local sockets
  await waitFor(() => ben.msgs.some((m) => m.type === "presence"));
  ben.ws.close(); asha.ws.close();
});

it("rolled-back writes are never broadcast", async () => {
  const base1 = `http://localhost:${s1.port}`;
  const a = await signup(base1, "Asha");
  const board = (await request(base1).post("/api/boards").set(auth(a.token)).send({ name: "B" })).body.board;
  const col = (await request(base1).get(`/api/boards/${board.id}`).set(auth(a.token))).body.columns[0];
  await request(base1).patch(`/api/columns/${col.id}`).set(auth(a.token)).send({ wipLimit: 1 }).expect(200);
  const watcher = await socket(s2.port, a.token, board.id);
  await request(base1).post(`/api/columns/${col.id}/cards`).set(auth(a.token)).send({ title: "fits" }).expect(201);
  await request(base1).post(`/api/columns/${col.id}/cards`).set(auth(a.token)).send({ title: "over the limit" }).expect(409);
  await waitFor(() => watcher.events().some((e) => e.type === "card.created"));
  await new Promise((r) => setTimeout(r, 300));
  expect(watcher.events().filter((e) => e.type === "card.created").map((e) => e.data.title)).toEqual(["fits"]);
  watcher.ws.close();
});

it("rejects sockets without a valid token and joins to foreign boards", async () => {
  const base1 = `http://localhost:${s1.port}`;
  const a = await signup(base1, "Asha");
  const z = await signup(base1, "Zed");
  const board = (await request(base1).post("/api/boards").set(auth(a.token)).send({ name: "Private" })).body.board;
  const { default: WebSocket } = await import("ws");
  const bad = new WebSocket(`ws://localhost:${s1.port}/ws?token=garbage`);
  const code = await new Promise((res) => bad.on("close", (c) => res(c)));
  expect(code).toBe(4401);
  const ws = new WebSocket(`ws://localhost:${s1.port}/ws?token=${z.token}`);
  const msgs: any[] = [];
  ws.on("message", (m) => msgs.push(JSON.parse(m.toString())));
  await new Promise((r) => ws.once("open", r));
  ws.send(JSON.stringify({ type: "join", boardId: board.id }));
  await waitFor(() => msgs.length > 0);
  expect(msgs[0].type).toBe("error");
  ws.close();
});
