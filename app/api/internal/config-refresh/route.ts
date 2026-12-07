import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/db";
import { getCommercialConfig, invalidateCommercialConfigCache } from "@/lib/platform/commercial-config";
import { invalidateImageModelsCache } from "@/lib/platform/image-studio";
import { reply } from "@/lib/platform/http";
import { invalidateShowcaseCasesCache } from "@/lib/platform/showcase-cases";
import { invalidateVideoModelsCache } from "@/lib/platform/video-studio";

export const dynamic = "force-dynamic";

function secretsEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Internal cache-invalidation hook invoked by Cool Admin API immediately after
 * updating ai_providers / ai_models / pricing_plans / system_settings so changes
 * propagate to Next.js without waiting for the 30s TTL or restarting the web server.
 */
export async function POST(request: Request) {
  const expected = process.env.LC_INTERNAL_REFRESH_SECRET?.trim() || process.env.DSH_PROJECT_SECRET?.trim() || "";
  if (!expected || expected.length < 32) {
    return reply({ error: "内部刷新密钥尚未配置。" }, 503);
  }
  const headerToken =
    request.headers.get("X-LC-Internal-Secret")?.trim() ||
    request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    "";
  if (!headerToken || !secretsEqual(headerToken, expected)) {
    return reply({ error: "无权触发配置缓存刷新。" }, 403);
  }

  invalidateCommercialConfigCache();
  invalidateShowcaseCasesCache();
  invalidateImageModelsCache();
  invalidateVideoModelsCache();
  const snapshot = await getCommercialConfig(getDb(), true);
  return reply({
    refreshed: true,
    source: snapshot.source,
    loadedAt: snapshot.loadedAt,
    counts: {
      providers: snapshot.providers.length,
      models: snapshot.models.length,
      plans: snapshot.plans.length,
    },
  });
}
