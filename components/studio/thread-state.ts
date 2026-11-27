import { useCallback, useSyncExternalStore } from "react";
import type { ModelSelection } from "@/lib/models";
import type { ProjectSummary } from "./Sidebar";
import type { WebBundle } from "@/shared/web-bundle.mjs";

export type Thread = ModelSelection & {
  id: string; projectId: string; title: string; updatedAt: string;
  baseVersionId: string | null; headVersionId: string | null; publishedBaseVersionId: string | null;
};
export type Task = Partial<ModelSelection> & {
  id: string; messageId?: string; prompt?: string; detail?: string; queuePosition?: number | null;
  status: "queued" | "running" | "ready" | "failed" | "waiting_key" | "cancelling" | "cancelled";
};
export type Detail = {
  project: ProjectSummary; thread: Thread;
  messages: { id: string; role: string; content: string; createdAt: string }[];
  task: Task | null; tasks: Task[];
};
export type Version = { id: string; label: string; createdAt: string; detached?: boolean; threadId?: string };
export type Versions = {
  thread: Thread; versions: Version[]; source: string | null; bundle?: WebBundle | null;
  publication: { versionId: string; publishedAt: string } | null;
};
export function workspaceLink(project: string, thread?: string) {
  return "/workspace/" + encodeURIComponent(project) + (thread ? "?thread=" + encodeURIComponent(thread) : "");
}
export function threadQuery(thread: string, version?: string) {
  const query = new URLSearchParams({thread});
  if (version) query.set("version", version);
  return "?" + query.toString();
}
export function taskLabel(task: Task) {
  switch (task.status) {
    case "queued": return task.queuePosition ? `排队中 · 第 ${task.queuePosition} 位` : "排队中";
    case "running": return "正在生成网页";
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
