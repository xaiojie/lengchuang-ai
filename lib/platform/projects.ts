import {
  buildAttachmentWorkspacePath,
  encodeMessageWithAttachments,
  validateAttachments,
  type StoredAttachmentMeta,
  type UploadedAttachmentInput,
} from "@/lib/agent/attachments";
import { agentRunManager, workspaceKeyFor } from "@/lib/agent/run-manager";
import { queuePositions, queueStart } from "@/lib/agent/queue-helpers";
import { isV2Snapshot, reconcileSnapshot, type AgentRunSnapshot } from "@/lib/agent/types";
import { sandboxManager } from "@/lib/sandbox/docker-sandbox";
import type { PlatformDatabase } from "@/db";
import { AUTO_MODEL_SELECTION, defaultEffort, defaultSelection, effortOptions, isAutoSelection, isProvider, isValidProviderId, validLaunchSelection, validSelection, type ModelSelection, type ReasoningEffort } from "@/lib/models";
import { classifyIntent, pickOptimalModelForIntent } from "@/lib/agent/auto-router";
import { accessibleOwners, requireProject, requireThread, type Project } from "./access";
import { ApiError, readObject, reply } from "./http";
import { PROVIDER_LABELS } from "./model-key";
import { deriveInitialTitle, scheduleAiProjectTitle } from "./project-title";
import { ensureVisitor, requestTokenHash } from "./sessions";
import { ensureDefaultThread, type ProjectThread } from "./threads";
import { getCommercialConfig } from "./commercial-config";
import { sanitizeActivity } from "@/shared/job-activity.mjs";
import { getProjectTotalCredits, getTurnUsage } from "./usage-cost";
import { readThreadGoal } from "./thread-goal";
import { assertCanStartGeneration } from "./wallet";

interface Turn {
  prompt: string;
  storedPrompt: string;
  attachments: UploadedAttachmentInput[];
  storedAttachments: StoredAttachmentMeta[];
  requestId: string;
  selection?: ModelSelection;
  title?: string;
  appKind?: "web" | "miniprogram";
}
type SavedTurn = ModelSelection & { content: string; jobId: string };

const MAX_TURN_BODY_BYTES = 60 * 1024 * 1024; // Supports up to 10 universal binary/image/document attachments + text prompt

async function persistTurnAttachments(
  projectId: string,
  threadId: string,
  attachments: UploadedAttachmentInput[],
  metas: StoredAttachmentMeta[],
) {
  if (!attachments.length) return;
  const wsKey = workspaceKeyFor(projectId, threadId);
  for (let i = 0; i < attachments.length; i++) {
    const att = attachments[i];
    const meta = metas[i];
    if (!meta) continue;
    if (att.kind === "image") {
      const commaIdx = att.data.indexOf(",");
      const b64 = commaIdx >= 0 ? att.data.slice(commaIdx + 1) : att.data;
      const buf = Buffer.from(b64, "base64");
      await sandboxManager.writeBinaryFile(wsKey, meta.workspacePath, buf);
    } else {
      if (att.rawBase64 && meta.rawWorkspacePath) {
        const rawBuf = Buffer.from(att.rawBase64, "base64");
        await sandboxManager.writeBinaryFile(wsKey, meta.rawWorkspacePath, rawBuf);
      }
      await sandboxManager.writeFile(wsKey, meta.workspacePath, att.data);
    }
  }
}

