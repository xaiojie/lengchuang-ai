import { join } from "node:path";
import { buildFrontend } from "@/shared/web-build.mjs";
import type { PlatformDatabase } from "@/db";
import { normalizeBundle, type WebBundle } from "@/shared/web-bundle.mjs";
import { ApiError } from "./http";

export async function readBundle(db: PlatformDatabase, projectId: string, versionId: string): Promise<WebBundle | null> {
  const row = await db.prepare("SELECT runtime, bundle_json AS bundleJson FROM version_bundles WHERE project_id=? AND version_id=?")
    .bind(projectId, versionId).first<{ runtime: string; bundleJson: string }>();
  if (!row || row.runtime === "sandbox-node") return null;
  return normalizeBundle(JSON.parse(row.bundleJson));
}

export function submittedBundle(input: unknown, html?: unknown): WebBundle {
  let bundle: WebBundle;
  try { bundle = normalizeBundle(input); }
  catch (error) { throw new ApiError(400, error instanceof Error ? error.message : "项目源码格式无效。"); }
  if (html !== undefined && html !== bundle.files["index.html"])
    throw new ApiError(400, "网页和源码包中的 index.html 不一致。");
  return bundle;
}

// Next's standalone routes run from the installed site's root. The compiler sees only these
// platform-owned dependencies, independent of the generated project's virtual file paths.
const dependencies = process.getBuiltinModule("node:module").createRequire(join(process.cwd(), "package.json"));

export async function renderBundle(bundle: WebBundle): Promise<string> {
  try { return await buildFrontend(bundle, dependencies); }
  catch (error) { throw new ApiError(400, error instanceof Error ? error.message : "前端构建失败。"); }
}
