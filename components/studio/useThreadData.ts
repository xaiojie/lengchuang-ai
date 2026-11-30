"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { threadQuery, visibleTasks, working, type Detail, type Thread, type Versions } from "./thread-state";

type Runner = { state: "active" | "idle" | "unconfigured" | "unavailable"; canLaunch?: boolean };
type CachedThread = { detail: Detail; versions: Versions | null };
type ScopedState = {
  key: string;
  projectId: string;
  detail: Detail | null;
  versions: Versions | null;
  threads: Thread[];
  runner: Runner | null;
  live: { job: string; html: string } | null;
  error: string;
  warning: string;
};

const MAX_CACHE_ENTRIES = 24;
const threadCache = new Map<string, CachedThread>();
const projectThreadsCache = new Map<string, Thread[]>();

function cacheKey(projectId: string, threadId: string) {
  return `${projectId}:${threadId}`;
}

function saveThreadCache(key: string, patch: Partial<CachedThread>) {
  const existing = threadCache.get(key);
  const detail = patch.detail ?? existing?.detail;
  if (!detail) return;
  const next: CachedThread = { detail, versions: patch.versions !== undefined ? patch.versions : (existing?.versions ?? null) };
  threadCache.delete(key);
  threadCache.set(key, next);
  if (threadCache.size > MAX_CACHE_ENTRIES) {
    const oldest = threadCache.keys().next().value;
    if (oldest) threadCache.delete(oldest);
  }
}

export function clearThreadDataCache() {
  threadCache.clear();
  projectThreadsCache.clear();
}

export function evictProjectCache(projectId: string) {
  const prefix = `${projectId}:`;
  for (const key of Array.from(threadCache.keys())) {
    if (key.startsWith(prefix)) threadCache.delete(key);
  }
  projectThreadsCache.delete(projectId);
}

export function updateCachedProjectTitle(projectId: string, title: string) {
  const prefix = `${projectId}:`;
  for (const [key, entry] of threadCache.entries()) {
    if (key.startsWith(prefix)) {
      threadCache.set(key, {
        ...entry,
        detail: { ...entry.detail, project: { ...entry.detail.project, title } },
      });
    }
  }
}

const emptyState: ScopedState = {
  key: "", projectId: "", detail: null, versions: null, threads: [], runner: null, live: null, error: "", warning: "",
};

