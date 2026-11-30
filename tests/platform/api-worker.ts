import * as catalog from "@/app/api/models/route";
import * as usage from "@/app/api/account/usage/route";
export { PlatformDatabase } from "@/db";
import * as versions from "@/app/api/projects/[id]/versions/route";
import * as sourceImport from "@/app/api/projects/import/route";
import * as previewBackend from "@/app/api/projects/[id]/backend/route";
import * as publishedBackend from "@/app/api/apps/[id]/backend/route";
import * as profile from "@/app/api/account/model/route";
import * as inference from "@/app/api/inference/[id]/v1/messages/route";
import * as generationCheck from "@/app/api/inference/[id]/check/route";
import * as session from "@/app/api/session/route";
import * as login from "@/app/api/auth/login/route";
import * as register from "@/app/api/auth/register/route";
import * as logout from "@/app/api/auth/logout/route";
import * as projects from "@/app/api/projects/route";
import * as project from "@/app/api/projects/[id]/route";
import * as messages from "@/app/api/projects/[id]/messages/route";
import * as threads from "@/app/api/projects/[id]/threads/route";
import * as goal from "@/app/api/projects/[id]/goal/route";
import * as tasks from "@/app/api/projects/[id]/tasks/route";
import * as preview from "@/app/api/runner/[id]/preview/route";
import * as launch from "@/app/api/runner/[id]/launch/route";
import * as runtimeAccess from "@/app/api/runtime-access/[id]/route";
export { synchronizeJobs, wakeQueue } from "@/lib/runner/gateway";
import * as dispatch from "@/app/api/runner/[id]/dispatch/route";

const routes: Record<string, (request: Request) => Promise<Response>> = {
  "GET /api/models": catalog.GET,
  "GET /api/account/usage": usage.GET,
  "GET /api/session": session.GET,
  "POST /api/auth/login": login.POST,
  "POST /api/auth/register": register.POST,
  "POST /api/auth/logout": logout.POST,
  "POST /api/projects/import": sourceImport.POST,
  "GET /api/account/model": profile.GET,
  "POST /api/account/model": profile.POST,
  "GET /api/projects": projects.GET,
  "POST /api/projects": projects.POST,
};

const worker = {
  fetch(request: Request) {
    const path = new URL(request.url).pathname;
    const route = routes[`${request.method} ${path}`];
    if (route) return route(request);
    const backend = /^\/api\/(projects|apps)\/([^/]+)\/backend$/.exec(path);
    if (backend && request.method === "POST") {
      return (backend[1] === "apps" ? publishedBackend : previewBackend).POST(request, {params: Promise.resolve({id: backend[2]})});
    }
    const editor = /^\/api\/runtime-access\/([^/]+)$/.exec(path);
    if (editor && request.method === "GET")
      return runtimeAccess.GET(request, { params: Promise.resolve({ id: editor[1] }) });
    const check = /^\/api\/inference\/([^/]+)\/check$/.exec(path);
    if (check && request.method === "POST") return generationCheck.POST(request, {params:Promise.resolve({id:check[1]})});
    const model = /^\/api\/inference\/([^/]+)\/v1\/messages$/.exec(path);
    if (model && request.method === "POST")
      return inference.POST(request, { params: Promise.resolve({ id: model[1] }) });
    const runner = /^\/api\/runner\/([^/]+)\/dispatch$/.exec(path);
    if (runner && request.method === "POST") {
      return dispatch.POST(request, { params: Promise.resolve({ id: runner[1] }) });
    }
    const tools = /^\/api\/runner\/([^/]+)\/(preview|launch)$/.exec(path);
    if (tools) {
      const context={params:Promise.resolve({id:tools[1]})};
      if (tools[2]==="preview" && request.method==="GET") return preview.GET(request,context);
      if (tools[2]==="launch" && request.method==="POST") return launch.POST(request,context);
    }
    const match = /^\/api\/projects\/([^/]+)(\/(?:messages|versions|threads|tasks|goal))?$/.exec(path);
    if (match) {
      const context = { params: Promise.resolve({ id: match[1] }) };
      if (!match[2] && request.method === "GET") return project.GET(request, context);
      if (!match[2] && request.method === "PATCH") return project.PATCH(request, context);
      if (!match[2] && request.method === "DELETE") return project.DELETE(request, context);
      if (match[2] === "/goal" && request.method === "GET") return goal.GET(request,context);
      if (match[2] === "/goal" && request.method === "POST") return goal.POST(request,context);
      if (match[2] === "/threads") return request.method === "GET" ? threads.GET(request,context) : threads.POST(request,context);
      if (match[2] === "/tasks" && request.method === "POST") return tasks.POST(request,context);
      if (match[2] === "/versions") return request.method === "GET" ? versions.GET(request,context) : versions.POST(request,context);
      if (match[2] === "/messages" && request.method === "GET") return messages.GET(request, context);
      if (match[2] === "/messages" && request.method === "POST") return messages.POST(request, context);
    }
    return new Response(null, { status: 404 });
  },
};

export default worker;
