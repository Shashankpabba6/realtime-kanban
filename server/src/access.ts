import type { Client, Pool } from "./db.js";
import { HttpError } from "./errors.js";

type Q = Pool | Client;

export async function roleOn(db: Q, boardId: number, userId: number): Promise<string> {
  const r = await db.query("SELECT role FROM board_members WHERE board_id = $1 AND user_id = $2", [boardId, userId]);
  if (!r.rowCount) throw new HttpError(404, "board not found");   // don't leak existence
  return r.rows[0].role;
}

export async function canEdit(db: Q, boardId: number, userId: number) {
  const role = await roleOn(db, boardId, userId);
  if (role === "viewer") throw new HttpError(403, "viewers can't edit this board");
  return role;
}

export async function cardBoard(db: Q, cardId: number): Promise<number> {
  const r = await db.query("SELECT board_id FROM cards WHERE id = $1", [cardId]);
  if (!r.rowCount) throw new HttpError(404, "card not found");
  return r.rows[0].board_id;
}

export async function columnBoard(db: Q, columnId: number): Promise<number> {
  const r = await db.query("SELECT board_id FROM columns WHERE id = $1", [columnId]);
  if (!r.rowCount) throw new HttpError(404, "column not found");
  return r.rows[0].board_id;
}

export function idParam(v: string | undefined): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, "not found");
  return n;
}
