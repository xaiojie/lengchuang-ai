import { getDynamicModelCatalog } from "@/lib/platform/commercial-config";
import { reply, withApi } from "@/lib/platform/http";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const catalog = await getDynamicModelCatalog(db);
    return reply(catalog);
  });
}
