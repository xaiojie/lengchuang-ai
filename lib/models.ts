import catalog from "@/services/harness/models.json";

export type Provider = "deepseek" | "openai" | "moonshotai" | "zai";
export interface ModelSelection { provider: Provider; model: string }
export interface ModelGroup { provider: Provider; name: string; models: { id: string; name: string }[] }
export const modelGroups = catalog as ModelGroup[];
export function isLaunchProvider(value: unknown): value is "deepseek" | "openai" {
  return value === "deepseek" || value === "openai";
}
export const launchGroups = modelGroups.filter(group => isLaunchProvider(group.provider));
export const defaultSelection: ModelSelection = { provider: "deepseek", model: "deepseek-flash" };

export function isProvider(value: unknown): value is Provider {
  return modelGroups.some(group => group.provider === value);
}

export function validSelection(provider: unknown, model: unknown): boolean {
  return modelGroups.some(group => group.provider === provider && group.models.some(item => item.id === model));
}
