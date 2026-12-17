import catalog from "@/lib/models-catalog.json";

export type Provider = string;
export type ReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh" | "max";
export interface ModelSelection { provider: Provider; model: string; reasoningEffort?: ReasoningEffort }
export interface ModelGroup { provider: Provider; name: string; models: { id: string; name: string }[] }
export const modelGroups = catalog as ModelGroup[];

export const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
export function isValidProviderId(value: unknown): value is Provider {
  return typeof value === "string" && PROVIDER_ID_RE.test(value);
}

export function isLaunchProvider(value: unknown): value is Provider {
  return value === "deepseek" || value === "moonshotai";
}

const deepseekLevels = ["none", "low", "high", "max"] as const;
const kimiLevels = ["none", "low", "medium", "high"] as const;

const selectableEfforts: Record<Provider, Record<string, readonly ReasoningEffort[]>> = {
  deepseek: {
    "deepseek-flash": deepseekLevels,
    "deepseek-v4-pro": deepseekLevels,
  },
  moonshotai: {
    "kimi-k2.7-code-highspeed": kimiLevels,
    "kimi-k2.7-code": kimiLevels,
    "kimi-k3.1-pro": kimiLevels,
    "kimi-k3": kimiLevels,
    "kimi-k2.6": kimiLevels,
  },
};

export function effortOptions(provider: Provider, model: string): readonly ReasoningEffort[] {
  const models = selectableEfforts[provider];
  return models && Object.hasOwn(models, model) ? models[model] : [];
}

export function defaultEffort(provider: Provider, model: string): ReasoningEffort {
  const options = effortOptions(provider, model);
  if (options.includes("medium")) return "medium";
  if (options.includes("high")) return "high";
  return options[0] ?? "high";
}

export function validLaunchSelection(provider: unknown, model: unknown): boolean {
  return isLaunchProvider(provider) && typeof model === "string" && effortOptions(provider, model).length > 0;
}

export const launchGroups = modelGroups.filter(group => isLaunchProvider(group.provider)).map(group => ({
  ...group,
  models: group.models.filter(model => validLaunchSelection(group.provider, model.id)),
}));

export const defaultSelection: ModelSelection = { provider: "deepseek", model: "deepseek-flash" };

export const AUTO_MODEL_SELECTION: ModelSelection = {
  provider: "auto",
  model: "auto",
  reasoningEffort: "high",
};

export function isAutoSelection(selection?: { provider?: unknown; model?: unknown } | null): boolean {
  return Boolean(selection && (selection.provider === "auto" || selection.model === "auto"));
}

export function isProvider(value: unknown): value is Provider {
  return modelGroups.some(group => group.provider === value);
}

export function validSelection(provider: unknown, model: unknown): boolean {
  return modelGroups.some(group => group.provider === provider && group.models.some(item => item.id === model));
}
