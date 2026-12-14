import { reply, withApi } from "@/lib/platform/http";
import { fetchPrismNewsDigest } from "@/lib/platform/prism-news";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async () => {
    const url = new URL(request.url);
    const q = url.searchParams.get("q") ?? "";
    const refresh = url.searchParams.get("refresh") === "1";
    const digest = await fetchPrismNewsDigest({ query: q, forceRefresh: refresh });
    return reply(digest);
  });
}
