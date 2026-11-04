import { Router } from "express";
import { z } from "zod";
import { canEdit, cardBoard, columnBoard, idParam } from "../access.js";
import { tx, type Client, type Pool } from "../db.js";
import { h, HttpError } from "../errors.js";
import { notify } from "../events.js";
import { keyBetween } from "../fractional.js";

const CARD_COLS = "id, column_id, title, description, position, assignee_id, labels, due_date, version, updated_at";

const cardIn = z.object({ title: z.string().trim().min(1).max(200), description: z.string().max(5000).default("") });
const cardPatch = z.object({
  version: z.number().int().positive(),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(5000).optional(),
  assigneeId: z.number().int().positive().nullable().optional(),
  labels: z.array(z.string().trim().min(1).max(24)).max(8).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});
const moveIn = z.object({
  columnId: z.number().int().positive(),
  // the cards the moved card should end up between (null = top / bottom of the column)
  afterCardId: z.number().int().positive().nullable(),
  beforeCardId: z.number().int().positive().nullable(),
});

async function log(c: Client, boardId: number, actorId: number, kind: string, payload: object) {
  await c.query("INSERT INTO activity (board_id, actor_id, kind, payload) VALUES ($1,$2,$3,$4)", [boardId, actorId, kind, JSON.stringify(payload)]);
}

