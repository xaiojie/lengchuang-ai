import { logout } from "@/lib/platform/auth";
import { withApi } from "@/lib/platform/http";

export function POST(request: Request) {
  return withApi(request, (db) => logout(db, request));
}
