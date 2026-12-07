import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/db";
import { getCommercialConfig, invalidateCommercialConfigCache } from "@/lib/platform/commercial-config";
import { ApiError, readObject, reply } from "@/lib/platform/http";
import { sendTestMail } from "@/lib/platform/mail";

export const dynamic = "force-dynamic";

function secretsEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  const expected = process.env.LC_INTERNAL_REFRESH_SECRET?.trim() || process.env.DSH_PROJECT_SECRET?.trim() || "";
  if (!expected || expected.length < 32) {
    return reply({ error: "内部密钥尚未配置。" }, 503);
  }
  const headerToken =
    request.headers.get("X-LC-Internal-Secret")?.trim() ||
    request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    "";
  if (!headerToken || !secretsEqual(headerToken, expected)) {
    return reply({ error: "无权调用内部测试发信接口。" }, 403);
  }

  try {
    const body = await readObject(request, 2_048);
    const to = typeof body.to === "string" ? body.to.trim().toLowerCase() : "";
    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) {
      return reply({ error: "请输入有效的测试收件邮箱。" }, 400);
    }
    invalidateCommercialConfigCache();
    const config = await getCommercialConfig(getDb(), true);
    const result = await sendTestMail(config.settings, to);
    return reply({ ok: true, ...result, to });
  } catch (err) {
    if (err instanceof ApiError) {
      return reply({ error: err.message }, err.status);
    }
    const msg = err instanceof Error ? err.message : "测试发信失败";
    return reply({ error: msg }, 502);
  }
}
