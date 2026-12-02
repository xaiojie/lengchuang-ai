import { reply, withApi } from "@/lib/platform/http";
import { listDynamicShowcaseCases } from "@/lib/platform/showcase-cases";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const rawScope = new URL(request.url).searchParams.get("scope");
    const scope = rawScope === "home" || rawScope === "workspace" ? rawScope : "all";
    const { items, fromDb } = await listDynamicShowcaseCases(db, scope);
    return reply({ cases: items, fromDb });
  });
}
