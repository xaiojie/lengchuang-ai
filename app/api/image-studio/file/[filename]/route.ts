import { readGeneratedImageFile } from "@/lib/platform/image-studio";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ filename: string }> };

export async function GET(_request: Request, { params }: Context) {
  const { filename } = await params;
  const file = readGeneratedImageFile(filename);
  if (!file) {
    return new Response("图片不存在或已删除。", { status: 404 });
  }
  return new Response(new Uint8Array(file.buffer), {
    status: 200,
    headers: {
      "Content-Type": file.mimeType,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
