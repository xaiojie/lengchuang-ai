import type { Metadata } from "next";
import { AgentsSolutionStandaloneView } from "@/components/landing/StandaloneChannels";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "多 Agent 协同解决方案 · MCP 共享记忆与 Codex / WorkBuddy 双向同步",
  description:
    "30 秒让 Codex、WorkBuddy、Cursor 与棱创AI 共享项目记忆与源码上下文：标准 Streamable HTTP MCP 协议、大文件夹自动分批上传、多选批量导入历史对话与 SHA-256 本地写回。",
  path: "/solutions/agents",
  keywords: ["MCP 共享记忆", "Codex 导入", "WorkBuddy 协同", "多 Agent 协作", "AGENTS.md"],
});

export default function AgentsSolutionPage() {
  const jsonLd = buildBreadcrumbJsonLd([
    { name: "首页", path: "/" },
    { name: "多 Agent 协同", path: "/solutions/agents" },
  ]);
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <AgentsSolutionStandaloneView />
    </>
  );
}
