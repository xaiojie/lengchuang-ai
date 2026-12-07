import { normalizeTier } from "@/lib/platform/commercial-config";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import { ensureVisitor } from "@/lib/platform/sessions";
import { generateStudioVideo, type VideoGenMode } from "@/lib/platform/video-studio";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return withApi(request, async (db) => {
    // Allow up to 10MB body to accommodate base64 first-frame reference image for I2V
    const body = await readObject(request, 10 * 1024 * 1024);
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) throw new ApiError(400, "请输入想要生成的视频画面描述。");
    if (prompt.length > 2000) throw new ApiError(400, "视频描述最多 2000 个字符。");

    const modelId = typeof body.modelId === "string" ? body.modelId.trim() : "";
    const mode: VideoGenMode = body.mode === "i2v" ? "i2v" : "t2v";
    const resolution = typeof body.resolution === "string" ? body.resolution.trim() : undefined;
    const duration = body.duration != null ? Math.trunc(Number(body.duration)) : undefined;
    const ratio = typeof body.ratio === "string" ? body.ratio.trim() : undefined;
    const promptOptimizer = body.promptOptimizer !== false;
    const firstFrameImage = typeof body.firstFrameImage === "string" ? body.firstFrameImage.trim() : null;

    const visitor = await ensureVisitor(db, request);
    const account = await accountInfo(db, request);

    const result = await generateStudioVideo(db, {
      ownerId: visitor.ownerId,
      accountId: account?.id ?? null,
      accountTier: normalizeTier(account?.membershipTier ?? visitor.membershipTier),
      modelId,
      mode,
      prompt,
      resolution,
      duration,
      ratio,
      promptOptimizer,
      firstFrameImage,
    });

    return reply(result, 201, visitor.cookie);
  });
}
