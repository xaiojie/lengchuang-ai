import { createHash } from "node:crypto";
import { getDb, type PlatformDatabase } from "@/db";
import { isValidProviderId, type Provider, type ReasoningEffort } from "@/lib/models";
import { getDynamicModelCatalog, resolveDynamicRateCard } from "@/lib/platform/commercial-config";
import { priceUsageBreakdown } from "@/lib/platform/usage-cost";
import { isCommercialSchemaMissing, resolveProjectAccountInfo, settleUsageBilling } from "@/lib/platform/wallet";
import {
  execUserSshCommand,
  getAccountSshPermissions,
  listUserSshHosts,
  uploadWorkspaceFileOverSsh,
} from "@/lib/platform/ssh-hosts";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";
import { verifySandboxPreview } from "@/lib/sandbox/preview-check";
import { MAX_TEXT_IN_PROMPT_CHARS, parseMessageAttachments } from "./attachments";
import {
  analyzeImagesWithVisionBridge,
  providerAcceptsReasoningHistory,
  streamChatCompletion,
  supportsNativeVision,
  type ChatContentPart,
  type ChatMessageParam,
  type ChatToolDefinition,
} from "./llm-client";
import { buildMiniProgramPromptAddon, buildSandboxSystemPrompt } from "./prompt";
import { appendMemoryEntry, buildProjectMemoryPromptBlock } from "@/lib/platform/agent-memory";
import { compactSnapshotForDb, isTerminalRun, reconcileSnapshot, type AgentRunSnapshot, type AgentStep } from "./types";

import { queueStart } from "@/lib/agent/queue-helpers";

const HEARTBEAT_MS = 15_000;
const LOST_WORKER_MS = 90_000;
const MAX_AGENT_ITERATIONS = 50;
const MAX_AUTO_HEAL_ROUNDS = 3;

async function buildCodingModelChain(
  db: PlatformDatabase,
  primaryProvider: Provider,
  primaryModel: string,
): Promise<Array<{ provider: Provider; model: string }>> {
  const chain: Array<{ provider: Provider; model: string }> = [];
  const seen = new Set<string>();
  const add = (p: Provider, m: string) => {
    const key = `${p}/${m}`;
    if (!p || !m || seen.has(key)) return;
    seen.add(key);
    chain.push({ provider: p, model: m });
  };
  add(primaryProvider, primaryModel);

  try {
    const catalog = await getDynamicModelCatalog(db);
    const pool = catalog.groups
      .filter((g) => g.keySource === "platform" && g.models.length > 0)
      .flatMap((g) => g.models.map((m) => ({ provider: g.provider as Provider, model: m.id })));

    const codingRank = (id: string): number => {
      const m = id.toLowerCase();
      if (/claude-fable/.test(m)) return 10;
      if (/gpt-6\.2/.test(m)) return 18;
      if (/gpt-6\.1/.test(m)) return 22;
      if (/deepseek-v4-pro/.test(m)) return 26;
      if (/gemini-2\.5-flash/.test(m)) return 32;
      if (/claude-opus/.test(m)) return 38;
      if (/deepseek-v4\.1-flash/.test(m)) return 44;
      if (/claude-sonnet-4-6/.test(m)) return 85;
      return 55;
    };

    pool.sort((a, b) => codingRank(a.model) - codingRank(b.model));
    for (const item of pool) {
      add(item.provider, item.model);
    }
  } catch {
    // keep primary only if DB catalog lookup fails
  }
  return chain.slice(0, 5);
}

const AGENT_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "list_files",
      description: "列出当前全栈项目工作区中的所有源码文件、大小和行数（自动跳过 node_modules 和 dist）。",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "读取项目中的文件内容（带行号），可选指定 start_line 和 end_line 分段读取大文件。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对项目根目录的路径，例如 src/App.tsx 或 server/index.ts" },
          start_line: { type: "integer", minimum: 1 },
          end_line: { type: "integer", minimum: 1 },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_files",
      description: "一次性批量创建或覆盖 1 至 3 个中小型关联源码文件（单次总代码量建议 ≤ 400 行，适合 types/api/样式/小组件；超过 250 行的大页面或完整后端文件请改用单个 write_file 逐个写入，防止输出超长截断）。",
      parameters: {
        type: "object",
        properties: {
          files: {
            type: "array",
            minItems: 1,
            maxItems: 4,
            items: {
              type: "object",
              properties: {
                path: { type: "string", description: "相对项目根目录的路径" },
                content: { type: "string", description: "完整的文件 UTF-8 源码内容" },
              },
              required: ["path", "content"],
            },
          },
        },
        required: ["files"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "创建或完整覆盖项目中的一个源码文件，写入后 Vite / tsx 会自动热更新。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对项目根目录的路径" },
          content: { type: "string", description: "完整的文件 UTF-8 源码内容" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description: "对已有文件进行精确的文本片段替换，适合局部修改。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对项目根目录的路径" },
          old_text: { type: "string", description: "文件中唯一存在的原始文本片段" },
          new_text: { type: "string", description: "替换后的新文本片段" },
        },
        required: ["path", "old_text", "new_text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_file",
      description: "删除项目中不再需要的源码文件。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对项目根目录的路径" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description: "在 Docker 沙箱容器的 /workspace 目录中执行 bash 命令，例如 npm run build、npm install <pkg>、curl 测试后端接口等。命令输出会实时展示给用户。",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "要执行的 shell 命令" },
          timeout_ms: { type: "integer", minimum: 1000, maximum: 120000 },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_preview_logs",
      description: "查看沙箱中 Vite 前端与 Express 后端开发服务器的最近运行日志，用于排查运行时错误。",
      parameters: {
        type: "object",
        properties: {
          tail_lines: { type: "integer", minimum: 10, maximum: 200 },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "verify_preview",
      description:
        "通过真实同源代理链路自检应用预览页面：检查预览地址 HTTP 状态、是否存在重定向循环、HTML 挂载节点、全部首屏 JS/CSS 模块与 Strict MIME 类型是否正确、以及后端 /api/* 接口是否返回正常，并返回预览地址与完整错误明细（如有）。完成构建后交付前务必调用一次确认页面可正常打开显示。",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
];

const SSH_AGENT_TOOLS: ChatToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "ssh_list_hosts",
      description: "列出当前已授权账号在个人中心托管的外部 SSH 主机列表（返回主机 ID、名称、地址、端口和用户名，不含任何明文凭据）。",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "ssh_exec",
      description:
        "在指定的托管 SSH 主机上执行一条 shell 命令并返回退出码与输出（由平台后端使用加密凭据安全执行，按账号后台权限策略校验目标地址，每次执行均有审计日志）。",
      parameters: {
        type: "object",
        properties: {
          host_id: { type: "string", description: "来自 ssh_list_hosts 的目标主机 ID" },
          command: { type: "string", description: "要在目标外部服务器上执行的 shell 命令" },
          timeout_ms: { type: "integer", minimum: 5000, maximum: 120000 },
        },
        required: ["host_id", "command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "ssh_upload_file",
      description: "通过 SFTP 将当前沙箱 /workspace 中的单个文件上传到指定外部托管 SSH 主机的绝对路径（自动创建目标父目录）。",
      parameters: {
        type: "object",
        properties: {
          host_id: { type: "string", description: "来自 ssh_list_hosts 的目标主机 ID" },
          workspace_path: { type: "string", description: "沙箱工作区内的相对文件路径，例如 dist/index.html 或 deploy.sh" },
          remote_path: { type: "string", description: "远程服务器绝对路径，例如 /srv/myapp/deploy.sh" },
        },
        required: ["host_id", "workspace_path", "remote_path"],
      },
    },
  },
];

type Listener = (snapshot: AgentRunSnapshot | null) => void;

interface ActiveRun {
  jobId: string;
  projectId: string;
  threadId: string;
  controller: AbortController;
  snapshot: AgentRunSnapshot;
  listeners: Set<Listener>;
  lastDbSave: number;
  lastBroadcast: number;
  done: boolean;
}

export function workspaceKeyFor(projectId: string, threadId: string): string {
  return projectId === threadId ? projectId : `${projectId}:${threadId}`;
}

function buildFallbackHtml(title: string, previewUrl: string | null): string {
  const safeTitle = title.replace(/[<>&"]/g, "");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${safeTitle}</title></head><body style="margin:0;font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;"><div style="text-align:center;padding:24px;"><h2>${safeTitle}</h2><p style="opacity:.75;">此应用运行在标准 Node + React 全栈沙箱中${previewUrl ? `（${previewUrl}）` : ""}。</p></div></body></html>`;
}

/**
 * Escapes raw unescaped control chars (newlines/tabs) inside JSON string literals
 * and strips markdown fences / trailing commas commonly emitted by some non-DeepSeek models.
 */
function parseToolArguments(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    // try cleanup
  }
  let candidate = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidate = candidate.slice(firstBrace, lastBrace + 1);
  }
  candidate = candidate.replace(/,\s*([}\]])/g, "$1");
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    // State-machine escape for bare newlines/tabs inside JSON strings
    let escaped = "";
    let inString = false;
    let isEscaped = false;
    for (let i = 0; i < candidate.length; i++) {
      const ch = candidate[i];
      if (inString) {
        if (isEscaped) {
          escaped += ch;
          isEscaped = false;
        } else if (ch === "\\") {
          escaped += ch;
          isEscaped = true;
        } else if (ch === "\"") {
          inString = false;
          escaped += ch;
        } else if (ch === "\n") {
          escaped += "\\n";
        } else if (ch === "\r") {
          escaped += "\\r";
        } else if (ch === "\t") {
          escaped += "\\t";
        } else {
          escaped += ch;
        }
      } else {
        if (ch === "\"") inString = true;
        escaped += ch;
      }
    }
    try {
      return JSON.parse(escaped) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}