async function readTurn(db: PlatformDatabase, request: Request): Promise<Turn> {
  const { prompt: rawPrompt, requestId, provider, model, reasoningEffort, title, appKind: rawAppKind, attachments: rawAttachments } =
    await readObject(request, MAX_TURN_BODY_BYTES);
  const appKind: "web" | "miniprogram" = rawAppKind === "miniprogram" ? "miniprogram" : "web";
  const validatedAtt = validateAttachments(rawAttachments);
  if (!validatedAtt.ok) throw new ApiError(400, validatedAtt.error);
  const attachments = validatedAtt.items;
  const promptText = typeof rawPrompt === "string" ? rawPrompt.trim() : "";
  if (!promptText && attachments.length === 0) throw new ApiError(400, "请输入你的想法或上传参考图片/文件。");
  const prompt = promptText || "请参考我上传的图片或文件实现需求。";
  if (prompt.length > 8000) throw new ApiError(400, "每条消息最多可输入 8000 个字符。");
  if (typeof requestId !== "string" || !/^[A-Za-z0-9._:~-]{1,128}$/.test(requestId))
    throw new ApiError(400, "请求标识无效，请重新提交。");
  const storedAttachments: StoredAttachmentMeta[] = attachments.map((att, idx) => ({
    name: att.name,
    mimeType: att.mimeType,
    size: att.size,
    kind: att.kind,
    ...buildAttachmentWorkspacePath(att, `${requestId}:${idx}`),
  }));
  const storedPrompt = encodeMessageWithAttachments(prompt, storedAttachments);
  let customTitle: string | undefined;
  if (typeof title === "string" && title.trim()) {
    const normalized = title.trim().replace(/\s+/g, " ");
    if (Array.from(normalized).length > 96) throw new ApiError(400, "项目名称最多 96 个字符。");
    customTitle = normalized;
  }
  if (provider === undefined && model === undefined && reasoningEffort === undefined) {
    return { prompt, storedPrompt, attachments, storedAttachments, requestId, title: customTitle, appKind };
  }
  if (provider === "auto" || model === "auto") {
    return {
      prompt,
      storedPrompt,
      attachments,
      storedAttachments,
      requestId,
      title: customTitle,
      appKind,
      selection: AUTO_MODEL_SELECTION,
    };
  }
  const config = await getCommercialConfig(db);
  const dynamicProvider = typeof provider === "string"
    ? config.providers.find((item) => item.id === provider && item.enabled)
    : undefined;
  const dynamicModel = typeof provider === "string" && typeof model === "string"
    ? config.models.find((item) => item.providerId === provider && item.modelId === model && item.enabled)
    : undefined;
  if (
    !isValidProviderId(provider) ||
    typeof model !== "string" ||
    !(dynamicModel && dynamicProvider) && (!isProvider(provider) || !validSelection(provider, model))
  ) {
    throw new ApiError(400, "这个模型当前不可选，请重新选择。");
  }
  const allowedEfforts = dynamicModel ? dynamicModel.effortOptions : effortOptions(provider, model);
  const effort = allowedEfforts.find(value => value === reasoningEffort);
  if (reasoningEffort !== undefined && !effort)
    throw new ApiError(400, "此模型不支持所选推理强度，请重新选择。");
  return {
    prompt,
    storedPrompt,
    attachments,
    storedAttachments,
    requestId,
    title: customTitle,
    appKind,
    selection: { provider, model, reasoningEffort: effort },
  };
}

function summary(project: Project) {
  const { id, title, updatedAt, provider, model, reasoningEffort, appKind } = project;
  return {
    id,
    title,
    appKind: appKind === "miniprogram" ? ("miniprogram" as const) : ("web" as const),
    updatedAt,
    provider,
    model,
    ...(reasoningEffort && { reasoningEffort }),
  };
}

function matchesReplay(original: ModelSelection, selection?: ModelSelection) {
  return !selection || (original.provider === selection.provider && original.model === selection.model &&
    (selection.reasoningEffort === undefined || original.reasoningEffort === selection.reasoningEffort));
}

