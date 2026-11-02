import { Router } from "express";
import { z } from "zod";
import { canEdit, columnBoard, idParam, roleOn } from "../access.js";
import { tx, type Pool } from "../db.js";
import { h, HttpError } from "../errors.js";
import { notify } from "../events.js";
import { initialKeys, keyBetween } from "../fractional.js";

const boardIn = z.object({ name: z.string().trim().min(1).max(80) });
const columnIn = z.object({ name: z.string().trim().min(1).max(40) });
const columnPatch = z.object({ name: z.string().trim().min(1).max(40).optional(), wipLimit: z.number().int().positive().nullable().optional() });
const memberIn = z.object({ email: z.string().trim().toLowerCase().email(), role: z.enum(["editor", "viewer"]).default("editor") });

export function boardRoutes(pool: Pool) {
  const r = Router();
  const origin = (req: { header(n: string): string | undefined }) => req.header("x-client-id") ?? undefined;

  r.get("/boards", h(async (req, res) => {
    const rows = await pool.query(`
      SELECT b.id, b.name, m.role, (SELECT count(*)::int FROM cards c WHERE c.board_id = b.id) AS card_count
      FROM boards b JOIN board_members m ON m.board_id = b.id AND m.user_id = $1 ORDER BY b.id DESC`, [req.user!.id]);
    res.json({ boards: rows.rows });
  }));

  r.post("/boards", h(async (req, res) => {
    const { name } = boardIn.parse(req.body);
    const board = await tx(pool, async (c) => {
      const b = (await c.query("INSERT INTO boards (name, owner_id) VALUES ($1, $2) RETURNING *", [name, req.user!.id])).rows[0];
      await c.query("INSERT INTO board_members (board_id, user_id, role) VALUES ($1, $2, 'owner')", [b.id, req.user!.id]);
      const keys = initialKeys(3);
      for (const [i, col] of ["To do", "In progress", "Done"].entries()) {
        await c.query("INSERT INTO columns (board_id, name, position) VALUES ($1, $2, $3)", [b.id, col, keys[i]]);
      }
      return b;
    });
    res.status(201).json({ board });
  }));

  r.get("/boards/:id", h(async (req, res) => {
    const id = idParam(req.params.id);
    const role = await roleOn(pool, id, req.user!.id);
    const [board, columns, cards, members] = await Promise.all([
      pool.query("SELECT id, name, owner_id FROM boards WHERE id = $1", [id]),
      pool.query("SELECT id, name, position, wip_limit FROM columns WHERE board_id = $1 ORDER BY position", [id]),
      pool.query(`SELECT id, column_id, title, description, position, assignee_id, labels, due_date, version, updated_at
                  FROM cards WHERE board_id = $1 ORDER BY column_id, position`, [id]),
      pool.query(`SELECT u.id, u.name, u.email, m.role FROM board_members m JOIN users u ON u.id = m.user_id
                  WHERE m.board_id = $1 ORDER BY u.name`, [id]),
    ]);
    res.json({ board: board.rows[0], role, columns: columns.rows, cards: cards.rows, members: members.rows });
  }));

  r.post("/boards/:id/members", h(async (req, res) => {
    const id = idParam(req.params.id);
    if ((await roleOn(pool, id, req.user!.id)) !== "owner") throw new HttpError(403, "only the owner can add members");
    const b = memberIn.parse(req.body);
    const u = (await pool.query("SELECT id, name, email FROM users WHERE email = $1", [b.email])).rows[0];
    if (!u) throw new HttpError(404, "no user with that email");
    await tx(pool, async (c) => {
      await c.query("INSERT INTO board_members (board_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (board_id, user_id) DO UPDATE SET role = EXCLUDED.role",
        [id, u.id, b.role]);
      await notify(c, { boardId: id, type: "member.added", data: { ...u, role: b.role }, actorId: req.user!.id, origin: origin(req) });
    });
    res.status(201).json({ member: { ...u, role: b.role } });
  }));

  r.post("/boards/:id/columns", h(async (req, res) => {
    const id = idParam(req.params.id);
    await canEdit(pool, id, req.user!.id);
    const { name } = columnIn.parse(req.body);
    const col = await tx(pool, async (c) => {
      await c.query("SELECT id FROM boards WHERE id = $1 FOR UPDATE", [id]);   // serialise concurrent column adds
      const last = (await c.query("SELECT max(position) AS p FROM columns WHERE board_id = $1", [id])).rows[0].p;
      const col = (await c.query("INSERT INTO columns (board_id, name, position) VALUES ($1,$2,$3) RETURNING id, name, position, wip_limit",
        [id, name, keyBetween(last, null)])).rows[0];
      await notify(c, { boardId: id, type: "column.created", data: col, actorId: req.user!.id, origin: origin(req) });
      return col;
    });
    res.status(201).json({ column: col });
  }));

  r.patch("/columns/:id", h(async (req, res) => {
    const id = idParam(req.params.id);
    const boardId = await columnBoard(pool, id);
    await canEdit(pool, boardId, req.user!.id);
    const b = columnPatch.parse(req.body);
    const col = await tx(pool, async (c) => {
      const col = (await c.query(`UPDATE columns SET name = coalesce($2, name),
                                  wip_limit = CASE WHEN $3::boolean THEN $4 ELSE wip_limit END
                                  WHERE id = $1 RETURNING id, name, position, wip_limit`,
        [id, b.name ?? null, b.wipLimit !== undefined, b.wipLimit ?? null])).rows[0];
      await notify(c, { boardId, type: "column.updated", data: col, actorId: req.user!.id, origin: origin(req) });
      return col;
    });
    res.json({ column: col });
  }));

  r.get("/boards/:id/activity", h(async (req, res) => {
    const id = idParam(req.params.id);
    await roleOn(pool, id, req.user!.id);
    const rows = await pool.query(`SELECT a.id, a.kind, a.payload, a.created_at, u.name AS actor FROM activity a
                                   JOIN users u ON u.id = a.actor_id WHERE a.board_id = $1 ORDER BY a.id DESC LIMIT 50`, [id]);
    res.json({ activity: rows.rows });
  }));
  return r;
}
