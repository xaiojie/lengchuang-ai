"use client";

import Link from "next/link";
import { ArrowUpRight, Sparkles } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useBrandTheme } from "@/lib/local-preference";
import { withBasePath } from "@/lib/base-path";
import type { MembershipTier } from "@/components/MembershipBadge";
import { SiteFooter, SiteHeader } from "./homepage";
import "./landing.css";
import "@/components/studio/workspace.css";
import "./standalone-shell.css";

type SessionUser = { email: string; membershipTier?: MembershipTier };

export function StandaloneAppShell({
  eyebrow,
  title,
  description,
  actions,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  actions?: ReactNode;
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
    <div className="mk-landing mk-standalone" data-theme={dark ? "dark" : "light"} id="top">
      <SiteHeader
        user={user}
        hasDraft={false}
        dark={dark}
        toggleTheme={() => setTheme(dark ? "light" : "dark")}
        onSignedIn={(member) => setUser(member)}
      />
      <main className="mk-standalone-main">
        <header className="mk-standalone-banner">
          <div>
            <span className="mk-standalone-eyebrow">
              <Sparkles size={12} aria-hidden="true" />
              {eyebrow}
            </span>
            <h1>{title}</h1>
            <p>{description}</p>
          </div>
          <div className="mk-standalone-actions">
            {actions}
            <Link href="/workspace" className="ws-outlined">
              前往应用工作台
              <ArrowUpRight size={14} />
            </Link>
          </div>
        </header>
        <div className="mk-standalone-body">
          <div className="ws-profile ws-hub-page">{children}</div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
