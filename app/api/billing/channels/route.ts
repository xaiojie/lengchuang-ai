import { listPaymentChannels } from "@/lib/payment/service";
import { reply, withApi } from "@/lib/platform/http";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, async () => {
    return reply({ channels: listPaymentChannels() });
  });
}
