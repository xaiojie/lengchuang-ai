import { defineConfig } from "drizzle-kit";

export default defineConfig({
  out: "./db/mysql",
  schema: "./db/schema.ts",
  dialect: "mysql",
});
