"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { AccountForm, type AccountMode } from "./AccountForm";
import { validDestination } from "@/lib/destination";
import { useBrandTheme } from "@/lib/local-preference";
import { Brand } from "./Brand";
import "./studio.css";

function destination() {
  const explicit = validDestination(new URLSearchParams(window.location.search).get("next"));
  if (explicit) return explicit;
  try { if (sessionStorage.getItem("lc-home-draft")) return "/"; } catch {}
  return "/workspace";
}

function listenNavigation(change: () => void) {
  window.addEventListener("popstate", change);
  return () => window.removeEventListener("popstate", change);
}

export function AccountScreen({ mode, initialNext, initialError }: { mode: AccountMode; initialNext: string; initialError: string }) {
  const { dark } = useBrandTheme();
  const next = useSyncExternalStore(listenNavigation, destination, () => initialNext);
  return <main className="account-page" data-theme={dark ? "dark" : "light"}>
    <header className="studio-nav"><Brand /><Link className="quiet-link" href="/">返回首页 <ExternalLink size={15} /></Link></header>
    <div className="account-grid">
      <aside className="account-art" aria-hidden="true" />
      <section className="account-panel">
        <AccountForm mode={mode} next={next} initialError={initialError} />
      </section>
    </div>
  </main>;
}
