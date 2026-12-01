"use client";
import { useCallback, useEffect, useSyncExternalStore } from "react";

const changed = "lc:preference";
const fallbackValues = new Map<string, string>();
function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener("storage", listener);
  };
}
export function usePreference(key: string, initial: string) {
  const read = useCallback(() => {
    try {
      const stored = localStorage.getItem(key);
      if (stored === null && key === "lc-studio-theme")
        return localStorage.getItem("lc-marketing-theme") ?? initial;
      return stored ?? initial;
    } catch {
      return fallbackValues.get(key) ?? initial;
    }
  }, [key, initial]);
  const current = useSyncExternalStore(subscribe, read, () => initial);
  function update(value: string) {
    fallbackValues.set(key, value);
    try {
      localStorage.setItem(key, value);
    } catch {}
    window.dispatchEvent(new Event(changed));
  }
  return [current, update] as const;
}

const darkQuery = "(prefers-color-scheme: dark)";
function watchSystemTheme(change: () => void) {
  const media = window.matchMedia(darkQuery);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}
export function useBrandTheme() {
  const [saved, setTheme] = usePreference("lc-studio-theme", "light");
  const systemDark = useSyncExternalStore(watchSystemTheme, () => window.matchMedia(darkQuery).matches, () => false);
  const theme = saved === "system" || saved === "dark" ? saved : "light";
  const dark = theme === "dark" || (theme === "system" && systemDark);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  return { theme, dark, setTheme } as const;
}
