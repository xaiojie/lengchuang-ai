import * as session from "@/app/api/session/route";
import * as login from "@/app/api/auth/login/route";
import * as register from "@/app/api/auth/register/route";
import * as logout from "@/app/api/auth/logout/route";
import * as projects from "@/app/api/projects/route";
import * as project from "@/app/api/projects/[id]/route";
import * as messages from "@/app/api/projects/[id]/messages/route";
import * as dispatch from "@/app/api/runner/[id]/dispatch/route";

const routes: Record<string, (request: Request) => Promise<Response>> = {
  "GET /api/session": session.GET,
  "POST /api/auth/login": login.POST,
  "POST /api/auth/register": register.POST,
  "POST /api/auth/logout": logout.POST,
  "GET /api/projects": projects.GET,
  "POST /api/projects": projects.POST,
};

const worker = {
  fetch(request: Request) {
    const path = new URL(request.url).pathname;
    const route = routes[`${request.method} ${path}`];
    if (route) return route(request);
    const runner = /^\/api\/runner\/([^/]+)\/dispatch$/.exec(path);
    if (runner && request.method === "POST") {
      return dispatch.POST(request, { params: Promise.resolve({ id: runner[1] }) });
    }
    const match = /^\/api\/projects\/([^/]+)(\/messages)?$/.exec(path);
    if (match) {
      const context = { params: Promise.resolve({ id: match[1] }) };
      if (!match[2] && request.method === "GET") return project.GET(request, context);
      if (match[2] && request.method === "POST") return messages.POST(request, context);
    }
    return new Response(null, { status: 404 });
  },
};

export default worker;
