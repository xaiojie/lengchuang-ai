import { encodeShortUuid } from "@/lib/short-id";
import { createProject } from "@/lib/platform/projects";
import { withApi, ApiError } from "@/lib/platform/http";
import { nativeForm, jsonRequest, afterForm } from "@/lib/platform/forms";

export async function POST(request: Request) {
  return withApi(request, async db => {
    const form = await nativeForm(request, 120000);
    // HTML form encoding uses CRLF even when the textarea value uses LF.
    const prompt = (form.get("prompt") || "").replace(/\r\n/g, "\n");
    try {
      const choice = form.get("modelChoice");
      const [provider, model] = choice ? choice.split(":") : [form.get("provider"), form.get("model")];
      const result = await createProject(db, jsonRequest(request, {
        prompt, requestId: form.get("requestId") || crypto.randomUUID(),
        ...(provider || model ? { provider, model } : {}),
        ...(form.get("reasoningEffort") ? { reasoningEffort: form.get("reasoningEffort") } : {}),
      }));
      const data = await result.json() as {project: {id: string}};
      return afterForm("/w/" + encodeURIComponent(encodeShortUuid(data.project.id)), result);
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      return afterForm("/?issue=" + err.status + "#create");
    }
  });
}
