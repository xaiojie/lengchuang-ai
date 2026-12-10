import { savePlazaMediaFile } from "@/lib/platform/agent-plaza";
import { ApiError, reply, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const contentType = request.headers.get("content-type") || "";

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        throw new ApiError(400, "请选择要上传的图片文件。");
      }
      if (file.size > 3 * 1024 * 1024) {
        throw new ApiError(400, "单张图片不能超过 3MB。");
      }
      const buf = Buffer.from(await file.arrayBuffer());
      const saved = savePlazaMediaFile(buf, file.type || "image/png");
      return reply({ url: saved.url, fileName: saved.fileName }, 201, visitor.cookie);
    }

    const body = (await request.json().catch(() => null)) as { dataUrl?: unknown } | null;
    const dataUrl = typeof body?.dataUrl === "string" ? body.dataUrl.trim() : "";
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
    if (!match) {
      throw new ApiError(400, "请上传有效的 PNG / JPG / WEBP / GIF 图片。");
    }
    const buf = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    const saved = savePlazaMediaFile(buf, match[1]);
    return reply({ url: saved.url, fileName: saved.fileName }, 201, visitor.cookie);
  });
}
