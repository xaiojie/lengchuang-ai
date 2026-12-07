import { ApiError, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import { ensureVisitor } from "@/lib/platform/sessions";
import { pollStudioVideoStatus } from "@/lib/platform/video-studio";

export const dynamic = "force-dynamic";

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withApi(request, async (db) => {
    const { id } = await context.params;
    const cleanId = (id || "").trim();
    if (!cleanId) throw new ApiError(400, "缺少视频任务 ID。");
    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const item = await pollStudioVideoStatus(db, cleanId, visitor.ownerId, account?.id ?? null);
    return reply({ item }, 200, visitor.cookie);
  });
}
