import Link from "next/link";
import Image from "next/image";

export function Brand() {
  return <Link className="studio-brand" href="/" aria-label="棱创AI 首页">
    <Image unoptimized src="/brand-mark.svg" width="32" height="32" alt="" />
    <span>棱创<span className="brand-ai">AI</span></span>
  </Link>;
}