async function resolveTurnSelection(db: PlatformDatabase, turn: Turn, thread?: ModelSelection): Promise<ModelSelection> {
  const config = await getCommercialConfig(db).catch(() => null);
  const isDynamicActive = (p: string, m: string) =>
    Boolean(
      config?.providers.some(pr => pr.id === p && pr.enabled) &&
      config?.models.find(mo => mo.providerId === p && mo.modelId === m && mo.enabled),
    );
  if (isAutoSelection(turn.selection) || (!turn.selection && isAutoSelection(thread))) {
    const { intent } = classifyIntent(turn.prompt);
    const projectIntent = intent === "general" ? "coding" : intent;
    const defaultModel = config?.models.find((m) => m.isDefault && m.enabled) ?? config?.models.find((m) => m.enabled);
    const fallbackSel = defaultModel
      ? { provider: defaultModel.providerId, model: defaultModel.modelId, reasoningEffort: defaultModel.defaultEffort }
      : { provider: defaultSelection.provider, model: defaultSelection.model, reasoningEffort: defaultEffort(defaultSelection.provider, defaultSelection.model) };
    const picked = await pickOptimalModelForIntent(db, projectIntent, turn.attachments, fallbackSel);
    return {
      provider: picked.provider,
      model: picked.model,
      reasoningEffort: picked.reasoningEffort ?? defaultEffort(picked.provider, picked.model),
    };
  }
  const previous = thread && (isDynamicActive(thread.provider, thread.model) || validLaunchSelection(thread.provider, thread.model))
    ? thread
    : defaultSelection;
  const selected = turn.selection ?? previous;
  const dynamicModel = config?.models.find(mo => mo.providerId === selected.provider && mo.modelId === selected.model && mo.enabled);
  const dynamicOk = Boolean(dynamicModel && config?.providers.some(pr => pr.id === selected.provider && pr.enabled));
  if (!dynamicOk && !validLaunchSelection(selected.provider, selected.model))
    throw new ApiError(400, "此模型已停止接受新任务，请重新选择模型。");
  const inherited = selected.provider === previous.provider && selected.model === previous.model ? previous.reasoningEffort : undefined;
  const reasoningEffort = selected.reasoningEffort ?? inherited ?? dynamicModel?.defaultEffort ?? defaultEffort(selected.provider, selected.model);
  return {provider: selected.provider, model: selected.model, reasoningEffort};
}

