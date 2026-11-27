import { ApiError, readObject, withApi } from "@/lib/platform/http";
const cap = 20 * 1024 * 1024;
export function POST(request: Request) {
  return withApi(request, async () => {
    const { url } = await readObject(request, 2048);
    const repo =
      typeof url === "string" &&
      /^https:\/\/github\.com\/([a-z0-9._-]+)\/([a-z0-9_-][a-z0-9._-]*?)\/?$/i.exec(
        url.trim().replace(/\.git\/?$/i, ""),
      );
    if (!repo) throw new ApiError(400, "请输入公开 GitHub 仓库的首页地址。");
    const path = repo[1] + "/" + repo[2];
    const meta = await fetch("https://api.github.com/repos/" + path, {
      headers: { "User-Agent": "Lengchuang-Web-Import" },
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
    if (!meta.ok) throw new ApiError(422, "暂时无法读取这个公开仓库，请检查地址或上传压缩包。");
    const { default_branch: branch } = (await meta.json()) as { default_branch: string };
    const archive = await fetch(
      "https://codeload.github.com/" + path + "/zip/refs/heads/" + encodeURIComponent(branch),
      { redirect: "manual", signal: AbortSignal.timeout(30000) },
    );
    if (!archive.ok || !archive.body) throw new ApiError(422, "暂时无法下载仓库，请上传压缩包。");
    const reader = archive.body.getReader(),
      chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > cap) {
        await reader.cancel();
        throw new ApiError(413, "仓库超过 20 MB，请只打包网页源文件。");
      }
      chunks.push(value);
    }
    return new Response(new Blob(chunks.map((chunk) => new Uint8Array(chunk).buffer)), {
      headers: { "Content-Type": "application/zip", "Cache-Control": "no-store" },
    });
  });
}