function buildDeliveryCheckScript(getRoutes: string[]): string {
  const uniqueRoutes = [...new Set(getRoutes)].slice(0, 4);
  const probeLines = uniqueRoutes.length
    ? uniqueRoutes.map(
        (route) =>
          `code=$(curl -sS -o /dev/null -w "%{http_code}" --max-time 4 "http://127.0.0.1:3001${route}" || echo 000); ` +
          `echo "GET ${route} -> HTTP $code"; ` +
          `if [ "$code" = "000" ] || [ "$code" -ge 500 ]; then echo "--- /tmp/dev-server.log ---"; tail -n 40 /tmp/dev-server.log 2>/dev/null || true; exit 1; fi`,
      )
    : [
        `code=$(curl -sS -o /dev/null -w "%{http_code}" --max-time 4 "http://127.0.0.1:3001/" || echo 000); ` +
          `echo "GET / -> HTTP $code"; ` +
          `if [ "$code" = "000" ] || [ "$code" -ge 500 ]; then echo "--- /tmp/dev-server.log ---"; tail -n 40 /tmp/dev-server.log 2>/dev/null || true; exit 1; fi`,
      ];
  return [
    "npm run build",
    "sleep 1.5",
    "echo '--- API SMOKE ---'",
    ...probeLines,
  ].join(" && ");
}

async function discoverApiGetRoutes(wsKey: string): Promise<string[]> {
  try {
    const serverCode = await sandboxManager.readRawFile(wsKey, "server/index.ts");
    const routes: string[] = [];
    const re = /\bapp\.get\(\s*["'](\/api\/[^"']+)["']/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(serverCode)) !== null) {
      const route = m[1];
      if (!route.includes(":") && !route.includes("*")) {
        routes.push(route);
      }
    }
    if (routes.includes("/api/health")) {
      return ["/api/health", ...routes.filter((r) => r !== "/api/health")];
    }
    return routes;
  } catch {
    return ["/api/health"];
  }
}

async function buildFollowUpCodeSummary(
  wsKey: string,
  files: Array<{ path: string; lines: number; size: number }>,
): Promise<string> {
  const priority = new Map<string, number>([
    ["server/db.ts", 1],
    ["server/index.ts", 2],
    ["src/types.ts", 3],
    ["src/api.ts", 4],
    ["src/App.tsx", 5],
    ["src/main.tsx", 6],
    ["src/index.css", 7],
  ]);
  const candidates = files
    .filter((f) => (f.path.startsWith("src/") || f.path.startsWith("server/")) && f.size > 0 && f.size <= 32_768)
    .sort((a, b) => (priority.get(a.path) ?? 50) - (priority.get(b.path) ?? 50) || a.path.localeCompare(b.path));

  const chunks: string[] = [];
  let remaining = 14_000;
  for (const entry of candidates) {
    if (remaining < 400) break;
    try {
      const res = await sandboxManager.readFile(wsKey, entry.path, 1, 160);
      const header = `### ${entry.path}（共 ${res.totalLines} 行）\n`;
      const tailNote = res.totalLines > 160 ? "\n...(已截断，完整内容请用 read_file 查看)" : "";
      const block = `${header}\`\`\`\n${res.content}${tailNote}\n\`\`\``;
      if (block.length <= remaining) {
        chunks.push(block);
        remaining -= block.length + 2;
      }
    } catch {
      // ignore unreadable file
    }
  }
  return chunks.length
    ? `\n\n[现有项目核心代码骨架，小幅修改可直接 edit_file，无需重复 read_file]\n${chunks.join("\n\n")}`
    : "";
}

class AgentRunManager {
  private runs = new Map<string, ActiveRun>();

  getSnapshot(jobId: string): AgentRunSnapshot | null {
    const snapshot = this.runs.get(jobId)?.snapshot;
    return snapshot ? JSON.parse(compactSnapshotForDb(snapshot)) : null;
  }

  isRunning(jobId: string): boolean {
    const run = this.runs.get(jobId);
    return Boolean(run && !run.done);
  }

  isThreadBusy(projectId: string, threadId: string, excludeJobId?: string): boolean {
    for (const existing of this.runs.values()) {
      if (
        !existing.done &&
        existing.projectId === projectId &&
        existing.threadId === threadId &&
        existing.jobId !== excludeJobId
      ) {
        return true;
      }
    }
    return false;
  }

  async recoverSandboxQueue() {
    if (process.env.LC_SANDBOX_AGENT === "0") return;
    const cutoff = new Date(Date.now() - LOST_WORKER_MS).toISOString();
    const { results } = await getDb().prepare(
      `SELECT DISTINCT project_id AS projectId, COALESCE(thread_id,project_id) AS threadId FROM jobs
       WHERE created_at >= ? AND ((status IN ('running','cancelling') AND updated_at <= ?)
          OR (status='queued' AND NOT EXISTS (SELECT 1 FROM jobs busy WHERE busy.project_id=jobs.project_id
              AND COALESCE(busy.thread_id,busy.project_id)=COALESCE(jobs.thread_id,jobs.project_id)
              AND busy.created_at >= ? AND busy.status IN ('running','cancelling'))))`,
    ).bind(queueStart(), cutoff, queueStart()).all<{ projectId: string; threadId: string }>();
    for (const row of results) await this.drainNextQueued(row.projectId, row.threadId);
  }

  async drainNextQueued(projectId: string, threadId: string): Promise<boolean> {
    if (process.env.LC_SANDBOX_AGENT === "0") return false;
    if (this.isThreadBusy(projectId, threadId)) return false;
    const db = getDb();
    try {
      const nextJob = await db.transaction(async (tx) => {
        // The same thread lock is used when a new turn is enqueued or cancelled.
        const thread = await tx.prepare("SELECT id FROM project_threads WHERE project_id=? AND id=? FOR UPDATE")
          .bind(projectId, threadId).first();
        if (!thread) return null;
        const busy = await tx
          .prepare(
            `SELECT id, status, updated_at AS updatedAt FROM jobs
              WHERE project_id=? AND COALESCE(thread_id,project_id)=?
                AND created_at >= ? AND status IN ('running','cancelling')
              LIMIT 1 FOR UPDATE`,
          )
          .bind(projectId, threadId, queueStart())
          .first<{ id: string; status: string; updatedAt: string | null }>();
        // Live workers renew updated_at even while waiting for a silent provider or command.
        if (busy) {
          const stale =
            !this.isRunning(busy.id) &&
            Date.now() - Date.parse(busy.updatedAt || "") >= LOST_WORKER_MS;
          if (!stale) return null;
          const stopped = busy.status === "cancelling";
          await tx.prepare("UPDATE jobs SET status=?, detail=?, updated_at=? WHERE id=?")
            .bind(stopped ? "cancelled" : "failed", stopped ? "本轮已停止" : "生成服务失去连接，本轮已中断，工作区文件已保留。",
              new Date().toISOString(), busy.id).run();
        }

        const queued = await tx
          .prepare(
            `SELECT j.id, j.message_id AS messageId, j.provider, j.model,
                    j.reasoning_effort AS reasoningEffort, m.content AS prompt
               FROM jobs j
               JOIN messages m ON m.id = j.message_id AND m.project_id = j.project_id
              WHERE j.project_id = ? AND COALESCE(j.thread_id, j.project_id) = ?
                AND j.created_at >= ? AND j.status = 'queued'
              ORDER BY j.seq ASC
              LIMIT 1 FOR UPDATE`,
          )
          .bind(projectId, threadId, queueStart())
          .first<{
            id: string;
            messageId: string;
            provider: string;
            model: string;
            reasoningEffort: ReasoningEffort | null;
            prompt: string;
          }>();
        if (!queued) return null;

        const nowIso = new Date().toISOString();
        await tx
          .prepare("UPDATE jobs SET status='running', detail=NULL, started_at=COALESCE(started_at,?), updated_at=? WHERE id=?")
          .bind(nowIso, nowIso, queued.id)
          .run();
        return queued;
      });

      if (!nextJob) return false;
      const provider: Provider = isValidProviderId(nextJob.provider) ? nextJob.provider : "deepseek";
      this.startJob({
        jobId: nextJob.id,
        projectId,
        threadId,
        messageId: nextJob.messageId,
        prompt: nextJob.prompt,
        provider,
        model: nextJob.model,
        reasoningEffort: nextJob.reasoningEffort,
      });
      return true;
    } catch {
      return false;
    }
  }

  subscribe(jobId: string, listener: Listener): () => void {
    const run = this.runs.get(jobId);
    if (!run) return () => {};
    run.listeners.add(listener);
    listener(this.getSnapshot(jobId)!);
    return () => {
      run.listeners.delete(listener);
    };
  }

  cancel(jobId: string): boolean {
    const run = this.runs.get(jobId);
    if (!run || run.done) return false;
    run.controller.abort();
    return true;
  }

  private emit(run: ActiveRun, forceDb = false, db?: PlatformDatabase) {
    const now = Date.now();
    const persist = db && (forceDb || now - run.lastDbSave >= 1500);
    const notify = run.listeners.size > 0 && (forceDb || run.snapshot.status !== "running" || now - run.lastBroadcast >= 200);
    if (!persist && !notify) return;
    run.snapshot.updatedAt = now;
    const packed = compactSnapshotForDb(run.snapshot);
    if (notify) {
      run.lastBroadcast = now;
      const snapshot: AgentRunSnapshot = JSON.parse(packed);
      for (const listener of run.listeners) {
        try { listener(snapshot); } catch { run.listeners.delete(listener); }
      }
    }
    if (persist) {
      run.lastDbSave = now;
      void db
        .prepare(
          "UPDATE jobs SET activity_revision = activity_revision + 1, activity_snapshot = ?, preview_url = COALESCE(?, preview_url), updated_at = ? WHERE id = ? AND status='running' AND updated_at<=?",
        )
        .bind(packed, run.snapshot.previewUrl, new Date(now).toISOString(), run.jobId, new Date(now).toISOString())
        .run()
        .catch(() => {});
    }
  }

