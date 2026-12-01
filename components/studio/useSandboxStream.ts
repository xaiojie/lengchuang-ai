"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentRunSnapshot } from "@/lib/agent/types";

export function useSandboxStream({
  projectId,
  threadId,
  activeJobId,
  onDone,
  onPreviewUrl,
}: {
  projectId: string | undefined;
  threadId: string;
  activeJobId: string | undefined;
  onDone: (info?: { status?: string }) => void;
  onPreviewUrl?: (url: string) => void;
}) {
  const [snapshots, setSnapshots] = useState<Record<string, AgentRunSnapshot>>({});
  const callbacksRef = useRef({ onDone, onPreviewUrl });

  useEffect(() => {
    callbacksRef.current = { onDone, onPreviewUrl };
  }, [onDone, onPreviewUrl]);

  useEffect(() => {
    if (!projectId || !activeJobId) return;
    const params = new URLSearchParams({ thread: threadId, jobId: activeJobId });
    const url = `/api/sandbox/${encodeURIComponent(projectId)}/stream?${params.toString()}`;
    const source = new EventSource(url);

    source.addEventListener("snapshot", (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent<string>).data) as AgentRunSnapshot;
        setSnapshots((prev) => ({ ...prev, [activeJobId]: parsed }));
        if (parsed.previewUrl) {
          callbacksRef.current.onPreviewUrl?.(parsed.previewUrl);
        }
      } catch {
        // ignore malformed frame
      }
    });

    source.addEventListener("done", (event) => {
      source.close();
      let status: string | undefined;
      try {
        status = (JSON.parse((event as MessageEvent<string>).data) as { status?: string }).status;
      } catch {
        // ignore malformed frame
      }
      callbacksRef.current.onDone({ status });
    });

    return () => {
      source.close();
    };
  }, [projectId, threadId, activeJobId]);

  return snapshots;
}
