import { useEffect, useState } from "react";
import { api, errorText, RequestError } from "@/lib/browser-api";
import type { Versions } from "./thread-state";

// A selected snapshot must never fall back to the live editor or current draft, even
// briefly while its request is in flight or after it fails.
export function useVersionPreview(url: string | null) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{url: string; attempt: number; snapshot?: Versions; error?: string} | null>(null);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    api<Versions>(url, undefined, controller.signal).then(snapshot => {
      if (!snapshot.source) throw new RequestError("找不到这个版本的源码。", 404);
      if (!controller.signal.aborted) setResult({url, attempt, snapshot});
    }).catch(error => {
      if (!controller.signal.aborted) setResult({url, attempt, error: errorText(error)});
    });
    return () => controller.abort();
  }, [url, attempt]);
  const current = url && result?.url === url && result.attempt === attempt ? result : null;
  return {snapshot: current?.snapshot, error: current?.error, retry: () => setAttempt(value => value + 1)};
}
