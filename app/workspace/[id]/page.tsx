import { Workspace } from "@/components/studio/Workspace";
export const metadata = { title: "项目工作台" };
export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Workspace projectId={id} />;
}
