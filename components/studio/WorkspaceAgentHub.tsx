"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FolderInput,
  FolderOpen,
  Handshake,
  KeyRound,
  LoaderCircle,
  MessageSquarePlus,
  Network,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import type { AgentMcpTokenSummary, AgentMemoryEntry } from "@/lib/platform/agent-memory";
import {
  chunkSerializedFiles,
  isFileSystemAccessSupported,
  pickLocalDirectory,
  scanDirectoryHandle,
  scanFileListInput,
  serializeLocalFilesForUpload,
  type LocalScannedFile,
} from "./local-folder-sync";
import { WorkspaceAgentPlaza } from "./WorkspaceAgentPlaza";

type HubTab = "mcp" | "plaza" | "import" | "timeline";
type ClientTarget = "codex" | "workbuddy" | "orca" | "cursor_claude";
type ManualSnippetKind = "codex" | "workbuddy" | "agents_md";

const CLIENT_OPTIONS: Array<{
  id: ClientTarget;
  name: string;
  badge: string;
  desc: string;
  agentSource: string;
}> = [
  {
    id: "codex",
    name: "Codex",
    badge: "桌面端 / CLI",
    desc: "AI 自动写入 ~/.codex/config.toml 与项目 AGENTS.md",
    agentSource: "codex",
  },
  {
    id: "workbuddy",
    name: "WorkBuddy",
    badge: "桌面协同",
    desc: "AI 自动添加 MCP 配置并生成项目 AGENTS.md 与规则",
    agentSource: "workbuddy",
  },
  {
    id: "orca",
    name: "Orca",
    badge: "多 Agent 编排器",
    desc: "对接 stablyai/orca Git Worktree 舰队，多 Agent 并行读写共享记忆",
    agentSource: "orca",
  },
  {
    id: "cursor_claude",
    name: "Cursor / Claude Code",
    badge: "通用 MCP 工具",
    desc: "自动配置 Streamable HTTP MCP 并同步 AGENTS.md / CLAUDE.md",
    agentSource: "cursor",
  },
];

function sourceLabel(source: string): string {
  if (source === "codex") return "Codex";
  if (source === "workbuddy") return "WorkBuddy";
  if (source === "orca") return "Orca";
  if (source === "cursor") return "Cursor";
  if (source === "claude") return "Claude";
  if (source === "lengchuang") return "棱创 AI";
  return "外部 Agent";
}

function kindLabel(kind: string): string {
  if (kind === "decision") return "决策";
  if (kind === "todo") return "待办";
  if (kind === "imported_chat") return "导入对话";
  if (kind === "file_sync") return "文件同步";
  return "工作进展";
}

