import { getCommercialConfig } from "@/lib/platform/commercial-config";
import { reply, withApi } from "@/lib/platform/http";
import { listPublicImageModels } from "@/lib/platform/image-studio";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const [models, commercial] = await Promise.all([
      listPublicImageModels(db),
      getCommercialConfig(db),
    ]);
    const enabled = commercial.settings.imageStudioEnabled;
    return reply({
      enabled,
      models: enabled ? models : [],
      trialFreeMode: commercial.settings.trialFreeMode,
      creditsPerYuan: commercial.settings.creditsPerYuan,
    });
  });
}
