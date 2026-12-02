import type { PlatformDatabase } from "@/db";

export type ShowcaseModelProvider = "deepseek" | "moonshotai" | "zhipu" | "openai" | "anthropic" | "google";

export interface DynamicShowcaseCase {
  id: string;
  title: string;
  category: string;
  summary: string;
  prompt: string;
  image: string;
  coverBg?: string;
  previewUrl?: string;
  stack: string;
  models: Array<{ provider: ShowcaseModelProvider; name: string }>;
  showOnHome: boolean;
  showOnWorkspace: boolean;
  isLive: boolean;
  sortOrder: number;
}

const CACHE_TTL_MS = 30_000;
let cachedCases: { items: DynamicShowcaseCase[]; loadedAt: number } | null = null;

export function invalidateShowcaseCasesCache() {
  cachedCases = null;
}

function parseModels(raw: string | null | undefined): Array<{ provider: ShowcaseModelProvider; name: string }> {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item): { provider: ShowcaseModelProvider; name: string } => {
        const provider: ShowcaseModelProvider =
          item.provider === "moonshotai"
            ? "moonshotai"
            : item.provider === "zhipu"
              ? "zhipu"
              : item.provider === "openai"
                ? "openai"
                : item.provider === "anthropic"
                  ? "anthropic"
                  : item.provider === "google"
                    ? "google"
                    : "deepseek";
        return {
          provider,
          name: String(item.name || "").trim(),
        };
      })
      .filter((item) => Boolean(item.name));
  } catch {
    return [];
  }
}

export async function listDynamicShowcaseCases(
  db: PlatformDatabase,
  scope: "home" | "workspace" | "all" = "all",
  forceRefresh = false,
): Promise<{ items: DynamicShowcaseCase[]; fromDb: boolean }> {
  const now = Date.now();
  if (!forceRefresh && cachedCases && now - cachedCases.loadedAt < CACHE_TTL_MS) {
    return { items: filterByScope(cachedCases.items, scope), fromDb: true };
  }

  try {
    const res = await db
      .prepare(
        `SELECT id, title, category, summary, prompt, image_url AS imageUrl,
                cover_bg AS coverBg, preview_url AS previewUrl, stack,
                models_json AS modelsJson, show_on_home AS showOnHome,
                show_on_workspace AS showOnWorkspace, is_live AS isLive,
                sort_order AS sortOrder
           FROM showcase_cases
          WHERE enabled = 1
          ORDER BY sort_order ASC, created_at DESC`,
      )
      .all<{
        id: string;
        title: string;
        category: string;
        summary: string;
        prompt: string;
        imageUrl: string;
        coverBg: string | null;
        previewUrl: string | null;
        stack: string;
        modelsJson: string | null;
        showOnHome: number | boolean;
        showOnWorkspace: number | boolean;
        isLive: number | boolean;
        sortOrder: number;
      }>();

    const items: DynamicShowcaseCase[] = res.results.map((row) => ({
      id: row.id,
      title: row.title,
      category: row.category,
      summary: row.summary,
      prompt: row.prompt,
      image: row.imageUrl,
      ...(row.coverBg ? { coverBg: row.coverBg } : {}),
      ...(row.previewUrl ? { previewUrl: row.previewUrl } : {}),
      stack: row.stack || "",
      models: parseModels(row.modelsJson),
      showOnHome: Boolean(row.showOnHome),
      showOnWorkspace: Boolean(row.showOnWorkspace),
      isLive: Boolean(row.isLive),
      sortOrder: Number(row.sortOrder) || 100,
    }));

    cachedCases = { items, loadedAt: now };
    return { items: filterByScope(items, scope), fromDb: true };
  } catch {
    return { items: [], fromDb: false };
  }
}

function filterByScope(items: DynamicShowcaseCase[], scope: "home" | "workspace" | "all"): DynamicShowcaseCase[] {
  if (scope === "home") return items.filter((item) => item.showOnHome);
  if (scope === "workspace") return items.filter((item) => item.showOnWorkspace);
  return items;
}
