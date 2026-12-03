"use client";

import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";
import { validDestination } from "@/lib/destination";
import { useBrandTheme } from "@/lib/local-preference";
import { withBasePath } from "@/lib/base-path";
import { AccountForm, accountHref, type AccountMode } from "./AccountForm";
import "./account-dialog.css";

type DialogRequest = {
  mode: AccountMode;
  next: string;
  opener: HTMLElement;
  onSignedIn?: (user: { email: string }) => void;
};
const OpenAccount = createContext<((request: DialogRequest) => void) | null>(null);

export function AccountLink({ mode, next, className, children, onOpen, onSignedIn }: {
  mode: AccountMode;
  next?: string;
  className?: string;
  children: ReactNode;
  onOpen?: () => HTMLElement | null | void;
  onSignedIn?: DialogRequest["onSignedIn"];
}) {
  const open = useContext(OpenAccount);
  return <a href={accountHref(mode, next)} className={className} aria-haspopup="dialog" onClick={event => {
    if (!open || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    const opener = onOpen?.() || event.currentTarget;
    open({ mode, next: validDestination(next ?? null) || "/workspace", opener, onSignedIn });
  }}>{children}</a>;
}

export function AccountDialogProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<DialogRequest | null>(null);
  return <OpenAccount.Provider value={setRequest}>
    {children}
    {request && <AccountDialog request={request} close={() => setRequest(null)} />}
  </OpenAccount.Provider>;
}

function AccountDialog({ request, close }: { request: DialogRequest; close: () => void }) {
  const { opener, next, onSignedIn } = request;
  const [mode, setMode] = useState(request.mode);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const backdropPress = useRef(false);
  const titleId = useId();
  const { dark } = useBrandTheme();
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => {
      element.close();
      if (opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);
  useLayoutEffect(() => {
    const initial = window.matchMedia("(pointer: fine)").matches
      ? dialog.current?.querySelector<HTMLInputElement>('input[name="email"]') : closeButton.current;
    initial?.focus({ preventScroll: true });
  }, [mode]);

  function signedIn(user: { email: string }) {
    if (onSignedIn) {
      onSignedIn(user);
      close();
      return;
    }
    const resolvedNext = withBasePath(next);
    const target = new URL(resolvedNext, window.location.origin);
    if (target.pathname === window.location.pathname && target.search === window.location.search) {
      // A same-page hash navigation alone would leave the guest workspace mounted.
      if (target.hash && target.hash !== window.location.hash) window.history.replaceState(window.history.state, "", resolvedNext);
      window.location.reload();
    } else {
      window.location.assign(resolvedNext);
    }
  }

  return <dialog ref={dialog} className="account-dialog" data-theme={dark ? "dark" : "light"}
    aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close(); }}
    onPointerDown={event => { backdropPress.current = event.target === event.currentTarget; }}
    onClick={event => { if (backdropPress.current && event.target === event.currentTarget) close(); }}>
    <div className="account-dialog-sheet">
      <div className="account-dialog-header">
        <BrandMark className="account-dialog-mark" />
        <button ref={closeButton} type="button" className="account-dialog-close" aria-label="关闭账号弹窗" onClick={close}>
          <X size={19} aria-hidden="true" />
        </button>
      </div>
      <AccountForm mode={mode} titleId={titleId} next={next} onSwitch={setMode} onSuccess={signedIn} />
    </div>
  </dialog>;
}
