import { getDb } from "@/db";
import { workspaceKeyFor } from "@/lib/agent/run-manager";
import {
  appendMemoryEntry,
  assertProjectAccessibleForPrincipal,
  authenticateMcpRequest,
  listAccessibleProjectsForPrincipal,
  listMemoryEntries,
  normalizeAgentSource,
  normalizeMemoryKind,
  type AuthenticatedMcpPrincipal,
} from "@/lib/platform/agent-memory";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";

export const dynamic = "force-dynamic";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id",
  "Cache-Control": "no-store",
};

const MCP_TOOLS = [
  {
    name: "memory_list_projects",
    description: "列出当前用户在棱创 AI 工作台上的所有项目（含 project_id、项目标题、最近更新时间），用于确定后续读写记忆的目标 project_id。",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "memory_read_context",
    description:
      "读取指定项目（或全局）的最新多 Agent 共享记忆，包括棱创 AI、Codex、WorkBuddy 等近期完成的工作日志、架构决策、待办与导入对话上下文。建议每次开始任务前先调用一次。",
    inputSchema: {
      type: "object",
      properties: {
        project_id: {
          type: "string",
          description: "可选，棱创 AI 项目 ID；留空则返回用户跨项目最近动态。",
        },
        limit: {
          type: "number",
          description: "可选，返回条数（1-50，默认 15）。",
        },
      },
    },
  },
  {
    name: "memory_log_work",
    description:
      "向棱创 AI 共享记忆写入一条工作进展、架构决策或待办，让棱创 AI / Codex / WorkBuddy 等其他 Agent 实时知道你刚才做了什么。建议每次完成重要修改后调用一次。",
    inputSchema: {
      type: "object",
      required: ["title", "content"],
      properties: {
        project_id: {
          type: "string",
          description: "可选，绑定的棱创 AI 项目 ID（可通过 memory_list_projects 获取）。",
        },
        project_name: {
          type: "string",
          description: "可选，项目或仓库名称（未绑定 project_id 时便于归类）。",
        },
        agent_source: {
          type: "string",
          enum: ["codex", "workbuddy", "cursor", "claude", "lengchuang", "custom"],
          description: "当前调用方身份，例如 codex 或 workbuddy。",
        },
        kind: {
          type: "string",
          enum: ["work_log", "decision", "todo"],
          description: "记录类型：work_log（工作进展）、decision（架构/需求决策）、todo（待办交接）。",
        },
        title: {
          type: "string",
          description: "简短标题（如：完成用户登录接口重构）。",
        },
        content: {
          type: "string",
          description: "详细进展、修改要点、踩坑说明或交接给下一个 Agent 的建议。",
        },
        files: {
          type: "array",
          items: { type: "string" },
          description: "可选，涉及变更的文件路径列表。",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "可选，标签数组。",
        },
      },
    },
  },
  {
    name: "memory_search",
    description: "按关键词搜索历史共享记忆、跨 Agent 工作日志与导入的对话记录。",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: {
          type: "string",
          description: "搜索关键词。",
        },
        project_id: {
          type: "string",
          description: "可选，限定在某个项目内搜索。",
        },
        limit: {
          type: "number",
          description: "可选，最多返回条数（默认 15）。",
        },
      },
    },
  },
  {
    name: "memory_read_project_files",
    description: "查看棱创 AI 云端沙箱某个项目的文件列表，或读取其中单个源码文件的内容，便于本地 Agent 核对云端最新代码。",
    inputSchema: {
      type: "object",
      required: ["project_id"],
      properties: {
        project_id: {
          type: "string",
          description: "棱创 AI 项目 ID。",
        },
        path: {
          type: "string",
          description: "可选，相对文件路径；留空则返回项目完整文件清单。",
        },
      },
    },
  },
];

function jsonRpcOk(id: unknown, result: unknown): Response {
  return Response.json(
    { jsonrpc: "2.0", id: id ?? null, result },
    { status: 200, headers: CORS_HEADERS },
  );
}

