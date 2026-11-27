import { Workspace } from "@/components/studio/Workspace";
import { isProvider } from "@/lib/models";
export const metadata = { title: "Web 工作台" };
export default async function ProjectsPage({searchParams}:{searchParams:Promise<{view?:string; provider?:string}>}) {
  const {view, provider}=await searchParams;
  return <Workspace view={view==="profile"||view==="projects"?view:"new"} keyProvider={isProvider(provider) ? provider : undefined} />;
}
