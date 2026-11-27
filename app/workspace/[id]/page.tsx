import { Workspace } from "@/components/studio/Workspace";
export const metadata = { title: "项目工作台" };
export default async function ProjectPage({params, searchParams}: {
  params: Promise<{ id: string }>; searchParams: Promise<{ thread?: string | string[] }>;
}) {
  const [{id}, {thread}] = await Promise.all([params, searchParams]);
  const threadId = Array.isArray(thread) ? "" : thread;
  return <Workspace key={JSON.stringify([id, threadId])} projectId={id} threadId={threadId} />;
}
