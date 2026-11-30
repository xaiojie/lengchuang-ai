export const BROWSER_VIEWPORTS: readonly ["desktop", "mobile"];
export const BROWSER_ACTIONS: readonly ["click", "fill", "select", "expectText", "expectValue", "reload", "layout"];
export const BROWSER_REASONS: readonly ["missing", "ambiguous", "interaction", "assertion", "overflow", "navigation", "runtime", "timeout"];
export const MAX_BROWSER_STEPS: 20;
export const MAX_BROWSER_DIAGNOSTIC: 1600;
export const MAX_PRIVATE_BROWSER_RECEIPT_BYTES: number;
export const BROWSER_GATEWAY_TIMEOUT_MS: 130000;
export type BrowserViewport = typeof BROWSER_VIEWPORTS[number];
export type BrowserAction = typeof BROWSER_ACTIONS[number];
export type BrowserReason = typeof BROWSER_REASONS[number];
export type BrowserStep = { action: "click" | "expectText"; target: string } |
  { action: "fill" | "select" | "expectValue"; target: string; value: string } |
  { action: "reload" | "layout" };
export type BrowserScenario = { viewport: BrowserViewport; steps: BrowserStep[] };
export type BrowserReceiptOptions = { allowDiagnostic?: boolean };
export type BrowserResult = { passed: number; total: number; viewport: BrowserViewport } &
  ({ ok: true; code: "ok" } | { ok: false; code: "browser" | "unavailable"; reason?: BrowserReason; diagnostic?: string });
export function parseBrowserScenario(raw: unknown): BrowserScenario | null;
export function parseBrowserReceipt(raw: unknown, viewport: unknown, total: unknown, options?: BrowserReceiptOptions): BrowserResult | null;
export function parseBrowserResult(raw: unknown, scenario: BrowserScenario, options?: BrowserReceiptOptions): BrowserResult | null;
