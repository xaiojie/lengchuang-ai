import { ApiError, reply, withApi } from "@/lib/platform/http";
import { compareShoppingAcrossPlatforms } from "@/lib/platform/shopping-search";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async () => {
    const url = new URL(request.url);
    const q = (url.searchParams.get("q") || "").trim();
    if (!q) {
      throw new ApiError(400, "请输入要查询或比价的商品名称。");
    }
    const result = await compareShoppingAcrossPlatforms(q);
    return reply(result);
  });
}
