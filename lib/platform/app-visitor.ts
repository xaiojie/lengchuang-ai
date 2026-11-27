import { randomBytes } from "node:crypto";
import { browserOrigin } from "./http";

// The public app has a separate anonymous identity even when the visitor is logged into the studio.
export function appVisitor(request: Request) {
  const secure = !browserOrigin(request)?.startsWith("http://");
  const name = secure ? "__Host-lc-app" : "lc-app";
  const matches = (request.headers.get("cookie") ?? "").split(";").map(value => value.trim())
    .filter(value => value.startsWith(name + "="));
  const existing = matches.length === 1 ? matches[0].slice(name.length + 1) : "";
  if (/^[a-f0-9]{64}$/.test(existing)) return {token: existing, cookie: undefined};
  const token = randomBytes(32).toString("hex");
  return {token, cookie: name + "=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000" + (secure ? "; Secure" : "")};
}
