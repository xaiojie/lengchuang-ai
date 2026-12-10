import type { Metadata } from "next";
import { MediaStudioStandaloneView } from "@/components/landing/StandaloneChannels";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "AI 创意工坊 · Seedance 2.0/2.5 AI 视频与高清生图工作室",
  description:
    "棱创AI 独立视觉创作频道：集成 Seedance 2.0/2.5 文生视频与首帧图生视频（最高 1080P / 15 秒）、多模型 AI 高清生图与云端永久作品库，失败自动全额退积分。",
  path: "/media",
  keywords: ["AI 视频生成", "Seedance 2.5", "文生视频", "图生视频", "AI 生图工作台"],
});

export default function MediaStudioPage() {
  const jsonLd = buildBreadcrumbJsonLd([
    { name: "首页", path: "/" },
    { name: "AI 创意工坊", path: "/media" },
  ]);
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <MediaStudioStandaloneView />
    </>
  );
}
