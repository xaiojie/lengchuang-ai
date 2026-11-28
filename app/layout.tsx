import type { Metadata } from "next";
import { AccountDialogProvider } from "@/components/studio/AccountDialog";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "棱创AI · 用对话制作 Web 应用", template: "%s · 棱创AI" },
  description: "把网页想法写给棱创AI，在浏览器中创建项目，持续用对话完善你的 Web 应用。",
  icons: { icon: { url: "/lingchuang-icon.png", sizes: "64x64", type: "image/png" } },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body><AccountDialogProvider>{children}</AccountDialogProvider></body>
    </html>
  );
}
