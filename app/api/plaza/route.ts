import { reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import { listPlazaApps, PLAZA_CATEGORIES } from "@/lib/platform/plaza";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const url = new URL(request.url);
    const category = url.searchParams.get("category") ?? undefined;
    const q = url.searchParams.get("q") ?? undefined;
    const pricingParam = url.searchParams.get("pricing");
    const pricing = pricingParam === "free" || pricingParam === "paid" ? pricingParam : "all";
    const kindParam = url.searchParams.get("kind");
    const appKind = kindParam === "web" || kindParam === "miniprogram" ? kindParam : "all";
    const viewer = await accountInfo(db, request).catch(() => null);

    const apps = await listPlazaApps(db, {
      viewerAccountId: viewer?.id ?? null,
      category,
      q,
      pricing,
      appKind,
      limit: 80,
    });

    return reply({
      apps,
      categories: PLAZA_CATEGORIES,
      signedIn: Boolean(viewer),
    });
  });
}
