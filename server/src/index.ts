import { startServer } from "./server.js";

if (!process.env.JWT_SECRET || !process.env.DATABASE_URL) {
  console.error("JWT_SECRET and DATABASE_URL must be set");
  process.exit(1);
}
const s = await startServer(Number(process.env.PORT ?? 4000));
console.log(`kanban api on :${s.port}`);
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => void s.close().then(() => process.exit(0)));
