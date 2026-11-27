import { Workspace } from "@/components/studio/Workspace";
export const metadata = { title: "Web 工作台" };
export default async function ProjectsPage({searchParams}:{searchParams:Promise<{view?:string}>}) {
  const {view}=await searchParams;
  return <Workspace view={view==="profile"||view==="projects"?view:"new"} />;
}
