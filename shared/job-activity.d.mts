import type { BrowserReason, BrowserViewport } from "./browser-check.mjs";

export const MAX_PLAN_STEPS: number;
export const FINAL_PLAN_STEPS: Readonly<{
  build: Readonly<{text:string; status:"done"}>;
  verify: Readonly<{text:string; status:"pending"}>;
}>;
export const MAX_FILE_EVENTS: number;
export const MAX_APP_CHECKS: number;
export type AppCheck = {
  id: number; status: "done" | "failed"; current?: boolean; passed?: number; total?: number;
} & ({
  kind: "source" | "api"; code: "ok" | "structure" | "syntax" | "cases" | "unavailable"; path?: string; line?: number;
} | {
  kind: "browser"; code: "ok" | "browser" | "unavailable"; viewport: BrowserViewport; reason?: BrowserReason;
});
export type JobActivity = {
  revision: number;
  plan: { text: string; status: "pending" | "active" | "done" }[];
  events: { id: number; kind: "read" | "write" | "edit"; path: string; status: "running" | "done" | "failed" }[];
  checks?: AppCheck[];
};
export function sanitizeActivity(value: unknown): JobActivity | null;
