import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
// dates as plain strings - no timezone surprises for a due_date
pg.types.setTypeParser(1082, (v) => v);

export type Pool = pg.Pool;
export type Client = pg.PoolClient;

export function makePool(url = process.env.DATABASE_URL ?? "postgresql://kanban:kanban@localhost:5432/kanban"): pg.Pool {
  return new pg.Pool({ connectionString: url, max: 10 });
}

export async function migrate(pool: pg.Pool) {
  const dir = [path.join(here, "..", "migrations"), path.join(here, "..", "..", "migrations")].find((d) => fs.existsSync(d))!;
  await pool.query("CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())");
  const done = new Set((await pool.query("SELECT name FROM _migrations")).rows.map((r) => r.name));
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(f)) continue;
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query(fs.readFileSync(path.join(dir, f), "utf8"));
      await c.query("INSERT INTO _migrations (name) VALUES ($1)", [f]);
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
}

/** Run fn in a transaction. Anything published with `notify` inside is delivered only on COMMIT. */
export async function tx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
