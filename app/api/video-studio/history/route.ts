import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import { ensureVisitor } from "@/lib/platform/sessions";
import { deleteUserVideoGeneration, listUserVideoGenerations } from "@/lib/platform/video-studio";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const items = await listUserVideoGenerations(db, visitor.ownerId, account?.id ?? null);
    return reply({ items }, 200, visitor.cookie);
  });
}

export function DELETE(request: Request) {
  return withApi(request, async (db) => {
    const body = await readObject(request, 2048);
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) throw new ApiError(400, "缺少视频作品 ID。");
    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const ok = await deleteUserVideoGeneration(db, id, visitor.ownerId, account?.id ?? null);
    if (!ok) throw new ApiError(404, "未找到该视频记录。");
    return reply({ ok: true, id }, 200, visitor.cookie);
  });
}
