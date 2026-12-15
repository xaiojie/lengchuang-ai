import {
  DISCOVERY_CATEGORIES,
  isDiscoveryCategory,
  listVideoDiscoveryPublications,
  publishVideoToDiscovery,
} from "@/lib/platform/discovery-publish";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import { ensureVisitor } from "@/lib/platform/sessions";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    const publications = await listVideoDiscoveryPublications(db, visitor.ownerId, account?.id ?? null);
    return reply({
      categories: DISCOVERY_CATEGORIES,
      publications,
    });
  });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);
    if (!account) {
      throw new ApiError(401, "请先登录棱创 AI 账号后再发布视频到棱视发现。");
    }
    const body = await readObject(request, 8192);
    const videoId = typeof body.videoId === "string" ? body.videoId.trim() : "";
    if (!videoId) {
      throw new ApiError(400, "缺少 videoId 参数。");
    }
    const manualTitle = typeof body.title === "string" && body.title.trim() ? body.title.trim() : null;
    const rawCat = typeof body.category === "string" ? body.category.trim() : "";
    const manualCategory = rawCat && rawCat !== "auto" && isDiscoveryCategory(rawCat) ? rawCat : null;

    const result = await publishVideoToDiscovery(db, {
      videoId,
      ownerId: visitor.ownerId,
      accountId: account.id,
      authorName: account.displayName?.trim() || account.email.split("@")[0],
      manualTitle,
      manualCategory,
    });

    return reply(result);
  });
}