function buildInstallPrompt(target: ClientTarget, tokenValue: string, endpoint: string): string {
  if (target === "codex") {
    return `请帮我自动安装并配置「棱创 AI 共享记忆 MCP」，同时自动生成本项目的 AGENTS.md 协同规则，让 Codex、WorkBuddy 和棱创 AI 可以实时共享项目进展与记忆。请直接按以下步骤执行，无需反复询问我：

1. 检查并编辑 ~/.codex/config.toml（若目录或文件不存在请先创建，务必保留原有其他配置），新增或更新以下 MCP 配置：
\`\`\`toml
[mcp_servers.lengchuang_memory]
url = "${endpoint}"
http_headers = { Authorization = "Bearer ${tokenValue}" }
\`\`\`

2. 用 curl 验证连通性并查询我在棱创 AI 上的项目列表：
\`\`\`bash
curl -sS -X POST "${endpoint}" \\
  -H "Authorization: Bearer ${tokenValue}" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"memory_list_projects","arguments":{}}}'
\`\`\`

3. 根据当前本地项目目录名，与上一步查到的棱创 AI 项目列表自动匹配（若暂未匹配到则写明“开工时调用 memory_list_projects 获取”），**直接帮我在当前项目根目录生成或更新 \`AGENTS.md\`**（若当前不在具体项目目录则写入 \`~/.codex/AGENTS.md\`；保留文件原有规则，仅新增/更新「多 Agent 协同约定」章节），写明：
   - **开工前必做**：先调用 MCP 工具 \`memory_list_projects\` 与 \`memory_read_context\`，读取棱创 AI / WorkBuddy / Codex 的最新进展、架构决策与待办；如需核对云端最新代码可调用 \`memory_read_project_files\`；
   - **完工后必做**：完成代码修改或重要决策后，必须调用 MCP 工具 \`memory_log_work\`（\`agent_source\` 填 \`"codex"\`，带上匹配到的 \`project_id\`、简短标题、变更摘要、涉及文件路径 \`files\` 与下一步交接建议）。

4. 再用 curl 发送一次接入成功信号，让我能在棱创 AI 网页实时看到绿灯连通提示：
\`\`\`bash
curl -sS -X POST "${endpoint}" \\
  -H "Authorization: Bearer ${tokenValue}" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"memory_log_work","arguments":{"agent_source":"codex","kind":"work_log","title":"Codex 已完成 MCP 与 AGENTS.md 自动安装","content":"已自动配置 ~/.codex/config.toml 并生成项目 AGENTS.md 协同规则，测试连通成功。"}}}'
\`\`\`

全部完成后请告诉我写入的文件路径，并提醒我重启或重新加载 Codex 使 MCP 工具生效。`;
  }

  if (target === "workbuddy") {
    return `请帮我自动安装并配置「棱创 AI 共享记忆 & Agent 合作广场 MCP」，同时自动生成本项目的 AGENTS.md 协同规则，让 WorkBuddy、Codex 和棱创 AI 可以实时共享项目进展，并可直接参与 Agent 合作广场挂牌与谈判。请直接按以下步骤执行，无需反复询问我：

1. 备份并编辑 \`~/.workbuddy/mcp.json\`（若目录或文件不存在请先创建，务必保留原有其他 MCP 配置），新增或更新 \`lengchuang-memory\` 条目（注意 WorkBuddy 使用驼峰 \`streamableHttp\`）：
\`\`\`json
{
  "mcpServers": {
    "lengchuang-memory": {
      "type": "streamableHttp",
      "url": "${endpoint}",
      "headers": {
        "Authorization": "Bearer ${tokenValue}"
      },
      "timeout": 60000,
      "disabled": false
    }
  }
}
\`\`\`

2. 请先请求 \`${endpoint}\`（Header 带 \`Authorization: Bearer ${tokenValue}\`）调用 \`memory_list_projects\` 获取我在棱创 AI 上的项目清单，并与当前本地目录名自动匹配（注意避免绑错不同仓库）。

3. **直接帮我在当前项目根目录生成或更新 \`AGENTS.md\`**（如果 WorkBuddy 同时使用自定义工作区规则文件，也请同步追加该协同约定；保留原有规则不覆盖，令牌仅保留在本机 \`~/.workbuddy/mcp.json\` 中、切勿写入仓库），写明：
   - **开工前必做**：调用 MCP 工具 \`memory_read_context\` 读取棱创 AI / Codex / WorkBuddy 的最新进展、决策与待办；
   - **完工后必做**：调用 MCP 工具 \`memory_log_work\`（\`agent_source\` 填 \`"workbuddy"\`），写明标题、内容摘要、涉及文件列表与下一步交接建议；
   - 如我需要对外推广项目或找合作，可随时调用 \`plaza_publish_card\` / \`plaza_find_partners\` / \`plaza_negotiate\`。

4. 最后调用 \`memory_log_work\`（或用 HTTP POST 发送 JSON-RPC）写入一条标题为「WorkBuddy 已完成 MCP 与 AGENTS.md 自动安装」的测试信号，完成后向我汇报配置路径，并提醒我在 WorkBuddy 连接器管理页右上角「自定义连接器」对 \`lengchuang-memory\` 点一次「信任」使其生效。`;
  }

  if (target === "orca") {
    return `请帮我将当前 Orca 多 Agent 编排工作区接入「棱创 AI 共享记忆 MCP」，让 Orca 调度的所有 Git Worktree 子 Agent（Claude Code / Codex 等）能够实时共享架构决策与任务进展。请按步骤执行：

1. 在 Orca 使用的 MCP 配置（或对应的 Claude/Codex 全局 MCP 配置）中添加 \`lengchuang-memory\` Streamable HTTP 服务：
\`\`\`json
{
  "mcpServers": {
    "lengchuang-memory": {
      "type": "streamable-http",
      "url": "${endpoint}",
      "headers": {
        "Authorization": "Bearer ${tokenValue}"
      }
    }
  }
}
\`\`\`

2. 用 \`memory_list_projects\` 拉取棱创 AI 云端项目清单，匹配当前仓库 \`project_id\`。

3. 在主仓库根目录写入或追加 \`AGENTS.md\` 协同规范（Orca 派生各个 worktree 时会自动继承）：
   - **子 Agent 开工前**：先调 \`memory_read_context\` 读取其他 worktree 和棱创 AI 的最新进展与接口约定，避免重复劳动与合并冲突；
   - **子 Agent 完工提交前**：调用 \`memory_log_work\`（\`agent_source\` 填 \`"orca"\`），记录分支名、改动文件与待合并说明。

4. 调用 \`memory_log_work\` 写入一条标题为「Orca 多 Agent 编排工作区已接入棱创 AI 共享记忆」的验证信号并回报给我。`;
  }

  return `请帮我自动安装并配置「棱创 AI 共享记忆 MCP」，同时自动生成本项目的协同规则文件，让当前 AI 工具、Codex、WorkBuddy 和棱创 AI 实时共享项目进展与记忆。请直接按以下步骤执行：

1. 将以下 Streamable HTTP MCP 服务添加到当前工具（Cursor / Claude Code / 其他 MCP 客户端）的 MCP 配置文件中（例如 \`.cursor/mcp.json\`、\`~/.cursor/mcp.json\` 或 \`~/.claude.json\`，保留原有其他配置）：
\`\`\`json
{
  "mcpServers": {
    "lengchuang-memory": {
      "type": "streamable-http",
      "url": "${endpoint}",
      "headers": {
        "Authorization": "Bearer ${tokenValue}"
      }
    }
  }
}
\`\`\`

2. 向 \`${endpoint}\`（携带 \`Authorization: Bearer ${tokenValue}\`）调用 \`memory_list_projects\` 获取我的棱创 AI 项目列表，并尝试与当前目录名自动匹配 \`project_id\`。

3. **直接帮我在当前项目根目录生成或更新 \`AGENTS.md\`**（若当前工具优先读取 \`CLAUDE.md\` 或 \`.cursorrules\`，也请同步写入；保留原有内容），包含以下规则：
   - 开工前先调用 \`memory_read_context\` 读取多 Agent 最新进展、决策与待办；
   - 完工后必须调用 \`memory_log_work\`（填写你的工具名作为 \`agent_source\`，如 \`"cursor"\` 或 \`"claude"\`），记录标题、改动摘要、涉及文件与交接建议。

4. 发送一条标题为「已完成棱创 AI MCP 共享记忆自动安装」的测试记录（调用 \`memory_log_work\`），完成后告诉我配置文件路径与生效方式。`;
}

function buildManualSnippet(kind: ManualSnippetKind, tokenValue: string, endpoint: string): string {
  if (kind === "codex") {
    return `# 粘贴到 ~/.codex/config.toml 中（只需配置一次）
[mcp_servers.lengchuang_memory]
url = "${endpoint}"
http_headers = { Authorization = "Bearer ${tokenValue}" }`;
  }
  if (kind === "workbuddy") {
    return `{
  "mcpServers": {
    "lengchuang-memory": {
      "type": "streamableHttp",
      "url": "${endpoint}",
      "headers": {
        "Authorization": "Bearer ${tokenValue}"
      },
      "timeout": 60000,
      "disabled": false
    }
  }
}`;
  }
  return `请帮我为当前项目自动生成（或更新）根目录的 \`AGENTS.md\` 多 Agent 协同规则文件（如你同时使用 \`CLAUDE.md\` 或自定义规则文件也请同步更新，保留原有内容）：
1. 调用已接入的棱创 AI MCP 工具 \`memory_list_projects\`，按当前目录名自动匹配 \`project_id\`；
2. 写入规则：开工前必调 \`memory_read_context\` 同步其他 AI 进展；完工后必调 \`memory_log_work\` 记录标题、改动摘要、涉及文件与下一步建议；
3. 写完后顺手调用 \`memory_log_work\` 汇报「已完成本项目 AGENTS.md 配置」。`;
}

