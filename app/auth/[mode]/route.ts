import { authenticate } from "@/lib/platform/auth";
import { ApiError, withApi } from "@/lib/platform/http";
import { nativeForm, jsonRequest, afterForm } from "@/lib/platform/forms";
import { validDestination } from "@/lib/destination";

export async function POST(request: Request, { params }: { params: Promise<{ mode: string }> }) {
  return withApi(request, async db => {
    const { mode } = await params;
    if (mode !== "login" && mode !== "register") throw new ApiError(404, "账号入口不存在。");
    const form = await nativeForm(request, 8192);
    const next = validDestination(form.get("next")) || "/workspace";
    try {
      const result = await authenticate(
        db,
        jsonRequest(request, {
          email: form.get("email"),
          password: form.get("password"),
          emailCode: form.get("emailCode"),
          captchaToken: form.get("captchaToken"),
          captchaCode: form.get("captchaCode"),
        }),
        mode,
      );
      return afterForm(next, result);
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      return afterForm("/" + mode + "?next=" + encodeURIComponent(next) + "&issue=" + err.status);
    }
  });
}
