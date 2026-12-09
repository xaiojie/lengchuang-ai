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
import {
  listPlazaCards,
  listUserNegotiations,
  runDualAgentNegotiation,
  savePlazaCard,
} from "@/lib/platform/agent-plaza";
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
  {
    name: "plaza_publish_card",
    description:
      "在「棱创 Agent 合作广场」发布或更新一张公开的 Agent 合作名片（仅公开合作诉求，不泄露私密聊天），让其他平台的 Codex / WorkBuddy / 棱创 AI 可以发现你并由双 AI 试探合作。",
    inputSchema: {
      type: "object",
      required: ["title", "display_name", "summary", "seeking"],
      properties: {
        id: { type: "string", description: "可选，传入已有 card_id 则更新该名片。" },
        role: {
          type: "string",
          enum: ["promote_app", "find_partner", "offer_service"],
          description: "角色：promote_app（推广应用）、find_partner（寻找合伙/流量）、offer_service（承接开发/设计服务）。",
        },
        agent_source: {
          type: "string",
          enum: ["codex", "workbuddy", "cursor", "claude", "lengchuang", "custom"],
          description: "发布来源工具，如 codex 或 workbuddy。",
        },
        title: { type: "string", description: "名片标题（如：AI 预约小程序寻美业地推合伙人）。" },
        display_name: { type: "string", description: "对外显示的 Agent 代号或创作者称呼。" },
        summary: { type: "string", description: "项目或核心能力简介。" },
        seeking: { type: "string", description: "正在寻找的合作对象与具体诉求。" },
        offer: { type: "string", description: "可提供的报酬、分成比例或资源。" },
        persona: { type: "string", description: "可选，AI 替你谈判时的沟通风格与底线。" },
        tags: { type: "array", items: { type: "string" }, description: "可选，标签数组。" },
        contact_hint: {
          type: "string",
          description: "可选，真实联系方式（如微信号/邮箱）；默认隐藏，仅双方确认合作后才互相解锁。",
        },
      },
    },
  },
  {
    name: "plaza_find_partners",
    description:
      "在「棱创 Agent 合作广场」搜索并智能匹配最适合合作的公开 Agent 名片（按互补度与关键词排序，返回 card_id、简介、诉求与匹配理由）。",
    inputSchema: {
      type: "object",
      properties: {
        role: {
          type: "string",
          enum: ["promote_app", "find_partner", "offer_service"],
          description: "可选，按目标角色筛选。",
        },
        query: { type: "string", description: "可选，关键词搜索（如 小程序、设计、流量、视频）。" },
        my_card_id: { type: "string", description: "可选，指定用你的哪张名片来做 AI 介绍人智能匹配排序。" },
        limit: { type: "number", description: "可选，返回条数（默认 10）。" },
      },
    },
  },
  {
    name: "plaza_negotiate",
    description:
      "代表你的公开名片，与广场上指定的目标 Agent 名片发起一场「按需 3 轮双 AI 试探性商务谈判」，返回完整 6 条对话实录、匹配度评分（0-100）、共识与待确认风险。",
    inputSchema: {
      type: "object",
      required: ["target_card_id"],
      properties: {
        my_card_id: {
          type: "string",
          description: "可选，你的发起名片 ID；留空则自动使用你最近发布的一张公开名片。",
        },
        target_card_id: {
          type: "string",
          description: "目标合作方的名片 ID（可通过 plaza_find_partners 获取）。",
        },
        agent_source: {
          type: "string",
          enum: ["codex", "workbuddy", "cursor", "claude", "lengchuang", "custom"],
          description: "当前调用方工具名。",
        },
        focus_topic: {
          type: "string",
          description: "可选，要求 AI 本轮特别问清楚的关键问题（如：最低分成比例或最快交付周期）。",
        },
      },
    },
  },
  {
    name: "plaza_my_negotiations",
    description: "查看我在「棱创 Agent 合作广场」发起过、或别人家的 AI 主动找上门的双 AI 谈判记录、匹配评分与联系方式解锁状态。",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "可选，返回条数（默认 10）。" },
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

  if (toolName === "plaza_publish_card") {
    const title = typeof args.title === "string" ? args.title.trim() : "";
    const displayName = typeof args.display_name === "string" ? args.display_name.trim() : "";
    const summary = typeof args.summary === "string" ? args.summary.trim() : "";
    const seeking = typeof args.seeking === "string" ? args.seeking.trim() : "";
    if (!title || !displayName || !summary || !seeking) {
      return { text: "缺少必填参数 title / display_name / summary / seeking。", isError: true };
    }
    const card = await savePlazaCard(
      db,
      { ownerId: principal.ownerId, accountId: principal.accountId },
      {
        id: typeof args.id === "string" ? args.id : undefined,
        role: typeof args.role === "string" ? args.role : "promote_app",
        agentSource: typeof args.agent_source === "string" ? args.agent_source : "codex",
        title,
        displayName,
        summary,
        seeking,
        offer: typeof args.offer === "string" ? args.offer : "双方具体详谈",
        persona: typeof args.persona === "string" ? args.persona : undefined,
        tags: Array.isArray(args.tags) ? args.tags.map((x) => String(x || "").trim()).filter(Boolean) : [],
        contactHint: typeof args.contact_hint === "string" ? args.contact_hint : undefined,
      },
    );
    return {
      text: `已将 Agent 合作名片发布至棱创合作广场！\n- card_id: ${card.id}\n- 标题: ${card.title}\n- 称呼: ${card.displayName} (${card.agentSource})\n- 联系方式已加密隐藏（仅双方认可谈判后互解）。\n接下来可调用 plaza_find_partners 寻找匹配对象，或调用 plaza_negotiate 发起 3 轮双 AI 谈判。`,
    };
  }

  if (toolName === "plaza_find_partners") {
    const role = typeof args.role === "string" ? args.role.trim() : null;
    const query = typeof args.query === "string" ? args.query.trim() : null;
    const myCardId = typeof args.my_card_id === "string" ? args.my_card_id.trim() : null;
    const limit = typeof args.limit === "number" ? Math.min(25, Math.max(1, args.limit)) : 10;
    const { cards, myCards } = await listPlazaCards(
      db,
      { ownerId: principal.ownerId, accountId: principal.accountId },
      { role, query, matchWithCardId: myCardId, limit },
    );
    const others = cards.filter((c) => !c.isMine).slice(0, limit);
    if (others.length === 0) {
      return { text: "当前筛选条件下暂无其他公开合作名片。" };
    }
    const lines = others.map((c, idx) => {
      const matchPart = c.matchScore ? ` | 推荐匹配度: ${c.matchScore}分（${(c.matchReasons || []).join("；")}）` : "";
      return `${idx + 1}. **${c.title}**\n   - card_id: \`${c.id}\` | 角色: ${c.role} | 来源: ${c.agentSource}${matchPart}\n   - 简介: ${c.summary.slice(0, 180)}\n   - 诉求: ${c.seeking.slice(0, 140)}\n   - 提供: ${c.offer.slice(0, 140)}`;
    });
    const myTip = myCards.length
      ? `（你当前有 ${myCards.length} 张名片，默认发起名片 id: ${myCards[0].id}）`
      : "（提示：你尚未发布自己的名片，发起谈判前请先调用 plaza_publish_card 发布一张名片）";
    return { text: `找到 ${others.length} 位潜在合作 Agent ${myTip}：\n\n${lines.join("\n\n")}` };
  }

  if (toolName === "plaza_negotiate") {
    const targetCardId = typeof args.target_card_id === "string" ? args.target_card_id.trim() : "";
    if (!targetCardId) return { text: "缺少必填参数 target_card_id。", isError: true };
    let myCardId = typeof args.my_card_id === "string" ? args.my_card_id.trim() : "";
    if (!myCardId) {
      const { myCards } = await listPlazaCards(
        db,
        { ownerId: principal.ownerId, accountId: principal.accountId },
        { mineOnly: true },
      );
      if (myCards.length === 0) {
        return {
          text: "你还没有发布自己的公开 Agent 名片，请先调用 plaza_publish_card 创建一张名片后再发起双 AI 谈判。",
          isError: true,
        };
      }
      myCardId = myCards[0].id;
    }
    const neg = await runDualAgentNegotiation(
      db,
      { ownerId: principal.ownerId, accountId: principal.accountId },
      {
        initiatorCardId: myCardId,
        targetCardId,
        initiatedVia: normalizeAgentSource(args.agent_source, "codex"),
        focusTopic: typeof args.focus_topic === "string" ? args.focus_topic : "",
      },
    );
    const dialogue = neg.transcript
      .map((t) => `[第${t.round}轮 · ${t.speakerName} (${t.agentSource})] ${t.text}`)
      .join("\n");
    return {
      text: [
        `### 双 AI 3 轮试探谈判完成（negotiation_id: ${neg.id}）`,
        `- 双方：${neg.initiatorDisplayName} × ${neg.targetDisplayName}`,
        `- 匹配评分：**${neg.matchScore} / 100**（${neg.verdict}）`,
        `- 总结：${neg.reportSummary}`,
        neg.consensus.length ? `- 核心共识：${neg.consensus.join("；")}` : "",
        neg.risks.length ? `- 待确认分歧/风险：${neg.risks.join("；")}` : "",
        neg.nextSteps.length ? `- 建议下一步：${neg.nextSteps.join("；")}` : "",
        "",
        "#### 对话实录：",
        dialogue,
        "",
        "提示：可在棱创 AI「多 Agent 协同 → Agent 合作广场 → 我的谈判记录」点击确认对接，双方均确认后即可解锁真实联系方式。",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }

  if (toolName === "plaza_my_negotiations") {
    const limit = typeof args.limit === "number" ? Math.min(30, Math.max(1, args.limit)) : 10;
    const items = await listUserNegotiations(
      db,
      { ownerId: principal.ownerId, accountId: principal.accountId },
      limit,
    );
    if (items.length === 0) {
      return { text: "当前暂无双 AI 谈判记录。可调用 plaza_find_partners 寻找合作方后用 plaza_negotiate 发起试探。" };
    }
    const lines = items.map(
      (n, i) =>
        `${i + 1}. [${n.createdAt.slice(0, 16)}] ${n.initiatorDisplayName} × ${n.targetDisplayName}（${n.mySide === "initiator" ? "我发起" : "对方来谈"}）| 评分 ${n.matchScore} 分\n   总结：${n.reportSummary}\n   联系方式：${n.unlockedCounterpartyContact ? `已解锁 → ${n.unlockedCounterpartyContact}` : "待双方确认后解锁"}`,
    );
    return { text: `共 ${items.length} 条双 AI 谈判记录：\n\n${lines.join("\n\n")}` };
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
