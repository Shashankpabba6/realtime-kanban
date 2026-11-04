import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startServer } from "../src/server.js";
import { auth, DB, reset, signup } from "./helpers.js";

let srv: Awaited<ReturnType<typeof startServer>>;
let base: string;

beforeAll(async () => { srv = await startServer(0, DB); base = `http://localhost:${srv.port}`; });
afterAll(async () => { await srv.close(); });
beforeEach(reset);

async function board(token: string) {
  const b = (await request(base).post("/api/boards").set(auth(token)).send({ name: "Sprint 12" })).body.board;
  const full = (await request(base).get(`/api/boards/${b.id}`).set(auth(token))).body;
  return { id: b.id as number, cols: full.columns as { id: number; name: string }[] };
}

async function addCard(token: string, colId: number, title: string) {
  return (await request(base).post(`/api/columns/${colId}/cards`).set(auth(token)).send({ title })).body.card;
}

async function order(token: string, boardId: number, colId: number) {
  const full = (await request(base).get(`/api/boards/${boardId}`).set(auth(token))).body;
  return full.cards.filter((c: any) => c.column_id === colId).map((c: any) => c.title);
}

describe("boards and cards", () => {
  it("creates a board with default columns, in order", async () => {
    const a = await signup(base, "Asha");
    const b = await board(a.token);
    expect(b.cols.map((c) => c.name)).toEqual(["To do", "In progress", "Done"]);
  });

  it("moves cards with fractional keys and keeps order", async () => {
    const a = await signup(base, "Asha");
    const b = await board(a.token);
    const [todo, doing] = b.cols;
    const c1 = await addCard(a.token, todo!.id, "one");
    const c2 = await addCard(a.token, todo!.id, "two");
    const c3 = await addCard(a.token, todo!.id, "three");
    expect(await order(a.token, b.id, todo!.id)).toEqual(["one", "two", "three"]);
    // drag "three" between one and two
    await request(base).post(`/api/cards/${c3.id}/move`).set(auth(a.token))
      .send({ columnId: todo!.id, afterCardId: c1.id, beforeCardId: c2.id }).expect(200);
    expect(await order(a.token, b.id, todo!.id)).toEqual(["one", "three", "two"]);
    // drag "one" to the top of another column, then "two" above it
    await request(base).post(`/api/cards/${c1.id}/move`).set(auth(a.token)).send({ columnId: doing!.id, afterCardId: null, beforeCardId: null }).expect(200);
    await request(base).post(`/api/cards/${c2.id}/move`).set(auth(a.token)).send({ columnId: doing!.id, afterCardId: null, beforeCardId: c1.id }).expect(200);
    expect(await order(a.token, b.id, doing!.id)).toEqual(["two", "one"]);
    expect(await order(a.token, b.id, todo!.id)).toEqual(["three"]);
  });

  it("rejects a move based on a stale view of the column", async () => {
    const a = await signup(base, "Asha");
    const b = await board(a.token);
    const todo = b.cols[0]!.id;
    const c1 = await addCard(a.token, todo, "one");
    const c2 = await addCard(a.token, todo, "two");
    const c3 = await addCard(a.token, todo, "three");
    // client thinks c1 and c3 are neighbours, but c2 sits between them
    const r = await request(base).post(`/api/cards/${c2.id}/move`).set(auth(a.token)).send({ columnId: todo, afterCardId: c1.id, beforeCardId: c3.id });
    expect(r.status).toBe(200); // c2 itself is excluded, so this is fine
    const c4 = await addCard(a.token, todo, "four");
    const stale = await request(base).post(`/api/cards/${c4.id}/move`).set(auth(a.token)).send({ columnId: todo, afterCardId: null, beforeCardId: c3.id });
    expect(stale.status).toBe(409);
    expect(stale.body.stale).toBe(true);
  });

  it("optimistic concurrency: the second editor with an old version gets 409 + the current card", async () => {
    const a = await signup(base, "Asha");
    const b = await board(a.token);
    const card = await addCard(a.token, b.cols[0]!.id, "write spec");
    const first = await request(base).patch(`/api/cards/${card.id}`).set(auth(a.token)).send({ version: 1, title: "write the spec" });
    expect(first.status).toBe(200);
    expect(first.body.card.version).toBe(2);
    const second = await request(base).patch(`/api/cards/${card.id}`).set(auth(a.token)).send({ version: 1, description: "mine" });
    expect(second.status).toBe(409);
    expect(second.body.current.title).toBe("write the spec");
  });

  it("enforces WIP limits", async () => {
    const a = await signup(base, "Asha");
    const b = await board(a.token);
    const [todo, doing] = b.cols;
    await request(base).patch(`/api/columns/${doing!.id}`).set(auth(a.token)).send({ wipLimit: 1 }).expect(200);
    const x = await addCard(a.token, todo!.id, "x");
    const y = await addCard(a.token, todo!.id, "y");
    await request(base).post(`/api/cards/${x.id}/move`).set(auth(a.token)).send({ columnId: doing!.id, afterCardId: null, beforeCardId: null }).expect(200);
    const r = await request(base).post(`/api/cards/${y.id}/move`).set(auth(a.token)).send({ columnId: doing!.id, afterCardId: x.id, beforeCardId: null });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/WIP limit/);
  });

  it("access control: non-members get 404, viewers can't edit", async () => {
    const a = await signup(base, "Asha");
    const v = await signup(base, "Vik");
    const b = await board(a.token);
    expect((await request(base).get(`/api/boards/${b.id}`).set(auth(v.token))).status).toBe(404);
    await request(base).post(`/api/boards/${b.id}/members`).set(auth(a.token)).send({ email: "vik@x.io", role: "viewer" }).expect(201);
    expect((await request(base).get(`/api/boards/${b.id}`).set(auth(v.token))).status).toBe(200);
    expect((await request(base).post(`/api/columns/${b.cols[0]!.id}/cards`).set(auth(v.token)).send({ title: "nope" })).status).toBe(403);
    expect((await request(base).get("/api/boards")).status).toBe(401);
  });
});
