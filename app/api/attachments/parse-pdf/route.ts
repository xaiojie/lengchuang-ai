import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { MAX_CLIENT_FILE_BYTES } from "@/lib/agent/attachments";
import { ApiError, reply, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";

export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);
const MAX_RETURN_CHARS = 120_000;

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      throw new ApiError(400, "请以 multipart/form-data 上传 PDF 文件。");
    }

    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw new ApiError(400, "缺少待解析的 PDF 文件。");
    }
    if (file.size <= 0) {
      throw new ApiError(400, "PDF 文件为空。");
    }
    if (file.size > MAX_CLIENT_FILE_BYTES) {
      throw new ApiError(400, `PDF 文件超过 25MB 上限。`);
    }

    const buf = Buffer.from(await file.arrayBuffer());
    const tmpPath = join(tmpdir(), `lc-pdf-${crypto.randomUUID()}.pdf`);
    await writeFile(tmpPath, buf);

    try {
      let pages = 1;
      try {
        const { stdout: infoOut } = await execFileAsync("pdfinfo", [tmpPath], {
          timeout: 10_000,
          maxBuffer: 1024 * 1024,
        });
        const m = /^Pages:\s*(\d+)/im.exec(infoOut);
        if (m) pages = Math.max(1, parseInt(m[1], 10) || 1);
      } catch {
        // pdfinfo optional
      }

      const { stdout: rawText } = await execFileAsync(
        "pdftotext",
        ["-enc", "UTF-8", "-nopgbrk", tmpPath, "-"],
        {
          timeout: 25_000,
          maxBuffer: 16 * 1024 * 1024,
        },
      );

      const cleaned = rawText
        .replace(/\u0000/g, "")
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{4,}/g, "\n\n\n")
        .trim();

      const meaningfulChars = cleaned.replace(/[\s\p{P}\p{S}]/gu, "").length;
      const scanned = meaningfulChars < 30;
      const text =
        cleaned.length > MAX_RETURN_CHARS
          ? `${cleaned.slice(0, MAX_RETURN_CHARS)}\n\n[提示：PDF 全文较长，已提取前 ${MAX_RETURN_CHARS.toLocaleString()} 字符]`
          : cleaned;

      return reply(
        {
          ok: true,
          pages,
          scanned,
          charCount: cleaned.length,
          text,
          engine: "poppler-pdftotext",
        },
        200,
        visitor.cookie,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "PDF 解析失败";
      if (/ENOENT/i.test(msg)) {
        throw new ApiError(503, "服务端暂未安装 poppler-utils（pdftotext）。");
      }
      throw new ApiError(422, `PDF 文本提取失败：${msg.slice(0, 180)}`);
    } finally {
      await unlink(tmpPath).catch(() => {});
    }
  });
}
