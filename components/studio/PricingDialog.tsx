import { ChevronRight, Coins, LockKeyhole, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/BrandMark";
import "./pricing-dialog.css";

export function PricingDialog({ initialView = "plans", onClose }: { initialView?: "plans" | "credits"; onClose: () => void }) {
  const [view, setView] = useState(initialView);
  const [amount, setAmount] = useState(10);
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
          <h2 id={titleId}>{view === "credits" ? "积分充值" : "购买方案"}</h2>
          <button ref={closeButton} type="button" aria-label={view === "credits" ? "关闭充值弹窗" : "关闭购买弹窗"} onClick={onClose}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>

        {view === "credits" ? <>
          <p id={statusId}>试运营期间，平台 DeepSeek 和 GPT 的调用费用由棱创AI承担，暂不扣积分。</p>
          <fieldset className="lc-topup-amounts">
            <legend>充值金额</legend>
            {[10, 30, 100].map(yuan => <label key={yuan}>
              <input type="radio" name="topup-amount" value={yuan} checked={amount === yuan} onChange={() => setAmount(yuan)} />
              <b>¥{yuan}</b><span>{(yuan * 100).toLocaleString("zh-CN")} 积分</span>
            </label>)}
          </fieldset>
          <p className="lc-topup-note">支付尚未开放，选择金额仅用于预览。</p>
          <footer className="ws-pricing-actions"><button className="ws-pricing-return" onClick={onClose}>关闭</button>
            <button className="ws-pricing-purchase" disabled><LockKeyhole size={15} />支付待开放</button></footer>
        </> : <><div className="ws-pricing-ticket">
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

        <button type="button" className="ws-pricing-keys lc-topup-entry" onClick={() => setView("credits")}>
          <span className="ws-pricing-key-icon"><Coins size={18} aria-hidden="true" /></span>
          <span><strong>积分充值</strong><small>查看平台模型积分与充值金额</small></span>
          <ChevronRight size={17} aria-hidden="true" />
        </button>

        <footer className="ws-pricing-actions">
          <button className="ws-pricing-return" type="button" onClick={onClose}>返回工作台</button>
          <button className="ws-pricing-purchase" type="button" disabled>
            <LockKeyhole size={15} aria-hidden="true" /> 暂未开放购买
          </button>
        </footer></>}
      </div>
    </dialog>
  );
}
