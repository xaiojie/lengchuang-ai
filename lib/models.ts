import catalog from "@/services/harness/models.json";

export type Provider = "deepseek" | "openai" | "moonshotai" | "zai";
export type ReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh" | "max";
export interface ModelSelection { provider: Provider; model: string; reasoningEffort?: ReasoningEffort }
export interface ModelGroup { provider: Provider; name: string; models: { id: string; name: string }[] }
export const modelGroups = catalog as ModelGroup[];
export function isLaunchProvider(value: unknown): value is "deepseek" | "openai" {
  return value === "deepseek" || value === "openai";
}
const gptLevels = ["low", "medium", "high", "xhigh", "max"] as const;
const selectableEfforts: Partial<Record<Provider, Record<string, readonly ReasoningEffort[]>>> = {
  deepseek: {
    "deepseek-flash": ["none", "low", "high", "max"],
    "deepseek-v4-pro": ["none", "low", "high", "max"],
  },
  openai: {
    "gpt-6.2-sol": gptLevels, "gpt-6.2-astra": gptLevels,
    "gpt-6.1-sol": gptLevels, "gpt-6.1-terra": ["none", ...gptLevels],
  },
};
export function effortOptions(provider: Provider, model: string): readonly ReasoningEffort[] {
  const models = selectableEfforts[provider];
  return models && Object.hasOwn(models, model) ? models[model] : [];
}
export function defaultEffort(provider: Provider, model: string): ReasoningEffort {
  return effortOptions(provider, model).includes("medium") ? "medium" : "high";
}
export function validLaunchSelection(provider: unknown, model: unknown): boolean {
  return isLaunchProvider(provider) && typeof model === "string" && effortOptions(provider, model).length > 0;
}
export const launchGroups = modelGroups.filter(group => isLaunchProvider(group.provider)).map(group => ({
  ...group, models: group.models.filter(model => validLaunchSelection(group.provider, model.id)),
}));
export const defaultSelection: ModelSelection = { provider: "deepseek", model: "deepseek-flash" };

export function isProvider(value: unknown): value is Provider {
  return modelGroups.some(group => group.provider === value);
}

export function validSelection(provider: unknown, model: unknown): boolean {
  return modelGroups.some(group => group.provider === provider && group.models.some(item => item.id === model));
}
