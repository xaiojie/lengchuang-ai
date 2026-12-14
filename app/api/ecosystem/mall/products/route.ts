import { reply, withApi } from "@/lib/platform/http";
import { listPrismMallCategories, searchPrismMallProducts } from "@/lib/platform/shopping-search";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async () => {
    const url = new URL(request.url);
    const q = url.searchParams.get("q") ?? "";
    const category = url.searchParams.get("category") ?? "";
    const limit = Number(url.searchParams.get("limit") ?? 18) || 18;
    const offset = Number(url.searchParams.get("offset") ?? 0) || 0;
    const includeCategories = url.searchParams.get("categories") !== "0";

    const [catalog, categories] = await Promise.all([
      searchPrismMallProducts({ q, category, limit, offset }),
      includeCategories ? listPrismMallCategories() : Promise.resolve([]),
    ]);

    return reply({
      items: catalog.items,
      total: catalog.total,
      shippingCents: catalog.shippingCents,
      categories,
      mallUrl: "https://www.prism-ai.cn/mall/",
    });
  });
}
