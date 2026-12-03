import { useCallback, useSyncExternalStore } from "react";
import { encodeShortUuid } from "@/lib/short-id";
import type { ModelSelection } from "@/lib/models";
import type { TurnUsageSummary } from "@/lib/platform/usage-cost";
import type { ProjectSummary } from "./Sidebar";
import type { WebBundle } from "@/shared/web-bundle.mjs";
import type { AgentRunSnapshot } from "@/lib/agent/types";
import type { JobActivity } from "@/shared/job-activity.mjs";
import type { ThreadGoal } from "@/shared/thread-goal.mjs";

export type Thread = ModelSelection & {
  id: string; projectId: string; title: string; updatedAt: string;
  baseVersionId: string | null; headVersionId: string | null; publishedBaseVersionId: string | null;
};
export type Task = Partial<ModelSelection> & {
  id: string; messageId?: string; prompt?: string; detail?: string; previewUrl?: string; queuePosition?: number | null;
  status: "queued" | "running" | "ready" | "failed" | "waiting_key" | "cancelling" | "cancelled";
};
export type Detail = {
  project: ProjectSummary; thread: Thread;
  messages: { id: string; role: string; content: string; createdAt: string }[];
  task: Task | null; tasks: Task[];
  activities?: {jobId: string; messageId: string; status: Task["status"]; activity?: JobActivity; v2Activity?: AgentRunSnapshot}[];
  usage?: Record<string, TurnUsageSummary>;
  totalCredits?: number;
  goal?: ThreadGoal;
};
export type TurnTask = Task & {activity?: JobActivity; v2Activity?: AgentRunSnapshot};
export type ChatMessage = Detail["messages"][number];
export type Version = { id: string; label: string; createdAt: string; detached?: boolean; threadId?: string };
export type Versions = {
  thread: Thread; versions: Version[]; source: string | null; bundle?: WebBundle | null;
  publication: { versionId: string; publishedAt: string } | null;
};
export function workspaceLink(project: string, thread?: string) {
  const shortProject = encodeShortUuid(project);
  const shortThread = thread && thread !== project ? encodeShortUuid(thread) : "";
  return "/w/" + encodeURIComponent(shortProject) + (shortThread ? "?t=" + encodeURIComponent(shortThread) : "");
}
export function threadQuery(thread: string, version?: string) {
  const query = new URLSearchParams({thread});
  if (version) query.set("version", version);
  return "?" + query.toString();
}
export function taskLabel(task: Task) {
  switch (task.status) {
    case "queued": return task.queuePosition ? `排队中 · 第 ${task.queuePosition} 位` : "排队中";
    case "running": return "正在开发应用";
    case "waiting_key": return "等待模型密钥";
    case "cancelling": return "正在取消任务";
    case "cancelled": return "任务已取消";
    case "ready": return "这一轮已完成";
    case "failed": return "这一轮生成未完成";
  }
}
export function working(task: Task) {
  return task.status === "queued" || task.status === "running" || task.status === "cancelling";
}
export function visibleTasks(detail: Detail) {
  const tasks = detail.tasks || [];
  const latest = detail.task;
  if (latest && !tasks.some(task => task.id === latest.id)) return [...tasks, latest];
  return tasks;
}

// Replies and generated versions carry the job ID. Requests carry a separate message ID.
// Matching those IDs also handles a second request queued before the first reply arrives.
export function conversationTurns(detail: Detail, tasks: Task[]) {
  const byJob = new Map<string, TurnTask>();
  for (const [id, usage] of Object.entries(detail.usage ?? {})) {
    if (usage.messageId && usage.jobStatus && ["queued","running","ready","failed","waiting_key","cancelling","cancelled"].includes(usage.jobStatus))
      byJob.set(id, {id, messageId:usage.messageId, status:usage.jobStatus as Task["status"]});
  }
  for (const entry of detail.activities ?? []) {
    byJob.set(entry.jobId, {id: entry.jobId, messageId: entry.messageId, status: entry.status, activity: entry.activity, v2Activity: entry.v2Activity});
  }
  for (const task of tasks) {
    const recorded = byJob.get(task.id);
    byJob.set(task.id, {...recorded, ...task, messageId: task.messageId ?? recorded?.messageId});
  }
  const byRequest = new Map<string, TurnTask>();
  for (const task of byJob.values()) {
    if (task.messageId) byRequest.set(task.messageId, task);
  }
  const replies = new Map(detail.messages.filter(message => message.role === "assistant").map(message => [message.id, message]));
  const attached = new Set<string>();
  for (const message of detail.messages) {
    const task = message.role === "user" && byRequest.get(message.id);
    if (task) attached.add(task.id);
  }
  const turns = detail.messages.filter(message => message.role !== "assistant" || !attached.has(message.id)).map(message => {
    const task = message.role === "user" ? byRequest.get(message.id) : undefined;
    return {message, task, reply: task && replies.get(task.id)};
  });
  return {turns, byJob, unlinked: [...byJob.values()].filter(task => !attached.has(task.id))};
}

// Each tab remembers the unsent input for this conversation, including through a reload.
const fallback = new Map<string, string>();
const empty = () => "";
export function useTabDraft(key: string) {
  const event = "lc:tab-draft:" + key;
  const subscribe = useCallback((listener: () => void) => {
    window.addEventListener(event, listener);
    return () => window.removeEventListener(event, listener);
  }, [event]);
  const read = useCallback(() => {
    if (fallback.has(key)) return fallback.get(key) ?? "";
    try { return sessionStorage.getItem(key) ?? ""; }
    catch { return ""; }
  }, [key]);
  const value = useSyncExternalStore(subscribe, read, empty);
  const write = useCallback((next: string) => {
    try {
      if (next) sessionStorage.setItem(key, next); else sessionStorage.removeItem(key);
      fallback.delete(key);
    } catch { fallback.set(key, next); }
    window.dispatchEvent(new Event(event));
  }, [key, event]);
  return [value, write] as const;
}
