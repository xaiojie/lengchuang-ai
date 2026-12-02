import {
  ALLOWED_IMAGE_MIME_TO_EXT,
  ALLOWED_TEXT_EXTS,
  MAX_IMAGE_BYTES,
  MAX_TEXT_FILE_BYTES,
  type UploadedAttachmentInput,
} from "@/lib/agent/attachments";

const MAX_IMAGE_DIMENSION = 1800;
const COMPRESS_THRESHOLD_BYTES = 1.2 * 1024 * 1024;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(`读取文件失败：${file.name}`));
    reader.readAsDataURL(file);
  });
}

function compressRasterImage(file: File, originalDataUrl: string): Promise<{ dataUrl: string; mimeType: string; size: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { naturalWidth: w, naturalHeight: h } = img;
      const needsResize = w > MAX_IMAGE_DIMENSION || h > MAX_IMAGE_DIMENSION;
      const needsCompress = file.size > COMPRESS_THRESHOLD_BYTES;
      if (!needsResize && !needsCompress) {
        resolve({ dataUrl: originalDataUrl, mimeType: file.type || "image/png", size: file.size });
        return;
      }
      const scale = needsResize ? Math.min(MAX_IMAGE_DIMENSION / w, MAX_IMAGE_DIMENSION / h) : 1;
      const targetW = Math.max(1, Math.round(w * scale));
      const targetH = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve({ dataUrl: originalDataUrl, mimeType: file.type || "image/png", size: file.size });
        return;
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const outMime = file.type === "image/png" ? "image/webp" : "image/jpeg";
      const compressed = canvas.toDataURL(outMime, 0.86);
      const commaIdx = compressed.indexOf(",");
      const approxBytes = commaIdx >= 0 ? Math.floor(((compressed.length - commaIdx - 1) * 3) / 4) : file.size;
      if (approxBytes < file.size) {
        resolve({ dataUrl: compressed, mimeType: outMime, size: approxBytes });
      } else {
        resolve({ dataUrl: originalDataUrl, mimeType: file.type || "image/png", size: file.size });
      }
    };
    img.onerror = () => resolve({ dataUrl: originalDataUrl, mimeType: file.type || "image/png", size: file.size });
    img.src = originalDataUrl;
  });
}

export async function readBrowserAttachmentFile(file: File): Promise<UploadedAttachmentInput> {
  const rawName = file.name?.trim() || `pasted-${Date.now()}.png`;
  const mime = (file.type || "").toLowerCase();
  const extMatch = /\.([a-zA-Z0-9]{1,10})$/.exec(rawName);
  const ext = extMatch ? extMatch[1].toLowerCase() : "";

  const isImage = Boolean(mime && Object.hasOwn(ALLOWED_IMAGE_MIME_TO_EXT, mime)) ||
    (!mime && ["png", "jpg", "jpeg", "webp", "gif", "svg"].includes(ext));

  if (isImage) {
    const resolvedMime =
      mime && Object.hasOwn(ALLOWED_IMAGE_MIME_TO_EXT, mime)
        ? mime
        : ext === "jpg" || ext === "jpeg"
          ? "image/jpeg"
          : ext === "webp"
            ? "image/webp"
            : ext === "gif"
              ? "image/gif"
              : ext === "svg"
                ? "image/svg+xml"
                : "image/png";

    const rawDataUrl = await readAsDataUrl(file);
    if (resolvedMime === "image/gif" || resolvedMime === "image/svg+xml") {
      if (file.size > MAX_IMAGE_BYTES) {
        throw new Error(`图片 ${rawName} 超过 4MB 上限，请压缩后再上传。`);
      }
      return {
        name: rawName,
        mimeType: resolvedMime,
        size: file.size,
        kind: "image",
        data: rawDataUrl,
      };
    }

    const processed = await compressRasterImage(file, rawDataUrl);
    if (processed.size > MAX_IMAGE_BYTES) {
      throw new Error(`图片 ${rawName} 压缩后仍超过 4MB 上限，请缩小尺寸后再试。`);
    }
    return {
      name: rawName,
      mimeType: processed.mimeType,
      size: processed.size,
      kind: "image",
      data: processed.dataUrl,
    };
  }

  if (ext && !ALLOWED_TEXT_EXTS.has(ext) && !mime.startsWith("text/") && mime !== "application/json") {
    throw new Error(`暂不支持文件格式：${rawName}（支持图片、文本、Markdown、JSON、CSV 及常见代码文件）。`);
  }
  if (file.size > MAX_TEXT_FILE_BYTES) {
    throw new Error(`文件 ${rawName} 超过 200KB 上限，请精简后再上传。`);
  }
  const text = await file.text();
  if (text.includes("\u0000")) {
    throw new Error(`文件 ${rawName} 包含不可读二进制内容，请上传纯文本或图片文件。`);
  }
  return {
    name: rawName,
    mimeType: mime || "text/plain",
    size: file.size,
    kind: "text",
    data: text,
  };
}
