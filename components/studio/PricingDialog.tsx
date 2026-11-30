import { ChevronRight, KeyRound, LockKeyhole, X } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { BrandMark } from "@/components/BrandMark";
import { keySettingsLink } from "@/lib/destination";
import "./pricing-dialog.css";

export function PricingDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const backdropPress = useRef(false);
  const titleId = useId();
  const statusId = useId();

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const opener = document.activeElement;
    element.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className="ws-pricing-dialog"
      aria-labelledby={titleId}
      aria-describedby={statusId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
        const controls = event.currentTarget.querySelectorAll<HTMLElement>("button:enabled, a[href]");
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }}
      onPointerDown={(event) => {
        backdropPress.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (backdropPress.current && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="ws-pricing-sheet">
        <header className="ws-pricing-header">
          <h2 id={titleId}>购买方案</h2>
          <button ref={closeButton} type="button" aria-label="关闭购买弹窗" onClick={onClose}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>

        <div className="ws-pricing-ticket">
          <p id={statusId}>
            <span>方案与价格</span>
            <strong>免费版、个人版、专业版</strong>
          </p>
          <div className="ws-pricing-stub" aria-hidden="true">
            <BrandMark className="ws-pricing-mark" />
          </div>
        </div>

        <a className="ws-pricing-keys" href="/#pricing">
          <span><strong>查看全部方案与价格</strong><small>比较积分、生成时长与作品发布名额</small></span>
          <ChevronRight size={17} aria-hidden="true" />
        </a>

        <a className="ws-pricing-keys" href={keySettingsLink()} onClick={onClose}>
          <span className="ws-pricing-key-icon"><KeyRound size={18} aria-hidden="true" /></span>
          <span>
            <strong>管理个人模型密钥</strong>
            <small>使用个人密钥时，模型费用由供应商结算。</small>
          </span>
          <ChevronRight size={17} aria-hidden="true" />
        </a>

        <footer className="ws-pricing-actions">
          <button className="ws-pricing-return" type="button" onClick={onClose}>返回工作台</button>
          <button className="ws-pricing-purchase" type="button" disabled>
            <LockKeyhole size={15} aria-hidden="true" /> 暂未开放购买
          </button>
        </footer>
      </div>
    </dialog>
  );
}
