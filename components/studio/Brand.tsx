import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";

export function Brand() {
  return <Link className="studio-brand" href="/" aria-label="棱创AI 首页">
    <BrandMark />
    <span>棱创<span className="brand-ai">AI</span></span>
  </Link>;
}