export function useThreadData(projectId: string | undefined, threadId: string, retry: number) {
  const root = "/api/projects/" + encodeURIComponent(projectId || "");
  const runnerRoot = "/api/runner/" + encodeURIComponent(projectId || "");
  const query = threadQuery(threadId);
  const key = projectId ? cacheKey(projectId, threadId) : "";
  const [state, setState] = useState<ScopedState>(() => {
    if (!projectId) return emptyState;
    const cached = threadCache.get(key);
    return {
      key,
      projectId,
      detail: cached?.detail ?? null,
      versions: cached?.versions ?? null,
      threads: projectThreadsCache.get(projectId) ?? [],
      runner: null,
      live: null,
      error: "",
      warning: "",
    };
  });

  const activeKey = useRef(key);
  const latest = useRef<Detail | null>(null);
  const loadedVersion = useRef<Thread | null>(null);
  const detailRead = useRef(0), versionRead = useRef(0);

  const sameKey = state.key === key;
  const cached = key ? threadCache.get(key) : undefined;
  const detail = !projectId ? null : sameKey ? state.detail : (cached?.detail ?? null);
  const versions = !projectId ? null : sameKey ? state.versions : (cached?.versions ?? null);
  const threads = !projectId ? [] : (state.projectId === projectId && state.threads.length ? state.threads : (projectThreadsCache.get(projectId) ?? []));
  const runner = !projectId || !sameKey ? null : state.runner;
  const live = !projectId || !sameKey ? null : state.live;
  const error = !projectId || !sameKey ? "" : state.error;
  const warning = !projectId || !sameKey ? "" : state.warning;

  const patchState = useCallback((targetKey: string, targetProject: string, patch: Partial<ScopedState>) => {
    setState((prev) => {
      const base: ScopedState = prev.key === targetKey
        ? prev
        : {
            key: targetKey,
            projectId: targetProject,
            detail: threadCache.get(targetKey)?.detail ?? null,
            versions: threadCache.get(targetKey)?.versions ?? null,
            threads: projectThreadsCache.get(targetProject) ?? [],
            runner: null,
            live: null,
            error: "",
            warning: "",
          };
      return { ...base, ...patch, key: targetKey, projectId: targetProject };
    });
  }, []);

  const refreshDetail = useCallback(async (signal?: AbortSignal) => {
    if (!projectId) return null;
    const pid = projectId;
    const targetKey = cacheKey(pid, threadId);
    const ticket = ++detailRead.current;
    const next = await api<Detail>(root + query, undefined, signal);
    if (signal?.aborted || ticket !== detailRead.current || activeKey.current !== targetKey) return null;
    latest.current = next;
    saveThreadCache(targetKey, { detail: next });
    patchState(targetKey, pid, { detail: next });
    return next;
  }, [projectId, threadId, root, query, patchState]);

  const accept = useCallback((next: Detail) => {
    if (!projectId) return;
    const pid = projectId;
    const targetKey = cacheKey(pid, threadId);
    ++detailRead.current;
    latest.current = next;
    saveThreadCache(targetKey, { detail: next });
    patchState(targetKey, pid, { detail: next });
  }, [projectId, threadId, patchState]);

  const loadVersions = useCallback(async (signal?: AbortSignal) => {
    if (!projectId) return null as unknown as Versions;
    const pid = projectId;
    const targetKey = cacheKey(pid, threadId);
    const ticket = ++versionRead.current;
    const data = await api<Versions>(root + "/versions" + query, undefined, signal);
    if (!signal?.aborted && ticket === versionRead.current && activeKey.current === targetKey) {
      loadedVersion.current = data.thread;
      saveThreadCache(targetKey, { versions: data });
      patchState(targetKey, pid, { versions: data });
    }
    return data;
  }, [projectId, threadId, root, query, patchState]);

  useEffect(() => {
    activeKey.current = key;
    ++detailRead.current;
    ++versionRead.current;
    if (!projectId) {
      latest.current = null;
      loadedVersion.current = null;
      return;
    }
    const pid = projectId;
    const targetKey = cacheKey(pid, threadId);
    const seed = threadCache.get(targetKey);
    latest.current = seed?.detail ?? null;
    loadedVersion.current = seed?.versions?.thread ?? null;
    const c = new AbortController();
    const {signal} = c;
    let polling = false, checkingRunner = false, initialized = Boolean(seed?.versions), lastCheck = 0;
    async function checkRunner(d: Detail) {
      if (checkingRunner) return;
      checkingRunner = true;
      try {
        const result = await api<Runner>(runnerRoot + "/dispatch" + query, {}, signal);
        if (signal.aborted || activeKey.current !== targetKey) return;
        patchState(targetKey, pid, { runner: result });
        const running = visibleTasks(d).find(task => task.status === "running");
        if (result.canLaunch && running) {
          const preview = await api<{html: string | null}>(runnerRoot + "/preview" + query, undefined, signal).catch(() => null);
          if (!signal.aborted && activeKey.current === targetKey && preview?.html) {
            patchState(targetKey, pid, { live: { job: running.id, html: preview.html } });
          }
        }
      } catch {
        if (!signal.aborted && activeKey.current === targetKey) patchState(targetKey, pid, { runner: { state: "unavailable" } });
      } finally { checkingRunner = false; }
    }
    async function poll(full: boolean) {
      if (polling || signal.aborted || activeKey.current !== targetKey) return;
      const previous = latest.current;
      if (!full && (document.hidden || (previous && !visibleTasks(previous).some(working) && Date.now() - lastCheck < 25000))) return;
      const loadAll = full || !initialized;
      polling = true;
      lastCheck = Date.now();
      try {
        if (loadAll) {
          const [next] = await Promise.all([
            refreshDetail(signal),
            loadVersions(signal).catch(() => null),
            api<{threads: Thread[]}>(root + "/threads", undefined, signal).then(list => {
              if (!signal.aborted && activeKey.current === targetKey) {
                projectThreadsCache.set(pid, list.threads);
                patchState(targetKey, pid, { threads: list.threads });
              }
            }).catch(() => {}),
          ]);
          if (!next || signal.aborted || activeKey.current !== targetKey) return;
          initialized = true;
          patchState(targetKey, pid, { error: "", warning: "" });
          return;
        }
        const next = await refreshDetail(signal);
        if (!next || signal.aborted || activeKey.current !== targetKey) return;
        const tasks = visibleTasks(next);
        const hasV2 = next.activities?.some((a) => Boolean(a.v2Activity));
        if (!hasV2 && tasks.some(working)) void checkRunner(next);
        const settled = previous && visibleTasks(previous).some(task => working(task) && !tasks.some(now => now.id === task.id && working(now)));
        const saved = loadedVersion.current;
        const updateVersions = settled || next.thread.headVersionId !== saved?.headVersionId || next.thread.updatedAt !== saved?.updatedAt;
        if (updateVersions) await loadVersions(signal);
        if (!signal.aborted && activeKey.current === targetKey) {
          initialized = true;
          patchState(targetKey, pid, { error: "", warning: "" });
        }
      } catch (e) {
        if (signal.aborted || activeKey.current !== targetKey) return;
        if (!initialized || (e instanceof RequestError && [400,401,403,404].includes(e.status))) {
          threadCache.delete(targetKey);
          patchState(targetKey, pid, { detail: null, versions: null, error: errorText(e) });
        } else {
          patchState(targetKey, pid, { warning: "暂时无法更新对话，正在重新连接。" });
        }
      } finally { polling = false; }
    }
    function visible() { if (!document.hidden) void poll(true); }
    function restored(e: PageTransitionEvent) { if (e.persisted) visible(); }
    void poll(true);
    const timer = setInterval(() => void poll(false), 6000);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", visible);
    window.addEventListener("pageshow", restored);
    return () => {
      c.abort(); clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("focus", visible);
      window.removeEventListener("pageshow", restored);
    };
  }, [projectId, threadId, key, retry, root, query, runnerRoot, refreshDetail, loadVersions, patchState]);

  const running = detail && visibleTasks(detail).find(task => task.status === "running");
  return {detail, versions, threads, runner, error, warning, root, runnerRoot, query, accept, refreshDetail, loadVersions,
    live: running && running.id === live?.job ? live.html : null};
}