export function cardRoutes(pool: Pool) {
  const r = Router();
  const origin = (req: { header(n: string): string | undefined }) => req.header("x-client-id") ?? undefined;

  r.post("/columns/:id/cards", h(async (req, res) => {
    const columnId = idParam(req.params.id);
    const boardId = await columnBoard(pool, columnId);
    await canEdit(pool, boardId, req.user!.id);
    const b = cardIn.parse(req.body);
    const card = await tx(pool, async (c) => {
      // lock the column so two people adding at the bottom at once don't compute the same key
      const col = (await c.query("SELECT wip_limit FROM columns WHERE id = $1 FOR UPDATE", [columnId])).rows[0];
      const n = (await c.query("SELECT count(*)::int AS n, max(position) AS last FROM cards WHERE column_id = $1", [columnId])).rows[0];
      if (col.wip_limit && n.n >= col.wip_limit) throw new HttpError(409, `WIP limit of ${col.wip_limit} reached for this column`);
      const card = (await c.query(`INSERT INTO cards (board_id, column_id, title, description, position, created_by)
                                   VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${CARD_COLS}`,
        [boardId, columnId, b.title, b.description, keyBetween(n.last, null), req.user!.id])).rows[0];
      await log(c, boardId, req.user!.id, "card.created", { id: card.id, title: card.title });
      await notify(c, { boardId, type: "card.created", data: card, actorId: req.user!.id, origin: origin(req) });
      return card;
    });
    res.status(201).json({ card });
  }));

  r.patch("/cards/:id", h(async (req, res) => {
    const id = idParam(req.params.id);
    const boardId = await cardBoard(pool, id);
    await canEdit(pool, boardId, req.user!.id);
    const b = cardPatch.parse(req.body);
    if (b.assigneeId) {
      const m = await pool.query("SELECT 1 FROM board_members WHERE board_id = $1 AND user_id = $2", [boardId, b.assigneeId]);
      if (!m.rowCount) throw new HttpError(400, "assignee must be a board member");
    }
    const card = await tx(pool, async (c) => {
      // optimistic concurrency: only update if nobody else changed the card since this client loaded it
      const up = await c.query(`
        UPDATE cards SET
          title = coalesce($3, title), description = coalesce($4, description),
          assignee_id = CASE WHEN $5::boolean THEN $6 ELSE assignee_id END,
          labels = coalesce($7, labels),
          due_date = CASE WHEN $8::boolean THEN $9::date ELSE due_date END,
          version = version + 1, updated_at = now()
        WHERE id = $1 AND version = $2 RETURNING ${CARD_COLS}`,
        [id, b.version, b.title ?? null, b.description ?? null, b.assigneeId !== undefined, b.assigneeId ?? null,
         b.labels ?? null, b.dueDate !== undefined, b.dueDate ?? null]);
      if (!up.rowCount) {
        const current = (await c.query(`SELECT ${CARD_COLS} FROM cards WHERE id = $1`, [id])).rows[0];
        throw new HttpError(409, "someone else changed this card", { current });
      }
      const card = up.rows[0];
      await log(c, boardId, req.user!.id, "card.updated", { id, fields: Object.keys(b).filter((k) => k !== "version") });
      await notify(c, { boardId, type: "card.updated", data: card, actorId: req.user!.id, origin: origin(req) });
      return card;
    });
    res.json({ card });
  }));

  r.post("/cards/:id/move", h(async (req, res) => {
    const id = idParam(req.params.id);
    const boardId = await cardBoard(pool, id);
    await canEdit(pool, boardId, req.user!.id);
    const b = moveIn.parse(req.body);
    const card = await tx(pool, async (c) => {
      const col = (await c.query("SELECT board_id, wip_limit FROM columns WHERE id = $1 FOR UPDATE", [b.columnId])).rows[0];
      if (!col || col.board_id !== boardId) throw new HttpError(400, "target column is on another board");
      const cur = (await c.query("SELECT column_id FROM cards WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (b.columnId !== cur.column_id && col.wip_limit) {
        const n = (await c.query("SELECT count(*)::int AS n FROM cards WHERE column_id = $1", [b.columnId])).rows[0].n;
        if (n >= col.wip_limit) throw new HttpError(409, `WIP limit of ${col.wip_limit} reached for this column`);
      }
      const pos = async (cardId: number | null) => {
        if (cardId === null) return null;
        if (cardId === id) throw new HttpError(400, "a card can't be its own neighbour");
        const r = await c.query("SELECT position, column_id FROM cards WHERE id = $1", [cardId]);
        if (!r.rowCount || r.rows[0].column_id !== b.columnId) throw new HttpError(409, "the board changed, please retry", { stale: true });
        return r.rows[0].position as string;
      };
      const after = await pos(b.afterCardId);
      const before = await pos(b.beforeCardId);
      if (after !== null && before !== null && after >= before) throw new HttpError(409, "the board changed, please retry", { stale: true });
      // dropped at the very top/bottom: use the column's real first/last card so we stay in order
      const lo = after ?? (b.beforeCardId === null ? (await c.query(
        "SELECT max(position) AS p FROM cards WHERE column_id = $1 AND id <> $2", [b.columnId, id])).rows[0].p : null);
      const hi = before;
      // the client's neighbours must still be adjacent; if someone dropped a card in between since
      // this client last synced, its view is stale - ask it to refetch rather than guess
      const between = (await c.query(
        `SELECT count(*)::int AS n FROM cards WHERE column_id = $1 AND id <> $2
           AND ($3::text IS NULL OR position > $3) AND ($4::text IS NULL OR position < $4)`,
        [b.columnId, id, lo, hi])).rows[0].n;
      if (between > 0 && !(b.afterCardId === null && b.beforeCardId === null)) {
        throw new HttpError(409, "the board changed, please retry", { stale: true });
      }
      const card = (await c.query(`UPDATE cards SET column_id = $2, position = $3, version = version + 1, updated_at = now()
                                   WHERE id = $1 RETURNING ${CARD_COLS}`, [id, b.columnId, keyBetween(lo, hi)])).rows[0];
      await log(c, boardId, req.user!.id, "card.moved", { id, to: b.columnId });
      await notify(c, { boardId, type: "card.moved", data: card, actorId: req.user!.id, origin: origin(req) });
      return card;
    });
    res.json({ card });
  }));

  r.delete("/cards/:id", h(async (req, res) => {
    const id = idParam(req.params.id);
    const boardId = await cardBoard(pool, id);
    await canEdit(pool, boardId, req.user!.id);
    await tx(pool, async (c) => {
      const d = await c.query("DELETE FROM cards WHERE id = $1 RETURNING title", [id]);
      await log(c, boardId, req.user!.id, "card.deleted", { id, title: d.rows[0]?.title });
      await notify(c, { boardId, type: "card.deleted", data: { id }, actorId: req.user!.id, origin: origin(req) });
    });
    res.status(204).end();
  }));
  return r;
}
