import Image from "next/image";
import { withBasePath } from "@/lib/base-path";

export function BrandMark({ className }: { className?: string }) {
  return <Image unoptimized loading="eager" src={withBasePath("/lingchuang-mark.webp")} alt="" width={256} height={286}
    className={className} draggable={false} />;
}
