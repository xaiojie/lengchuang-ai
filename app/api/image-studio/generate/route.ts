import { normalizeTier } from "@/lib/platform/commercial-config";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { generateStudioImage } from "@/lib/platform/image-studio";
import { accountInfo } from "@/lib/platform/model-key";
import { ensureVisitor } from "@/lib/platform/sessions";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const body = await readObject(request, 16_384);
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) throw new ApiError(400, "请输入想要生成的画面描述。");
    if (prompt.length > 4000) throw new ApiError(400, "画面描述最多 4000 个字符。");
    const modelId = typeof body.modelId === "string" ? body.modelId.trim() : "";
    const size = typeof body.size === "string" ? body.size.trim() : undefined;
    const quality = typeof body.quality === "string" ? body.quality.trim() : undefined;

    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);

    const result = await generateStudioImage(db, {
      ownerId: visitor.ownerId,
      accountId: account?.id ?? null,
      accountTier: normalizeTier(account?.membershipTier ?? visitor.membershipTier),
      modelId,
      prompt,
      size,
      quality,
    });

    return reply(result, 201, visitor.cookie);
  });
}
