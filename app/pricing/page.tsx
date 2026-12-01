import type { Metadata } from "next";
import { PricingPageView } from "@/components/landing/SubPageViews";
import { buildBreadcrumbJsonLd, buildPageMetadata, SITE_URL } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "会员方案与积分价格",
  description:
    "棱创AI 提供免费体验版、个人版（¥29/月）与专业版（¥99/月），按实际模型 Token 精准计费（1 元 = 100 积分），会员立赠大额积分与全系模型折扣，支持微信在线开通与兑换码激活。",
  path: "/pricing",
  keywords: [
    "棱创AI 价格",
    "AI 建站会员方案",
    "按量积分计费",
    "AI 编程收费标准",
    "免费 AI 建站额度",
  ],
});

export default function PricingPage() {
  const jsonLd = [
    buildBreadcrumbJsonLd([
      { name: "首页", path: "/" },
      { name: "价格", path: "/pricing" },
    ]),
    {
      "@context": "https://schema.org",
      "@type": "Product",
      name: "棱创AI 全栈创作会员",
      url: `${SITE_URL}/pricing`,
      description: "支持免费起步、个人版与专业版会员及按量积分包的全栈 AI Web 应用创作平台。",
      offers: [
        { "@type": "Offer", name: "免费版", price: "0", priceCurrency: "CNY" },
        { "@type": "Offer", name: "个人版", price: "29", priceCurrency: "CNY" },
        { "@type": "Offer", name: "专业版", price: "99", priceCurrency: "CNY" },
      ],
    },
  ];
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <PricingPageView />
    </>
  );
}