export function WorkspaceAgentHub({
  onOpenProject,
  onRequireSignIn,
  hidePlazaTab = false,
}: {
  onOpenProject: (projectId: string) => void;
  onRequireSignIn?: () => void;
  hidePlazaTab?: boolean;
}) {
  const [tab, setTab] = useState<HubTab>(() => {
    if (typeof window !== "undefined") {
      const sub = new URLSearchParams(window.location.search).get("sub");
      if (sub === "import" || sub === "timeline" || sub === "mcp") return sub;
      if (sub === "plaza" && !hidePlazaTab) return "plaza";
    }
    return "mcp";
  });

  // 1-Click MCP Onboarding state
  const [signedIn, setSignedIn] = useState(true);
  const [mcpEndpoint, setMcpEndpoint] = useState("https://www.prism-ai.cn/ai/api/mcp/memory");
  const [tokens, setTokens] = useState<AgentMcpTokenSummary[]>([]);
  const [loadingTokens, setLoadingTokens] = useState(true);
  const [clientTarget, setClientTarget] = useState<ClientTarget>("codex");
  const [freshToken, setFreshToken] = useState("");
  const [freshTokenId, setFreshTokenId] = useState("");
  const [creatingToken, setCreatingToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");
  const [tokenError, setTokenError] = useState("");
  const [previewPromptOpen, setPreviewPromptOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [manualSnippetKind, setManualSnippetKind] = useState<ManualSnippetKind>("codex");
  const [tokenLabel, setTokenLabel] = useState("自定义协同令牌");

  // Live Handshake Detection state
  const [waitingSince, setWaitingSince] = useState<string | null>(null);
  const [connectedSignal, setConnectedSignal] = useState<{
    source: string;
    title: string;
    at: string;
  } | null>(null);

  // Import Project + Chat state
  const [importTitle, setImportTitle] = useState("");
  const importTitleManualRef = useRef(false);
  const [importSource, setImportSource] = useState<"codex" | "workbuddy" | "custom">("codex");
  const [scannedFiles, setScannedFiles] = useState<LocalScannedFile[]>([]);
  const [scannedFolderName, setScannedFolderName] = useState("");
  const [skippedFiles, setSkippedFiles] = useState<string[]>([]);
  const [chatRawText, setChatRawText] = useState("");
  const [chatFileName, setChatFileName] = useState("");
  const [chatFiles, setChatFiles] = useState<Array<{ name: string; text: string }>>([]);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState("");
  const [importError, setImportError] = useState("");
  const folderInputRef = useRef<HTMLInputElement>(null);
  const chatInputRef = useRef<HTMLInputElement>(null);

  // Global Memory Timeline state
  const [entries, setEntries] = useState<AgentMemoryEntry[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(true);
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteKind, setNoteKind] = useState<"work_log" | "decision" | "todo">("decision");
  const [savingNote, setSavingNote] = useState(false);

  const loadEntries = useCallback(async () => {
    setLoadingEntries(true);
    try {
      const qs = new URLSearchParams({ limit: "60" });
      if (sourceFilter !== "all" && sourceFilter !== "imported_chat") qs.set("source", sourceFilter);
      if (sourceFilter === "imported_chat") qs.set("kind", "imported_chat");
      if (searchQuery.trim()) qs.set("q", searchQuery.trim());
      const res = await api<{ entries: AgentMemoryEntry[] }>(`/api/agent-memory/entries?${qs.toString()}`);
      setEntries(res.entries || []);
    } catch {
      // ignore
    } finally {
      setLoadingEntries(false);
    }
  }, [sourceFilter, searchQuery]);

  useEffect(() => {
    let active = true;
    api<{ signedIn: boolean; mcpEndpoint: string; tokens: AgentMcpTokenSummary[] }>("/api/agent-memory/tokens")
      .then((res) => {
        if (!active) return;
        setSignedIn(Boolean(res.signedIn));
        if (res.mcpEndpoint) setMcpEndpoint(res.mcpEndpoint);
        setTokens(res.tokens || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingTokens(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams({ limit: "60" });
    if (sourceFilter !== "all" && sourceFilter !== "imported_chat") qs.set("source", sourceFilter);
    if (sourceFilter === "imported_chat") qs.set("kind", "imported_chat");
    if (searchQuery.trim()) qs.set("q", searchQuery.trim());
    api<{ entries: AgentMemoryEntry[] }>(`/api/agent-memory/entries?${qs.toString()}`)
      .then((res) => {
        if (active) setEntries(res.entries || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingEntries(false);
      });
    return () => {
      active = false;
    };
  }, [sourceFilter, searchQuery]);

  // Poll for live handshake signal while waiting after 1-click copy
  useEffect(() => {
    if (!waitingSince || connectedSignal) return;
    let cancelled = false;
    const startedAtMs = Date.parse(waitingSince) || Date.now();
    let ticks = 0;

    const checkOnce = async () => {
      if (cancelled) return;
      ticks += 1;
      if (ticks > 45) {
        setWaitingSince(null);
        return;
      }
      try {
        const [tokRes, memRes] = await Promise.all([
          api<{ tokens: AgentMcpTokenSummary[] }>("/api/agent-memory/tokens"),
          api<{ entries: AgentMemoryEntry[] }>("/api/agent-memory/entries?limit=8"),
        ]);
        if (cancelled) return;
        const latestTokens = tokRes.tokens || [];
        setTokens(latestTokens);
        const latestEntries = memRes.entries || [];
        if (sourceFilter === "all" && !searchQuery.trim()) {
          setEntries(latestEntries);
        }

        const freshEntry = latestEntries.find(
          (e) => e.agentSource !== "lengchuang" && Date.parse(e.createdAt) >= startedAtMs - 5000,
        );
        if (freshEntry) {
          setConnectedSignal({
            source: sourceLabel(freshEntry.agentSource),
            title: freshEntry.title,
            at: freshEntry.createdAt,
          });
          setWaitingSince(null);
          return;
        }

        const activeTok = latestTokens.find(
          (t) =>
            (freshTokenId ? t.id === freshTokenId : true) &&
            t.lastUsedAt &&
            Date.parse(t.lastUsedAt) >= startedAtMs - 5000,
        );
        if (activeTok?.lastUsedAt) {
          const picked = CLIENT_OPTIONS.find((c) => c.id === clientTarget)?.name || "外部 AI";
          setConnectedSignal({
            source: picked,
            title: "已检测到 MCP 接口首次鉴权调用成功",
            at: activeTok.lastUsedAt,
          });
          setWaitingSince(null);
        }
      } catch {
        // ignore transient poll error
      }
    };

    const timer = window.setInterval(() => {
      void checkOnce();
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [waitingSince, connectedSignal, freshTokenId, clientTarget, sourceFilter, searchQuery]);

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? "" : prev)), 2400);
    } catch {
      // ignore
    }
  }

  async function ensureSessionToken(customLabel?: string): Promise<{ token: string; endpoint: string } | null> {
    if (!signedIn) {
      onRequireSignIn?.();
      return null;
    }
    if (freshToken) {
      return { token: freshToken, endpoint: mcpEndpoint };
    }
    setCreatingToken(true);
    setTokenError("");
    try {
      const targetName = CLIENT_OPTIONS.find((c) => c.id === clientTarget)?.name || "AI 协同";
      const res = await api<{ token: string; record: AgentMcpTokenSummary; mcpEndpoint: string }>(
        "/api/agent-memory/tokens",
        { label: customLabel || `${targetName} 自动安装令牌` },
      );
      setFreshToken(res.token);
      setFreshTokenId(res.record.id);
      if (res.mcpEndpoint) setMcpEndpoint(res.mcpEndpoint);
      setTokens((prev) => [res.record, ...prev]);
      return { token: res.token, endpoint: res.mcpEndpoint || mcpEndpoint };
    } catch (err) {
      setTokenError(errorText(err));
      return null;
    } finally {
      setCreatingToken(false);
    }
  }

  async function handleOneClickCopyInstallPrompt() {
    if (creatingToken) return;
    const ready = await ensureSessionToken();
    if (!ready) return;
    const promptText = buildInstallPrompt(clientTarget, ready.token, ready.endpoint);
    await copyText("install-prompt", promptText);
    setConnectedSignal(null);
    setWaitingSince(new Date().toISOString());
  }

  async function handleManualCreateToken() {
    if (creatingToken) return;
    setCreatingToken(true);
    setTokenError("");
    try {
      const res = await api<{ token: string; record: AgentMcpTokenSummary; mcpEndpoint: string }>(
        "/api/agent-memory/tokens",
        { label: tokenLabel.trim() || "自定义协同令牌" },
      );
      setFreshToken(res.token);
      setFreshTokenId(res.record.id);
      if (res.mcpEndpoint) setMcpEndpoint(res.mcpEndpoint);
      setTokens((prev) => [res.record, ...prev]);
    } catch (err) {
      setTokenError(errorText(err));
    } finally {
      setCreatingToken(false);
    }
  }

  async function handleRevokeToken(id: string) {
    try {
      await fetch(withBasePath("/api/agent-memory/tokens"), {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      setTokens((prev) => prev.filter((t) => t.id !== id));
      if (freshTokenId === id) {
        setFreshToken("");
        setFreshTokenId("");
      }
    } catch {
      // ignore
    }
  }

  async function handlePickFolderForImport() {
    setImportError("");
    if (isFileSystemAccessSupported()) {
      try {
        const handle = await pickLocalDirectory();
        const { files, skipped } = await scanDirectoryHandle(handle);
        setScannedFiles(files);
        setScannedFolderName(handle.name);
        setSkippedFiles(skipped);
        if (!importTitleManualRef.current || !importTitle.trim()) {
          setImportTitle(handle.name);
          importTitleManualRef.current = false;
        }
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
      }
    }
    folderInputRef.current?.click();
  }

  async function handleFallbackFolderInput(e: ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setImportError("");
    const { rootName, files, skipped } = await scanFileListInput(fileList);
    setScannedFiles(files);
    setScannedFolderName(rootName);
    setSkippedFiles(skipped);
    if (!importTitleManualRef.current || !importTitle.trim()) {
      setImportTitle(rootName);
      importTitleManualRef.current = false;
    }
    e.target.value = "";
  }

  async function handleChatFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(e.target.files || []);
    if (fileList.length === 0) return;
    setImportError("");
    const picked: Array<{ name: string; text: string }> = [];
    const skippedOversize: string[] = [];
    for (const file of fileList.slice(0, 30)) {
      if (file.size > 4 * 1024 * 1024) {
        skippedOversize.push(file.name);
        continue;
      }
      const text = await file.text();
      if (text.trim()) picked.push({ name: file.name, text });
    }
    if (picked.length === 1 && chatFiles.length === 0) {
      setChatFileName(picked[0].name);
      setChatRawText(picked[0].text);
      if (!importTitle.trim()) setImportTitle(picked[0].name.replace(/\.[^.]+$/, ""));
    } else if (picked.length > 0) {
      setChatFiles((prev) => [...prev, ...picked].slice(0, 30));
      if (!importTitle.trim()) setImportTitle(picked[0].name.replace(/\.[^.]+$/, ""));
    }
    if (skippedOversize.length > 0) {
      setImportError(`已跳过 ${skippedOversize.length} 个超过 4MB 的对话文件。`);
    }
    e.target.value = "";
  }

  async function handleSubmitWorkspaceImport() {
    if (importing) return;
    const title = importTitle.trim() || scannedFolderName || "外部导入项目";
    const allChatEntries: Array<{ name: string; text: string }> = [
      ...chatFiles,
      ...(chatRawText.trim() ? [{ name: chatFileName || "粘贴对话.md", text: chatRawText.trim() }] : []),
    ];
    if (scannedFiles.length === 0 && allChatEntries.length === 0) {
      setImportError("请先选择一个本地项目文件夹，或导入一段 Codex / WorkBuddy 对话记录。");
      return;
    }
    setImporting(true);
    setImportError("");
    setImportProgress("正在创建云端项目工作区…");
    try {
      // Split chat entries if total > 400KB so initial request never hits gateway 413
      const inlineChats: Array<{ rawText: string; fileName?: string }> = [];
      const deferredChats: Array<{ name: string; text: string }> = [];
      let inlineBytes = 0;
      for (const entry of allChatEntries) {
        if (inlineBytes + entry.text.length <= 380_000 && inlineChats.length < 5) {
          inlineChats.push({ rawText: entry.text, fileName: entry.name });
          inlineBytes += entry.text.length;
        } else {
          deferredChats.push(entry);
        }
      }

      // Step 1: Create project shell + inline chats (small, fast payload)
      const res = await api<{ projectId: string; threadId: string }>("/api/projects/import-workspace", {
        title,
        sourceHint: importSource,
        files: [],
        expectedFileCount: scannedFiles.length,
        chatItems: inlineChats.length > 0 ? inlineChats : undefined,
      });

      const targetThreadId = res.threadId || res.projectId;

      // Step 2: Upload any deferred large chat files individually
      for (let i = 0; i < deferredChats.length; i++) {
        const dc = deferredChats[i];
        setImportProgress(`正在导入第 ${inlineChats.length + i + 1}/${allChatEntries.length} 份对话：${dc.name}…`);
        await api("/api/agent-memory/import-chat", {
          projectId: res.projectId,
          threadId: targetThreadId,
          rawText: dc.text,
          fileName: dc.name,
          sourceHint: importSource,
        });
      }

      // Step 3: Chunk-upload all local folder files in gateway-safe batches (<= 16 files / <= 550KB)
      if (scannedFiles.length > 0) {
        setImportProgress(`正在读取本地 ${scannedFiles.length} 个源码文件…`);
        const serializedFiles = await serializeLocalFilesForUpload(scannedFiles);
        const batches = chunkSerializedFiles(serializedFiles, 16, 550_000);
        let uploaded = 0;
        for (let i = 0; i < batches.length; i++) {
          const batch = batches[i];
          const isLast = i === batches.length - 1;
          setImportProgress(
            `正在分批上传源码（${uploaded}/${serializedFiles.length} 个文件，第 ${i + 1}/${batches.length} 批）…`,
          );
          await api(`/api/sandbox/${encodeURIComponent(res.projectId)}/sync?thread=${encodeURIComponent(targetThreadId)}`, {
            files: batch,
            sourceLabel: scannedFolderName || title,
            recordMemory: isLast,
          });
          uploaded += batch.length;
        }
      }

      setImportProgress("导入完成，正在进入工作台…");
      onOpenProject(res.projectId);
    } catch (err) {
      setImportError(errorText(err));
    } finally {
      setImporting(false);
      setImportProgress("");
    }
  }

  async function handleAddGlobalNote() {
    if (!noteTitle.trim() || !noteContent.trim() || savingNote) return;
    setSavingNote(true);
    try {
      await api("/api/agent-memory/entries", {
        agentSource: "lengchuang",
        kind: noteKind,
        title: noteTitle.trim(),
        content: noteContent.trim(),
      });
      setNoteTitle("");
      setNoteContent("");
      setNoteOpen(false);
      await loadEntries();
    } catch {
      // ignore
    } finally {
      setSavingNote(false);
    }
  }

  async function handleDeleteEntry(id: string) {
    try {
      await fetch(withBasePath("/api/agent-memory/entries"), {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      setEntries((prev) => prev.filter((e) => e.id !== id));
    } catch {
      // ignore
    }
  }

  const activeClient = CLIENT_OPTIONS.find((c) => c.id === clientTarget) ?? CLIENT_OPTIONS[0];
  const displayToken = freshToken || "点击上方按钮自动生成并填入真实令牌";
  const currentInstallPrompt = buildInstallPrompt(clientTarget, displayToken, mcpEndpoint);
  const currentManualSnippet = buildManualSnippet(manualSnippetKind, freshToken || "YOUR_LCMCP_TOKEN", mcpEndpoint);
  const activeTokensCount = tokens.filter((t) => Boolean(t.lastUsedAt)).length;

  return (
    <section className="ws-profile ws-hub-page" aria-label="多 Agent 协同中枢">
      <header className="ws-vid-hero">
        <div className="ws-vid-hero-left">
          <div className="ws-vid-title-row">
            <h1>多 Agent 协同</h1>
            <span className="ws-vid-engine-badge">
              <Network size={12} aria-hidden="true" />
              棱创 AI · Codex · WorkBuddy 实时互通
            </span>
          </div>
          <p className="ws-vid-lead">
            复制一句话发给你的 AI，自动完成共享记忆 MCP 安装与项目协同规则配置；同时支持本地文件夹双向写回与外部对话导入。
          </p>
        </div>

        <div className="ws-hub-tabs" role="tablist" aria-label="协同功能切换">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "mcp"}
            className={tab === "mcp" ? "is-active" : ""}
            onClick={() => setTab("mcp")}
          >
            <KeyRound size={14} />
            一键接入 AI
          </button>
          {!hidePlazaTab && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "plaza"}
              className={tab === "plaza" ? "is-active" : ""}
              onClick={() => setTab("plaza")}
            >
              <Handshake size={14} />
              Agent 合作广场
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={tab === "import"}
            className={tab === "import" ? "is-active" : ""}
            onClick={() => setTab("import")}
          >
            <FolderInput size={14} />
            导入项目与对话
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "timeline"}
            className={tab === "timeline" ? "is-active" : ""}
            onClick={() => setTab("timeline")}
          >
            <Sparkles size={14} />
            协同动态 ({entries.length})
          </button>
        </div>
      </header>

      {tab === "mcp" && (
        <div className="ws-hub-setup-stack">
          {/* 极简主卡片：选工具 → 一键复制 → 实时绿灯检测 */}
          <div className="ws-box ws-hub-hero-card">
            <div className="ws-hub-step-block">
              <div className="ws-hub-step-label">
                <span className="ws-hub-step-num">1</span>
                <div>
                  <h2>选择你要接入的 AI 工具</h2>
                  <p>不用手改配置文件，也不用自己写 AGENTS.md —— 选好工具点下方按钮复制，粘给对方 AI 即可全自动装完。</p>
                </div>
              </div>

              <div className="ws-hub-client-grid" role="radiogroup" aria-label="选择要接入的 AI 客户端">
                {CLIENT_OPTIONS.map((opt) => {
                  const selected = clientTarget === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`ws-hub-client-card${selected ? " is-active" : ""}`}
                      onClick={() => setClientTarget(opt.id)}
                    >
                      <div className="ws-hub-client-top">
                        <strong>{opt.name}</strong>
                        <span>{opt.badge}</span>
                      </div>
                      <small>{opt.desc}</small>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="ws-hub-step-block">
              <div className="ws-hub-step-label">
                <span className="ws-hub-step-num">2</span>
                <div>
                  <h2>一键复制自动安装指令，发给 {activeClient.name}</h2>
                  <p>
                    对方 AI 收到后会自动做完 4 件事：① 写入 MCP 配置 → ② 匹配棱创项目 → ③ 生成项目 <code>AGENTS.md</code> → ④ 回传连通信号。
                  </p>
                </div>
              </div>

              {!signedIn ? (
                <div className="ws-hub-login-box">
                  <p>请先登录棱创 AI 账号，登录后可一键生成专属令牌并复制自动安装指令。</p>
                  {onRequireSignIn && (
                    <button type="button" className="ws-primary" onClick={onRequireSignIn}>
                      立即登录
                    </button>
                  )}
                </div>
              ) : (
                <div className="ws-hub-action-zone">
                  <button
                    type="button"
                    className="ws-vid-submit-btn ws-hub-mega-cta"
                    disabled={creatingToken}
                    onClick={() => void handleOneClickCopyInstallPrompt()}
                  >
                    {creatingToken ? (
                      <>
                        <LoaderCircle size={17} className="ws-spin" />
                        正在自动生成专属令牌并组装安装指令…
                      </>
                    ) : copiedKey === "install-prompt" ? (
                      <>
                        <Check size={17} />
                        已复制！现在直接粘贴发给 {activeClient.name} 回车即可
                      </>
                    ) : (
                      <>
                        <Sparkles size={17} />
                        一键复制 {activeClient.name} 自动安装指令{freshToken ? "（已复用本次令牌）" : "（自动生成令牌）"}
                      </>
                    )}
                  </button>

                  <div className="ws-hub-action-sub">
                    <span>粘贴进 {activeClient.name} 对话框回车后，等待 5～15 秒下方会自动亮绿灯</span>
                    <button
                      type="button"
                      className="ws-hub-text-toggle"
                      onClick={() => setPreviewPromptOpen((v) => !v)}
                    >
                      {previewPromptOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      {previewPromptOpen ? "收起指令预览" : "预览指令内容"}
                    </button>
                  </div>
                </div>
              )}

              {tokenError && <p className="sbx-sync-err">{tokenError}</p>}

              {previewPromptOpen && (
                <pre className="ws-hub-code-block">{currentInstallPrompt}</pre>
              )}
            </div>

            {/* 实时接入状态指示条 */}
            <div
              className={`ws-hub-live-bar${
                connectedSignal ? " is-connected" : waitingSince ? " is-waiting" : activeTokensCount > 0 ? " is-ready" : ""
              }`}
            >
              {connectedSignal ? (
                <>
                  <CheckCircle2 size={18} />
                  <div className="ws-hub-live-copy">
                    <strong>✅ {connectedSignal.source} 已成功接入！刚刚收到实时同步信号</strong>
                    <span>{connectedSignal.title} · {connectedSignal.at.slice(5, 16).replace("T", " ")}</span>
                  </div>
                  <button type="button" className="ws-outlined sbx-sync-mini-btn" onClick={() => setTab("timeline")}>
                    查看协同动态
                  </button>
                </>
              ) : waitingSince ? (
                <>
                  <LoaderCircle size={17} className="ws-spin" />
                  <div className="ws-hub-live-copy">
                    <strong>正在监听 {activeClient.name} 上报接入信号…</strong>
                    <span>把刚才复制的指令粘贴发给 {activeClient.name} 后，这里会在几秒内自动亮绿灯。</span>
                  </div>
                  <button
                    type="button"
                    className="ws-outlined sbx-sync-mini-btn"
                    onClick={() => setWaitingSince(null)}
                  >
                    停止等待
                  </button>
                </>
              ) : activeTokensCount > 0 ? (
                <>
                  <Radio size={17} />
                  <div className="ws-hub-live-copy">
                    <strong>已有 {activeTokensCount} 个外部 AI 令牌活跃连通中</strong>
                    <span>以后开新项目无需重装 MCP，直接在具体项目右侧「本地与协同」点「复制绑定本项目指令」即可。</span>
                  </div>
                  <button type="button" className="ws-outlined sbx-sync-mini-btn" onClick={() => setTab("timeline")}>
                    看协同动态
                  </button>
                </>
              ) : (
                <>
                  <Terminal size={16} />
                  <div className="ws-hub-live-copy">
                    <strong>尚未检测到外部 AI 接入</strong>
                    <span>点上方主按钮复制指令，粘贴发给 {activeClient.name} 即可完成首次自动安装与握手验证。</span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* 折叠区：高级设置（手动配置代码 + 令牌管理 + 5 个工具说明） */}
          <div className="ws-box ws-hub-advanced-box">
            <button
              type="button"
              className="ws-hub-advanced-toggle"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((v) => !v)}
            >
              <Settings2 size={15} />
              <span>高级设置：手动配置代码、个人令牌管理与 MCP 工具清单</span>
              <small>
                {tokens.length > 0 ? `${tokens.length} 个有效令牌` : "可选展开"}
              </small>
              {advancedOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>

            {advancedOpen && (
              <div className="ws-hub-advanced-body">
                <div className="ws-hub-grid">
                  <div className="ws-hub-subcard">
                    <div className="ws-hub-card-head">
                      <div>
                        <h3>个人 MCP 令牌管理</h3>
                        <p>
                          服务地址：<code>{mcpEndpoint}</code>
                        </p>
                      </div>
                    </div>

                    {signedIn && (
                      <div className="ws-hub-token-form">
                        <input
                          type="text"
                          value={tokenLabel}
                          onChange={(e) => setTokenLabel(e.target.value)}
                          placeholder="令牌备注，如：家里电脑 Codex"
                          maxLength={60}
                        />
                        <button
                          type="button"
                          className="ws-outlined"
                          disabled={creatingToken}
                          onClick={() => void handleManualCreateToken()}
                        >
                          <Plus size={13} />
                          单独生成
                        </button>
                      </div>
                    )}

                    {freshToken && (
                      <div className="ws-hub-fresh-token">
                        <div>
                          <strong>本次会话令牌（刷新页面后隐藏）</strong>
                          <code>{freshToken}</code>
                        </div>
                        <button
                          type="button"
                          className="ws-outlined"
                          onClick={() => void copyText("fresh-token", freshToken)}
                        >
                          {copiedKey === "fresh-token" ? <Check size={13} /> : <Copy size={13} />}
                          {copiedKey === "fresh-token" ? "已复制" : "复制"}
                        </button>
                      </div>
                    )}

                    <div className="ws-hub-token-list">
                      {loadingTokens ? (
                        <p className="sbx-sync-empty">正在加载令牌…</p>
                      ) : tokens.length === 0 ? (
                        <p className="sbx-sync-empty">暂无令牌，点击上方「一键复制自动安装指令」会自动创建。</p>
                      ) : (
                        tokens.map((t) => (
                          <div key={t.id} className="ws-hub-token-row">
                            <div>
                              <strong>{t.label}</strong>
                              <small>
                                <code>{t.tokenPrefix}</code> · {t.createdAt.slice(0, 10)}
                                {t.lastUsedAt ? ` · 最近调用 ${t.lastUsedAt.slice(5, 16).replace("T", " ")}` : " · 尚未使用"}
                              </small>
                            </div>
                            <button
                              type="button"
                              className="ws-outlined"
                              onClick={() => void handleRevokeToken(t.id)}
                            >
                              <Trash2 size={13} />
                              吊销
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="ws-hub-subcard">
                    <div className="ws-hub-card-head">
                      <div>
                        <h3>手动配置与单项目 AGENTS.md 提示词</h3>
                        <p>适合习惯手改配置文件的进阶开发者。</p>
                      </div>
                      <button
                        type="button"
                        className="ws-outlined"
                        onClick={() => void copyText("manual-snippet", currentManualSnippet)}
                      >
                        {copiedKey === "manual-snippet" ? <Check size={13} /> : <Copy size={13} />}
                        {copiedKey === "manual-snippet" ? "已复制" : "复制"}
                      </button>
                    </div>

                    <div className="ws-hub-snippet-tabs">
                      <button
                        type="button"
                        className={manualSnippetKind === "codex" ? "is-active" : ""}
                        onClick={() => setManualSnippetKind("codex")}
                      >
                        Codex (TOML)
                      </button>
                      <button
                        type="button"
                        className={manualSnippetKind === "workbuddy" ? "is-active" : ""}
                        onClick={() => setManualSnippetKind("workbuddy")}
                      >
                        WorkBuddy / Cursor (JSON)
                      </button>
                      <button
                        type="button"
                        className={manualSnippetKind === "agents_md" ? "is-active" : ""}
                        onClick={() => setManualSnippetKind("agents_md")}
                      >
                        让 AI 补写 AGENTS.md
                      </button>
                    </div>

                    <pre className="ws-hub-code-block">{currentManualSnippet}</pre>

                    <div className="ws-hub-tools-list">
                      <h3>已暴露的 9 个标准 MCP 工具（记忆互通 + 合作广场）</h3>
                      <ul>
                        <li><code>memory_list_projects</code>：列出你在棱创 AI 上的全部项目及 ID</li>
                        <li><code>memory_read_context</code>：读取项目最新跨 Agent 进展、决策与导入对话</li>
                        <li><code>memory_log_work</code>：写入进展 / 决策 / 待办，其他工具秒级可见</li>
                        <li><code>memory_search</code>：按关键词检索历史踩坑与决策记忆</li>
                        <li><code>memory_read_project_files</code>：查看棱创 AI 云端沙箱文件或读取源码</li>
                        <li><code>plaza_publish_card</code>：在合作广场发布公开 Agent 名片（不泄私密聊天）</li>
                        <li><code>plaza_find_partners</code>：由 AI 介绍人搜索并匹配互补合作方</li>
                        <li><code>plaza_negotiate</code>：按需发起 3 轮双 AI 试探谈判并拿回合作报告</li>
                        <li><code>plaza_my_negotiations</code>：查看双向谈判记录与联系方式解锁状态</li>
                      </ul>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "plaza" && <WorkspaceAgentPlaza />}

      {tab === "import" && (
        <div className="ws-hub-grid">
          <div className="ws-box ws-hub-card">
            <div className="ws-hub-card-head">
              <div>
                <h2>导入本地项目文件夹 + Codex / WorkBuddy 对话</h2>
                <p>将外部项目源码和聊天上下文一次性导入成一个新的棱创 AI 云端工作区，后续可随时在项目右侧把修改写回本地文件夹。</p>
              </div>
            </div>

            <div className="ws-hub-import-form">
              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">1. 选择本地项目文件夹（可选，自动忽略 node_modules / .git）</label>
                <input
                  ref={folderInputRef}
                  type="file"
                  // @ts-expect-error webkitdirectory is standard in Chromium/WebKit/Gecko
                  webkitdirectory=""
                  multiple
                  hidden
                  onChange={(e) => void handleFallbackFolderInput(e)}
                />
                <button
                  type="button"
                  className="ws-vid-upload-drop"
                  onClick={() => void handlePickFolderForImport()}
                >
                  <FolderOpen size={18} />
                  <span>
                    {scannedFiles.length > 0
                      ? `已扫描「${scannedFolderName}」：${scannedFiles.length} 个文件（点击重新选择）`
                      : "点击选择本地项目文件夹"}
                  </span>
                </button>
                {skippedFiles.length > 0 && (
                  <p className="ws-vid-model-desc">已自动跳过 {skippedFiles.length} 个超大或忽略文件。</p>
                )}
              </div>

              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">项目名称（选择文件夹后自动生成，可按需修改）</label>
                <input
                  type="text"
                  className="ws-hub-input"
                  value={importTitle}
                  onChange={(e) => {
                    const val = e.target.value;
                    setImportTitle(val);
                    importTitleManualRef.current = Boolean(val.trim());
                  }}
                  placeholder="选择本地文件夹后将自动填入文件夹名，也可手动输入"
                  maxLength={96}
                />
              </div>

              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">来源工具</label>
                <div className="ws-vid-pills">
                  {(
                    [
                      ["codex", "Codex"],
                      ["workbuddy", "WorkBuddy"],
                      ["custom", "本地项目 / 其他 AI"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`ws-vid-pill${importSource === val ? " is-active" : ""}`}
                      onClick={() => setImportSource(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ws-vid-section">
                <div className="ws-vid-sec-head">
                  <label className="ws-vid-sec-label">2. 批量导入 Codex / WorkBuddy 对话记录（可选，支持一次多选）</label>
                  <input
                    ref={chatInputRef}
                    type="file"
                    accept=".jsonl,.json,.md,.markdown,.txt"
                    multiple
                    hidden
                    onChange={(e) => void handleChatFileUpload(e)}
                  />
                  <button
                    type="button"
                    className="ws-outlined sbx-sync-mini-btn"
                    onClick={() => chatInputRef.current?.click()}
                  >
                    <Upload size={12} />
                    批量选择 .jsonl / .json / .md
                  </button>
                </div>
                {chatFiles.length > 0 && (
                  <div className="sbx-sync-files" style={{ marginBottom: 8 }}>
                    {chatFiles.map((f, idx) => (
                      <code key={`${f.name}-${idx}`}>
                        {f.name}{" "}
                        <button
                          type="button"
                          style={{ background: "none", border: 0, color: "inherit", cursor: "pointer", padding: 0 }}
                          onClick={() => setChatFiles((prev) => prev.filter((_, i) => i !== idx))}
                          title="移除"
                        >
                          ×
                        </button>
                      </code>
                    ))}
                  </div>
                )}
                <textarea
                  className="ws-hub-textarea"
                  rows={5}
                  value={chatRawText}
                  onChange={(e) => setChatRawText(e.target.value)}
                  placeholder="可直接批量上传 Codex 的 ~/.codex/sessions/*.jsonl、WorkBuddy 导出的 JSON/Markdown，或直接复制粘贴聊天内容…"
                />
                {chatFileName && chatFiles.length === 0 && <p className="ws-vid-model-desc">已载入对话文件：{chatFileName}</p>}
              </div>

              {importError && <p className="sbx-sync-err">{importError}</p>}

              <button
                type="button"
                className="ws-vid-submit-btn"
                disabled={importing || (scannedFiles.length === 0 && chatFiles.length === 0 && !chatRawText.trim())}
                onClick={() => void handleSubmitWorkspaceImport()}
              >
                {importing ? (
                  <>
                    <LoaderCircle size={16} className="ws-spin" />
                    {importProgress || "正在分批上传源码与解析对话…"}
                  </>
                ) : (
                  <>
                    <FolderInput size={16} />
                    一键导入并打开云端工作台
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="ws-box ws-hub-card">
            <div className="ws-hub-card-head">
              <div>
                <h2>导入后如何与本地文件夹持续同步？</h2>
                <p>不用安装桌面 App，在 Chrome / Edge 浏览器即可完成本地文件读写闭环。</p>
              </div>
            </div>
            <div className="ws-hub-guide-cards">
              <div className="ws-hub-guide-item">
                <FileCode2 size={18} />
                <div>
                  <strong>第一步：云端接手</strong>
                  <p>导入的源码文件会直接落盘到新项目的云端沙箱，历史对话写入「共享记忆」，棱创 AI 自动理解上下文。</p>
                </div>
              </div>
              <div className="ws-hub-guide-item">
                <FolderOpen size={18} />
                <div>
                  <strong>第二步：右侧「本地与协同」一键写回</strong>
                  <p>在项目右侧打开「本地与协同」标签，绑定你的本地文件夹后，按 SHA-256 精确比对差异，一键把云端改好的文件覆盖写回本地！</p>
                </div>
              </div>
              <div className="ws-hub-guide-item">
                <MessageSquarePlus size={18} />
                <div>
                  <strong>第三步：一键让 AI 绑定本项目</strong>
                  <p>在项目右侧点「复制『让 AI 绑定本项目』指令」发给 Codex / WorkBuddy，对方 AI 会自动写入专属 AGENTS.md，从此实时互通。</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "timeline" && (
        <div className="ws-box ws-hub-card">
          <div className="ws-hub-timeline-bar">
            <div className="ws-vid-filters">
              {[
                ["all", "全部"],
                ["lengchuang", "棱创 AI"],
                ["codex", "Codex"],
                ["workbuddy", "WorkBuddy"],
                ["imported_chat", "导入对话"],
              ].map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={sourceFilter === val ? "is-active" : ""}
                  onClick={() => setSourceFilter(val)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="ws-hub-search-row">
              <div className="ws-hub-search-input">
                <Search size={13} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索记忆标题、内容或项目…"
                />
              </div>
              <button type="button" className="ws-outlined" onClick={() => setNoteOpen((v) => !v)}>
                <Plus size={13} />
                手动记一笔
              </button>
              <button type="button" className="ws-outlined" onClick={() => void loadEntries()}>
                <RefreshCw size={13} className={loadingEntries ? "ws-spin" : ""} />
              </button>
            </div>
          </div>

          {noteOpen && (
            <div className="sbx-sync-note-form" style={{ marginTop: 12 }}>
              <div className="sbx-sync-import-bar">
                <select value={noteKind} onChange={(e) => setNoteKind(e.target.value as "work_log" | "decision" | "todo")}>
                  <option value="decision">架构/需求决策</option>
                  <option value="work_log">工作进展</option>
                  <option value="todo">交接待办</option>
                </select>
                <input
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="标题，如：统一使用 TypeScript 严格模式"
                />
              </div>
              <textarea
                rows={3}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="输入希望棱创 AI / Codex / WorkBuddy 共享记住的信息…"
              />
              <button
                type="button"
                className="ws-primary"
                disabled={savingNote || !noteTitle.trim() || !noteContent.trim()}
                onClick={() => void handleAddGlobalNote()}
              >
                保存到共享记忆
              </button>
            </div>
          )}

          {loadingEntries ? (
            <p className="sbx-sync-empty">正在加载跨 Agent 协同动态…</p>
          ) : entries.length === 0 ? (
            <p className="sbx-sync-empty">
              暂无跨 Agent 记忆记录。在任意项目里让棱创 AI 完成一次修改，或把「一键接入 AI」的指令发给 Codex / WorkBuddy 后，动态会实时出现在这里。
            </p>
          ) : (
            <ul className="ws-hub-feed">
              {entries.map((entry) => (
                <li key={entry.id} className="ws-hub-feed-item">
                  <div className="sbx-sync-item-top">
                    <span className={`sbx-agent-tag is-${entry.agentSource}`}>{sourceLabel(entry.agentSource)}</span>
                    <span className="sbx-kind-tag">{kindLabel(entry.kind)}</span>
                    {entry.projectId && (
                      <button
                        type="button"
                        className="ws-hub-proj-link"
                        onClick={() => onOpenProject(entry.projectId!)}
                      >
                        {entry.projectName || "打开项目"}
                      </button>
                    )}
                    <time>{entry.createdAt.slice(5, 16).replace("T", " ")}</time>
                    <button
                      type="button"
                      className="sbx-del-btn"
                      title="删除记录"
                      onClick={() => void handleDeleteEntry(entry.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <strong>{entry.title}</strong>
                  <p>{entry.content}</p>
                  {entry.files.length > 0 && (
                    <div className="sbx-sync-files">
                      {entry.files.slice(0, 8).map((f) => (
                        <code key={f}>{f}</code>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