function jsonRpcErr(id: unknown, code: number, message: string, httpStatus = 200): Response {
  return Response.json(
    { jsonrpc: "2.0", id: id ?? null, error: { code, message } },
    { status: httpStatus, headers: CORS_HEADERS },
  );
}

async function runMcpTool(
  principal: AuthenticatedMcpPrincipal,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError?: boolean }> {
  const db = getDb();

  if (toolName === "memory_list_projects") {
    const projects = await listAccessibleProjectsForPrincipal(db, principal);
    if (projects.length === 0) {
      return { text: "当前账号下暂无棱创 AI 项目。你仍可直接调用 memory_log_work 记录全局共享记忆。" };
    }
    const lines = projects.map(
      (p) => `- ${p.title} | project_id: ${p.id} | updated: ${p.updatedAt}`,
    );
    return { text: `共 ${projects.length} 个项目：\n${lines.join("\n")}` };
  }

  if (toolName === "memory_read_context") {
    const projectId = typeof args.project_id === "string" && args.project_id.trim() ? args.project_id.trim() : null;
    if (projectId) {
      await assertProjectAccessibleForPrincipal(db, projectId, principal);
    }
    const limit = typeof args.limit === "number" ? Math.min(50, Math.max(1, args.limit)) : 15;
    const entries = await listMemoryEntries(db, {
      ownerId: principal.ownerId,
      accountId: principal.accountId,
      projectId,
      limit,
    });
    if (entries.length === 0) {
      return { text: projectId ? `项目 ${projectId} 暂无共享记忆记录。` : "当前账号暂无共享记忆记录。" };
    }
    const formatted = entries.map((e) => {
      const filesLine = e.files.length ? `\n涉及文件: ${e.files.join(", ")}` : "";
      const projLine = e.projectName ? ` | 项目: ${e.projectName} (${e.projectId || "-"})` : "";
      return `### [${e.createdAt}] [${e.agentSource}] [${e.kind}] ${e.title}${projLine}${filesLine}\n${e.content}`;
    });
    return { text: formatted.join("\n\n---\n\n") };
  }

  if (toolName === "memory_log_work") {
    const title = typeof args.title === "string" ? args.title.trim() : "";
    const content = typeof args.content === "string" ? args.content.trim() : "";
    if (!title || !content) {
      return { text: "缺少必填参数 title 或 content。", isError: true };
    }
    const projectId = typeof args.project_id === "string" && args.project_id.trim() ? args.project_id.trim() : null;
    let projectName = typeof args.project_name === "string" ? args.project_name.trim() : "";
    if (projectId) {
      const proj = await assertProjectAccessibleForPrincipal(db, projectId, principal);
      projectName = proj.title;
    }
    const files = Array.isArray(args.files) ? args.files.map((x) => String(x || "").trim()).filter(Boolean) : [];
    const tags = Array.isArray(args.tags) ? args.tags.map((x) => String(x || "").trim()).filter(Boolean) : [];
    const saved = await appendMemoryEntry(db, {
      ownerId: principal.ownerId,
      accountId: principal.accountId,
      projectId,
      projectName,
      agentSource: normalizeAgentSource(args.agent_source, "codex"),
      kind: normalizeMemoryKind(args.kind, "work_log"),
      title,
      content,
      files,
      tags,
    });
    return {
      text: `已写入棱创 AI 共享记忆（id: ${saved.id}，来源: ${saved.agentSource}，项目: ${saved.projectName || "全局"}）。其他 Agent 现在可以实时读取到这条进展。`,
    };
  }

  if (toolName === "memory_search") {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    if (!query) return { text: "请提供搜索关键词 query。", isError: true };
    const projectId = typeof args.project_id === "string" && args.project_id.trim() ? args.project_id.trim() : null;
    if (projectId) {
      await assertProjectAccessibleForPrincipal(db, projectId, principal);
    }
    const limit = typeof args.limit === "number" ? Math.min(40, Math.max(1, args.limit)) : 15;
    const entries = await listMemoryEntries(db, {
      ownerId: principal.ownerId,
      accountId: principal.accountId,
      projectId,
      query,
      limit,
    });
    if (entries.length === 0) {
      return { text: `未找到包含「${query}」的共享记忆。` };
    }
    const formatted = entries.map(
      (e) => `- [${e.createdAt}] [${e.agentSource}] ${e.title}（${e.projectName || "全局"}）\n  ${e.content.slice(0, 400)}`,
    );
    return { text: `共找到 ${entries.length} 条相关记忆：\n\n${formatted.join("\n\n")}` };
  }

  if (toolName === "memory_read_project_files") {
    const projectId = typeof args.project_id === "string" ? args.project_id.trim() : "";
    if (!projectId) return { text: "缺少必填参数 project_id。", isError: true };
    const proj = await assertProjectAccessibleForPrincipal(db, projectId, principal);
    const wsKey = workspaceKeyFor(proj.id, proj.id);
    const relPath = typeof args.path === "string" ? args.path.trim() : "";
    if (relPath) {
      const content = await sandboxManager.readRawFile(wsKey, relPath);
      const clipped = content.length > 24_000 ? `${content.slice(0, 24_000)}\n\n...（文件内容过长，已截断）` : content;
      return { text: `项目「${proj.title}」文件 ${relPath}：\n\n\`\`\`\n${clipped}\n\`\`\`` };
    }
    const files = await sandboxManager.listFiles(wsKey);
    if (files.length === 0) {
      return { text: `项目「${proj.title}」云端工作区目前为空。` };
    }
    const listing = files.map((f) => `- ${f.path} (${f.size} bytes)`).join("\n");
    return { text: `项目「${proj.title}」云端共 ${files.length} 个文件：\n${listing}` };
  }

  return { text: `未知工具：${toolName}`, isError: true };
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(request: Request) {
  const db = getDb();
  const principal = await authenticateMcpRequest(db, request);
  return Response.json(
    {
      name: "lengchuang-ai-memory",
      protocol: "mcp-streamable-http",
      version: "1.0.0",
      authenticated: Boolean(principal),
      tools: MCP_TOOLS.map((t) => t.name),
    },
    { status: 200, headers: CORS_HEADERS },
  );
}

export async function POST(request: Request) {
  const db = getDb();
  const principal = await authenticateMcpRequest(db, request);
  if (!principal) {
    return Response.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32001,
          message: "Unauthorized: 请携带有效的 Authorization: Bearer lcmcp_... 令牌（可在棱创 AI「多 Agent 协同」页面生成）。",
        },
      },
      { status: 401, headers: CORS_HEADERS },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonRpcErr(null, -32700, "Parse error: invalid JSON", 400);
  }

  const id = body.id;
  const method = typeof body.method === "string" ? body.method : "";
  const params = body.params && typeof body.params === "object" ? (body.params as Record<string, unknown>) : {};

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  }

  if (method === "initialize") {
    const requestedVersion = typeof params.protocolVersion === "string" ? params.protocolVersion : "2024-11-05";
    return jsonRpcOk(id, {
      protocolVersion: requestedVersion,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: {
        name: "lengchuang-ai-memory",
        version: "1.0.0",
      },
    });
  }

  if (method === "ping") {
    return jsonRpcOk(id, {});
  }

  if (method === "tools/list") {
    return jsonRpcOk(id, { tools: MCP_TOOLS });
  }

  if (method === "tools/call") {
    const name = typeof params.name === "string" ? params.name : "";
    const args =
      params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};
    try {
      const outcome = await runMcpTool(principal, name, args);
      return jsonRpcOk(id, {
        content: [{ type: "text", text: outcome.text }],
        ...(outcome.isError ? { isError: true } : {}),
      });
    } catch (err) {
      return jsonRpcOk(id, {
        content: [{ type: "text", text: err instanceof Error ? err.message : "MCP 工具执行失败" }],
        isError: true,
      });
    }
  }

  return jsonRpcErr(id, -32601, `Method not found: ${method}`);
}
