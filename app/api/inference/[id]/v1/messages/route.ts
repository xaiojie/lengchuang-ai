import { env } from "cloudflare:workers";
import { projectModel } from "@/lib/platform/model-key";
import { ApiError, readText, withApi } from "@/lib/platform/http";
import { allowsInference } from "@/lib/runner/project-token";

export const dynamic = "force-dynamic";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const token = request.headers.get("Authorization")?.replace(/^Bearer /i, "") || request.headers.get("x-api-key") || "";
    const secret = env.DSH_PROJECT_SECRET;
    if (!secret || secret.length < 32 || !/^[a-f0-9-]{36}$/.test(id) || !(await allowsInference(secret, id, token)))
      throw new ApiError(403, "项目生成服务凭据无效。");
    if (!await db.prepare("SELECT 1 FROM projects WHERE id=?").bind(id).first())
      throw new ApiError(404, "找不到此项目。");
    const personal = await projectModel(db, id);
    const key = personal?.key ?? env.DEEPSEEK_API_KEY;
    if (!key) throw new ApiError(503, "请先配置模型密钥。");

    const headers = new Headers({
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      "anthropic-version": "2023-06-01",
    });
    const beta = request.headers.get("anthropic-beta");
    if (beta) headers.set("anthropic-beta", beta);
    const upstream = await fetch("https://api.deepseek.com/anthropic/v1/messages", {
      method: "POST", body: await readText(request, 4 * 1024 * 1024), headers,
      redirect: "manual", signal: request.signal,
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      const status = [400, 401, 402, 403, 413, 429].includes(upstream.status) ? upstream.status : 502;
      throw new ApiError(status, "DeepSeek 暂未完成请求，请检查密钥、额度或稍后重试。");
    }
    return new Response(upstream.body, { headers: {
      "Content-Type": upstream.headers.get("Content-Type") || "text/event-stream",
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  });
}
