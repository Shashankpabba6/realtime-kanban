import bcrypt from "bcryptjs";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { HttpError } from "./errors.js";

export interface AuthUser { id: number; name: string; email: string }

declare module "express-serve-static-core" {
  interface Request { user?: AuthUser }
}

const secret = () => {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error("JWT_SECRET is not set");
  return s;
};

export const hash = (pw: string) => bcrypt.hash(pw, 10);
export const verify = (pw: string, h: string) => bcrypt.compare(pw, h);
export const sign = (u: AuthUser) => jwt.sign({ sub: String(u.id), name: u.name, email: u.email }, secret(), { expiresIn: "7d" });

export function decode(token: string): AuthUser {
  const p = jwt.verify(token, secret()) as jwt.JwtPayload;
  return { id: Number(p.sub), name: String(p.name), email: String(p.email) };
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const [scheme, token] = (req.headers.authorization ?? "").split(" ");
  if (scheme !== "Bearer" || !token) return next(new HttpError(401, "missing bearer token"));
  try {
    req.user = decode(token);
    next();
  } catch {
    next(new HttpError(401, "invalid or expired token"));
  }
}