  startJob(params: {
    jobId: string;
    projectId: string;
    threadId: string;
    messageId: string;
    prompt: string;
    provider: Provider;
    model: string;
    reasoningEffort?: ReasoningEffort | null;
  }) {
    if (this.runs.has(params.jobId) && !this.runs.get(params.jobId)!.done) {
      return;
    }

    // Strict per-thread FIFO queue: NEVER abort an earlier active job on the same thread!
    // If another job is currently running, keep this job queued in MySQL; drainNextQueued()
    // will automatically pick it up in FIFO order as soon as the active run finishes.
    if (this.isThreadBusy(params.projectId, params.threadId, params.jobId)) {
      return;
    }

    const controller = new AbortController();
    // Safety wall-clock cap (30 min; stalled streams are aborted independently after 180s idle in llm-client)
    const wallTimeoutReason = "本轮生成已超过 30 分钟单轮时长上限，当前工作区文件与进度已保留，发送「继续」即可接着完成。";
    const wallTimeout = setTimeout(() => {
      controller.abort(new Error(wallTimeoutReason));
    }, 30 * 60_000);

    const run: ActiveRun = {
      jobId: params.jobId,
      projectId: params.projectId,
      threadId: params.threadId,
      controller,
      done: false,
      lastDbSave: 0,
      lastBroadcast: 0,
      listeners: new Set(),
      snapshot: {
        version: 2,
        jobId: params.jobId,
        status: "running",
        phase: "正在启动全栈 Docker 沙箱…",
        previewUrl: null,
        steps: [],
        updatedAt: Date.now(),
      },
    };
    this.runs.set(params.jobId, run);
    let renewing = false;
    const heartbeat = setInterval(async () => {
      if (renewing || run.done || controller.signal.aborted) return;
      renewing = true;
      try {
        const db = getDb();
        const now = new Date().toISOString();
        const result = await db.prepare("UPDATE jobs SET updated_at=GREATEST(updated_at,?) WHERE id=? AND status='running'")
          .bind(now, run.jobId).run();
        if (!result.meta.changes && !(await db.prepare("SELECT id FROM jobs WHERE id=? AND status='running'").bind(run.jobId).first())) controller.abort();
      } catch (err) {
        console.error("生成任务心跳写入失败", err instanceof Error ? err.name : "Error");
      } finally { renewing = false; }
    }, HEARTBEAT_MS);
    heartbeat.unref();

    void (async () => {
      await this.executeRun(run, params);
    })().catch(err => {
      // A failed commit leaves recovery to the database lease. Never publish a guessed result.
      console.error("生成任务状态保存失败", err instanceof Error ? err.name : "Error");
    }).finally(() => {
      clearInterval(heartbeat);
      clearTimeout(wallTimeout);
      run.done = true;
      this.runs.delete(params.jobId);
      for (const listener of run.listeners) {
        try { listener(null); } catch { /* disconnected */ }
      }
      run.listeners.clear();
      void this.drainNextQueued(params.projectId, params.threadId);
    });
  }

