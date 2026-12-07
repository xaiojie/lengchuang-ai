import { sendRegisterEmailCode } from "@/lib/platform/auth";
import { withApi } from "@/lib/platform/http";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return withApi(request, (db) => sendRegisterEmailCode(db, request));
}
