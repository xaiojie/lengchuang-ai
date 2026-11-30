import { Suspense, type ReactNode } from "react";
import { WorkspaceShell } from "@/components/studio/WorkspaceShell";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Suspense fallback={null}>
        <WorkspaceShell />
      </Suspense>
      {children}
    </>
  );
}
