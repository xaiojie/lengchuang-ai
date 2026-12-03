import type { Metadata } from "next";
import { BASE_PATH } from "@/lib/base-path";

export const SITE_NAME = "棱创AI";
const rawOrigin = (process.env.LC_SITE_ORIGIN || "https://lengchuang.papaclaoud.top").replace(/\/+$/, "");
export const SITE_URL = BASE_PATH && !rawOrigin.endsWith(BASE_PATH) ? `${rawOrigin}${BASE_PATH}` : rawOrigin;

export const DEFAULT_KEYWORDS = [
  "棱创AI",
  "AI 生成网站",
  "AI 全栈应用开发",
  "一句话生成网页",
  "AI 编程工作台",
  "零代码建站",
  "DeepSeek 编程",
  "Kimi 编程",
  "GLM 编程",
  "全栈云沙箱",
];

export interface SeoPageConfig {
  title: string;
  description: string;
  path: string;
  keywords: string[];
}

export function buildPageMetadata(config: SeoPageConfig): Metadata {
  const canonicalUrl = `${SITE_URL}${config.path === "/" ? "" : config.path}`;
  return {
    title: config.title,
    description: config.description,
    keywords: Array.from(new Set([...config.keywords, ...DEFAULT_KEYWORDS])),
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      type: "website",
      locale: "zh_CN",
      siteName: SITE_NAME,
      title: `${config.title} · ${SITE_NAME}`,
      description: config.description,
      url: canonicalUrl,
      images: [
        {
          url: `${SITE_URL}/cases/jianxu-atelier.jpg`,
          width: 1040,
          height: 650,
          alt: `${SITE_NAME} 全栈 Web 应用创作平台`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: `${config.title} · ${SITE_NAME}`,
      description: config.description,
    },
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-snippet": -1,
        "max-image-preview": "large",
        "max-video-preview": -1,
      },
    },
  };
}

export function buildBreadcrumbJsonLd(items: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: item.name,
      item: `${SITE_URL}${item.path === "/" ? "" : item.path}`,
    })),
  };
}

export function buildHomeJsonLd() {
  return [
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: SITE_NAME,
      url: SITE_URL,
      logo: `${SITE_URL}/lingchuang-icon.png`,
      description: "棱创AI 是面向中文创作者与开发者的全栈 AI Web 应用生成平台，用自然语言即可生成并部署真实可运行的 React + Python / Node.js 应用。",
    },
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: SITE_NAME,
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Web",
      url: SITE_URL,
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "CNY",
      },
      description: "在浏览器中用中文对话生成带真实后端数据库与自动浏览器验证的全栈 Web 应用，并支持一键发布固定公网网址与源码导出。",
    },
  ];
}
