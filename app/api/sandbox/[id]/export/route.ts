import { strToU8, zipSync } from "fflate";
import { workspaceKeyFor } from "@/lib/agent/run-manager";
import { requireThread } from "@/lib/platform/access";
import { ApiError, withApi } from "@/lib/platform/http";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

function buildReadme(title: string): string {
  return `# ${title}

本项目由 **棱创AI** 全栈沙箱生成，采用标准 \`React 19 + Vite 6 + Tailwind CSS v4 + Express + SQLite\` 架构，无平台锁定，可在任意 Node.js 20+ 环境中独立运行。

## 本地快速启动

\`\`\`bash
# 1. 安装依赖
npm install

# 2. 启动开发服务器（前端 5173 端口 + 后端 Express/SQLite 3001 端口）
npm run dev
\`\`\`

## 生产构建与启动

\`\`\`bash
# 构建前端生产包
npm run build

# 启动生产服务（默认监听 3001 端口，同时托管 dist/ 前端与 /api/* 后端接口）
npm start
\`\`\`

SQLite 数据默认保存在 \`./data/app.db\`，也可通过环境变量 \`SQLITE_PATH\` 和 \`API_PORT\` 自定义。
`;
}

export function GET(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const threadParam = new URL(request.url).searchParams.get("thread") ?? undefined;
    const { project, thread } = await requireThread(db, request, id, threadParam);
    const wsKey = workspaceKeyFor(id, thread.id);

    let files = await sandboxManager.snapshotFiles(wsKey);
    if (Object.keys(files).length === 0 && thread.headVersionId) {
      const row = await db
        .prepare("SELECT bundle_json AS bundleJson FROM version_bundles WHERE version_id = ? AND runtime = 'sandbox-node'")
        .bind(thread.headVersionId)
        .first<{ bundleJson: string }>();
      if (row?.bundleJson) {
        try {
          const parsed = JSON.parse(row.bundleJson) as { files?: Record<string, string> };
          if (parsed.files) files = parsed.files;
        } catch {
          // ignore
        }
      }
    }

    if (Object.keys(files).length === 0) {
      throw new ApiError(404, "当前项目暂无可导出的沙箱源码文件。");
    }

    const folder = (project.title || "lengchuang-app")
      .replace(/[\\/:*?"<>|\r\n]+/g, "-")
      .replace(/\s+/g, "-")
      .slice(0, 48) || "lengchuang-app";

    const archive: Record<string, Uint8Array> = Object.create(null);
    for (const [relPath, content] of Object.entries(files)) {
      archive[`${folder}/${relPath}`] = strToU8(content);
    }

    if (!files["README.md"]) {
      archive[`${folder}/README.md`] = strToU8(buildReadme(project.title || "棱创AI 全栈应用"));
    }
    if (!files[".gitignore"]) {
      archive[`${folder}/.gitignore`] = strToU8("node_modules/\ndist/\ndata/*.db*\n.DS_Store\n");
    }

    const zipped = zipSync(archive, { level: 6 });
    const encodedName = encodeURIComponent(`${folder}.zip`);

    return new Response(new Uint8Array(zipped), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="project.zip"; filename*=UTF-8''${encodedName}`,
        "Cache-Control": "private, no-store",
        "Content-Length": String(zipped.byteLength),
      },
    });
  });
}
