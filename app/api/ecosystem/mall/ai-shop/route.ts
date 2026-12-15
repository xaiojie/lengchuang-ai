import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { aiShopAndCompare } from "@/lib/platform/shopping-search";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const body = await readObject(request, 8192);
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) {
      throw new ApiError(400, "请用自然语言输入你想买的商品或需求。");
    }
    if (prompt.length > 500) {
      throw new ApiError(400, "购物需求描述请控制在 500 字以内。");
    }
    const result = await aiShopAndCompare(db, prompt);
    return reply(result);
  });
}
