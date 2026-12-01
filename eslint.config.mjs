import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["components/studio/**/*.tsx", "components/landing/**/*.tsx"],
    // Full document navigation reloads the Worker session and avoids a broken
    // client router transition in Vinext's production build.
    rules: { "@next/next/no-html-link-for-pages": "off" },
  },
  globalIgnores(["dist/**", ".vinext/**", ".wrangler/**", ".sites-runtime/**", "outputs/**", "admin/**"]),
]);
