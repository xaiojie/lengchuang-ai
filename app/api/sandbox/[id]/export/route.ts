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

function buildMiniProgramReadme(title: string): string {
  return `# ${title}（微信小程序原生工程包）

本工程由 **棱创AI** 微信小程序双轨沙箱生成，采用标准微信小程序原生结构（WXML / WXSS / JS / JSON），可直接导入「微信开发者工具」进行预览、真机调试与提审发布。

## 微信开发者工具导入步骤
1. 解压本压缩包到本地任意目录。
2. 打开「微信开发者工具」→ 点击「导入项目」。
3. 项目目录选择解压后的文件夹（根目录已包含 \`project.config.json\` 与 \`app.json\`）。
4. AppID 默认使用 \`touristappid\`（测试号，免注册即可立即预览）；如需正式上线，替换为你在微信公众平台申请的小程序 AppID。
5. 如涉及后端接口调用，请将 \`app.js\` 中的 \`globalData.apiBase\` 替换为你正式部署的 HTTPS 接口域名，并在微信公众平台「开发管理 → 开发设置 → 服务器域名」中添加 \`request\` 合法域名。
`;
}

function defaultProjectConfigJson(title: string): string {
  return JSON.stringify(
    {
      description: `${title} - 棱创AI 微信小程序工程`,
      miniprogramRoot: "./",
      compileType: "miniprogram",
      appid: "touristappid",
      projectname: title.slice(0, 32) || "lengchuang-miniprogram",
      libVersion: "3.3.5",
      setting: {
        es6: true,
        postcss: true,
        minified: true,
        enhance: true,
        urlCheck: false,
      },
      condition: {},
    },
    null,
    2,
  );
}

function defaultSitemapJson(): string {
  return JSON.stringify(
    {
      desc: "关于本文件的更多信息，请参考文档 https://developers.weixin.qq.com/miniprogram/dev/framework/sitemap.html",
      rules: [{ action: "allow", page: "*" }],
    },
    null,
    2,
  );
}

export function GET(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const reqUrl = new URL(request.url);
    const threadParam = reqUrl.searchParams.get("thread") ?? undefined;
    const format = reqUrl.searchParams.get("format") ?? "fullstack";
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

    if (format === "miniprogram") {
      const mpEntries = Object.entries(files).filter(([rel]) => rel.startsWith("miniprogram/"));
      if (mpEntries.length === 0) {
        throw new ApiError(
          400,
          "当前工作区尚未生成 miniprogram/ 原生微信小程序源码目录，请先在对话中让 AI 生成微信小程序源码后再导出。",
        );
      }
      const rootFolder = `${folder}-miniprogram`;
      const relSet = new Set<string>();
      for (const [relPath, content] of mpEntries) {
        const stripped = relPath.slice("miniprogram/".length);
        if (!stripped) continue;
        relSet.add(stripped);
        archive[`${rootFolder}/${stripped}`] = strToU8(content);
      }
      if (!relSet.has("project.config.json")) {
        archive[`${rootFolder}/project.config.json`] = strToU8(defaultProjectConfigJson(project.title || "棱创小程序"));
      }
      if (!relSet.has("sitemap.json")) {
        archive[`${rootFolder}/sitemap.json`] = strToU8(defaultSitemapJson());
      }
      archive[`${rootFolder}/微信开发者工具导入说明.md`] = strToU8(buildMiniProgramReadme(project.title || "棱创小程序"));

      const zipped = zipSync(archive, { level: 6 });
      const encodedName = encodeURIComponent(`${rootFolder}.zip`);
      return new Response(new Uint8Array(zipped), {
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="miniprogram.zip"; filename*=UTF-8''${encodedName}`,
          "Cache-Control": "private, no-store",
          "Content-Length": String(zipped.byteLength),
        },
      });
    }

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
