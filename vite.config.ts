import vinext from "vinext";
import { defineConfig } from "vite";
import hosting from "./.openai/hosting.json";
import { configureToolEnvironment } from "./scripts/tool-environment.mjs";
import { sites } from "./scripts/vite/sites-vite-plugin";

export default defineConfig(async () => {
  configureToolEnvironment(process.cwd());
  const { cloudflare } = await import("@cloudflare/vite-plugin");
  return {
    server: { fs: { deny: [".env", ".env.*", "**/*.env", "**/.dev.vars*", "**/*.{crt,pem}", "**/.git/**", "**/.wrangler/**", "**/.sites-runtime/**"] } },
    plugins: [
      vinext(),
      sites({ mockAuth: false }),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        inspectorPort: false,
        config: {
          main: "./worker/index.ts",
          name: "lengchuang-ai",
          compatibility_date: "2026-05-15",
          compatibility_flags: ["nodejs_compat"],
          d1_databases: [{
            binding: hosting.d1,
            database_name: "lengchuang-projects",
            database_id: "00000000-0000-4000-8000-000000000000",
          }],
        },
      }),
    ],
  };
});
