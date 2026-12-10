import { accountInfo, saveAccountAvatarFile } from "@/lib/platform/model-key";
import { ApiError, reply, withApi } from "@/lib/platform/http";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const user = await accountInfo(db, request);
    if (!user) throw new ApiError(401, "请先登录后再上传头像。");

    const contentType = request.headers.get("content-type") || "";
    let buf: Buffer;
    let mimeType: string;

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        throw new ApiError(400, "请选择要上传的头像图片。");
      }
      if (file.size > 3 * 1024 * 1024) {
        throw new ApiError(400, "头像图片不能超过 3MB。");
      }
      buf = Buffer.from(await file.arrayBuffer());
      mimeType = file.type || "image/png";
    } else {
      const body = (await request.json().catch(() => null)) as { dataUrl?: unknown } | null;
      const dataUrl = typeof body?.dataUrl === "string" ? body.dataUrl.trim() : "";
      const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
      if (!match) {
        throw new ApiError(400, "请上传有效的 PNG / JPG / WEBP / GIF 头像图片。");
      }
      mimeType = match[1];
      buf = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    }

    const saved = saveAccountAvatarFile(buf, mimeType);
    await db.prepare("UPDATE accounts SET avatar_url = ? WHERE id = ?").bind(saved.avatarUrl, user.id).run();
    return reply({ avatarUrl: saved.avatarUrl, fileName: saved.fileName }, 201);
  });
}

export function DELETE(request: Request) {
  return withApi(request, async (db) => {
    const user = await accountInfo(db, request);
    if (!user) throw new ApiError(401, "请先登录后再操作。");
    await db.prepare("UPDATE accounts SET avatar_url = NULL WHERE id = ?").bind(user.id).run();
    return reply({ avatarUrl: null }, 200);
  });
}