  private async executeRun(
    run: ActiveRun,
    params: {
      jobId: string;
      projectId: string;
      threadId: string;
      messageId: string;
      prompt: string;
      provider: Provider;
      model: string;
      reasoningEffort?: ReasoningEffort | null;
    },
  ) {
    const db = getDb();
    const wsKey = workspaceKeyFor(params.projectId, params.threadId);
    const provider: Provider = isValidProviderId(params.provider) ? params.provider : "deepseek";
    const startedIso = new Date().toISOString();

    try {
      await db
        .prepare("UPDATE jobs SET started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ? AND status='running'")
        .bind(startedIso, startedIso, params.jobId)
        .run();

      if (!await db.prepare("SELECT id FROM jobs WHERE id=? AND status='running'").bind(params.jobId).first()) {
        run.controller.abort();
        throw new Error("本轮已停止");
      }

      // Load latest saved sandbox files if workspace isn't on disk yet
      let seedFiles: Record<string, string> | undefined;
      const latestBundle = await db
        .prepare(
          `SELECT vb.bundle_json AS bundleJson
             FROM project_threads pt
             JOIN version_bundles vb ON vb.version_id = pt.head_version_id
            WHERE pt.id = ? AND vb.runtime = 'sandbox-node'`,
        )
        .bind(params.threadId)
        .first<{ bundleJson: string }>();
      if (latestBundle?.bundleJson) {
        try {
          const parsed = JSON.parse(latestBundle.bundleJson) as { files?: Record<string, string> };
          if (parsed.files && typeof parsed.files === "object") seedFiles = parsed.files;
        } catch {
          // ignore
        }
      }

      // Prepare host workspace directory synchronously (~2ms) and start Docker sandbox in parallel
      // with first-round LLM planning so users don't wait 3-6s before thinking/coding begins!
      sandboxManager.prepareWorkspaceDir(wsKey, seedFiles);
      run.snapshot.phase = "正在初始化沙箱环境并规划需求…";
      this.emit(run, true, db);

      let sandboxEnsurePromise = sandboxManager
        .ensure(wsKey, seedFiles)
        .then((info) => {
          run.snapshot.previewUrl = info.previewUrl;
          this.emit(run, true, db);
          return info;
        });
      // Prevent unhandled rejection if LLM stream fails before awaiting ensure
      void sandboxEnsurePromise.catch(() => {});
      const ensureSandboxReady = async () => {
        try {
          return await sandboxEnsurePromise;
        } catch {
          // One self-heal retry in case of transient container startup race
          sandboxEnsurePromise = sandboxManager.ensure(wsKey, seedFiles).then((info) => {
            run.snapshot.previewUrl = info.previewUrl;
            this.emit(run, true, db);
            return info;
          });
          return await sandboxEnsurePromise;
        }
      };

      // 2. Load recent conversation messages & scan workspace files (host disk read, no container wait)
      const historyRows = await db
        .prepare(
          "SELECT id, role, content FROM messages WHERE project_id = ? AND request_thread_id = ? ORDER BY seq DESC LIMIT 12",
        )
        .bind(params.projectId, params.threadId)
        .all<{ id: string; role: "user" | "assistant"; content: string }>();

      const history = [...historyRows.results].reverse();
      const files = await sandboxManager.listFiles(wsKey);
      const fileOverview = files.map((f) => `- ${f.path} (${f.lines} 行)`).join("\n");
      const starterPaths = new Set([
        "index.html",
        "package.json",
        "package-lock.json",
        "tsconfig.json",
        "vite.config.ts",
        "server/db.ts",
        "server/index.ts",
        "src/App.tsx",
        "src/index.css",
        "src/main.tsx",
      ]);
      const isFreshTemplate =
        files.length > 0 &&
        files.every((f) => starterPaths.has(f.path)) &&
        (files.find((f) => f.path === "server/index.ts")?.lines ?? 0) <= 40 &&
        (files.find((f) => f.path === "src/App.tsx")?.lines ?? 0) <= 30;
      const workspaceHint = isFreshTemplate
        ? "\n提示：当前工作区为默认空白全栈模板（server/index.ts 仅含 /api/health，src/App.tsx 为空白占位，tsconfig 为 strict 模式，构建命令为 tsc --noEmit && vite build），无需逐个 read_file 查看模板文件，可直接开始写入业务代码。"
        : await buildFollowUpCodeSummary(wsKey, files);

      const runAccountCtx = await resolveProjectAccountInfo(db, params.projectId).catch(() => ({
        accountId: null,
        effectiveTier: "free" as const,
      }));
      const { sshEnabled, allowSelfHost } = await getAccountSshPermissions(db, runAccountCtx.accountId);
      const userSshHosts = sshEnabled && runAccountCtx.accountId ? await listUserSshHosts(db, runAccountCtx.accountId) : [];
      const activeTools = sshEnabled ? [...AGENT_TOOLS, ...SSH_AGENT_TOOLS] : AGENT_TOOLS;

      const sshScopeNote = allowSelfHost
        ? "当前账号已获管理员特别授权，允许通过受控 SSH 工具连接已配置的外部主机及平台本机（每次操作均留存审计日志）。"
        : "出于安全策略，严禁连接平台本机与内网地址。";

      const sshPromptNote = sshEnabled
        ? userSshHosts.length > 0
          ? `\n\n[已开通受控 SSH 运维能力]\n当前账号已在「个人中心 → 外部 SSH 主机」加密托管以下服务器：\n${userSshHosts.map((h) => `- host_id="${h.id}" ｜ ${h.name} (${h.username}@${h.host}:${h.port})`).join("\n")}\n当用户要求部署、运维或查看目标服务器时，直接使用 ssh_list_hosts / ssh_exec / ssh_upload_file 工具，切勿向用户索要明文密码。${sshScopeNote}`
          : `\n\n[已开通受控 SSH 运维能力]\n当前账号已开通 SSH 运维权限，但尚未添加主机。若用户需要连接服务器，请引导用户前往「个人中心 → 外部 SSH 主机」加密添加主机后再使用 ssh_exec / ssh_upload_file，切勿让用户在对话中发送明文密码。${sshScopeNote}`
        : "";

      const projectKindRow = await db
        .prepare("SELECT owner_id AS ownerId, COALESCE(app_kind, 'web') AS appKind FROM projects WHERE id = ? LIMIT 1")
        .bind(params.projectId)
        .first<{ ownerId: string; appKind: string }>()
        .catch(() => null);
      const isMiniProgram = projectKindRow?.appKind === "miniprogram";
      const sharedMemoryBlock = projectKindRow?.ownerId
        ? await buildProjectMemoryPromptBlock(db, {
            projectId: params.projectId,
            ownerId: projectKindRow.ownerId,
            accountId: runAccountCtx.accountId,
          }).catch(() => "")
        : "";

      // Share recent conversation context from sibling threads of the SAME project so "对话 2" automatically remembers "默认对话"
      const siblingRows = await db
        .prepare(
          `SELECT m.role, m.content, COALESCE(t.title, '其他对话') AS threadTitle
             FROM messages m
             LEFT JOIN project_threads t ON t.id = m.request_thread_id
            WHERE m.project_id = ? AND m.request_thread_id != ?
            ORDER BY m.seq DESC
            LIMIT 10`,
        )
        .bind(params.projectId, params.threadId)
        .all<{ role: string; content: string; threadTitle: string }>()
        .catch(() => ({ results: [] }));
      const siblingThreadMemory =
        siblingRows.results.length > 0
          ? `\n\n[同项目其他对话的共享上下文记忆（最新 ${siblingRows.results.length} 条）]\n` +
            [...siblingRows.results]
              .reverse()
              .map((r) => {
                const clean = parseMessageAttachments(r.content).text.replace(/\s+/g, " ").trim().slice(0, 260);
                return `- [${r.threadTitle}] ${r.role === "user" ? "用户" : "AI"}: ${clean}`;
              })
              .join("\n")
          : "";

      const messages: ChatMessageParam[] = [
        {
          role: "system",
          content: buildSandboxSystemPrompt() + (isMiniProgram ? buildMiniProgramPromptAddon() : ""),
        },
        {
          role: "system",
          content: `当前工作区文件列表：\n${fileOverview || "(空目录)"}\n容器内服务地址：前端 Vite http://127.0.0.1:5173 ，后端 Express http://127.0.0.1:3001（不要访问宿主机映射端口）。${workspaceHint}${sshPromptNote}${sharedMemoryBlock}${siblingThreadMemory}`,
        },
      ];

      for (const msg of history) {
        if (msg.id === params.messageId) continue;
        if (msg.role === "user") {
          const parsedHist = parseMessageAttachments(msg.content);
          const attHint = parsedHist.attachments.length
            ? `\n[历史附带文件：${parsedHist.attachments.map((a) => `${a.name} (${a.workspacePath})`).join("、")}]`
            : "";
          messages.push({ role: "user", content: `${parsedHist.text}${attHint}`.trim() });
        } else {
          messages.push({ role: msg.role, content: msg.content });
        }
      }

      // Build current user turn message (supports both multimodal image_url and text/code file attachments)
      const parsedTurn = parseMessageAttachments(params.prompt);
      if (parsedTurn.attachments.length === 0) {
        messages.push({ role: "user", content: parsedTurn.text });
      } else {
        const attachmentNotes: string[] = [];
        const imageParts: ChatContentPart[] = [];
        const bridgeImages: Array<{ name: string; dataUrl: string }> = [];
        for (const att of parsedTurn.attachments) {
          if (att.kind === "image") {
            const webPath = att.publicUrl || `./uploads/${att.workspacePath.split("/").pop() || att.name}`;
            attachmentNotes.push(
              `- [图片] ${att.name}：已保存到工作区 \`${att.workspacePath}\`（网页中请用 \`${webPath}\` 引用）`,
            );
            try {
              if (att.mimeType === "image/svg+xml") {
                const svgText = await sandboxManager.readRawFile(wsKey, att.workspacePath);
                const snippet = svgText.slice(0, MAX_TEXT_IN_PROMPT_CHARS);
                attachmentNotes.push(`  SVG 源码预览：\n\`\`\`xml\n${snippet}\n\`\`\``);
              } else {
                const buf = await sandboxManager.readRawBuffer(wsKey, att.workspacePath);
                const dataUrl = `data:${att.mimeType};base64,${buf.toString("base64")}`;
                imageParts.push({ type: "image_url", image_url: { url: dataUrl } });
                bridgeImages.push({ name: att.name, dataUrl });
              }
            } catch {
              // Image file missing on disk; still keep path reference
            }
          } else {
            const rawHint = att.rawWorkspacePath ? `（原始二进制文件位于 \`${att.rawWorkspacePath}\`）` : "";
            attachmentNotes.push(`- [文件] ${att.name}：已解析并保存到工作区 \`${att.workspacePath}\`${rawHint}`);
            try {
              const rawText = await sandboxManager.readRawFile(wsKey, att.workspacePath);
              const truncated = rawText.length > MAX_TEXT_IN_PROMPT_CHARS;
              const body = truncated
                ? `${rawText.slice(0, MAX_TEXT_IN_PROMPT_CHARS)}\n...(内容已截断，完整文件请用 read_file 读取 ${att.workspacePath})`
                : rawText;
              attachmentNotes.push(`\`\`\`\n${body}\n\`\`\``);
            } catch {
              // File missing on disk
            }
          }
        }
        let enrichedText = `${parsedTurn.text}\n\n[用户本轮上传的附件]\n${attachmentNotes.join("\n")}`;
        if (imageParts.length > 0 && supportsNativeVision(provider, params.model)) {
          messages.push({
            role: "user",
            content: [{ type: "text", text: enrichedText }, ...imageParts],
          });
        } else {
          if (bridgeImages.length > 0) {
            run.snapshot.phase = "正在用视觉引擎解析上传图片…";
            this.emit(run, false, db);
            const visionSummary = await analyzeImagesWithVisionBridge(
              bridgeImages,
              parsedTurn.text,
              run.controller.signal,
            );
            if (visionSummary) {
              enrichedText += `\n\n[视觉引擎对上传图片的详细解析]\n${visionSummary}`;
            }
          }
          messages.push({ role: "user", content: enrichedText });
        }
      }

      let finalAssistantText = "";
      let completedNaturally = false;
      let stepCounter = 0;
      let dirtySinceLastBuild = false;
      let verifiedPreviewSinceLastEdit = false;
      let wroteAnyFile = false;
      let usedSshTool = false;
      let emptyWriteNudgeRounds = 0;
      let autoHealRounds = 0;
      let previewRevision = 0;
      let lastPreviewBumpAt = 0;
      const nextStepId = () => `${params.jobId}-s${++stepCounter}`;

      const maybeBumpPreview = () => {
        if (!run.snapshot.previewUrl) return;
        const now = Date.now();
        if (now - lastPreviewBumpAt < 1800) return;
        lastPreviewBumpAt = now;
        run.snapshot.previewRevision = ++previewRevision;
      };

      const checkIndexCssGuard = (relPath: string, content: string): string => {
        const warnings: string[] = [];
        if (relPath === "src/index.css" && /@import\s+["']\.\.?\//i.test(content)) {
          warnings.push(
            "⚠️ 警告：检测到 src/index.css 中包含相对 CSS @import（如 @import \"./styles/...\"），在 Tailwind v4 开发模式下极易触发缓存丢样式！请删除 src/index.css 中的相对 @import，改在 src/main.tsx 中直接用 JS `import \"./styles/...\"` 引入，或把自定义样式直接写在 src/index.css 内。",
          );
        }
        if ((relPath === "vite.config.ts" || relPath === "vite.config.js") && /\bbase\s*:/i.test(content)) {
          warnings.push(
            "⚠️ 警告：请勿在 vite.config.ts 中设置 `base` 路径（尤其是沙箱代理路径或 `./`），否则会导致预览重定向死循环或发布后路径异常！请删除 `base` 字段保持默认根路径，平台代理会自动改写所有子路径。",
          );
        }
        return warnings.length ? "\n" + warnings.join("\n") : "";
      };

      const runPreviewSelfCheck = async () => {
        const info = await ensureSandboxReady();
        const targetOrigin = info.previewUrl || run.snapshot.previewUrl;
        if (!targetOrigin) {
          return {
            ok: false,
            previewUrl: "",
            proxyBasePath: "",
            htmlStatus: 0,
            checkedModules: 0,
            checkedApis: 0,
            errors: ["沙箱容器预览端口尚未就绪，请稍后重试。"],
            warnings: [],
            summary: "检查结果：❌ 沙箱容器预览端口尚未就绪。",
          };
        }
        const routes = await discoverApiGetRoutes(wsKey);
        return verifySandboxPreview({
          projectId: params.projectId,
          threadId: params.threadId,
          wsKey,
          targetOrigin,
          apiRoutes: routes,
        });
      };

      const modelChain = await buildCodingModelChain(db, provider, params.model);
      let activeCandidateIdx = 0;

      // 3. Streaming multi-turn Agent tool loop
      for (let iter = 0; iter < MAX_AGENT_ITERATIONS; iter++) {
        if (run.controller.signal.aborted) {
          throw new Error("任务已由用户取消。");
        }
        if (iter === MAX_AGENT_ITERATIONS - 4) {
          messages.push({
            role: "system",
            content: "提示：本轮剩余工具调用步数不多，请尽快完成剩余核心文件写入并运行 npm run build 验证后收尾总结。",
          });
        }

        run.snapshot.phase = iter === 0 ? "正在思考并规划实现…" : `第 ${iter + 1} 轮：继续编写与验证…`;
        this.emit(run, false, db);

        const accountCtx = await resolveProjectAccountInfo(db, params.projectId).catch(() => ({
          accountId: null,
          effectiveTier: "free" as const,
        }));

        const liveSteps: {
          thinking: Extract<AgentStep, { kind: "thinking" }> | null;
          text: Extract<AgentStep, { kind: "text" }> | null;
        } = { thinking: null, text: null };

        let turnResult: Awaited<ReturnType<typeof streamChatCompletion>> | undefined;
        let usedProvider: Provider = modelChain[activeCandidateIdx]?.provider ?? provider;
        let usedModel: string = modelChain[activeCandidateIdx]?.model ?? params.model;
        let usageId = "";
        let pricing = await resolveDynamicRateCard(db, usedProvider, usedModel, accountCtx.effectiveTier);
        let rates = pricing.card;

        for (let candIdx = activeCandidateIdx; candIdx < modelChain.length; candIdx++) {
          const cand = modelChain[candIdx];
          const hasNextFallback = candIdx < modelChain.length - 1;
          usedProvider = cand.provider;
          usedModel = cand.model;
          usageId = crypto.randomUUID();
          const callStarted = new Date().toISOString();
          pricing = await resolveDynamicRateCard(db, usedProvider, usedModel, accountCtx.effectiveTier);
          rates = pricing.card;

          await db
            .prepare(
              `INSERT INTO model_usage(id,project_id,thread_id,job_id,provider,model,key_source,status,created_at,pricing_state,rate_snapshot)
               VALUES(?,?,?,?,?,?,'platform','pending',?,'pending',?)`,
            )
            .bind(
              usageId,
              params.projectId,
              params.threadId,
              params.jobId,
              usedProvider,
              usedModel,
              callStarted,
              rates ? JSON.stringify(rates) : null,
            )
            .run()
            .catch(() => {});

          const ttftController = new AbortController();
          const ttftMs = /claude-sonnet-4-6/i.test(usedModel) ? 32_000 : 48_000;
          let ttftTimer: ReturnType<typeof setTimeout> | null = hasNextFallback
            ? setTimeout(() => {
                ttftController.abort(new Error(`模型 ${usedModel} 首包响应超时`));
              }, ttftMs)
            : null;
          const clearTtft = () => {
            if (ttftTimer) {
              clearTimeout(ttftTimer);
              ttftTimer = null;
            }
          };

          const combinedSignal = AbortSignal.any([run.controller.signal, ttftController.signal]);

          try {
            turnResult = await streamChatCompletion({
              provider: usedProvider,
              model: usedModel,
              reasoningEffort: params.reasoningEffort,
              messages,
              tools: activeTools,
              signal: combinedSignal,
              maxRetries: hasNextFallback ? 1 : 3,
              onRetryWait: ({ status, attempt, delayMs, reason }) => {
                clearTtft();
                run.snapshot.phase = `触发上游${reason || `限流 (${status})`}，${Math.round(delayMs / 1000)} 秒后自动第 ${attempt} 次续跑…`;
                this.emit(run, false, db);
              },
              onReasoningDelta: (chunk) => {
                clearTtft();
                if (!liveSteps.thinking) {
                  liveSteps.thinking = {
                    id: nextStepId(),
                    kind: "thinking",
                    status: "running",
                    text: "",
                    startedAt: Date.now(),
                  };
                  run.snapshot.steps = [...run.snapshot.steps, liveSteps.thinking];
                }
                liveSteps.thinking.text += chunk;
                this.emit(run, false, db);
              },
              onToolDelta: (toolName) => {
                clearTtft();
                const label =
                  toolName === "write_file" || toolName === "write_files"
                    ? "正在编写源码文件…"
                    : toolName === "edit_file"
                      ? "正在生成局部修改…"
                      : toolName === "run_command"
                        ? "正在准备执行命令…"
                        : `正在准备调用 ${toolName}…`;
                if (run.snapshot.phase !== label) {
                  run.snapshot.phase = label;
                }
                this.emit(run, false, db);
              },
              onContentDelta: (chunk) => {
                clearTtft();
                if (liveSteps.thinking && liveSteps.thinking.status === "running") {
                  liveSteps.thinking.status = "done";
                  liveSteps.thinking.endedAt = Date.now();
                }
                if (!liveSteps.text) {
                  liveSteps.text = {
                    id: nextStepId(),
                    kind: "text",
                    status: "running",
                    text: "",
                    startedAt: Date.now(),
                  };
                  run.snapshot.steps = [...run.snapshot.steps, liveSteps.text];
                }
                run.snapshot.phase = "正在生成回复，等待保存本轮结果…";
                liveSteps.text.text += chunk;
                this.emit(run, false, db);
              },
            });
            clearTtft();
            break;
          } catch (err) {
            clearTtft();
            await db
              .prepare("UPDATE model_usage SET status='failure', failure_kind=?, pricing_state='incomplete' WHERE id=?")
              .bind(run.controller.signal.aborted ? "cancelled" : "provider", usageId)
              .run()
              .catch(() => {});

            if (run.controller.signal.aborted) {
              throw err;
            }

            // Fail over cleanly to the next healthy coding model if we haven't emitted partial final prose yet
            if (hasNextFallback && !liveSteps.text?.text) {
              if (liveSteps.thinking) {
                const dropId = liveSteps.thinking.id;
                run.snapshot.steps = run.snapshot.steps.filter((s) => s.id !== dropId);
                liveSteps.thinking = null;
              }
              const nextCand = modelChain[candIdx + 1];
              activeCandidateIdx = candIdx + 1;
              run.snapshot.phase = `上游 ${usedModel} 繁忙或超时，已自动无缝切换至 ${nextCand.model} 继续生成…`;
              this.emit(run, true, db);
              continue;
            }

            throw err;
          }
        }

        if (!turnResult) {
          throw new Error("所有可用模型通道暂时繁忙，请稍后重试。");
        }

        if (liveSteps.thinking) {
          liveSteps.thinking.status = "done";
          liveSteps.thinking.endedAt = Date.now();
        }
        if (liveSteps.text) {
          liveSteps.text.status = "done";
          liveSteps.text.endedAt = Date.now();
        }

        // Record LLM call usage & settle credits atomically
        const measured = {
          inputTokens: turnResult.usage.inputTokens,
          outputTokens: turnResult.usage.outputTokens,
          cacheReadTokens: turnResult.usage.cacheReadTokens,
          cacheWriteTokens: turnResult.usage.cacheWriteTokens ?? null,
        };
        const breakdown = priceUsageBreakdown(rates, measured, true, pricing.creditsPerYuan);
        try {
          await db
            .prepare(
              `UPDATE model_usage
                  SET status='success', input_tokens=?, output_tokens=?, cache_read_tokens=?, cache_write_tokens=?,
                      upstream_status=?, pricing_state=?, cost_cny=?,
                      official_cost_cny=?, billed_cost_cny=?, billed_credits=?, billing_multiplier=?
                WHERE id=?`,
            )
            .bind(
              measured.inputTokens,
              measured.outputTokens,
              measured.cacheReadTokens,
              measured.cacheWriteTokens,
              turnResult.upstreamStatus,
              breakdown.state,
              breakdown.billedCostCny,
              breakdown.officialCostCny,
              breakdown.billedCostCny,
              breakdown.billedCredits,
              breakdown.multiplier,
              usageId,
            )
            .run();
        } catch (err) {
          if (isCommercialSchemaMissing(err)) {
            await db
              .prepare(
                `UPDATE model_usage
                    SET status='success', input_tokens=?, output_tokens=?, cache_read_tokens=?, cache_write_tokens=?,
                        upstream_status=?, pricing_state=?, cost_cny=?
                  WHERE id=?`,
              )
              .bind(
                measured.inputTokens,
                measured.outputTokens,
                measured.cacheReadTokens,
                measured.cacheWriteTokens,
                turnResult.upstreamStatus,
                breakdown.state,
                breakdown.billedCostCny,
                usageId,
              )
              .run()
              .catch(() => {});
          }
        }

        const settled = await settleUsageBilling(db, {
          usageId,
          accountId: accountCtx.accountId,
          projectId: params.projectId,
          jobId: params.jobId,
          provider: usedProvider,
          model: usedModel,
          officialCostCny: breakdown.officialCostCny,
          billedCostCny: breakdown.billedCostCny,
          billedCredits: breakdown.billedCredits,
          modelMultiplier: pricing.modelMultiplier,
          memberDiscount: pricing.memberDiscount,
          effectiveMultiplier: pricing.effectiveMultiplier,
          trialFreeMode: pricing.trialFreeMode,
        });

        const creditsExhausted =
          !pricing.trialFreeMode &&
          settled.deducted &&
          settled.balanceAfter !== null &&
          settled.balanceAfter <= 0;
        if (creditsExhausted && turnResult.toolCalls.length > 0) {
          throw new Error(
            "当轮扣费后积分余额已用尽（剩余 0 积分），已暂停后续工具调用并保留当前工作区文件，充值后发送「继续」即可接着执行。",
          );
        }

        if (turnResult.content.trim()) {
          finalAssistantText = turnResult.content.trim();
        }

        messages.push({
          role: "assistant",
          content: turnResult.content || null,
          ...(providerAcceptsReasoningHistory(usedProvider, usedModel) && turnResult.reasoning
            ? { reasoning_content: turnResult.reasoning }
            : {}),
          ...(turnResult.toolCalls.length > 0 ? { tool_calls: turnResult.toolCalls } : {}),
        });

        // If no tool calls, nudge once/twice if the model stopped after only reading files or outputting an opener without writing any code
        if (turnResult.toolCalls.length === 0) {
          if (creditsExhausted) {
            completedNaturally = true;
            break;
          }
          if (!wroteAnyFile && !usedSshTool && emptyWriteNudgeRounds < 2) {
            emptyWriteNudgeRounds++;
            run.snapshot.phase = "检测到尚未写入代码，正在自动继续生成…";
            this.emit(run, true, db);
            messages.push({
              role: "user",
              content:
                "你还没有创建或修改任何项目文件，请不要只输出开场白或规划说明。请立即调用 write_files / write_file / edit_file 在工作区中完整实现需求，完成后再运行 npm run build 验证。",
            });
            continue;
          }
          if (dirtySinceLastBuild && autoHealRounds < MAX_AUTO_HEAL_ROUNDS) {
            await ensureSandboxReady();
            const routes = await discoverApiGetRoutes(wsKey);
            const checkScript = buildDeliveryCheckScript(routes);
            const buildStep: Extract<AgentStep, { kind: "command" }> = {
              id: nextStepId(),
              kind: "command",
              command: `npm run build && 后端路由探活 (${routes.slice(0, 4).join(", ") || "/"})`,
              status: "running",
              output: "",
              startedAt: Date.now(),
            };
            run.snapshot.steps = [...run.snapshot.steps, buildStep];
            run.snapshot.phase = "正在自动执行交付前构建与接口健康检查…";
            this.emit(run, true, db);

            const checkRes = await sandboxManager.execCommand(wsKey, checkScript, {
              timeoutMs: 75_000,
              signal: run.controller.signal,
              onChunk: (chunk) => {
                buildStep.output = (buildStep.output + chunk).slice(-16_000);
                this.emit(run, false, db);
              },
            });
            buildStep.exitCode = checkRes.exitCode;
            buildStep.durationMs = checkRes.durationMs;
            buildStep.output = checkRes.output;
            buildStep.status = checkRes.exitCode === 0 ? "done" : "error";
            buildStep.endedAt = Date.now();
            this.emit(run, true, db);

            if (checkRes.exitCode === 0) {
              dirtySinceLastBuild = false;
            } else {
              // Auto-heal: feed exact compile/API failure back into the loop!
              autoHealRounds++;
              run.snapshot.phase = `构建检查发现问题，正在自动修复（第 ${autoHealRounds}/${MAX_AUTO_HEAL_ROUNDS} 轮）…`;
              this.emit(run, true, db);
              messages.push({
                role: "user",
                content: `自动交付检查未通过（退出码 ${checkRes.exitCode}），请根据以下精确报错立即修复代码，并确认构建与后端接口通过后再总结：\n\`\`\`\n${checkRes.output.slice(-5000)}\n\`\`\``,
              });
              continue;
            }
          }

          // Mandatory pre-delivery preview self-check: verify the real proxied URL, module graph, MIME types & APIs
          if (wroteAnyFile && !verifiedPreviewSinceLastEdit && autoHealRounds < MAX_AUTO_HEAL_ROUNDS) {
            const verifyStarted = Date.now();
            const verifyStep: Extract<AgentStep, { kind: "command" }> = {
              id: nextStepId(),
              kind: "command",
              command: "预览自检：验证预览地址可访问性、首屏模块与接口",
              status: "running",
              output: "",
              startedAt: verifyStarted,
            };
            run.snapshot.steps = [...run.snapshot.steps, verifyStep];
            run.snapshot.phase = "正在自动检查预览页面能否正常访问与显示…";
            this.emit(run, true, db);

            const report = await runPreviewSelfCheck();
            verifyStep.exitCode = report.ok ? 0 : 1;
            verifyStep.durationMs = Date.now() - verifyStarted;
            verifyStep.output = report.summary;
            verifyStep.status = report.ok ? "done" : "error";
            verifyStep.endedAt = Date.now();
            this.emit(run, true, db);

            if (report.ok) {
              verifiedPreviewSinceLastEdit = true;
              completedNaturally = true;
              break;
            }

            autoHealRounds++;
            run.snapshot.phase = `预览自检发现访问或控制台问题，正在自动修复（第 ${autoHealRounds}/${MAX_AUTO_HEAL_ROUNDS} 轮）…`;
            this.emit(run, true, db);
            messages.push({
              role: "user",
              content:
                `首版预览自检未通过！请不要直接结束，先根据以下真实预览地址和报错明细彻底修复问题，然后重新验证直到通过：\n` +
                `\`\`\`\n${report.summary}\n\`\`\``,
            });
            continue;
          }

          completedNaturally = true;
          break;
        }

        // 4. Execute each tool call transparently
        for (const call of turnResult.toolCalls) {
          if (run.controller.signal.aborted) {
            throw new Error("任务已由用户取消。");
          }

          const parsedArgs = parseToolArguments(call.function.arguments || "");
          if (!parsedArgs) {
            const truncated = turnResult.finishReason === "length";
            messages.push({
              role: "tool",
              tool_call_id: call.id,
              content: truncated
                ? "工具参数 JSON 解析失败：本次响应触及 max_tokens 输出上限被截断！切勿将多个大文件打包进同一次 write_files，请立即改为逐个调用 write_file 分别写入每个文件。"
                : "工具参数 JSON 解析失败（可能内容过长或转义错误）。如正在批量写入多个文件，请拆分为单个 write_file 逐个写入。",
            });
            continue;
          }
          const args = parsedArgs;

          const toolName = call.function.name;
          let toolOutput = "";

          if (toolName === "list_files") {
            const step: Extract<AgentStep, { kind: "file" }> = {
              id: nextStepId(),
              kind: "file",
              action: "list",
              path: "/workspace",
              status: "running",
              startedAt: Date.now(),
            };
            run.snapshot.steps = [...run.snapshot.steps, step];
            run.snapshot.phase = "正在扫描工作区文件…";
            this.emit(run, false, db);
            try {
              const list = await sandboxManager.listFiles(wsKey);
              step.status = "done";
              step.summary = `共 ${list.length} 个文件`;
              step.endedAt = Date.now();
              toolOutput = list.map((f) => `${f.path} (${f.lines} 行, ${f.size} B)`).join("\n") || "(空目录)";
            } catch (err) {
              step.status = "error";
              step.error = err instanceof Error ? err.message : String(err);
              step.endedAt = Date.now();
              toolOutput = `错误：${step.error}`;
            }
            this.emit(run, false, db);
          } else if (toolName === "read_file") {
            const path = String(args.path ?? "");
            const step: Extract<AgentStep, { kind: "file" }> = {
              id: nextStepId(),
              kind: "file",
              action: "read",
              path,
              status: "running",
              startedAt: Date.now(),
            };
            run.snapshot.steps = [...run.snapshot.steps, step];
            run.snapshot.phase = `正在读取 ${path}…`;
            this.emit(run, false, db);
            try {
              const res = await sandboxManager.readFile(
                wsKey,
                path,
                typeof args.start_line === "number" ? args.start_line : undefined,
                typeof args.end_line === "number" ? args.end_line : undefined,
              );
              step.status = "done";
              step.summary = `第 ${res.startLine}-${res.endLine} 行（共 ${res.totalLines} 行）`;
              step.endedAt = Date.now();
              toolOutput = `文件 ${res.path}（第 ${res.startLine}-${res.endLine} / ${res.totalLines} 行）：\n${res.content}`;
            } catch (err) {
              step.status = "error";
              step.error = err instanceof Error ? err.message : String(err);
              step.endedAt = Date.now();
              toolOutput = `错误：${step.error}`;
            }
            this.emit(run, false, db);
          } else if (toolName === "write_files") {
            const rawFiles = Array.isArray(args.files) ? (args.files as Array<{ path?: unknown; content?: unknown }>) : [];
            if (!rawFiles.length) {
              toolOutput = "错误：files 参数需要是非空数组。";
            } else {
              const receipts: string[] = [];
              for (const item of rawFiles.slice(0, 6)) {
                const path = String(item.path ?? "");
                const content = String(item.content ?? "");
                const step: Extract<AgentStep, { kind: "file" }> = {
                  id: nextStepId(),
                  kind: "file",
                  action: "update",
                  path,
                  status: "running",
                  startedAt: Date.now(),
                };
                run.snapshot.steps = [...run.snapshot.steps, step];
                run.snapshot.phase = `正在写入 ${path}…`;
                this.emit(run, false, db);
                try {
                  const mut = await sandboxManager.writeFile(wsKey, path, content);
                  dirtySinceLastBuild = true;
                  verifiedPreviewSinceLastEdit = false;
                  wroteAnyFile = true;
                  step.action = mut.action;
                  step.status = "done";
                  step.addedLines = mut.addedLines;
                  step.removedLines = mut.removedLines;
                  step.diff = mut.diff;
                  step.summary = `${mut.action === "create" ? "已创建" : "已更新"} (+${mut.addedLines} / -${mut.removedLines})`;
                  step.endedAt = Date.now();
                  receipts.push(`已写入 ${mut.path}（+${mut.addedLines} / -${mut.removedLines} 行）${checkIndexCssGuard(mut.path, content)}`);
                } catch (err) {
                  step.status = "error";
                  step.error = err instanceof Error ? err.message : String(err);
                  step.endedAt = Date.now();
                  receipts.push(`写入 ${path} 失败：${step.error}`);
                }
              }
              maybeBumpPreview();
              this.emit(run, true, db);
              toolOutput = receipts.join("\n");
            }
          } else if (toolName === "write_file") {
            const path = String(args.path ?? "");
            const content = String(args.content ?? "");
            const step: Extract<AgentStep, { kind: "file" }> = {
              id: nextStepId(),
              kind: "file",
              action: "update",
              path,
              status: "running",
              startedAt: Date.now(),
            };
            run.snapshot.steps = [...run.snapshot.steps, step];
            run.snapshot.phase = `正在写入 ${path}…`;
            this.emit(run, false, db);
            try {
              const mut = await sandboxManager.writeFile(wsKey, path, content);
              dirtySinceLastBuild = true;
              verifiedPreviewSinceLastEdit = false;
              wroteAnyFile = true;
              step.action = mut.action;
              step.status = "done";
              step.addedLines = mut.addedLines;
              step.removedLines = mut.removedLines;
              step.diff = mut.diff;
              step.summary = `${mut.action === "create" ? "已创建" : "已更新"} (+${mut.addedLines} / -${mut.removedLines})`;
              step.endedAt = Date.now();
              toolOutput = `已写入 ${mut.path}（+${mut.addedLines} / -${mut.removedLines} 行，${mut.bytes} 字节）。${checkIndexCssGuard(mut.path, content)}`;
              maybeBumpPreview();
            } catch (err) {
              step.status = "error";
              step.error = err instanceof Error ? err.message : String(err);
              step.endedAt = Date.now();
              toolOutput = `错误：${step.error}`;
            }
            this.emit(run, true, db);
          } else if (toolName === "edit_file") {
            const path = String(args.path ?? "");
            const oldText = String(args.old_text ?? "");
            const newText = String(args.new_text ?? "");
            const step: Extract<AgentStep, { kind: "file" }> = {
              id: nextStepId(),
              kind: "file",
              action: "edit",
              path,
              status: "running",
              startedAt: Date.now(),
            };
            run.snapshot.steps = [...run.snapshot.steps, step];
            run.snapshot.phase = `正在修改 ${path}…`;
            this.emit(run, false, db);
            try {
              const mut = await sandboxManager.editFile(wsKey, path, oldText, newText);
              dirtySinceLastBuild = true;
              verifiedPreviewSinceLastEdit = false;
              wroteAnyFile = true;
              step.status = "done";
              step.addedLines = mut.addedLines;
              step.removedLines = mut.removedLines;
              step.diff = mut.diff;
              step.summary = `已修改 (+${mut.addedLines} / -${mut.removedLines})`;
              step.endedAt = Date.now();
              toolOutput = `已修改 ${mut.path}（+${mut.addedLines} / -${mut.removedLines} 行）。${checkIndexCssGuard(mut.path, newText)}`;
              maybeBumpPreview();
            } catch (err) {
              step.status = "error";
              step.error = err instanceof Error ? err.message : String(err);
              step.endedAt = Date.now();
              toolOutput = `错误：${step.error}`;
            }
            this.emit(run, true, db);
          } else if (toolName === "delete_file") {
            const path = String(args.path ?? "");
            const step: Extract<AgentStep, { kind: "file" }> = {
              id: nextStepId(),
              kind: "file",
              action: "delete",
              path,
              status: "running",
              startedAt: Date.now(),
            };
            run.snapshot.steps = [...run.snapshot.steps, step];
            run.snapshot.phase = `正在删除 ${path}…`;
            this.emit(run, false, db);
            try {
              const mut = await sandboxManager.deleteFile(wsKey, path);
              dirtySinceLastBuild = true;
              verifiedPreviewSinceLastEdit = false;
              wroteAnyFile = true;
              step.status = "done";
              step.removedLines = mut.removedLines;
              step.summary = `已删除 (-${mut.removedLines} 行)`;
              step.endedAt = Date.now();
              toolOutput = `已删除 ${mut.path}。`;
            } catch (err) {
              step.status = "error";
              step.error = err instanceof Error ? err.message : String(err);
              step.endedAt = Date.now();
              toolOutput = `错误：${step.error}`;
            }
            this.emit(run, false, db);
          } else if (toolName === "run_command") {
            const command = String(args.command ?? "").trim();
            const timeoutMs = typeof args.timeout_ms === "number" ? args.timeout_ms : 60_000;
            const step: Extract<AgentStep, { kind: "command" }> = {
              id: nextStepId(),
              kind: "command",
              command,
              status: "running",
              output: "",
              startedAt: Date.now(),
            };
            run.snapshot.steps = [...run.snapshot.steps, step];
            run.snapshot.phase = `正在执行命令：${command.slice(0, 48)}`;
            this.emit(run, true, db);

            await ensureSandboxReady();
            const res = await sandboxManager.execCommand(wsKey, command, {
              timeoutMs,
              signal: run.controller.signal,
              onChunk: (chunk) => {
                step.output = (step.output + chunk).slice(-16_000);
                this.emit(run, false, db);
              },
            });

            if (res.exitCode === 0 && /\bnpm\s+run\s+build\b/.test(command)) {
              dirtySinceLastBuild = false;
            }

            step.exitCode = res.exitCode;
            step.durationMs = res.durationMs;
            step.output = res.output;
            step.status = res.exitCode === 0 ? "done" : "error";
            step.endedAt = Date.now();
            this.emit(run, true, db);
            toolOutput = `命令退出码：${res.exitCode}（耗时 ${res.durationMs}ms）\n输出：\n${res.output.slice(-6000) || "(无输出)"}`;
          } else if (toolName === "get_preview_logs") {
            const tailLines = typeof args.tail_lines === "number" ? args.tail_lines : 80;
            const step: Extract<AgentStep, { kind: "logs" }> = {
              id: nextStepId(),
              kind: "logs",
              status: "running",
              output: "",
              startedAt: Date.now(),
            };
            run.snapshot.steps = [...run.snapshot.steps, step];
            run.snapshot.phase = "正在读取开发服务器日志…";
            this.emit(run, false, db);
            await ensureSandboxReady();
            const logs = await sandboxManager.getPreviewLogs(wsKey, tailLines);
            step.output = logs || "(暂无日志输出)";
            step.status = "done";
            step.endedAt = Date.now();
            this.emit(run, false, db);
            toolOutput = logs ? logs.slice(-6000) : "(暂无日志输出)";
          } else if (toolName === "verify_preview") {
            const verifyStarted = Date.now();
            const step: Extract<AgentStep, { kind: "command" }> = {
              id: nextStepId(),
              kind: "command",
              command: "verify_preview（检查预览地址可访问性与模块/接口）",
              status: "running",
              output: "",
              startedAt: verifyStarted,
            };
            run.snapshot.steps = [...run.snapshot.steps, step];
            run.snapshot.phase = "正在自检预览页面可访问性与控制台报错…";
            this.emit(run, true, db);
            const report = await runPreviewSelfCheck();
            if (report.ok) {
              verifiedPreviewSinceLastEdit = true;
            }
            step.exitCode = report.ok ? 0 : 1;
            step.durationMs = Date.now() - verifyStarted;
            step.output = report.summary;
            step.status = report.ok ? "done" : "error";
            step.endedAt = Date.now();
            this.emit(run, true, db);
            toolOutput = report.summary;
          } else if (toolName === "ssh_list_hosts") {
            usedSshTool = true;
            if (!sshEnabled || !runAccountCtx.accountId) {
              toolOutput = "错误：当前账号未开通外部 SSH 运维权限，请联系管理员在后台开启。";
            } else {
              const hosts = await listUserSshHosts(db, runAccountCtx.accountId);
              toolOutput = hosts.length
                ? hosts
                    .map(
                      (h) =>
                        `host_id="${h.id}" | 名称=${h.name} | 地址=${h.username}@${h.host}:${h.port} | 认证=${h.authType} | 状态=${h.lastStatus || "未测试"}`,
                    )
                    .join("\n")
                : "当前尚未配置任何外部 SSH 主机，请先在「个人中心 → 外部 SSH 主机」中添加。";
            }
          } else if (toolName === "ssh_exec") {
            usedSshTool = true;
            const hostId = String(args.host_id ?? "").trim();
            const command = String(args.command ?? "").trim();
            const timeoutMs = typeof args.timeout_ms === "number" ? args.timeout_ms : 45_000;
            const startedAt = Date.now();
            const step: Extract<AgentStep, { kind: "command" }> = {
              id: nextStepId(),
              kind: "command",
              command: `[SSH] ${command.slice(0, 80)}`,
              status: "running",
              output: "",
              startedAt,
            };
            run.snapshot.steps = [...run.snapshot.steps, step];
            run.snapshot.phase = "正在通过受控 SSH 在外部主机执行命令…";
            this.emit(run, true, db);
            if (!sshEnabled || !runAccountCtx.accountId) {
              step.status = "error";
              step.exitCode = 1;
              step.output = "当前账号未开通外部 SSH 运维权限。";
              step.endedAt = Date.now();
              this.emit(run, true, db);
              toolOutput = "错误：当前账号未开通外部 SSH 运维权限。";
            } else {
              try {
                const res = await execUserSshCommand(db, {
                  accountId: runAccountCtx.accountId,
                  projectId: params.projectId,
                  hostId,
                  command,
                  timeoutMs,
                  signal: run.controller.signal,
                  onChunk: (chunk) => {
                    step.output = (step.output + chunk).slice(-16_000);
                    this.emit(run, false, db);
                  },
                });
                step.command = `[SSH ${res.hostName}] ${command.slice(0, 72)}`;
                step.exitCode = res.exitCode;
                step.durationMs = res.durationMs;
                step.output = res.output;
                step.status = res.exitCode === 0 ? "done" : "error";
                step.endedAt = Date.now();
                this.emit(run, true, db);
                toolOutput = `主机：${res.hostName}（${res.targetHost}）\n退出码：${res.exitCode}（耗时 ${res.durationMs}ms）\n输出：\n${res.output.slice(-6000) || "(无输出)"}`;
              } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                step.status = "error";
                step.exitCode = 1;
                step.durationMs = Date.now() - startedAt;
                step.output = msg;
                step.endedAt = Date.now();
                this.emit(run, true, db);
                toolOutput = `SSH 执行失败：${msg}`;
              }
            }
          } else if (toolName === "ssh_upload_file") {
            usedSshTool = true;
            const hostId = String(args.host_id ?? "").trim();
            const workspacePath = String(args.workspace_path ?? "").trim();
            const remotePath = String(args.remote_path ?? "").trim();
            const startedAt = Date.now();
            const step: Extract<AgentStep, { kind: "command" }> = {
              id: nextStepId(),
              kind: "command",
              command: `[SFTP 上传] ${workspacePath} -> ${remotePath}`,
              status: "running",
              output: "",
              startedAt,
            };
            run.snapshot.steps = [...run.snapshot.steps, step];
            run.snapshot.phase = `正在上传 ${workspacePath} 至外部 SSH 主机…`;
            this.emit(run, true, db);
            if (!sshEnabled || !runAccountCtx.accountId) {
              step.status = "error";
              step.exitCode = 1;
              step.output = "当前账号未开通外部 SSH 运维权限。";
              step.endedAt = Date.now();
              this.emit(run, true, db);
              toolOutput = "错误：当前账号未开通外部 SSH 运维权限。";
            } else {
              try {
                const { absPath, cleanRel } = sandboxManager.resolveWorkspaceFilePath(wsKey, workspacePath);
                const res = await uploadWorkspaceFileOverSsh(db, {
                  accountId: runAccountCtx.accountId,
                  projectId: params.projectId,
                  hostId,
                  localAbsPath: absPath,
                  remotePath,
                });
                step.command = `[SFTP ${res.hostName}] ${cleanRel} -> ${res.remotePath}`;
                step.exitCode = 0;
                step.durationMs = res.durationMs;
                step.output = `上传成功：${cleanRel} (${res.bytes} B) -> ${res.remotePath}`;
                step.status = "done";
                step.endedAt = Date.now();
                this.emit(run, true, db);
                toolOutput = `SFTP 上传成功：${cleanRel}（${res.bytes} 字节）已上传至 ${res.hostName}:${res.remotePath}（耗时 ${res.durationMs}ms）。`;
              } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                step.status = "error";
                step.exitCode = 1;
                step.durationMs = Date.now() - startedAt;
                step.output = msg;
                step.endedAt = Date.now();
                this.emit(run, true, db);
                toolOutput = `SFTP 上传失败：${msg}`;
              }
            }
          } else {
            toolOutput = `未知工具：${toolName}`;
          }

          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: toolOutput,
          });
        }
      }

      // 5. Ensure sandbox container finished starting & snapshot workspace files into MySQL
      await ensureSandboxReady().catch(() => null);
      run.snapshot.phase = "正在保存项目版本与最终回复…";
      this.emit(run, true, db);
      const snapshotFiles = await sandboxManager.snapshotFiles(wsKey);
      const bundleJson = JSON.stringify({
        format: "lengchuang.sandbox.v2",
        runtime: "sandbox-node",
        files: snapshotFiles,
      });
      const editHash = createHash("sha256").update(bundleJson).digest("hex");
      const nowIso = new Date().toISOString();

      const projectRow = await db
        .prepare("SELECT title FROM projects WHERE id = ?")
        .bind(params.projectId)
        .first<{ title: string }>();
      const threadRow = await db
        .prepare("SELECT head_version_id AS headVersionId, published_base_version_id AS publishedBaseVersionId FROM project_threads WHERE id = ?")
        .bind(params.threadId)
        .first<{ headVersionId: string | null; publishedBaseVersionId: string | null }>();

      const fallbackHtml = buildFallbackHtml(projectRow?.title || "棱创AI 全栈应用", run.snapshot.previewUrl);
      const replyContent = completedNaturally
        ? finalAssistantText || "已完成代码编写与构建检查，右侧可实时预览并体验前后端功能。"
        : `${finalAssistantText ? finalAssistantText + "\n\n" : ""}⚠️ 本轮已达到单次最大执行步数（${MAX_AGENT_ITERATIONS} 步），当前已完成的文件已自动保存，请直接回复「继续」接着完成剩余页面与构建检查。`;

      await db.transaction(async (tx) => {
        const owner = await tx.prepare("SELECT status FROM jobs WHERE id=? FOR UPDATE").bind(params.jobId).first<{status: string}>();
        if (owner?.status !== "running" || run.controller.signal.aborted) {
          if (!run.controller.signal.aborted) run.controller.abort();
          throw new Error("任务已结束");
        }
        await tx
          .prepare(
            `INSERT INTO messages(id, project_id, thread_id, role, content, created_at)
             VALUES(?, ?, ?, 'assistant', ?, ?)
             ON DUPLICATE KEY UPDATE content = VALUES(content)`,
          )
          .bind(params.jobId, params.projectId, params.threadId, replyContent, nowIso)
          .run();

        const existingEdit = await tx
          .prepare("SELECT id FROM versions WHERE thread_id = ? AND edit_hash = ?")
          .bind(params.threadId, editHash)
          .first<{ id: string }>();

        let versionId = existingEdit?.id;
        if (!versionId) {
          versionId = params.jobId;
          const label = params.prompt.trim().slice(0, 60) || "全栈更新";
          await tx
            .prepare(
              `INSERT INTO versions(id, project_id, thread_id, published_base_version_id, parent_version_id, parent_known, edit_hash, detached, label, html, created_at)
               VALUES(?, ?, ?, ?, ?, 1, ?, 0, ?, ?, ?)
               ON DUPLICATE KEY UPDATE html = VALUES(html), label = VALUES(label)`,
            )
            .bind(
              versionId,
              params.projectId,
              params.threadId,
              threadRow?.publishedBaseVersionId ?? null,
              threadRow?.headVersionId ?? null,
              editHash,
              label,
              fallbackHtml,
              nowIso,
            )
            .run();

          await tx
            .prepare(
              `INSERT INTO version_bundles(version_id, project_id, runtime, bundle_json)
               VALUES(?, ?, 'sandbox-node', ?)
               ON DUPLICATE KEY UPDATE runtime = VALUES(runtime), bundle_json = VALUES(bundle_json)`,
            )
            .bind(versionId, params.projectId, bundleJson)
            .run();
        }

        await tx
          .prepare("UPDATE project_threads SET head_version_id = ?, updated_at = ? WHERE id = ?")
          .bind(versionId, nowIso, params.threadId)
          .run();

        await tx
          .prepare("UPDATE projects SET updated_at = ? WHERE id = ?")
          .bind(nowIso, params.projectId)
          .run();

        const packed = compactSnapshotForDb(reconcileSnapshot(run.snapshot, "ready"));

        await tx
          .prepare(
            `UPDATE jobs
                SET status = 'ready', detail = ?, preview_url = ?, activity_revision = activity_revision + 1,
                    activity_snapshot = ?, updated_at = ?
              WHERE id = ?`,
          )
          .bind(replyContent.slice(0, 2000), run.snapshot.previewUrl, packed, nowIso, params.jobId)
          .run();
      });

      if (projectKindRow?.ownerId) {
        const touchedFiles = Array.from(
          new Set(
            run.snapshot.steps
              .filter(
                (s): s is Extract<AgentStep, { kind: "file" }> =>
                  s.kind === "file" && (s.action === "create" || s.action === "update" || s.action === "edit" || s.action === "delete"),
              )
              .map((s) => s.path)
              .filter(Boolean),
          ),
        ).slice(0, 30);
        const promptTitle = params.prompt.replace(/\s+/g, " ").trim().slice(0, 70) || "完成全栈任务";
        await appendMemoryEntry(db, {
          ownerId: projectKindRow.ownerId,
          accountId: runAccountCtx.accountId,
          projectId: params.projectId,
          projectName: projectRow?.title || "",
          agentSource: "lengchuang",
          kind: "work_log",
          title: `棱创 AI：${promptTitle}`,
          content: replyContent.slice(0, 2400),
          files: touchedFiles,
          tags: ["auto_log"],
        }).catch(() => {});
      }

      run.snapshot = reconcileSnapshot(run.snapshot, "ready");
      this.emit(run, false);
    } catch (err) {
      const reasonMsg = run.controller.signal.reason instanceof Error ? run.controller.signal.reason.message : "";
      const timeout = reasonMsg.includes("时长上限") || reasonMsg.includes("已超时");
      const settled = await db.transaction(async tx => {
        const row = await tx.prepare("SELECT status FROM jobs WHERE id=? FOR UPDATE")
          .bind(params.jobId).first<{ status: string }>();
        if (!row) return null;
        if (isTerminalRun(row.status)) return reconcileSnapshot(run.snapshot, row.status);
        if (row.status !== "running" && row.status !== "cancelling") return null;
        const stopped = row.status === "cancelling" || (run.controller.signal.aborted && !timeout);
        const detail = stopped ? "已取消本轮生成。" : timeout ? (reasonMsg || "本轮生成已超时，工作区文件已保留。")
          : err instanceof Error ? err.message : "生成过程中发生未知错误。";
        const snapshot = reconcileSnapshot(run.snapshot, stopped ? "cancelled" : "failed");
        snapshot.error = detail;
        snapshot.updatedAt = Date.now();
        await tx.prepare(
          `UPDATE jobs SET status=?, detail=?, preview_url=COALESCE(?,preview_url),
             activity_revision=activity_revision+1, activity_snapshot=?, updated_at=? WHERE id=?`,
        ).bind(snapshot.status, detail.slice(0, 2000), snapshot.previewUrl, compactSnapshotForDb(snapshot),
          new Date(snapshot.updatedAt).toISOString(), params.jobId).run();
        return snapshot;
      });
      if (settled) {
        run.snapshot = settled;
        this.emit(run, true);
      }
    }
  }
}

const globalRunManager = globalThis as unknown as { __lcAgentRunManager?: AgentRunManager };
export const agentRunManager = (globalRunManager.__lcAgentRunManager ??= new AgentRunManager());
