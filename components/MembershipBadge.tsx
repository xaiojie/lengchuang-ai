import { Crown, Gem, UserRound } from "lucide-react";
import "./membership-badge.css";

export type MembershipTier = "free" | "vip" | "pro";
const levels = {
  free: { text: "免费", label: "免费版", icon: UserRound },
  vip: { text: "VIP", label: "个人版 VIP", icon: Crown },
  pro: { text: "Pro", label: "专业版 Pro", icon: Gem },
} as const;

export function MembershipBadge({ tier }: { tier: MembershipTier }) {
  const { icon: Icon, label, text } = levels[tier] ?? levels.free;
  return <span className="lc-member-badge" data-tier={tier} aria-label={label}>
    <Icon size={13} aria-hidden="true" />{text}
  </span>;
}
