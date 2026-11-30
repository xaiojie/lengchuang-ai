import cors from "cors";
import express from "express";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { db } from "./db";

const app = express();
const port = Number(process.env.API_PORT || 3001);

app.use(cors());
app.use(express.json({ limit: "5mb" }));

app.get("/api/health", (_req, res) => {
  const row = db.prepare("SELECT 1 AS ok").get() as { ok: number };
  res.json({ ok: row?.ok === 1, timestamp: new Date().toISOString() });
});

// Production mode: serve built Vite frontend
const distDir = join(process.cwd(), "dist");
if (process.env.NODE_ENV === "production" && existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get("*", (_req, res) => {
    res.sendFile(join(distDir, "index.html"));
  });
}

app.listen(port, "0.0.0.0", () => {
  console.log(`[api] Express + SQLite server listening on http://0.0.0.0:${port}`);
});
