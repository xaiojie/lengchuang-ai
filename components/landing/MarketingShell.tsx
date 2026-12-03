"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUpRight, ChevronRight, Sparkles } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useBrandTheme } from "@/lib/local-preference";
import { withBasePath } from "@/lib/base-path";
import type { MembershipTier } from "@/components/MembershipBadge";
import { ChapterAccents } from "./chapter-accents";
import { saveDraft } from "./draft";
import { SiteFooter, SiteHeader } from "./homepage";
import { PrismBackdrop, ScrollProgressBar } from "./orbit";
import "./landing.css";

type SessionUser = { email: string; membershipTier?: MembershipTier };

export interface CrossLinkItem {
  label: string;
  desc: string;
  href: string;
}

export function useChoosePromptToHome() {
  const router = useRouter();
  return (prompt: string) => {
    saveDraft(prompt);
    router.push("/#create");
  };
}

export function MarketingShell({
  eyebrow,
  title,
  highlight,
  description,
  breadcrumbName,
  primaryCta = { label: "立即免费创作", href: "/#create" },
  secondaryCta = { label: "进入工作台", href: "/workspace" },
  relatedLinks = [],
  children,
}: {
  eyebrow: string;
  title: string;
  highlight?: string;
  description: string;
  breadcrumbName: string;
  primaryCta?: { label: string; href: string };
  secondaryCta?: { label: string; href: string };
  relatedLinks?: CrossLinkItem[];
  children: ReactNode;
}) {
  const { dark, setTheme } = useBrandTheme();
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    let active = true;
    fetch(withBasePath("/api/session"), { credentials: "same-origin", cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ user: SessionUser | null }>) : null))
      .then((data) => {
        if (active && data) setUser(data.user);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="mk-landing mk-subpage" data-theme={dark ? "dark" : "light"} id="top">
      <SiteHeader
        user={user}
        hasDraft={false}
        dark={dark}
        toggleTheme={() => setTheme(dark ? "light" : "dark")}
      />
      <main>
        <section className="mk-subhero">
          <PrismBackdrop />
          <div className="mk-container mk-subhero-inner">
            <nav className="mk-breadcrumb" aria-label="面包屑导航">
              <Link href="/">首页</Link>
              <ChevronRight size={13} aria-hidden="true" />
              <span aria-current="page">{breadcrumbName}</span>
            </nav>
            <div className="mk-eyebrow">
              <Sparkles size={12} aria-hidden="true" />
              <span>{eyebrow}</span>
            </div>
            <h1 className="mk-subhero-title">
              {title}
              {highlight ? <span>{highlight}</span> : null}
            </h1>
            <p className="mk-subhero-desc">{description}</p>
            <div className="mk-subhero-actions">
              <Link href={primaryCta.href} className="mk-sub-primary">
                {primaryCta.label} <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <Link href={secondaryCta.href} className="mk-sub-secondary">
                {secondaryCta.label} <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>

        {children}

        {relatedLinks.length > 0 && (
          <section className="mk-section mk-related-section" aria-label="相关页面推荐">
            <div className="mk-container">
              <div className="mk-center-head" data-reveal="">
                <span className="mk-eyebrow">
                  <Sparkles size={12} aria-hidden="true" />
                  继续探索
                </span>
                <h2 className="mk-heading">
                  进一步了解<span>棱创AI 全栈生态</span>
                </h2>
              </div>
              <div className="mk-related-grid">
                {relatedLinks.map((item) => (
                  <Link key={item.href} href={item.href} className="mk-hub-card" data-reveal="">
                    <div className="mk-hub-top">
                      <span>专题页</span>
                      <ArrowUpRight size={15} aria-hidden="true" />
                    </div>
                    <h3>{item.label}</h3>
                    <p>{item.desc}</p>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        )}
      </main>
      <SiteFooter />
      <ScrollProgressBar />
      <ChapterAccents />
    </div>
  );
}
