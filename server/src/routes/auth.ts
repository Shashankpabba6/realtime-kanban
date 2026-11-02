import { Router } from "express";
import { z } from "zod";
import { hash, requireAuth, sign, verify } from "../auth.js";
import type { Pool } from "../db.js";
import { h, HttpError } from "../errors.js";

const reg = z.object({ name: z.string().trim().min(1).max(60), email: z.string().trim().toLowerCase().email(), password: z.string().min(8).max(128) });
const login = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });

export function authRoutes(pool: Pool) {
  const r = Router();
  r.post("/register", h(async (req, res) => {
    const b = reg.parse(req.body);
    const exists = await pool.query("SELECT 1 FROM users WHERE email = $1", [b.email]);
    if (exists.rowCount) throw new HttpError(409, "email already registered");
    const u = (await pool.query("INSERT INTO users (name, email, password_hash) VALUES ($1,$2,$3) RETURNING id, name, email",
      [b.name, b.email, await hash(b.password)])).rows[0];
    res.status(201).json({ token: sign(u), user: u });
  }));
  r.post("/login", h(async (req, res) => {
    const b = login.parse(req.body);
    const u = (await pool.query("SELECT id, name, email, password_hash FROM users WHERE email = $1", [b.email])).rows[0];
    if (!u || !(await verify(b.password, u.password_hash))) throw new HttpError(401, "invalid email or password");
    const user = { id: u.id, name: u.name, email: u.email };
    res.json({ token: sign(user), user });
  }));
  r.get("/me", requireAuth, (req, res) => { res.json({ user: req.user }); });
  return r;
}
