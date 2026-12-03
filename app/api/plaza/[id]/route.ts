import { requireThread } from "@/lib/platform/access";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { accountInfo } from "@/lib/platform/model-key";
import {
  getPlazaAppByProjectId,
  normalizeAppKind,
  PLAZA_CATEGORIES,
  upsertPlazaListing,
} from "@/lib/platform/plaza";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const viewer = await accountInfo(db, request).catch(() => null);
    const listing = await getPlazaAppByProjectId(db, id, viewer?.id ?? null);
    return reply({
      listing,
      categories: PLAZA_CATEGORIES,
      signedIn: Boolean(viewer),
    });
  });
}

export function POST(request: Request, { params }: Context) {
  return withApi(request, async (db) => {
    const { id } = await params;
    const account = await accountInfo(db, request);
    if (!account) {
      throw new ApiError(401, "请先登录账号后再发布到应用广场，以便结算您的创作者收益。");
    }
    // Verify current caller owns this project
    const { project } = await requireThread(db, request, id, undefined, false);
    const body = await readObject(request, 16 * 1024);

    const listed = body.listed !== false;
    const title = typeof body.title === "string" && body.title.trim() ? body.title : project.title;
    const summary = typeof body.summary === "string" ? body.summary : "";
    const category = typeof body.category === "string" && body.category.trim() ? body.category : "效率工具";
    const appKind = typeof body.appKind === "string" ? normalizeAppKind(body.appKind) : undefined;

    let priceFen = 0;
    if (typeof body.priceFen === "number" && Number.isFinite(body.priceFen)) {
      priceFen = Math.round(body.priceFen);
    } else if (typeof body.priceYuan === "number" || typeof body.priceYuan === "string") {
      const yuanNum = Number(body.priceYuan);
      if (!Number.isFinite(yuanNum) || yuanNum < 0) {
        throw new ApiError(400, "请输入有效的价格金额（单位：元）。");
      }
      priceFen = Math.round(yuanNum * 100);
    }

    const listing = await upsertPlazaListing(db, {
      projectId: id,
      accountId: account.id,
      listed,
      title,
      summary,
      category,
      priceFen,
      appKind,
    });

    return reply({ listing });
  });
}
