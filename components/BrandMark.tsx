import Image from "next/image";

export function BrandMark({ className }: { className?: string }) {
  return <Image unoptimized loading="eager" src="/lingchuang-mark.webp" alt="" width={256} height={286}
    className={className} draggable={false} />;
}
