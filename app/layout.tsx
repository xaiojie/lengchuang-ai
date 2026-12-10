import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { AccountDialogProvider } from "@/components/studio/AccountDialog";
import { DEFAULT_KEYWORDS, SITE_NAME, SITE_URL } from "@/lib/seo";
import { withBasePath } from "@/lib/base-path";
import "./globals.css";

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfbf9" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0c0e" },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "棱创AI · 用对话制作全栈 Web 应用", template: "%s · 棱创AI" },
  description:
    "把想法写给棱创AI，无需配环境或部署服务器，用中文对话几分钟生成带后端接口、SQLite 持久化与双端实测的完整 Web 应用。",
  keywords: DEFAULT_KEYWORDS,
  icons: { icon: { url: withBasePath("/lingchuang-icon.png"), sizes: "64x64", type: "image/png" } },
  openGraph: {
    type: "website",
    locale: "zh_CN",
    siteName: SITE_NAME,
    url: SITE_URL,
    title: "棱创AI · 用对话制作全栈 Web 应用",
    description: "用中文对话生成真实可运行、可存数据、可一键发布公网的完整 Web 应用。",
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>
        <AccountDialogProvider>{children}</AccountDialogProvider>
        <script
          dangerouslySetInnerHTML={{
            __html: `var sc_project=13379105;var sc_invisible=1;var sc_security="32921d49";`,
          }}
        />
        <Script
          id="statcounter-js"
          src="https://www.statcounter.com/counter/counter.js"
          strategy="afterInteractive"
        />
        <noscript>
          <div className="statcounter">
            <a
              title="Web Analytics Made Easy - Statcounter"
              href="https://statcounter.com/"
              target="_blank"
              rel="noreferrer"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="statcounter"
                src="https://c.statcounter.com/13379105/0/32921d49/1/"
                alt="Web Analytics Made Easy - Statcounter"
                referrerPolicy="no-referrer-when-downgrade"
              />
            </a>
          </div>
        </noscript>
      </body>
    </html>
  );
}
