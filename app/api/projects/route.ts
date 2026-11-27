import { withApi } from "@/lib/platform/http";
import { createProject, listProjects } from "@/lib/platform/projects";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return withApi(request, (db) => listProjects(db, request));
}

export function POST(request: Request) {
  return withApi(request, (db) => createProject(db, request));
}
