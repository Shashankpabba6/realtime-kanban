import cors from "cors";
import express from "express";
import helmet from "helmet";
import { requireAuth } from "./auth.js";
import type { Pool } from "./db.js";
import { errorHandler } from "./errors.js";
import { authRoutes } from "./routes/auth.js";
import { boardRoutes } from "./routes/boards.js";
import { cardRoutes } from "./routes/cards.js";

export function createApp(pool: Pool) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: process.env.CORS_ORIGIN?.split(",") ?? true }));
  app.use(express.json({ limit: "64kb" }));
  app.get("/api/health", async (_req, res) => {
    await pool.query("SELECT 1");
    res.json({ status: "ok" });
  });
  app.use("/api/auth", authRoutes(pool));
  app.use("/api", requireAuth, boardRoutes(pool), cardRoutes(pool));
  app.use("/api", (_req, res) => res.status(404).json({ error: "not found" }));
  app.use(errorHandler);
  return app;
}
