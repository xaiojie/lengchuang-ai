"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText, RequestError } from "@/lib/browser-api";
import { threadQuery, visibleTasks, working, type Detail, type Thread, type Versions } from "./thread-state";

type Runner = { state: "active" | "idle" | "unconfigured" | "unavailable"; canLaunch?: boolean };

export function useThreadData(projectId: string | undefined, threadId: string, retry: number) {
  const root = "/api/projects/" + encodeURIComponent(projectId || "");
  const runnerRoot = "/api/runner/" + encodeURIComponent(projectId || "");
  const query = threadQuery(threadId);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [versions, setVersions] = useState<Versions | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [runner, setRunner] = useState<Runner | null>(null);
  const [live, setLive] = useState<{job: string; html: string} | null>(null);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const latest = useRef<Detail | null>(null);
  const loadedVersion = useRef<Thread | null>(null);
  const detailRead = useRef(0), versionRead = useRef(0);
  const refreshDetail = useCallback(async (signal?: AbortSignal) => {
    const ticket = ++detailRead.current;
    const next = await api<Detail>(root + query, undefined, signal);
    if (signal?.aborted || ticket !== detailRead.current) return null;
    latest.current = next;
    setDetail(next);
    return next;
  }, [root, query]);
  const accept = useCallback((next: Detail) => {
    ++detailRead.current;
    latest.current = next;
    setDetail(next);
  }, []);
  const loadVersions = useCallback(async (signal?: AbortSignal) => {
    const ticket = ++versionRead.current;
    const data = await api<Versions>(root + "/versions" + query, undefined, signal);
    if (!signal?.aborted && ticket === versionRead.current) {
      loadedVersion.current = data.thread;
      setVersions(data);
    }
    return data;
  }, [root, query]);
  useEffect(() => {
    if (!projectId) return;
    const c = new AbortController();
    const {signal} = c;
    let polling = false, checkingRunner = false, initialized = false, lastCheck = 0;
    async function checkRunner(d: Detail) {
      if (checkingRunner) return;
      checkingRunner = true;
      try {
        const result = await api<Runner>(runnerRoot + "/dispatch" + query, {}, signal);
        if (signal.aborted) return;
        setRunner(result);
        const running = visibleTasks(d).find(task => task.status === "running");
        if (result.canLaunch && running) {
          const preview = await api<{html: string | null}>(runnerRoot + "/preview" + query, undefined, signal).catch(() => null);
          if (!signal.aborted && preview?.html) setLive({job: running.id, html: preview.html});
        }
      } catch {
        if (!signal.aborted) setRunner({state: "unavailable"});
      } finally { checkingRunner = false; }
    }
    async function poll(full: boolean) {
      if (polling || signal.aborted) return;
      const previous = latest.current;
      if (!full && (document.hidden || (previous && !visibleTasks(previous).some(working) && Date.now() - lastCheck < 20000))) return;
      const loadAll = full || !initialized;
      polling = true;
      lastCheck = Date.now();
      try {
        const next = await refreshDetail(signal);
        if (!next || signal.aborted) return;
        const tasks = visibleTasks(next);
        if (tasks.some(working) || (loadAll && next.task)) void checkRunner(next);
        const settled = previous && visibleTasks(previous).some(task => working(task) && !tasks.some(now => now.id === task.id && working(now)));
        const saved = loadedVersion.current;
        const updateVersions = loadAll || settled || next.thread.headVersionId !== saved?.headVersionId || next.thread.updatedAt !== saved?.updatedAt;
        await Promise.all([
          updateVersions && loadVersions(signal),
          loadAll && api<{threads: Thread[]}>(root + "/threads", undefined, signal).then(list => {
            if (!signal.aborted) setThreads(list.threads);
          }),
        ]);
        if (!signal.aborted) { initialized = true; setError(""); setWarning(""); }
      } catch (e) {
        if (signal.aborted) return;
        if (!initialized || (e instanceof RequestError && [400,401,403,404].includes(e.status))) setError(errorText(e));
        else setWarning("暂时无法更新对话，正在重新连接。");
      } finally { polling = false; }
    }
    function visible() { if (!document.hidden) void poll(true); }
    function restored(e: PageTransitionEvent) { if (e.persisted) visible(); }
    void poll(true);
    const timer = setInterval(() => void poll(false), 2800);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", visible);
    window.addEventListener("pageshow", restored);
    return () => {
      c.abort(); clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("focus", visible);
      window.removeEventListener("pageshow", restored);
    };
  }, [projectId, retry, root, query, runnerRoot, refreshDetail, loadVersions]);
  const running = detail && visibleTasks(detail).find(task => task.status === "running");
  return {detail, versions, threads, runner, error, warning, root, runnerRoot, query, accept, refreshDetail, loadVersions,
    live: running && running.id === live?.job ? live.html : null};
}