async function saveTurn(tx: PlatformDatabase, projectId: string, threadId: string, turn: Turn, selected: ModelSelection, at: string) {
  const id = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  await tx.prepare("INSERT INTO messages(id,project_id,thread_id,role,content,request_id,created_at) VALUES(?,?,?,'user',?,?,?)")
    .bind(id, projectId, threadId, turn.storedPrompt, turn.requestId, at).run();
  const goal = await readThreadGoal(tx, projectId, threadId, true);
  // In Sandbox Agent v2 mode, enforce strict per-thread FIFO serial execution:
  // start immediately when the thread is idle, otherwise enqueue cleanly without aborting the active run.
  const isSandbox = process.env.LC_SANDBOX_AGENT === "1";
  let shouldQueue = !isSandbox;
  if (isSandbox) {
    const busyRow = await tx
      .prepare(
        `SELECT id FROM jobs
          WHERE project_id=? AND COALESCE(thread_id,project_id)=?
            AND created_at >= ? AND status IN ('queued','running','cancelling')
          LIMIT 1 FOR UPDATE`,
      )
      .bind(projectId, threadId, queueStart())
      .first<{ id: string }>();
    shouldQueue = Boolean(busyRow) || agentRunManager.isThreadBusy(projectId, threadId);
  }
  const initialStatus = shouldQueue ? "queued" : "running";
  const initialDetail = isSandbox && shouldQueue ? "排队等待中，上一轮完成后将自动开始" : null;
  await tx.prepare("INSERT INTO jobs(id,project_id,thread_id,message_id,status,detail,started_at,provider,model,reasoning_effort,goal_snapshot,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(jobId, projectId, threadId, id, initialStatus, initialDetail, shouldQueue ? null : at, selected.provider, selected.model, selected.reasoningEffort ?? null, JSON.stringify(goal), at, at).run();
  return { jobId, messageId: id, queued: shouldQueue };
}

export async function createProject(db: PlatformDatabase, request: Request) {
  const turn = await readTurn(db, request);
  const visitor = await ensureVisitor(db, request);
  let autoTitleSeed: { id: string; title: string; selected: ModelSelection } | null = null;
  let sandboxStart: { jobId: string; projectId: string; threadId: string; messageId: string; selected: ModelSelection } | null = null;
  const project = await db.transaction(async tx => {
    const now = Date.now();
    const owner = await tx.prepare("SELECT o.id FROM owners o JOIN sessions s ON s.owner_id=o.id WHERE s.token_hash=? AND s.expires_at>? FOR UPDATE")
      .bind(visitor.tokenHash, now).first<{ id: string }>();
    if (!owner) throw new ApiError(409, "当前会话已发生变化，请刷新后重试。");
    const existing = await tx.prepare(
      `SELECT p.id, p.title, p.updated_at AS updatedAt, p.provider, p.model, p.reasoning_effort AS reasoningEffort,
              j.provider AS sentProvider, j.model AS sentModel, j.reasoning_effort AS sentEffort, m.content
         FROM projects p LEFT JOIN messages m ON m.project_id=p.id AND m.request_thread_id=p.id AND m.request_id=p.creation_request_id
         LEFT JOIN jobs j ON j.message_id=m.id AND j.project_id=p.id AND COALESCE(j.thread_id,j.project_id)=p.id
        WHERE p.creation_request_id=? AND p.owner_id IN (${accessibleOwners}) ORDER BY p.seq`,
    ).bind(turn.requestId, visitor.tokenHash, now).all<Project & { content: string | null; sentProvider: ModelSelection["provider"] | null; sentModel: string | null; sentEffort: ReasoningEffort | null }>();
    if (existing.results.length) {
      const replay = existing.results.find(row => row.content === turn.storedPrompt && row.sentProvider && row.sentModel &&
        matchesReplay({provider: row.sentProvider, model: row.sentModel, reasoningEffort: row.sentEffort ?? undefined}, turn.selection));
      if (!replay) throw new ApiError(409, "这个请求标识已用于其他项目或模型，请重新发送。");
      return summary(replay);
    }
    const selected = await resolveTurnSelection(tx, turn);
    await assertCanStartGeneration(tx, owner.id, selected.provider, selected.model);
    const id = crypto.randomUUID();
    const at = new Date(now).toISOString();
    const title = turn.title ?? deriveInitialTitle(turn.prompt);
    const appKind = turn.appKind === "miniprogram" ? "miniprogram" : "web";
    await tx.prepare("INSERT INTO projects(id,owner_id,creation_request_id,title,app_kind,provider,model,reasoning_effort,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .bind(id, owner.id, turn.requestId, title, appKind, selected.provider, selected.model, selected.reasoningEffort ?? null, at, at).run();
    await ensureDefaultThread(tx, id);
    const saved = await saveTurn(tx, id, id, turn, selected, at);
    if (!saved.queued) {
      sandboxStart = { jobId: saved.jobId, projectId: id, threadId: id, messageId: saved.messageId, selected };
    }
    if (!turn.title) autoTitleSeed = { id, title, selected };
    return { id, title, appKind, updatedAt: at, ...selected };
  });
  if (turn.attachments.length > 0) {
    await persistTurnAttachments(project.id, project.id, turn.attachments, turn.storedAttachments);
  }
  if (process.env.LC_SANDBOX_AGENT !== "0" && sandboxStart) {
    const start = sandboxStart as { jobId: string; projectId: string; threadId: string; messageId: string; selected: ModelSelection };
    agentRunManager.startJob({
      jobId: start.jobId,
      projectId: start.projectId,
      threadId: start.threadId,
      messageId: start.messageId,
      prompt: turn.storedPrompt,
      provider: start.selected.provider,
      model: start.selected.model,
      reasoningEffort: start.selected.reasoningEffort,
    });
  }
  if (autoTitleSeed) {
    const seed = autoTitleSeed as { id: string; title: string; selected: ModelSelection };
    scheduleAiProjectTitle(db, seed.id, seed.title, turn.prompt, seed.selected);
  }
  return reply({ project }, 201, visitor.cookie);
}

export async function listProjects(db: PlatformDatabase, request: Request) {
  const token = await requestTokenHash(request);
  if (!token) return reply({ projects: [] });
  const rows = await db.prepare(`SELECT id,title,COALESCE(app_kind,'web') AS appKind,updated_at AS updatedAt,provider,model,reasoning_effort AS reasoningEffort FROM projects
    WHERE owner_id IN (${accessibleOwners}) ORDER BY updated_at DESC,seq DESC`).bind(token, Date.now()).all<
      { id: string; title: string; appKind: "web" | "miniprogram"; updatedAt: string; provider: string; model: string; reasoningEffort: ReasoningEffort | null }
    >();
  if (!rows.results.length) return reply({ projects: [] });
  const ids = rows.results.map((project) => project.id);
  const placeholders = ids.map(() => "?").join(",");
  const threadRows = await db.prepare(`SELECT id, project_id AS projectId, title, updated_at AS updatedAt
    FROM project_threads WHERE project_id IN (${placeholders})
    ORDER BY (id = project_id) DESC, updated_at DESC, id`).bind(...ids).all<
      { id: string; projectId: string; title: string; updatedAt: string }
    >();
  const byProject = new Map<string, { id: string; projectId: string; title: string; updatedAt: string }[]>();
  for (const row of threadRows.results) {
    const list = byProject.get(row.projectId) ?? [];
    list.push(row);
    byProject.set(row.projectId, list);
  }
  const projects = rows.results.map((project) => ({
    ...project,
    threads: byProject.get(project.id) ?? [{ id: project.id, projectId: project.id, title: "默认对话", updatedAt: project.updatedAt }],
  }));
  return reply({ projects });
}

type TaskRow = ModelSelection & {
  id: string; messageId: string; prompt: string; status: string; detail: string | null;
  previewUrl: string | null; workspaceUrl: string | null; createdAt: string; updatedAt: string;
  startedAt: string | null;
};

const taskFields = `SELECT j.id,j.message_id AS messageId,m.content AS prompt,j.status,j.detail,j.provider,j.model,j.reasoning_effort AS reasoningEffort,
  j.preview_url AS previewUrl,j.workspace_url AS workspaceUrl,j.created_at AS createdAt,
  j.started_at AS startedAt,j.updated_at AS updatedAt
  FROM jobs j JOIN messages m ON m.id=j.message_id AND m.project_id=j.project_id
    AND m.request_thread_id=COALESCE(j.thread_id,j.project_id)
  WHERE j.project_id=? AND COALESCE(j.thread_id,j.project_id)=?`;

function viewTask(row: TaskRow, since: string, positions: Map<string, number>) {
  const result = {...row};
  if (row.createdAt < since && ["running", "queued", "waiting_key", "cancelling"].includes(row.status)) {
    result.status = "failed";
    result.detail = "这是旧环境中未完成的请求，需求已保留。需要继续时请重新发送。";
  } else if (row.status === "failed" && row.startedAt === null && row.createdAt >= since &&
      row.detail === `请在个人中心配置 ${PROVIDER_LABELS[row.provider] ?? row.provider} 密钥，或请管理员配置同一供应商后重新发送。`) {
    result.status = "waiting_key";
    result.detail = "需求已保存，配置所选供应商的密钥后可继续本轮。";
  }
  return { ...Object.fromEntries(Object.entries(result).filter(([,value]) => value != null)), status: result.status,
    ...(result.status === "queued" && positions.has(row.id) && {queuePosition: positions.get(row.id)}) };
}

async function turnHistory(tx: PlatformDatabase, thread: ProjectThread) {
  const {id, projectId} = thread;
  const since = queueStart();
  const [messages, saved, latest, active, usage, totalCredits] = await Promise.all([
    tx.prepare(`SELECT id,role,content,created_at AS createdAt FROM messages
      WHERE project_id=? AND request_thread_id=? ORDER BY seq`).bind(projectId,id).all(),
    tx.prepare(`SELECT id AS jobId,message_id AS messageId,status,activity_snapshot AS snapshot
      FROM jobs WHERE project_id=? AND COALESCE(thread_id,project_id)=? AND (activity_snapshot IS NOT NULL OR status IN ('queued','running'))
      ORDER BY seq`).bind(projectId,id).all<{ jobId: string; messageId: string; status: string; snapshot: string | null }>(),
    tx.prepare(taskFields + " ORDER BY j.seq DESC LIMIT 1").bind(projectId,id).first<TaskRow>(),
    tx.prepare(taskFields + ` AND j.created_at>=? AND (
      j.status IN ('queued','running','waiting_key','cancelling') OR
      (j.status='failed' AND j.started_at IS NULL AND j.detail LIKE '请在个人中心配置 % 密钥，或请管理员配置同一供应商后重新发送。'))
      ORDER BY j.seq`).bind(projectId,id,since).all<TaskRow>(),
    getTurnUsage(tx, projectId, id),
    getProjectTotalCredits(tx, projectId),
  ]);
  const activities: Array<{ jobId: string; messageId: string; status: string; activity?: ReturnType<typeof sanitizeActivity>; v2Activity?: AgentRunSnapshot }> = [];
  for (const { snapshot, ...job } of saved.results) {
    const live = agentRunManager.getSnapshot(job.jobId);
    if (live) {
      activities.push({ ...job, v2Activity: reconcileSnapshot(live, job.status) });
      continue;
    }
    if (!snapshot) continue;
    try {
      const parsed = JSON.parse(snapshot);
      if (isV2Snapshot(parsed)) {
        activities.push({ ...job, v2Activity: reconcileSnapshot(parsed, job.status) });
        continue;
      }
      const activity = sanitizeActivity(parsed);
      if (activity && (activity.plan.length || activity.events.length || activity.checks?.length)) {
        activities.push({ ...job, activity });
      }
    } catch {
      // Ignore malformed snapshots
    }
  }
  const positions = active.results.some((job) => job.status === "queued") ? await queuePositions(tx, id) : new Map<string, number>();
  return {messages: messages.results, activities, usage, totalCredits, task: latest ? viewTask(latest,since,positions) : null,
    tasks: active.results.map((row) => viewTask(row,since,positions)).filter((task) => task.status !== "failed")};
}

async function readOnlyDetail(db: PlatformDatabase, request: Request, id: string) {
  const { project, thread } = await requireThread(db, request, id, undefined, false);
  const [goal, history] = await Promise.all([
    readThreadGoal(db, id, thread.id),
    turnHistory(db, thread),
  ]);
  return {
    project: { ...summary(project), provider: thread.provider, model: thread.model, reasoningEffort: thread.reasoningEffort },
    thread,
    submittedTaskId: undefined,
    goal,
    ...history,
  };
}

async function detail(db: PlatformDatabase, request: Request, id: string, turn?: Turn) {
  return db.transaction(async tx => {
    const {project,thread} = await requireThread(tx, request, id, undefined, !!turn);
    let submittedTaskId: string | undefined;
    let startParams: { jobId: string; projectId: string; threadId: string; messageId: string; prompt: string; selected: ModelSelection } | null = null;
    if (turn) {
      const saved = await tx.prepare(`SELECT m.content,j.id AS jobId,j.provider,j.model,j.reasoning_effort AS reasoningEffort FROM messages m JOIN jobs j
        ON j.message_id=m.id AND j.project_id=m.project_id AND COALESCE(j.thread_id,j.project_id)=m.request_thread_id
        WHERE m.project_id=? AND m.request_thread_id=? AND m.request_id=?`)
        .bind(id,thread.id,turn.requestId).first<SavedTurn>();
      if (saved) {
        if (saved.content !== turn.storedPrompt || !matchesReplay(saved, turn.selection))
          throw new ApiError(409, "这个请求已提交过不同的内容、模型或推理强度，请重新发送。");
        submittedTaskId = saved.jobId;
      }
      else {
        const selected = await resolveTurnSelection(tx, turn, thread);
        await assertCanStartGeneration(tx, project.ownerId, selected.provider, selected.model);
        const at = new Date(Math.max(Date.now(), Date.parse(project.updatedAt), Date.parse(thread.updatedAt))).toISOString();
        const created = await saveTurn(tx, id, thread.id, turn, selected, at);
        submittedTaskId = created.jobId;
        if (!created.queued) {
          startParams = { jobId: created.jobId, projectId: id, threadId: thread.id, messageId: created.messageId, prompt: turn.storedPrompt, selected };
        }
        await tx.prepare("UPDATE project_threads SET provider=?,model=?,reasoning_effort=?,updated_at=? WHERE id=? AND project_id=?")
          .bind(selected.provider, selected.model, selected.reasoningEffort ?? null, at, thread.id, id).run();
        if (thread.id === id) {
          await tx.prepare("UPDATE projects SET provider=?,model=?,reasoning_effort=?,updated_at=? WHERE id=?")
            .bind(selected.provider, selected.model, selected.reasoningEffort ?? null, at, id).run();
        } else {
          await tx.prepare("UPDATE projects SET updated_at=? WHERE id=?").bind(at,id).run();
        }
        Object.assign(thread, selected, {updatedAt: at});
        project.updatedAt = at;
      }
    }
    return {
      payload: {project: {...summary(project), provider: thread.provider, model: thread.model, reasoningEffort: thread.reasoningEffort}, thread, submittedTaskId,
        goal: await readThreadGoal(tx, id, thread.id), ...await turnHistory(tx,thread)},
      startParams,
    };
  });
}

export async function getProject(db: PlatformDatabase, request: Request, id: string) {
  return reply(await readOnlyDetail(db, request, id));
}

export async function addMessage(db: PlatformDatabase, request: Request, id: string) {
  const turn = await readTurn(db, request);
  const { payload, startParams } = await detail(db, request, id, turn);
  if (turn.attachments.length > 0) {
    await persistTurnAttachments(id, payload.thread.id, turn.attachments, turn.storedAttachments);
  }
  if (process.env.LC_SANDBOX_AGENT !== "0" && startParams) {
    agentRunManager.startJob({
      jobId: startParams.jobId,
      projectId: startParams.projectId,
      threadId: startParams.threadId,
      messageId: startParams.messageId,
      prompt: startParams.prompt,
      provider: startParams.selected.provider,
      model: startParams.selected.model,
      reasoningEffort: startParams.selected.reasoningEffort,
    });
  }
  return reply(payload);
}

export async function renameProject(db: PlatformDatabase, request: Request, id: string) {
  const { title } = await readObject(request);
  const normalized = typeof title === "string" ? title.trim().replace(/\s+/g, " ") : "";
  if (!normalized) throw new ApiError(400, "请输入项目名称。");
  if (Array.from(normalized).length > 96) throw new ApiError(400, "项目名称最多 96 个字符。");
  const project = await db.transaction(async (tx) => {
    const existing = await requireProject(tx, request, id, true);
    if (existing.title !== normalized) {
      await tx.prepare("UPDATE projects SET title=? WHERE id=?").bind(normalized, existing.id).run();
    }
    return { ...summary(existing), title: normalized };
  });
  return reply({ project });
}

export async function deleteProject(db: PlatformDatabase, request: Request, id: string) {
  await db.transaction(async (tx) => {
    const existing = await requireProject(tx, request, id, true);
    const active = await tx
      .prepare("SELECT 1 AS busy FROM jobs WHERE project_id=? AND created_at>=? AND status IN ('queued','running','cancelling') LIMIT 1")
      .bind(existing.id, queueStart())
      .first<{ busy: number }>();
    if (active) throw new ApiError(409, "该项目还有正在执行的任务，请先取消任务后再删除。");
    await tx.prepare("DELETE FROM publications WHERE project_id=?").bind(existing.id).run();
    await tx.prepare("DELETE FROM versions WHERE project_id=?").bind(existing.id).run();
    await tx.prepare("DELETE FROM projects WHERE id=?").bind(existing.id).run();
  });
  return reply({ ok: true, id });
}
