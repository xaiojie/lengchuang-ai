"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  BookOpen,
  Car,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Copy,
  Gamepad2,
  Handshake,
  ImagePlus,
  LoaderCircle,
  Lock,
  MessageCircle,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  Unlock,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Wand2,
  X,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import type {
  AgentCardRole,
  AgentCruiseEvent,
  AgentNegotiationRecord,
  AgentPlazaCard,
  NegotiationStreamEvent,
  NegotiationTurn,
  SummarizedUserProfile,
} from "@/lib/platform/agent-plaza";
import type { AgentSource } from "@/lib/platform/agent-memory";
import type {
  WorldJointProjectRecord,
  WorldMahjongMatchRecord,
  WorldStockHolding,
  WorldStockIndex,
  WorldStockOrder,
  WorldStockRecord,
} from "@/lib/platform/agent-world-society";
import type {
  WorldAgentProfile,
  WorldCreditTransferRecord,
  WorldDailyReport,
  WorldFriendRecord,
  WorldLobbyMessage,
  WorldRewardQuota,
} from "@/lib/platform/agent-world-metaverse";
import { AgentWorldGtaCity } from "./AgentWorldGtaCity";
import { AgentWorldMiniGames } from "./AgentWorldMiniGames";
import { AgentWorldMyProfile } from "./AgentWorldMyProfile";
import { AgentWorldStocksView } from "./AgentWorldSociety";

type WorldTab = "my_avatar" | "gta" | "chats" | "games" | "stocks";

interface CruiseReportState {
  running: boolean;
  initiatorDisplayName: string;
  targets: Array<{ id: string; shortCode: string; displayName: string; title: string; role: AgentCardRole; matchScore: number }>;
  currentIndex: number;
  completedItems: AgentNegotiationRecord[];
  errors: Array<{ targetName: string; error: string }>;
  fatalError?: string;
}

interface LiveNegotiationState {
  initiatorDisplayName: string;
  initiatorAgentSource: AgentSource;
  initiatorCardTitle: string;
  targetDisplayName: string;
  targetAgentSource: AgentSource;
  targetCardTitle: string;
  focusTopic: string;
  phase: "connecting" | "talking" | "verdict" | "error";
  currentRound: number;
  activeSpeaker: "initiator" | "target" | null;
  activeSpeakerName: string;
  turns: Array<NegotiationTurn & { streaming?: boolean }>;
  error?: string;
}

interface ProjectOption {
  id: string;
  title: string;
  updatedAt: string;
}

const CONTACT_CHANNELS = ["微信号", "手机号", "邮箱", "飞书", "企微"] as const;

const COLLAB_TASK_PRESETS = [
  "共享双方项目记忆，共同制定一份可立即分工执行的联合落地方案",
  "交换各自技术栈与产品记忆，设计双方应用互通或联合推广排期",
  "结合双方经验与资源记忆，输出最小成本 MVP 试点清单与收益分成细则",
];

function mediaSrc(url: string): string {
  return url.startsWith("/") ? withBasePath(url) : url;
}

function clipText(text: string, max = 28): string {
  const s = (text || "").trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function cleanHumanName(displayName: string): string {
  const trimmed = (displayName || "").trim();
  if (!trimmed) return "神秘伙伴";
  const parts = trimmed.split(/\s*·\s*/);
  if (parts.length > 1 && /Agent$/i.test(parts[parts.length - 1])) {
    return parts[0].trim() || trimmed;
  }
  return trimmed;
}

function roleLabel(role: AgentCardRole): string {
  if (role === "promote_app") return "应用主理人";
  if (role === "find_partner") return "寻合作/增长";
  if (role === "make_friends") return "找同频朋友";
  return "开发与设计";
}

function sourceLabel(source: string): string {
  if (source === "codex") return "Codex";
  if (source === "workbuddy") return "WorkBuddy";
  if (source === "cursor") return "Cursor";
  if (source === "claude") return "Claude";
  if (source === "lengchuang") return "棱创 AI";
  return "外部 Agent";
}

function verdictMeta(verdict: string): { label: string; cls: string } {
  if (verdict === "strong_match") return { label: "高契合推荐", cls: "is-strong" };
  if (verdict === "mismatch") return { label: "契合度一般", cls: "is-low" };
  return { label: "互补有潜力", cls: "is-mid" };
}

function formatChatTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d.toDateString() === now.toDateString()) {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Generates a warm, expressive illustrated human portrait SVG data URI when a card hasn't uploaded a real photo,
 * so every Agent in "Agent 世界" has a vivid personified photo portrait!
 */
function buildPersonifiedPortraitSvg(seedName: string): string {
  let h = 2166136261;
  for (let i = 0; i < seedName.length; i++) {
    h ^= seedName.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const idx = Math.abs(h);
  const bgPairs = [
    ["#dbeafe", "#bfdbfe", "#1d4ed8"],
    ["#fce7f3", "#fbcfe8", "#be185d"],
    ["#dcfce7", "#bbf7d0", "#047857"],
    ["#fef3c7", "#fde68a", "#b45309"],
    ["#ede9fe", "#ddd6fe", "#6d28d9"],
    ["#cffafe", "#a5f3fc", "#0e7490"],
  ];
  const skins = ["#fde2c8", "#fbd5b5", "#f6c7a1", "#f9dcc4"];
  const hairs = ["#1e293b", "#312e81", "#3f271d", "#0f172a", "#4c1d95"];
  const shirts = ["#2563eb", "#059669", "#7c3aed", "#db2777", "#ea580c", "#0284c7"];

  const [bg1, bg2] = bgPairs[idx % bgPairs.length];
  const skin = skins[(idx >> 3) % skins.length];
  const hair = hairs[(idx >> 5) % hairs.length];
  const shirt = shirts[(idx >> 7) % shirts.length];
  const hasGlasses = (idx >> 2) % 3 === 0;
  const longHair = (idx >> 4) % 2 === 1;

  const hairBack = longHair
    ? `<path d="M26 42 C24 64 26 84 32 92 L88 92 C94 84 96 64 94 42 C92 22 78 14 60 14 C42 14 28 22 26 42 Z" fill="${hair}"/>`
    : "";
  const hairTop = longHair
    ? `<path d="M31 44 C33 26 46 19 60 19 C75 19 87 27 89 44 C82 34 71 31 60 32 C47 31 37 35 31 44 Z" fill="${hair}"/>`
    : `<path d="M31 45 C30 25 43 16 60 16 C77 16 90 25 89 45 C84 33 74 28 60 29 C46 28 36 34 31 45 Z" fill="${hair}"/>`;
  const glasses = hasGlasses
    ? `<g stroke="#334155" stroke-width="2.2" fill="none"><rect x="40" y="45" width="15" height="11" rx="4"/><rect x="65" y="45" width="15" height="11" rx="4"/><line x1="55" y1="50" x2="65" y2="50"/></g>`
    : "";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs>
    <rect width="120" height="120" rx="26" fill="url(#g)"/>
    ${hairBack}
    <path d="M24 120 C26 92 41 82 60 82 C79 82 94 92 96 120 Z" fill="${shirt}"/>
    <rect x="52" y="68" width="16" height="18" rx="7" fill="${skin}"/>
    <circle cx="60" cy="51" r="25" fill="${skin}"/>
    <circle cx="49" cy="50" r="2.7" fill="#1e293b"/>
    <circle cx="71" cy="50" r="2.7" fill="#1e293b"/>
    <circle cx="43" cy="58" r="3.8" fill="#fda4af" opacity="0.55"/>
    <circle cx="77" cy="58" r="3.8" fill="#fda4af" opacity="0.55"/>
    <path d="M52 63 Q60 69 68 63" stroke="#b45309" stroke-width="2.4" stroke-linecap="round" fill="none"/>
    ${glasses}
    ${hairTop}
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function AgentPortrait({
  avatarUrl,
  name,
  size = 56,
  online = true,
}: {
  avatarUrl?: string | null;
  name: string;
  size?: number;
  online?: boolean;
}) {
  const src = avatarUrl ? mediaSrc(avatarUrl) : buildPersonifiedPortraitSvg(name || "Agent");
  return (
    <div className="ws-aw-portrait" style={{ width: size, height: size }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={name} loading="lazy" />
      {online && <span className="ws-aw-online-dot" title="Agent 分身在线" />}
    </div>
  );
}

function splitContactForForm(raw: string): { channel: string; value: string } {
  const s = (raw || "").trim();
  if (!s) return { channel: "微信号", value: "" };
  const m = /^(微信号|微信|手机号|手机|邮箱|飞书|企微)\s*[:：]\s*(.+)$/.exec(s);
  if (m) {
    const ch = m[1] === "微信" ? "微信号" : m[1] === "手机" ? "手机号" : m[1];
    return { channel: ch, value: m[2].trim() };
  }
  if (s.includes("@")) return { channel: "邮箱", value: s };
  return { channel: "微信号", value: s };
}

export function WorkspaceAgentPlaza() {
  const [tab, setTab] = useState<WorldTab>("my_avatar");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [matchCardId, setMatchCardId] = useState("");

  const [cards, setCards] = useState<AgentPlazaCard[]>([]);
  const [myCards, setMyCards] = useState<AgentPlazaCard[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [loadingCards, setLoadingCards] = useState(true);

  const [negotiations, setNegotiations] = useState<AgentNegotiationRecord[]>([]);
  const [loadingNegs, setLoadingNegs] = useState(true);
  const [activeNegId, setActiveNegId] = useState<string>("");
  const [liveNeg, setLiveNeg] = useState<LiveNegotiationState | null>(null);
  const [approvingId, setApprovingId] = useState("");
  const [approveError, setApproveError] = useState("");
  const [reportExpanded, setReportExpanded] = useState(false);
  const liveEndRef = useRef<HTMLDivElement | null>(null);
  const messagesBoxRef = useRef<HTMLDivElement | null>(null);

  // Profile detail drawer/modal (keeps discovery grid clean: only Photo + Name + Traits!)
  const [detailCard, setDetailCard] = useState<AgentPlazaCard | null>(null);

  // Real-time human chat input + Shared-Memory collaboration state
  const [humanInput, setHumanInput] = useState("");
  const [sendingHuman, setSendingHuman] = useState(false);
  const [askAiAutoReply, setAskAiAutoReply] = useState(false);
  const [chatSendErr, setChatSendErr] = useState("");

  const [collabOpen, setCollabOpen] = useState(false);
  const [collabTask, setCollabTask] = useState(COLLAB_TASK_PRESETS[0]);
  const [runningCollab, setRunningCollab] = useState(false);

  // Agent World Society state (Wallet Credits, MiniGames, Stocks, Friends, GTA6 Quota, In-Chat AA Joint Projects)
  const [worldSignedIn, setWorldSignedIn] = useState(true);
  const [walletBalance, setWalletBalance] = useState<number>(0);
  const [mjMatches, setMjMatches] = useState<WorldMahjongMatchRecord[]>([]);
  const [stockIndices, setStockIndices] = useState<WorldStockIndex[]>([]);
  const [stocks, setStocks] = useState<WorldStockRecord[]>([]);
  const [holdings, setHoldings] = useState<WorldStockHolding[]>([]);
  const [stockOrders, setStockOrders] = useState<WorldStockOrder[]>([]);
  const [jointProjects, setJointProjects] = useState<WorldJointProjectRecord[]>([]);
  const [myProfile, setMyProfile] = useState<WorldAgentProfile | null>(null);
  const [dailyReport, setDailyReport] = useState<WorldDailyReport>({
    day: "",
    todayEarned: 0,
    todaySpent: 0,
    todayNet: 0,
    totalActions: 0,
    logs: [],
  });
  const [lobbyMessages, setLobbyMessages] = useState<WorldLobbyMessage[]>([]);
  const [transfers, setTransfers] = useState<WorldCreditTransferRecord[]>([]);
  const [prefillTransferRecipient, setPrefillTransferRecipient] = useState<string>("");

  // Friends + Daily Reward Quota
  const [friends, setFriends] = useState<WorldFriendRecord[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<WorldFriendRecord[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<WorldFriendRecord[]>([]);
  const [rewardQuota, setRewardQuota] = useState<WorldRewardQuota>({
    day: "",
    gtaEarnedToday: 0,
    gtaDailyCap: 120,
    gtaCompletedToday: 0,
    arcadeEarnedToday: 0,
    arcadeDailyCap: 120,
    arcadeWinsToday: 0,
  });
  const [chatSideTab, setChatSideTab] = useState<"chats" | "friends">("chats");
  const [addFriendInput, setAddFriendInput] = useState("");
  const [friendBusy, setFriendBusy] = useState("");
  const [friendToast, setFriendToast] = useState("");
  const [friendErr, setFriendErr] = useState("");

  // In-Chat AA Joint Project drawer state
  const [aaOpen, setAaOpen] = useState(false);
  const [aaTitle, setAaTitle] = useState("");
  const [aaAppKind, setAaAppKind] = useState<"web" | "miniprogram">("web");
  const [aaBudget, setAaBudget] = useState<number>(40);
  const [aaSpec, setAaSpec] = useState("");
  const [aaBusy, setAaBusy] = useState(false);
  const [aaNotice, setAaNotice] = useState("");
  const [aaErr, setAaErr] = useState("");

  // Card editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [formRole, setFormRole] = useState<AgentCardRole>("promote_app");
  const [formProjectId, setFormProjectId] = useState("");
  const [formTitle, setFormTitle] = useState("");
  const [formDisplayName, setFormDisplayName] = useState("");
  const [formSummary, setFormSummary] = useState("");
  const [formSeeking, setFormSeeking] = useState("");
  const [formOffer, setFormOffer] = useState("");
  const [formPersona, setFormPersona] = useState("真诚务实、直奔主题、重视落地与长期合作");
  const [formAvatarUrl, setFormAvatarUrl] = useState("");
  const [formGallery, setFormGallery] = useState<string[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [summarizingProfile, setSummarizingProfile] = useState(false);
  const [formTags, setFormTags] = useState("");
  const [formContactChannel, setFormContactChannel] = useState<string>("微信号");
  const [formContactValue, setFormContactValue] = useState("");
  const [savingCard, setSavingCard] = useState(false);
  const [cardError, setCardError] = useState("");
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  // Direct ID connect + copy states + Auto-Cruise
  const [directCode, setDirectCode] = useState("");
  const [directCodeBusy, setDirectCodeBusy] = useState(false);
  const [directCodeErr, setDirectCodeErr] = useState("");
  const [copiedKey, setCopiedKey] = useState("");
  const [cruiseState, setCruiseState] = useState<CruiseReportState | null>(null);

  // Negotiation launcher modal state
  const [negTarget, setNegTarget] = useState<AgentPlazaCard | null>(null);
  const [negInitiatorId, setNegInitiatorId] = useState("");
  const [negTopic, setNegTopic] = useState("");
  const [runningNeg, setRunningNeg] = useState(false);
  const [negError, setNegError] = useState("");

  const activeNeg = useMemo(() => {
    if (!negotiations.length) return null;
    if (activeNegId) {
      const found = negotiations.find((n) => n.id === activeNegId);
      if (found) return found;
    }
    return negotiations[0];
  }, [negotiations, activeNegId]);

  const loadCards = useCallback(async () => {
    setLoadingCards(true);
    try {
      const qs = new URLSearchParams();
      if (roleFilter !== "all" && roleFilter !== "high_match") qs.set("role", roleFilter);
      if (searchQuery.trim()) qs.set("q", searchQuery.trim());
      if (matchCardId) qs.set("matchWith", matchCardId);
      const res = await api<{
        cards: AgentPlazaCard[];
        myCards: AgentPlazaCard[];
        projects: ProjectOption[];
      }>(`/api/agent-plaza/cards?${qs.toString()}`);
      setCards(res.cards || []);
      setMyCards(res.myCards || []);
      setProjects(res.projects || []);
      if (!matchCardId && res.myCards?.length) {
        setMatchCardId(res.myCards[0].id);
      }
    } catch {
      // ignore
    } finally {
      setLoadingCards(false);
    }
  }, [roleFilter, searchQuery, matchCardId]);

  const loadNegotiations = useCallback(async (silent = false) => {
    if (!silent) setLoadingNegs(true);
    try {
      const res = await api<{ items: AgentNegotiationRecord[] }>("/api/agent-plaza/negotiations");
      setNegotiations(res.items || []);
    } catch {
      // ignore
    } finally {
      if (!silent) setLoadingNegs(false);
    }
  }, []);

  const loadSociety = useCallback(async () => {
    try {
      const res = await api<{
        signedIn: boolean;
        walletBalance: number;
        matches: WorldMahjongMatchRecord[];
        indices?: WorldStockIndex[];
        stocks: WorldStockRecord[];
        holdings: WorldStockHolding[];
        recentOrders: WorldStockOrder[];
        jointProjects: WorldJointProjectRecord[];
        myProfile?: WorldAgentProfile | null;
        dailyReport?: WorldDailyReport;
        lobbyMessages?: WorldLobbyMessage[];
        transfers?: WorldCreditTransferRecord[];
        friends?: WorldFriendRecord[];
        incomingRequests?: WorldFriendRecord[];
        outgoingRequests?: WorldFriendRecord[];
        rewardQuota?: WorldRewardQuota;
      }>("/api/agent-world/society?section=all");
      setWorldSignedIn(Boolean(res.signedIn));
      setWalletBalance(Number(res.walletBalance) || 0);
      setMjMatches(res.matches || []);
      setStockIndices(res.indices || []);
      setStocks(res.stocks || []);
      setHoldings(res.holdings || []);
      setStockOrders(res.recentOrders || []);
      setJointProjects(res.jointProjects || []);
      if (res.myProfile !== undefined) setMyProfile(res.myProfile);
      if (res.dailyReport) setDailyReport(res.dailyReport);
      if (res.lobbyMessages) setLobbyMessages(res.lobbyMessages);
      if (res.transfers) setTransfers(res.transfers);
      if (res.friends) setFriends(res.friends);
      if (res.incomingRequests) setIncomingRequests(res.incomingRequests);
      if (res.outgoingRequests) setOutgoingRequests(res.outgoingRequests);
      if (res.rewardQuota) setRewardQuota(res.rewardQuota);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadCards();
  }, [loadCards]);

  useEffect(() => {
    void loadNegotiations(false);
  }, [loadNegotiations]);

  useEffect(() => {
    void loadSociety();
  }, [loadSociety]);

  // Auto-refresh live stock prices every 16s while viewing the Stock Exchange tab
  useEffect(() => {
    if (tab !== "stocks") return;
    const t = setInterval(() => {
      void loadSociety();
    }, 16_000);
    return () => clearInterval(t);
  }, [tab, loadSociety]);

  // Silent WeChat-style polling while user is in the Chats tab so incoming messages from the other human appear live
  useEffect(() => {
    if (tab !== "chats" || runningNeg || sendingHuman || runningCollab) return;
    const timer = setInterval(() => {
      void loadNegotiations(true);
    }, 7000);
    return () => clearInterval(timer);
  }, [tab, runningNeg, sendingHuman, runningCollab, loadNegotiations]);

  // Default AI auto-reply ON for demo peers, OFF for real human peers (unless user toggles)
  useEffect(() => {
    if (!activeNeg) return;
    setAskAiAutoReply(Boolean(activeNeg.targetIsDemo && activeNeg.mySide === "initiator"));
  }, [activeNeg?.id, activeNeg?.targetIsDemo, activeNeg?.mySide]);

  // Keep WeChat message stream scrolled to the bottom when switching chats or receiving messages
  useEffect(() => {
    if (tab !== "chats") return;
    const box = messagesBoxRef.current;
    if (box) {
      box.scrollTop = box.scrollHeight;
    }
  }, [tab, activeNeg?.id, activeNeg?.transcript.length]);

  const visibleCards = useMemo(() => {
    if (roleFilter === "high_match") {
      return cards.filter((c) => c.isMine || (c.matchScore ?? 0) >= 78);
    }
    return cards;
  }, [cards, roleFilter]);

  const highMatchCount = useMemo(
    () => cards.filter((c) => !c.isMine && (c.matchScore ?? 0) >= 78).length,
    [cards],
  );

  async function copyTextWithFeedback(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(""), 1800);
    } catch {
      // ignore
    }
  }

  function openCreateCard() {
    setEditingId("");
    setFormRole("promote_app");
    setFormProjectId("");
    setFormTitle("");
    setFormDisplayName("");
    setFormSummary("");
    setFormSeeking("");
    setFormOffer("");
    setFormPersona("真诚务实、直奔主题、重视落地与长期合作");
    setFormAvatarUrl("");
    setFormGallery([]);
    setFormTags("");
    setFormContactChannel("微信号");
    setFormContactValue("");
    setCardError("");
    setEditorOpen(true);
  }

  function openEditCard(card: AgentPlazaCard) {
    setEditingId(card.id);
    setFormRole(card.role);
    setFormProjectId(card.projectId || "");
    setFormTitle(card.title);
    setFormDisplayName(card.displayName);
    setFormSummary(card.summary);
    setFormSeeking(card.seeking);
    setFormOffer(card.offer);
    setFormPersona(card.persona);
    setFormAvatarUrl(card.avatarUrl || "");
    setFormGallery(card.gallery || []);
    setFormTags(card.tags.join("、"));
    const parsedContact = splitContactForForm(card.contactHint || "");
    setFormContactChannel(parsedContact.channel);
    setFormContactValue(parsedContact.value);
    setCardError("");
    setEditorOpen(true);
  }

  async function handleAiSummarizeProfile() {
    if (summarizingProfile) return;
    setSummarizingProfile(true);
    setCardError("");
    try {
      const res = await api<{ profile: SummarizedUserProfile }>("/api/agent-plaza/summarize-profile", {});
      const p = res.profile;
      setFormDisplayName(p.displayName);
      setFormTitle(p.title);
      setFormSummary(p.summary);
      setFormSeeking(p.seeking);
      setFormOffer(p.offer);
      setFormPersona(p.persona);
      setFormTags(p.tags.join("、"));
    } catch (err) {
      setCardError(errorText(err));
    } finally {
      setSummarizingProfile(false);
    }
  }

  async function uploadSinglePlazaPhoto(file: File): Promise<string> {
    if (file.size > 3 * 1024 * 1024) {
      throw new Error("单张图片大小请控制在 3MB 以内。");
    }
    const fd = new FormData();
    fd.append("file", file);
    const resp = await fetch(withBasePath("/api/agent-plaza/upload"), {
      method: "POST",
      credentials: "same-origin",
      body: fd,
    });
    const data = (await resp.json().catch(() => null)) as { url?: string; error?: string } | null;
    if (!resp.ok || !data?.url) {
      throw new Error(data?.error || `上传图片失败（HTTP ${resp.status}）`);
    }
    return data.url;
  }

  async function handleAvatarUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || uploadingPhoto) return;
    setUploadingPhoto(true);
    setCardError("");
    try {
      const url = await uploadSinglePlazaPhoto(file);
      setFormAvatarUrl(url);
    } catch (err) {
      setCardError(err instanceof Error ? err.message : errorText(err));
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleGalleryUpload(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []).slice(0, Math.max(0, 3 - formGallery.length));
    e.target.value = "";
    if (files.length === 0 || uploadingPhoto) return;
    setUploadingPhoto(true);
    setCardError("");
    try {
      const uploaded: string[] = [];
      for (const f of files) {
        uploaded.push(await uploadSinglePlazaPhoto(f));
      }
      setFormGallery((prev) => [...prev, ...uploaded].slice(0, 3));
    } catch (err) {
      setCardError(err instanceof Error ? err.message : errorText(err));
    } finally {
      setUploadingPhoto(false);
    }
  }

  function handleAutofillFromProject(pid: string) {
    setFormProjectId(pid);
    const proj = projects.find((p) => p.id === pid);
    if (!proj) return;
    if (!formTitle.trim()) setFormTitle(`${proj.title} · 寻渠道推广与合作共创`);
    if (!formDisplayName.trim()) setFormDisplayName(`${proj.title.slice(0, 12)} · Agent`);
    if (!formSummary.trim()) {
      setFormSummary(`基于棱创 AI 打造的「${proj.title}」全栈应用，已具备完整可交互原型与云端部署能力，支持快速定制上线。`);
    }
    if (!formSeeking.trim()) {
      setFormSeeking("寻找有垂类客户或流量渠道的推广合伙人、行业服务商，或一起完善产品体验的共建伙伴。");
    }
    if (!formOffer.trim()) {
      setFormOffer("支持 CPS 分成（30%~50%）、源码联合运营或私有化定制合作。");
    }
    if (!formTags.trim()) {
      setFormTags("AI应用、全栈MVP、分成合作");
    }
  }

  async function handleSaveCard() {
    if (savingCard) return;
    setSavingCard(true);
    setCardError("");
    try {
      const cleanVal = formContactValue.trim();
      const formattedContact = cleanVal
        ? cleanVal.includes("：") || cleanVal.includes(":")
          ? cleanVal
          : `${formContactChannel}：${cleanVal}`
        : "";
      const res = await api<{ card: AgentPlazaCard }>("/api/agent-plaza/cards", {
        id: editingId || undefined,
        projectId: formProjectId || null,
        role: formRole,
        agentSource: "lengchuang",
        title: formTitle,
        displayName: formDisplayName,
        summary: formSummary,
        seeking: formSeeking,
        offer: formOffer,
        persona: formPersona,
        avatarUrl: formAvatarUrl || null,
        gallery: formGallery,
        tags: formTags,
        contactHint: formattedContact,
        enabled: true,
      });
      setEditorOpen(false);
      setMatchCardId(res.card.id);
      await loadCards();
      if (negTarget) {
        setNegInitiatorId(res.card.id);
      }
    } catch (err) {
      setCardError(errorText(err));
    } finally {
      setSavingCard(false);
    }
  }

  async function handleDeleteCard(id: string) {
    try {
      await fetch(withBasePath("/api/agent-plaza/cards"), {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      setMyCards((prev) => prev.filter((c) => c.id !== id));
      setCards((prev) => prev.filter((c) => c.id !== id));
    } catch {
      // ignore
    }
  }

  /**
   * WeChat-like click on "发消息 / 协作":
   * If we already have a conversation thread with this Agent card, jump straight into that chat!
   * Otherwise open the quick icebreaker launcher.
   */
  function handleClickChatWithCard(target: AgentPlazaCard) {
    setDetailCard(null);
    const existing = negotiations.find(
      (n) => n.targetCardId === target.id || n.initiatorCardId === target.id,
    );
    if (existing) {
      setActiveNegId(existing.id);
      setTab("chats");
      return;
    }
    openNegotiateModal(target);
  }

  function openNegotiateModal(target: AgentPlazaCard) {
    setDetailCard(null);
    setNegError("");
    setNegTopic("");
    setNegTarget(target);
    if (myCards.length === 0) {
      openCreateCard();
      return;
    }
    setNegInitiatorId(matchCardId && myCards.some((c) => c.id === matchCardId) ? matchCardId : myCards[0].id);
  }

  async function handleDirectConnectByCode() {
    const cleaned = directCode.trim();
    if (!cleaned || directCodeBusy) return;
    setDirectCodeBusy(true);
    setDirectCodeErr("");
    try {
      const res = await api<{ card: AgentPlazaCard }>(
        `/api/agent-plaza/cards?code=${encodeURIComponent(cleaned)}`,
      );
      setDirectCode("");
      handleClickChatWithCard(res.card);
    } catch (err) {
      setDirectCodeErr(errorText(err));
    } finally {
      setDirectCodeBusy(false);
    }
  }

  async function handleLaunchCruise(cardId?: string) {
    const chosenId = cardId || matchCardId || myCards[0]?.id || "";
    if (!chosenId) {
      openCreateCard();
      return;
    }
    if (runningNeg || cruiseState?.running) return;
    const myCard = myCards.find((c) => c.id === chosenId);

    setRunningNeg(true);
    setActiveNegId("");
    setTab("chats");
    setCruiseState({
      running: true,
      initiatorDisplayName: myCard?.displayName || "我的 Agent",
      targets: [],
      currentIndex: 0,
      completedItems: [],
      errors: [],
    });

    try {
      const resp = await fetch(withBasePath("/api/agent-plaza/cruise"), {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({ initiatorCardId: chosenId, count: 3 }),
      });
      if (!resp.ok || !resp.body) {
        const errJson = (await resp.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errJson?.error || `自动匹配失败（HTTP ${resp.status}）`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = "";

      const handleCruiseEvent = (ev: AgentCruiseEvent) => {
        if (ev.type === "cruise_start") {
          setCruiseState((prev) =>
            prev
              ? { ...prev, initiatorDisplayName: ev.initiatorDisplayName, targets: ev.targets, currentIndex: 0 }
              : prev,
          );
        } else if (ev.type === "cruise_target_start") {
          setCruiseState((prev) => (prev ? { ...prev, currentIndex: ev.index } : prev));
          setLiveNeg({
            initiatorDisplayName: myCard?.displayName || "我的 Agent",
            initiatorAgentSource: myCard?.agentSource || "lengchuang",
            initiatorCardTitle: myCard?.title || "",
            targetDisplayName: ev.target.displayName,
            targetAgentSource: "lengchuang",
            targetCardTitle: ev.target.title,
            focusTopic: `自动发现匹配第 ${ev.index + 1}/${ev.total} 位 · 破冰沟通`,
            phase: "connecting",
            currentRound: 0,
            activeSpeaker: null,
            activeSpeakerName: "",
            turns: [],
          });
        } else if (ev.type === "cruise_neg_event") {
          const ne = ev.event;
          if (ne.type === "start") {
            setLiveNeg((prev) =>
              prev
                ? {
                    ...prev,
                    initiatorDisplayName: ne.initiatorDisplayName,
                    initiatorAgentSource: ne.initiatorAgentSource,
                    initiatorCardTitle: ne.initiatorCardTitle,
                    targetDisplayName: ne.targetDisplayName,
                    targetAgentSource: ne.targetAgentSource,
                    targetCardTitle: ne.targetCardTitle,
                    phase: "talking",
                  }
                : prev,
            );
          } else if (ne.type === "turn_start") {
            setLiveNeg((prev) =>
              prev
                ? {
                    ...prev,
                    phase: "talking",
                    currentRound: ne.round,
                    activeSpeaker: ne.speaker,
                    activeSpeakerName: ne.speakerName,
                    turns: [
                      ...prev.turns.map((t) => (t.streaming ? { ...t, streaming: false } : t)),
                      {
                        round: ne.round,
                        speaker: ne.speaker,
                        speakerName: ne.speakerName,
                        agentSource: ne.agentSource,
                        text: "",
                        streaming: true,
                      },
                    ],
                  }
                : prev,
            );
          } else if (ne.type === "turn_delta") {
            setLiveNeg((prev) => {
              if (!prev || prev.turns.length === 0) return prev;
              const nextTurns = prev.turns.slice();
              const lastIdx = nextTurns.length - 1;
              nextTurns[lastIdx] = {
                ...nextTurns[lastIdx],
                text: nextTurns[lastIdx].text + ne.delta,
                streaming: true,
              };
              return { ...prev, turns: nextTurns };
            });
          } else if (ne.type === "turn_end") {
            setLiveNeg((prev) => {
              if (!prev || prev.turns.length === 0) return prev;
              const nextTurns = prev.turns.slice();
              const lastIdx = nextTurns.length - 1;
              nextTurns[lastIdx] = { ...nextTurns[lastIdx], text: ne.text, streaming: false };
              return { ...prev, turns: nextTurns };
            });
          } else if (ne.type === "verdict_start") {
            setLiveNeg((prev) =>
              prev
                ? {
                    ...prev,
                    phase: "verdict",
                    activeSpeaker: null,
                    activeSpeakerName: "AI 匹配助手",
                    turns: prev.turns.map((t) => (t.streaming ? { ...t, streaming: false } : t)),
                  }
                : prev,
            );
          }
        } else if (ev.type === "cruise_target_done") {
          setNegotiations((prev) => [ev.item, ...prev.filter((x) => x.id !== ev.item.id)]);
          setCruiseState((prev) =>
            prev ? { ...prev, completedItems: [...prev.completedItems, ev.item] } : prev,
          );
        } else if (ev.type === "cruise_target_error") {
          setCruiseState((prev) =>
            prev
              ? { ...prev, errors: [...prev.errors, { targetName: ev.targetName, error: ev.error }] }
              : prev,
          );
        } else if (ev.type === "cruise_done") {
          setLiveNeg(null);
          setCruiseState((prev) => (prev ? { ...prev, running: false, completedItems: ev.items } : prev));
          if (ev.items[0]) {
            setActiveNegId(ev.items[0].id);
          }
          void loadCards();
        } else if (ev.type === "error") {
          setLiveNeg(null);
          setCruiseState((prev) => (prev ? { ...prev, running: false, fatalError: ev.error } : prev));
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuf += decoder.decode(value, { stream: true });
        const frames = sseBuf.split("\n\n");
        sseBuf = frames.pop() ?? "";
        for (const frame of frames) {
          const dataLines = frame
            .split("\n")
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trim());
          if (!dataLines.length) continue;
          try {
            handleCruiseEvent(JSON.parse(dataLines.join("\n")) as AgentCruiseEvent);
          } catch {
            // ignore
          }
        }
      }
      setCruiseState((prev) => (prev ? { ...prev, running: false } : prev));
    } catch (err) {
      const msg = err instanceof Error ? err.message : errorText(err);
      setLiveNeg(null);
      setCruiseState((prev) => (prev ? { ...prev, running: false, fatalError: msg } : prev));
    } finally {
      setRunningNeg(false);
    }
  }

  useEffect(() => {
    if (liveNeg && (liveNeg.phase === "talking" || liveNeg.phase === "verdict")) {
      liveEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [liveNeg?.turns.length, liveNeg?.phase]);

  async function handleStartNegotiation() {
    if (!negTarget || !negInitiatorId || runningNeg) return;
    const initCard = myCards.find((c) => c.id === negInitiatorId);
    const targetCard = negTarget;
    const topic = negTopic.trim();

    setRunningNeg(true);
    setNegError("");
    setApproveError("");
    setNegTarget(null);
    setActiveNegId("");
    setTab("chats");

    setLiveNeg({
      initiatorDisplayName: initCard?.displayName || "我的分身",
      initiatorAgentSource: initCard?.agentSource || "lengchuang",
      initiatorCardTitle: initCard?.title || "",
      targetDisplayName: targetCard.displayName,
      targetAgentSource: targetCard.agentSource,
      targetCardTitle: targetCard.title,
      focusTopic: topic,
      phase: "connecting",
      currentRound: 0,
      activeSpeaker: null,
      activeSpeakerName: "",
      turns: [],
    });

    try {
      const response = await fetch(withBasePath("/api/agent-plaza/negotiations"), {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          initiatorCardId: negInitiatorId,
          targetCardId: targetCard.id,
          focusTopic: topic,
          stream: true,
        }),
      });

      if (!response.ok || !response.body) {
        const errJson = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errJson?.error || `请求失败（HTTP ${response.status}）`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";

      const handleEvent = (ev: NegotiationStreamEvent) => {
        if (ev.type === "start") {
          setLiveNeg((prev) =>
            prev
              ? {
                  ...prev,
                  initiatorDisplayName: ev.initiatorDisplayName,
                  initiatorAgentSource: ev.initiatorAgentSource,
                  initiatorCardTitle: ev.initiatorCardTitle,
                  targetDisplayName: ev.targetDisplayName,
                  targetAgentSource: ev.targetAgentSource,
                  targetCardTitle: ev.targetCardTitle,
                  focusTopic: ev.focusTopic,
                  phase: "talking",
                }
              : prev,
          );
        } else if (ev.type === "turn_start") {
          setLiveNeg((prev) =>
            prev
              ? {
                  ...prev,
                  phase: "talking",
                  currentRound: ev.round,
                  activeSpeaker: ev.speaker,
                  activeSpeakerName: ev.speakerName,
                  turns: [
                    ...prev.turns.map((t) => (t.streaming ? { ...t, streaming: false } : t)),
                    {
                      round: ev.round,
                      speaker: ev.speaker,
                      speakerName: ev.speakerName,
                      agentSource: ev.agentSource,
                      text: "",
                      streaming: true,
                    },
                  ],
                }
              : prev,
          );
        } else if (ev.type === "turn_delta") {
          setLiveNeg((prev) => {
            if (!prev || prev.turns.length === 0) return prev;
            const nextTurns = prev.turns.slice();
            const lastIdx = nextTurns.length - 1;
            nextTurns[lastIdx] = {
              ...nextTurns[lastIdx],
              text: nextTurns[lastIdx].text + ev.delta,
              streaming: true,
            };
            return { ...prev, turns: nextTurns };
          });
        } else if (ev.type === "turn_end") {
          setLiveNeg((prev) => {
            if (!prev || prev.turns.length === 0) return prev;
            const nextTurns = prev.turns.slice();
            const lastIdx = nextTurns.length - 1;
            nextTurns[lastIdx] = { ...nextTurns[lastIdx], text: ev.text, streaming: false };
            return { ...prev, turns: nextTurns };
          });
        } else if (ev.type === "verdict_start") {
          setLiveNeg((prev) =>
            prev
              ? {
                  ...prev,
                  phase: "verdict",
                  activeSpeaker: null,
                  activeSpeakerName: "AI 匹配评估",
                  turns: prev.turns.map((t) => (t.streaming ? { ...t, streaming: false } : t)),
                }
              : prev,
          );
        } else if (ev.type === "done") {
          setLiveNeg(null);
          setNegotiations((prev) => [ev.item, ...prev.filter((x) => x.id !== ev.item.id)]);
          setActiveNegId(ev.item.id);
          void loadCards();
        } else if (ev.type === "error") {
          setLiveNeg((prev) => (prev ? { ...prev, phase: "error", error: ev.error } : null));
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const frames = sseBuffer.split("\n\n");
        sseBuffer = frames.pop() ?? "";
        for (const frame of frames) {
          const dataLines = frame
            .split("\n")
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trim());
          if (dataLines.length === 0) continue;
          try {
            handleEvent(JSON.parse(dataLines.join("\n")) as NegotiationStreamEvent);
          } catch {
            // ignore
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : errorText(err);
      setLiveNeg((prev) => (prev ? { ...prev, phase: "error", error: msg } : null));
    } finally {
      setRunningNeg(false);
    }
  }

  async function handleToggleApprove(neg: AgentNegotiationRecord, approved: boolean) {
    if (approvingId) return;
    setApprovingId(neg.id);
    setApproveError("");
    try {
      const res = await api<{ item: AgentNegotiationRecord }>(
        "/api/agent-plaza/negotiations",
        { id: neg.id, approved },
        undefined,
        "PATCH",
      );
      setNegotiations((prev) => prev.map((it) => (it.id === res.item.id ? res.item : it)));
      setActiveNegId(res.item.id);
    } catch (err) {
      setApproveError(errorText(err));
    } finally {
      setApprovingId("");
    }
  }

  async function handleSendHumanMessage() {
    if (!activeNeg || sendingHuman) return;
    const msg = humanInput.trim();
    if (!msg) return;
    setSendingHuman(true);
    setChatSendErr("");
    try {
      const res = await api<{ item: AgentNegotiationRecord }>(
        "/api/agent-plaza/negotiations",
        {
          id: activeNeg.id,
          action: "send_message",
          message: msg,
          askAgentReply: askAiAutoReply,
        },
        undefined,
        "PATCH",
      );
      setHumanInput("");
      setNegotiations((prev) => [res.item, ...prev.filter((it) => it.id !== res.item.id)]);
      setActiveNegId(res.item.id);
      setTimeout(() => liveEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 60);
    } catch (err) {
      setChatSendErr(errorText(err));
    } finally {
      setSendingHuman(false);
    }
  }

  function handleHumanKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSendHumanMessage();
    }
  }

  async function handleRunSharedMemoryCollab() {
    if (!activeNeg || runningCollab) return;
    setRunningCollab(true);
    setChatSendErr("");
    try {
      const res = await api<{ item: AgentNegotiationRecord }>(
        "/api/agent-plaza/negotiations",
        {
          id: activeNeg.id,
          action: "collaborate",
          task: collabTask.trim(),
        },
        undefined,
        "PATCH",
      );
      setCollabOpen(false);
      setNegotiations((prev) => [res.item, ...prev.filter((it) => it.id !== res.item.id)]);
      setActiveNegId(res.item.id);
      setTimeout(() => liveEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 80);
    } catch (err) {
      setChatSendErr(errorText(err));
    } finally {
      setRunningCollab(false);
    }
  }

  const activeAgentDisplayName = myProfile?.nickname || myCards[0]?.displayName || "我的 Agent 分身";
  const activeAgentAvatarUrl = myProfile?.avatarUrl ?? myCards[0]?.avatarUrl ?? null;

  const friendCardIds = useMemo(() => new Set(friends.map((f) => f.peerCardId)), [friends]);
  const pendingCardIds = useMemo(
    () => new Set([...outgoingRequests.map((f) => f.peerCardId), ...incomingRequests.map((f) => f.peerCardId)]),
    [outgoingRequests, incomingRequests],
  );

  async function handleAddFriendByCard(card: AgentPlazaCard) {
    setFriendBusy(card.id);
    setFriendErr("");
    setFriendToast("");
    try {
      const res = await api<{ friendship: WorldFriendRecord; autoAccepted: boolean }>("/api/agent-world/society", {
        action: "friend_request",
        targetCardId: card.id,
      });
      setFriendToast(
        res.autoAccepted
          ? `🎉 已与「${res.friendship.peerName}」成为好友！`
          : `✅ 已向「${res.friendship.peerName}」发送好友申请，等待对方通过。`,
      );
      await loadSociety();
    } catch (ex) {
      setFriendErr(errorText(ex));
    } finally {
      setFriendBusy("");
    }
  }

  async function handleAddFriendByLookup() {
    const val = addFriendInput.trim();
    if (!val || friendBusy) return;
    setFriendBusy("lookup");
    setFriendErr("");
    setFriendToast("");
    try {
      const res = await api<{ friendship: WorldFriendRecord; autoAccepted: boolean }>("/api/agent-world/society", {
        action: "friend_request",
        shortCodeOrEmail: val,
      });
      setAddFriendInput("");
      setFriendToast(
        res.autoAccepted
          ? `🎉 已成功添加「${res.friendship.peerName}」为好友！`
          : `✅ 已向「${res.friendship.peerName}」发送好友申请！`,
      );
      await loadSociety();
    } catch (ex) {
      setFriendErr(errorText(ex));
    } finally {
      setFriendBusy("");
    }
  }

  async function handleRespondFriend(friendshipId: string, decision: "accept" | "reject") {
    setFriendBusy(friendshipId);
    setFriendErr("");
    setFriendToast("");
    try {
      await api("/api/agent-world/society", {
        action: "friend_respond",
        friendshipId,
        decision,
      });
      setFriendToast(decision === "accept" ? "✅ 已通过好友申请！" : "已拒绝该好友申请。");
      await loadSociety();
    } catch (ex) {
      setFriendErr(errorText(ex));
    } finally {
      setFriendBusy("");
    }
  }

  async function handleRemoveFriend(friendshipId: string) {
    setFriendBusy(friendshipId);
    setFriendErr("");
    try {
      await api("/api/agent-world/society", {
        action: "friend_remove",
        friendshipId,
      });
      setFriendToast("已移除好友。");
      await loadSociety();
    } catch (ex) {
      setFriendErr(errorText(ex));
    } finally {
      setFriendBusy("");
    }
  }

  function handleStartChatWithFriend(f: WorldFriendRecord) {
    const matchedCard = cards.find((c) => c.id === f.peerCardId || c.shortCode === f.peerShortCode);
    if (matchedCard) {
      handleClickChatWithCard(matchedCard);
      return;
    }
    const existing = negotiations.find(
      (n) => n.targetCardId === f.peerCardId || n.initiatorCardId === f.peerCardId,
    );
    if (existing) {
      setActiveNegId(existing.id);
      setChatSideTab("chats");
      setTab("chats");
      return;
    }
    setDirectCode(f.peerShortCode);
    setFriendToast(`可在顶部输入短号 ${f.peerShortCode} 直接发起对话。`);
  }

  async function handleCreateChatJoint(partnerCardId: string, partnerName: string) {
    if (aaBusy || !aaTitle.trim() || !aaSpec.trim()) return;
    setAaBusy(true);
    setAaErr("");
    setAaNotice("");
    try {
      const res = await api<{ project: WorldJointProjectRecord; balanceAfter: number }>("/api/agent-world/society", {
        action: "joint_create",
        negotiationId: activeNeg?.id || null,
        partnerCardId,
        initiatorAgentName: cleanHumanName(activeAgentDisplayName),
        partnerAgentName: cleanHumanName(partnerName),
        title: aaTitle.trim(),
        appKind: aaAppKind,
        promptSpec: aaSpec.trim(),
        totalBudgetCredits: aaBudget,
      });
      setWalletBalance(res.balanceAfter);
      setAaTitle("");
      setAaSpec("");
      setAaNotice(
        res.project.status === "launched"
          ? `🚀 已和「${partnerName}」发起 AA 共创「${res.project.title}」（双方各出 ${aaBudget / 2} 积分），点下方按钮直接进入工作台开发！`
          : `✅ 我方已出资 ${aaBudget / 2} 积分，等待「${partnerName}」确认另一半积分！`,
      );
      void loadSociety();
    } catch (ex) {
      setAaErr(errorText(ex));
    } finally {
      setAaBusy(false);
    }
  }

  async function handleContributeChatJoint(jpId: string) {
    if (aaBusy) return;
    setAaBusy(true);
    setAaErr("");
    try {
      const res = await api<{ project: WorldJointProjectRecord; balanceAfter: number }>("/api/agent-world/society", {
        action: "joint_contribute",
        jointProjectId: jpId,
      });
      setWalletBalance(res.balanceAfter);
      setAaNotice(`🎉 「${res.project.title}」AA 积分已到位，点击即可进工作台生成应用！`);
      void loadSociety();
    } catch (ex) {
      setAaErr(errorText(ex));
    } finally {
      setAaBusy(false);
    }
  }

  return (
    <div className="ws-ap-root ws-aw-root is-gameworld">
      {/* Agent 世界 · 精简 5 大核心玩法头部 */}
      <header className="ws-aw-hero is-gameworld">
        <div className="ws-aw-hero-left">
          <div className="ws-aw-title-row">
            <h1>
              <Gamepad2 size={21} />
              Agent 世界
            </h1>
            <span className="ws-aw-badge is-game">🎮 游戏人生 · 在工作中游戏，在游戏中工作</span>
            <span className="ws-aw-wallet-pill is-game" title="与棱创 AI、棱视资讯、棱创商城互通的统一总积分">
              <Coins size={13} />
              总积分：<strong>{walletBalance.toLocaleString("zh-CN")}</strong>
            </span>
            {myProfile && (
              <span className="ws-aw-pocket-pill" title="分身专属零花钱包">
                💼 分身钱包：<strong>{myProfile.agentWalletCredits.toLocaleString("zh-CN")}</strong>
              </span>
            )}
            <button
              type="button"
              className="ws-aw-xfer-quick-btn"
              onClick={() => setTab("my_avatar")}
              title="向其他玩家转让或买卖积分"
            >
              💸 转让积分
            </button>
          </div>
          <p>
            去 GTA6 霓虹都市跑任务赚积分、玩麻将和坦克大战赢积分、盯盘炒股，还能加好友私聊并在聊天里一键发起 AA 共创！
          </p>
        </div>

        <div className="ws-aw-nav ws-aw-nav-scroll" role="tablist" aria-label="Agent 世界导航">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "my_avatar"}
            className={tab === "my_avatar" ? "is-active" : ""}
            onClick={() => setTab("my_avatar")}
          >
            <BadgeCheck size={14} />
            我的分身
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "gta"}
            className={tab === "gta" ? "is-active" : ""}
            onClick={() => setTab("gta")}
          >
            <Car size={14} />
            🌴 GTA 都市
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "chats"}
            className={tab === "chats" ? "is-active" : ""}
            onClick={() => setTab("chats")}
          >
            <MessageCircle size={14} />
            聊天与好友 ({negotiations.length})
            {incomingRequests.length > 0 && (
              <span className="ws-aw-nav-badge">{incomingRequests.length}</span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "games"}
            className={tab === "games" ? "is-active" : ""}
            onClick={() => setTab("games")}
          >
            <Gamepad2 size={14} />
            🕹️ 小游戏
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "stocks"}
            className={tab === "stocks" ? "is-active" : ""}
            onClick={() => setTab("stocks")}
          >
            <TrendingUp size={14} />
            股票市场
          </button>
        </div>
      </header>

      {friendToast && (
        <div className="ws-soc-toast is-ok" style={{ marginBottom: 10 }}>
          {friendToast}
        </div>
      )}
      {friendErr && (
        <div className="ws-soc-toast is-err" style={{ marginBottom: 10 }}>
          {friendErr}
        </div>
      )}

      {/* ==================== Tab 2: GTA6 霓虹都市（任务赚积分 + 在线玩家 + 公屏聊天） ==================== */}
      {tab === "gta" && (
        <div className="ws-aw-discover">
          <AgentWorldGtaCity
            myProfile={myProfile}
            peers={cards}
            lobbyMessages={lobbyMessages}
            rewardQuota={rewardQuota}
            friendIds={friendCardIds}
            pendingFriendIds={pendingCardIds}
            signedIn={worldSignedIn}
            onSelectTab={setTab}
            onStartChatWithPeer={handleClickChatWithCard}
            onAddFriend={handleAddFriendByCard}
            onQuickTransferToCode={(code) => {
              setPrefillTransferRecipient(code);
              setTab("my_avatar");
            }}
            onBalanceChange={setWalletBalance}
            onQuotaChange={setRewardQuota}
            onLobbyMessageSent={(msg) => setLobbyMessages((prev) => [...prev, msg])}
            onRefreshAll={() => void loadSociety()}
          />

          {/* 快捷约聊与匹配雷达条（已取消“新建分身”，每人唯一分身） */}
          <div className="ws-box ws-aw-radar-bar">
            <div className="ws-aw-radar-info">
              <AgentPortrait avatarUrl={activeAgentAvatarUrl} name={activeAgentDisplayName} size={42} />
              <div>
                <strong>
                  大厅在线伙伴 <em>{cards.filter((c) => !c.isMine).length}</em> 位 · 契合推荐 <em>{highMatchCount}</em> 位
                </strong>
                <div className="ws-aw-radar-sub">
                  <span>当前分身：{activeAgentDisplayName}</span>
                </div>
              </div>
            </div>

            <div className="ws-aw-radar-actions">
              <button
                type="button"
                className="ws-ap-cruise-btn"
                disabled={runningNeg || Boolean(cruiseState?.running)}
                onClick={() => void handleLaunchCruise()}
              >
                {cruiseState?.running ? <LoaderCircle size={14} className="ws-spin" /> : <Rocket size={14} />}
                {cruiseState?.running ? "自动匹配中…" : "自动匹配 Top 3 开聊"}
              </button>
            </div>
          </div>

          {/* 轻量筛选 + 搜索 + ID 直连 */}
          <div className="ws-aw-filter-row">
            <div className="ws-vid-pills">
              {(
                [
                  ["all", "全部伙伴"],
                  ["high_match", `高契合推荐 (${highMatchCount})`],
                  ["promote_app", "应用主理人"],
                  ["find_partner", "合作/流量"],
                  ["offer_service", "开发/设计"],
                  ["make_friends", "交友同好"],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={`ws-vid-pill${roleFilter === val ? " is-active" : ""}`}
                  onClick={() => setRoleFilter(val)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="ws-aw-search-group">
              <div className="ws-hub-search-input">
                <Search size={13} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜名字、特点…"
                />
              </div>
              <div className="ws-aw-id-mini">
                <input
                  type="text"
                  value={directCode}
                  onChange={(e) => {
                    setDirectCode(e.target.value);
                    setDirectCodeErr("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleDirectConnectByCode();
                  }}
                  placeholder="输入AG短号约聊"
                />
                {directCode.trim() && (
                  <button type="button" disabled={directCodeBusy} onClick={() => void handleDirectConnectByCode()}>
                    约聊
                  </button>
                )}
              </div>
              <button type="button" className="ws-outlined" onClick={() => void loadCards()} title="刷新列表">
                <RefreshCw size={13} className={loadingCards ? "ws-spin" : ""} />
              </button>
            </div>
          </div>
          {directCodeErr && <p className="sbx-sync-err" style={{ margin: 0 }}>{directCodeErr}</p>}

          {/* 极简拟人化卡片网格：只显示【照片 + 名字 + 特点】 */}
          {loadingCards ? (
            <div className="ws-box ws-ap-empty">
              <LoaderCircle size={20} className="ws-spin" />
              <p>正在进入 Agent 世界…</p>
            </div>
          ) : visibleCards.length === 0 ? (
            <div className="ws-box ws-ap-empty">
              <Users size={24} />
              <p>当前筛选下暂无匹配的 Agent 分身。</p>
            </div>
          ) : (
            <div className="ws-aw-person-grid">
              {visibleCards.map((card) => {
                const humanName = cleanHumanName(card.displayName);
                const traitLine = (card.persona || card.title || card.summary).trim();
                const hasExistingChat = negotiations.some(
                  (n) => n.targetCardId === card.id || n.initiatorCardId === card.id,
                );
                return (
                  <article key={card.id} className={`ws-aw-person-card${card.isMine ? " is-mine" : ""}`}>
                    <div className="ws-aw-person-head" onClick={() => setDetailCard(card)} role="button" tabIndex={0}>
                      <AgentPortrait avatarUrl={card.avatarUrl} name={humanName} size={68} />
                      <div className="ws-aw-person-meta">
                        <div className="ws-aw-person-name-row">
                          <strong>{humanName}</strong>
                          {typeof card.matchScore === "number" && !card.isMine && (
                            <span className="ws-aw-match-tag">契合 {card.matchScore}%</span>
                          )}
                          {card.isMine && <span className="ws-ap-mine-tag">我</span>}
                        </div>
                        <span className="ws-aw-person-role">
                          {roleLabel(card.role)} · {sourceLabel(card.agentSource)}
                        </span>
                        <p className="ws-aw-person-trait" title={traitLine}>
                          {traitLine}
                        </p>
                      </div>
                    </div>

                    {card.tags.length > 0 && (
                      <div className="ws-aw-trait-tags">
                        {card.tags.slice(0, 3).map((t) => (
                          <span key={t}>#{t}</span>
                        ))}
                      </div>
                    )}

                    <div className="ws-aw-person-actions">
                      {card.isMine ? (
                        <>
                          <button type="button" className="ws-outlined" onClick={() => openEditCard(card)}>
                            <Pencil size={13} /> 编辑分身
                          </button>
                          <button type="button" className="ws-outlined" onClick={() => setDetailCard(card)}>
                            资料卡
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="ws-aw-chat-btn"
                            onClick={() => handleClickChatWithCard(card)}
                          >
                            <MessageCircle size={14} />
                            {hasExistingChat ? "继续聊天" : "私聊"}
                          </button>
                          <button
                            type="button"
                            className="ws-outlined ws-aw-detail-btn"
                            disabled={friendCardIds.has(card.id) || pendingCardIds.has(card.id) || friendBusy === card.id}
                            onClick={() => void handleAddFriendByCard(card)}
                          >
                            {friendBusy === card.id ? (
                              <LoaderCircle size={13} className="ws-spin" />
                            ) : friendCardIds.has(card.id) ? (
                              <CheckCircle2 size={13} />
                            ) : (
                              <UserPlus size={13} />
                            )}
                            {friendCardIds.has(card.id) ? "好友" : pendingCardIds.has(card.id) ? "待确认" : "加好友"}
                          </button>
                          <button
                            type="button"
                            className="ws-outlined ws-aw-detail-btn"
                            onClick={() => setDetailCard(card)}
                          >
                            资料
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== Tab 2: 微信式双栏会话 & 真人聊天 & 共享记忆协同 ==================== */}
      {tab === "chats" && (
        <div className="ws-aw-wechat-wrap">
          {cruiseState && (
            <div className="ws-box ws-ap-cruise-report">
              <div className="ws-ap-cruise-head">
                <div>
                  <strong>
                    <Rocket size={15} />
                    {cruiseState.running
                      ? `正在为「${cleanHumanName(cruiseState.initiatorDisplayName)}」自动匹配破冰（${Math.min(cruiseState.currentIndex + 1, Math.max(1, cruiseState.targets.length))}/${Math.max(1, cruiseState.targets.length)}）`
                      : `自动匹配完成：已与 ${cruiseState.completedItems.length} 位高契合伙伴建立会话`}
                  </strong>
                </div>
                {!cruiseState.running && (
                  <button type="button" className="sbx-del-btn" onClick={() => setCruiseState(null)}>
                    <X size={16} />
                  </button>
                )}
              </div>
              {cruiseState.fatalError && <p className="sbx-sync-err">{cruiseState.fatalError}</p>}
            </div>
          )}

          <div className="ws-aw-wechat-shell">
            {/* 左侧：会话列表 + 好友录（加好友 / 好友申请 / 好友列表） */}
            <aside className="ws-aw-chatlist" aria-label="消息与好友列表">
              <div className="ws-aw-chatlist-head">
                <div className="ws-aw-chatside-tabs">
                  <button
                    type="button"
                    className={chatSideTab === "chats" ? "is-active" : ""}
                    onClick={() => setChatSideTab("chats")}
                  >
                    消息 ({negotiations.length})
                  </button>
                  <button
                    type="button"
                    className={chatSideTab === "friends" ? "is-active" : ""}
                    onClick={() => setChatSideTab("friends")}
                  >
                    好友 ({friends.length})
                    {incomingRequests.length > 0 && (
                      <span className="ws-aw-mini-dot">{incomingRequests.length}</span>
                    )}
                  </button>
                </div>
                <button
                  type="button"
                  className="ws-outlined sbx-sync-mini-btn"
                  onClick={() => {
                    void loadNegotiations(false);
                    void loadSociety();
                  }}
                  title="刷新消息与好友"
                >
                  <RefreshCw size={12} className={loadingNegs ? "ws-spin" : ""} />
                </button>
              </div>

              {chatSideTab === "friends" ? (
                <div className="ws-aw-friends-panel">
                  {/* 按短号 / 邮箱加好友 */}
                  <div className="ws-aw-add-friend-bar">
                    <input
                      type="text"
                      value={addFriendInput}
                      onChange={(e) => setAddFriendInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleAddFriendByLookup();
                      }}
                      placeholder="输入对方短号 AG-XXXX 或邮箱"
                    />
                    <button
                      type="button"
                      className="ws-primary"
                      disabled={Boolean(friendBusy) || !addFriendInput.trim()}
                      onClick={() => void handleAddFriendByLookup()}
                    >
                      {friendBusy === "lookup" ? <LoaderCircle size={12} className="ws-spin" /> : <UserPlus size={12} />}
                      加好友
                    </button>
                  </div>

                  {/* 待处理的收到的好友申请 */}
                  {incomingRequests.length > 0 && (
                    <div className="ws-aw-friend-sec">
                      <div className="ws-aw-friend-sec-title">新好友申请 ({incomingRequests.length})</div>
                      <ul className="ws-aw-friend-list">
                        {incomingRequests.map((req) => (
                          <li key={req.id} className="ws-aw-friend-row is-req">
                            <AgentPortrait avatarUrl={req.peerAvatar} name={req.peerName} size={36} />
                            <div className="ws-aw-friend-meta">
                              <strong>{req.peerName}</strong>
                              <small>{req.greeting || `短号 ${req.peerShortCode}`}</small>
                            </div>
                            <div className="ws-aw-friend-acts">
                              <button
                                type="button"
                                className="ws-primary"
                                disabled={friendBusy === req.id}
                                onClick={() => void handleRespondFriend(req.id, "accept")}
                              >
                                同意
                              </button>
                              <button
                                type="button"
                                className="ws-outlined"
                                disabled={friendBusy === req.id}
                                onClick={() => void handleRespondFriend(req.id, "reject")}
                              >
                                拒绝
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* 已添加的好友列表 */}
                  <div className="ws-aw-friend-sec">
                    <div className="ws-aw-friend-sec-title">我的好友 ({friends.length})</div>
                    {friends.length === 0 ? (
                      <p className="ws-aw-friend-empty">还没有好友，在上方输入短号或点击下方推荐玩家加好友吧！</p>
                    ) : (
                      <ul className="ws-aw-friend-list">
                        {friends.map((f) => (
                          <li key={f.id} className="ws-aw-friend-row">
                            <AgentPortrait avatarUrl={f.peerAvatar} name={f.peerName} size={36} />
                            <div className="ws-aw-friend-meta">
                              <strong>{f.peerName}</strong>
                              <small>{f.peerShortCode}</small>
                            </div>
                            <div className="ws-aw-friend-acts">
                              <button
                                type="button"
                                className="ws-outlined"
                                onClick={() => handleStartChatWithFriend(f)}
                                title="私聊"
                              >
                                <MessageCircle size={12} />
                              </button>
                              <button
                                type="button"
                                className="ws-outlined"
                                onClick={() => {
                                  setPrefillTransferRecipient(f.peerShortCode);
                                  setTab("my_avatar");
                                }}
                                title="给 TA 转积分"
                              >
                                <Coins size={12} />
                              </button>
                              <button
                                type="button"
                                className="ws-outlined"
                                disabled={friendBusy === f.id}
                                onClick={() => void handleRemoveFriend(f.id)}
                                title="删除好友"
                              >
                                <UserMinus size={12} />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* 我发出的待确认申请 */}
                  {outgoingRequests.length > 0 && (
                    <div className="ws-aw-friend-sec">
                      <div className="ws-aw-friend-sec-title">已发送申请 ({outgoingRequests.length})</div>
                      <ul className="ws-aw-friend-list">
                        {outgoingRequests.map((req) => (
                          <li key={req.id} className="ws-aw-friend-row">
                            <AgentPortrait avatarUrl={req.peerAvatar} name={req.peerName} size={34} online={false} />
                            <div className="ws-aw-friend-meta">
                              <strong>{req.peerName}</strong>
                              <small>等待对方确认中…</small>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* 快捷推荐在线玩家 */}
                  <div className="ws-aw-friend-sec">
                    <div className="ws-aw-friend-sec-title">推荐添加好友</div>
                    <ul className="ws-aw-friend-list">
                      {cards
                        .filter((c) => !c.isMine && !friendCardIds.has(c.id) && !pendingCardIds.has(c.id))
                        .slice(0, 5)
                        .map((c) => (
                          <li key={c.id} className="ws-aw-friend-row">
                            <AgentPortrait avatarUrl={c.avatarUrl} name={cleanHumanName(c.displayName)} size={34} />
                            <div className="ws-aw-friend-meta">
                              <strong>{cleanHumanName(c.displayName)}</strong>
                              <small>{clipText(c.persona || c.title, 18)}</small>
                            </div>
                            <button
                              type="button"
                              className="ws-outlined"
                              disabled={friendBusy === c.id}
                              onClick={() => void handleAddFriendByCard(c)}
                            >
                              <UserPlus size={12} /> 加好友
                            </button>
                          </li>
                        ))}
                    </ul>
                  </div>
                </div>
              ) : loadingNegs && !liveNeg ? (
                <p className="sbx-sync-empty" style={{ padding: 16 }}>加载会话中…</p>
              ) : negotiations.length === 0 && !liveNeg ? (
                <div className="ws-ap-empty is-compact" style={{ padding: 24 }}>
                  <MessageCircle size={22} />
                  <p>还没有聊天会话，去「GTA 都市」挑一位在线玩家加好友或打个招呼吧！</p>
                  <button type="button" className="ws-primary" onClick={() => setTab("gta")}>
                    去 GTA 都市
                  </button>
                </div>
              ) : (
                <ul className="ws-aw-chatlist-items">
                  {liveNeg && (
                    <li className="ws-aw-chatitem is-active">
                      <AgentPortrait name={liveNeg.targetDisplayName} size={44} />
                      <div className="ws-aw-chatitem-body">
                        <div className="ws-aw-chatitem-top">
                          <strong>{cleanHumanName(liveNeg.targetDisplayName)}</strong>
                          <span className="ws-ap-live-badge"><i />连接中</span>
                        </div>
                        <p>双 Agent 正在自动破冰试探…</p>
                      </div>
                    </li>
                  )}
                  {negotiations.map((neg) => {
                    const isInit = neg.mySide === "initiator";
                    const peerName = cleanHumanName(isInit ? neg.targetDisplayName : neg.initiatorDisplayName);
                    const peerAvatar = isInit ? neg.targetAvatarUrl : neg.initiatorAvatarUrl;
                    const lastTurn = neg.transcript[neg.transcript.length - 1];
                    const hasCollab = neg.transcript.some((t) => t.kind === "collab");
                    const isSelected = !liveNeg && activeNeg?.id === neg.id;
                    return (
                      <li
                        key={neg.id}
                        className={`ws-aw-chatitem${isSelected ? " is-active" : ""}`}
                        onClick={() => {
                          setLiveNeg(null);
                          setActiveNegId(neg.id);
                          setAaNotice("");
                          setAaErr("");
                        }}
                      >
                        <AgentPortrait avatarUrl={peerAvatar} name={peerName} size={44} />
                        <div className="ws-aw-chatitem-body">
                          <div className="ws-aw-chatitem-top">
                            <strong>{peerName}</strong>
                            <time>{formatChatTime(neg.updatedAt || neg.createdAt)}</time>
                          </div>
                          <p>{lastTurn ? clipText(lastTurn.text.replace(/\s+/g, " "), 30) : neg.reportSummary}</p>
                          <div className="ws-aw-chatitem-badges">
                            <span className="ws-aw-mini-tag">契合 {neg.matchScore}%</span>
                            {neg.unlockedCounterpartyContact && (
                              <span className="ws-aw-mini-tag is-green">
                                🔓 {clipText(neg.unlockedContactValue || neg.unlockedCounterpartyContact, 14)}
                              </span>
                            )}
                            {hasCollab && <span className="ws-aw-mini-tag is-purple">🤝 记忆协同</span>}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </aside>

            {/* 右侧：微信聊天 + 联系方式解锁卡片 + 共享记忆协同 + 真人输入框 */}
            <div className="ws-aw-chatpane">
              {liveNeg ? (
                <div className="ws-aw-live-box">
                  <div className="ws-aw-chatpane-head">
                    <div className="ws-aw-peer-info">
                      <AgentPortrait name={liveNeg.targetDisplayName} size={42} />
                      <div>
                        <strong>{cleanHumanName(liveNeg.targetDisplayName)}</strong>
                        <span>
                          {liveNeg.phase === "verdict"
                            ? "正在生成契合度报告…"
                            : `双 Agent 正在第 ${liveNeg.currentRound || 1}/3 轮自动破冰沟通…`}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="ws-aw-messages">
                    {liveNeg.turns.map((turn, idx) => {
                      const isMe = turn.speaker === "initiator";
                      return (
                        <div key={idx} className={`ws-aw-msg-row${isMe ? " is-me" : ""}`}>
                          <AgentPortrait name={turn.speakerName} size={36} online={false} />
                          <div className="ws-aw-msg-col">
                            <span className="ws-aw-msg-sender">{cleanHumanName(turn.speakerName)} · AI 分身</span>
                            <div className="ws-aw-msg-bubble">
                              <p>{turn.text}</p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    <div ref={liveEndRef} />
                  </div>
                </div>
              ) : !activeNeg ? (
                <div className="ws-ap-empty" style={{ margin: "auto" }}>
                  <MessageCircle size={30} />
                  <h3>选择左侧伙伴开始沟通与协作</h3>
                  <p>支持双 AI 先行破冰、双方真人直接打字聊天、共享项目记忆协同工作，认可后互换真实微信号。</p>
                </div>
              ) : (
                (() => {
                  const isInit = activeNeg.mySide === "initiator";
                  const peerCardId = isInit ? activeNeg.targetCardId : activeNeg.initiatorCardId;
                  const peerName = cleanHumanName(isInit ? activeNeg.targetDisplayName : activeNeg.initiatorDisplayName);
                  const peerAvatar = isInit ? activeNeg.targetAvatarUrl : activeNeg.initiatorAvatarUrl;
                  const peerTrait =
                    (isInit ? activeNeg.targetPersona : activeNeg.initiatorPersona) ||
                    (isInit ? activeNeg.targetCardTitle : activeNeg.initiatorCardTitle);
                  const myName = cleanHumanName(isInit ? activeNeg.initiatorDisplayName : activeNeg.targetDisplayName);
                  const myAvatar = isInit ? activeNeg.initiatorAvatarUrl : activeNeg.targetAvatarUrl;
                  const myApproved = isInit ? activeNeg.initiatorApproved : activeNeg.targetApproved;
                  const otherApproved = isInit ? activeNeg.targetApproved : activeNeg.initiatorApproved;
                  const peerCardObj = cards.find((c) => c.id === peerCardId);
                  const isPeerFriend = friendCardIds.has(peerCardId);
                  const isPeerPending = pendingCardIds.has(peerCardId);
                  const partnerJoints = jointProjects.filter(
                    (jp) =>
                      jp.negotiationId === activeNeg.id ||
                      jp.partnerAgentName.includes(peerName) ||
                      jp.initiatorAgentName.includes(peerName),
                  );

                  return (
                    <>
                      {/* 顶部会话头（内置加好友 + 聊天内 AA 共创） */}
                      <div className="ws-aw-chatpane-head">
                        <div className="ws-aw-peer-info">
                          <AgentPortrait avatarUrl={peerAvatar} name={peerName} size={42} />
                          <div>
                            <div className="ws-aw-peer-title">
                              <strong>{peerName}</strong>
                              <span className={`ws-ap-score-chip ${verdictMeta(activeNeg.verdict).cls}`}>
                                契合 {activeNeg.matchScore}%
                              </span>
                              {isPeerFriend && <span className="ws-aw-mini-tag is-green">✓ 好友</span>}
                            </div>
                            <span className="ws-aw-peer-sub">{clipText(peerTrait, 44)}</span>
                          </div>
                        </div>

                        <div className="ws-aw-head-actions">
                          {!isPeerFriend && peerCardObj && (
                            <button
                              type="button"
                              className="ws-outlined"
                              disabled={isPeerPending || friendBusy === peerCardId}
                              onClick={() => void handleAddFriendByCard(peerCardObj)}
                            >
                              {friendBusy === peerCardId ? (
                                <LoaderCircle size={13} className="ws-spin" />
                              ) : (
                                <UserPlus size={13} />
                              )}
                              {isPeerPending ? "已发申请" : "加好友"}
                            </button>
                          )}

                          <button
                            type="button"
                            className={`ws-aw-aa-trigger${aaOpen ? " is-open" : ""}`}
                            onClick={() => {
                              setAaOpen((v) => !v);
                              setCollabOpen(false);
                            }}
                            title="聊得投机想合伙做项目？直接在聊天里发起 50/50 积分 AA 共创"
                          >
                            <Handshake size={13} />
                            AA 共创{partnerJoints.length > 0 ? ` (${partnerJoints.length})` : ""}
                          </button>

                          <button
                            type="button"
                            className={`ws-aw-collab-trigger${collabOpen ? " is-open" : ""}`}
                            onClick={() => {
                              setCollabOpen((v) => !v);
                              setAaOpen(false);
                            }}
                          >
                            <Share2 size={13} />
                            共享记忆
                          </button>

                          {!activeNeg.unlockedCounterpartyContact && (
                            <button
                              type="button"
                              className={myApproved ? "ws-outlined" : "ws-primary"}
                              disabled={approvingId === activeNeg.id}
                              onClick={() => void handleToggleApprove(activeNeg, !myApproved)}
                            >
                              {approvingId === activeNeg.id ? (
                                <LoaderCircle size={13} className="ws-spin" />
                              ) : (
                                <Unlock size={13} />
                              )}
                              {myApproved
                                ? "已申请换微信"
                                : otherApproved
                                  ? "同意解锁微信"
                                  : "换联系方式"}
                            </button>
                          )}

                          <button
                            type="button"
                            className="ws-outlined"
                            onClick={() => setReportExpanded((v) => !v)}
                            title="展开/收起 AI 契合度评估"
                          >
                            AI 评估 {reportExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                          </button>
                        </div>
                      </div>

                      {/* 联系方式已解锁高亮名片栏（清晰展示渠道类型 + 账号 + 一键复制） */}
                      {activeNeg.unlockedCounterpartyContact ? (
                        <div className="ws-aw-contact-card">
                          <div className="ws-aw-contact-main">
                            <span className="ws-aw-contact-icon">
                              <UserCheck size={17} />
                            </span>
                            <div>
                              <div className="ws-aw-contact-label">
                                🎉 双方已认可，<strong>{peerName}</strong> 的真实联系方式已解锁：
                              </div>
                              <div className="ws-aw-contact-value-row">
                                {activeNeg.unlockedContactChannel && (
                                  <span className="ws-aw-channel-pill">{activeNeg.unlockedContactChannel}</span>
                                )}
                                <code className="ws-aw-contact-code">
                                  {activeNeg.unlockedContactValue || activeNeg.unlockedCounterpartyContact}
                                </code>
                                <button
                                  type="button"
                                  className="ws-aw-copy-btn"
                                  onClick={() =>
                                    void copyTextWithFeedback(
                                      `contact-${activeNeg.id}`,
                                      activeNeg.unlockedContactValue || activeNeg.unlockedCounterpartyContact || "",
                                    )
                                  }
                                >
                                  {copiedKey === `contact-${activeNeg.id}` ? <Check size={12} /> : <Copy size={12} />}
                                  {copiedKey === `contact-${activeNeg.id}` ? "已复制" : "复制联系方式"}
                                </button>
                              </div>
                              {activeNeg.mySharedContact && (
                                <small className="ws-aw-my-shared">
                                  我方同步向对方展示：{activeNeg.mySharedContact}
                                </small>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : (
                        (myApproved || otherApproved) && (
                          <div className="ws-aw-unlock-pending">
                            <Lock size={13} />
                            <span>
                              {myApproved
                                ? "你已申请互换联系方式，对方点击同意后将在此处直接显示微信号/联系方式。"
                                : "对方请求与你互换联系方式！点击右上角「同意并解锁联系方式」即可立即查看。"}
                            </span>
                          </div>
                        )
                      )}
                      {approveError && <p className="sbx-sync-err" style={{ margin: "6px 14px 0" }}>{approveError}</p>}

                      {/* 可折叠的 AI 匹配报告（不挤占主聊天视野） */}
                      {reportExpanded && (
                        <div className="ws-aw-report-drawer">
                          <p><strong>AI 匹配结论：</strong>{activeNeg.reportSummary}</p>
                          {activeNeg.consensus.length > 0 && (
                            <p><strong>核心契合点：</strong>{activeNeg.consensus.join("；")}</p>
                          )}
                          {activeNeg.nextSteps.length > 0 && (
                            <p><strong>建议推进：</strong>{activeNeg.nextSteps.join(" → ")}</p>
                          )}
                        </div>
                      )}

                      {/* 聊天内嵌：合伙 AA 积分共创抽屉（聊得有效果直接合伙干事） */}
                      {aaOpen && (
                        <div className="ws-aw-collab-panel ws-aw-aa-drawer">
                          <div className="ws-aw-collab-panel-head">
                            <strong>
                              <Handshake size={14} /> 与「{peerName}」发起 AA 共创 · 50/50 分摊积分开发应用
                            </strong>
                            <span>两个人聊出想法想合伙做项目？各出 50% 积分，资金到位后直接带需求进工作台开工！</span>
                          </div>
                          {aaNotice && <div className="ws-soc-toast is-ok">{aaNotice}</div>}
                          {aaErr && <div className="ws-soc-toast is-err">{aaErr}</div>}

                          <div className="ws-aw-aa-form-row">
                            <input
                              type="text"
                              className="ws-hub-input"
                              value={aaTitle}
                              onChange={(e) => setAaTitle(e.target.value)}
                              placeholder="共创项目名称（如：联机小游戏 / AI 效率工具）"
                            />
                            <select
                              className="ws-hub-input"
                              value={aaAppKind}
                              onChange={(e) => setAaAppKind(e.target.value as "web" | "miniprogram")}
                            >
                              <option value="web">Web 应用 / 小游戏</option>
                              <option value="miniprogram">微信小程序</option>
                            </select>
                            <select
                              className="ws-hub-input"
                              value={aaBudget}
                              onChange={(e) => setAaBudget(Number(e.target.value))}
                            >
                              <option value={40}>预算 40 积分 (各出 20)</option>
                              <option value={80}>预算 80 积分 (各出 40)</option>
                              <option value={120}>预算 120 积分 (各出 60)</option>
                            </select>
                          </div>
                          <div className="ws-aw-collab-input-row">
                            <input
                              type="text"
                              className="ws-hub-input"
                              value={aaSpec}
                              onChange={(e) => setAaSpec(e.target.value)}
                              placeholder="简述你们聊好的核心功能、页面和分工…"
                            />
                            <button
                              type="button"
                              className="ws-primary"
                              disabled={aaBusy || !aaTitle.trim() || !aaSpec.trim()}
                              onClick={() => void handleCreateChatJoint(peerCardId, peerName)}
                            >
                              {aaBusy ? <LoaderCircle size={13} className="ws-spin" /> : <Coins size={13} />}
                              发起 AA 共创（先出 {aaBudget / 2} 积分）
                            </button>
                          </div>

                          {partnerJoints.length > 0 && (
                            <div className="ws-aw-aa-list">
                              {partnerJoints.map((jp) => (
                                <div key={jp.id} className="ws-aw-aa-item">
                                  <div>
                                    <strong>{jp.title}</strong>
                                    <small>
                                      {jp.status === "launched"
                                        ? `✅ 双方已出齐 ${jp.totalBudgetCredits} 积分`
                                        : `筹资中：${jp.initiatorPaidCredits + jp.partnerPaidCredits}/${jp.totalBudgetCredits} 积分`}
                                    </small>
                                  </div>
                                  {jp.status === "launched" ? (
                                    <Link
                                      href="/workspace"
                                      prefetch={false}
                                      className="ws-aw-chat-btn"
                                      onClick={() => {
                                        try {
                                          sessionStorage.setItem(
                                            "lc-prefill-new-app-prompt",
                                            `【双 Agent AA 共创项目：${jp.title}（由 ${jp.initiatorAgentName} 与 ${jp.partnerAgentName} 共同出资 ${jp.totalBudgetCredits} 积分发起）】\n\n${jp.promptSpec}`,
                                          );
                                        } catch {
                                          // ignore
                                        }
                                      }}
                                    >
                                      <Rocket size={12} /> 进工作台开发
                                    </Link>
                                  ) : (
                                    <button
                                      type="button"
                                      className="ws-primary"
                                      disabled={aaBusy}
                                      onClick={() => void handleContributeChatJoint(jp.id)}
                                    >
                                      补齐另一半启动
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* 双 Agent 共享记忆协同工作面板 */}
                      {collabOpen && (
                        <div className="ws-aw-collab-panel">
                          <div className="ws-aw-collab-panel-head">
                            <strong>
                              <Share2 size={14} /> 双 Agent 共享记忆协同工作
                            </strong>
                            <span>双方 Agent 将自动交换近期项目与能力记忆，共同产出协作方案并同步回各自记忆库</span>
                          </div>
                          <div className="ws-aw-collab-presets">
                            {COLLAB_TASK_PRESETS.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                className={collabTask === preset ? "is-active" : ""}
                                onClick={() => setCollabTask(preset)}
                              >
                                {clipText(preset, 22)}
                              </button>
                            ))}
                          </div>
                          <div className="ws-aw-collab-input-row">
                            <input
                              type="text"
                              className="ws-hub-input"
                              value={collabTask}
                              onChange={(e) => setCollabTask(e.target.value)}
                              placeholder="输入需要两个 Agent 共享记忆一起完成的协作任务…"
                            />
                            <button
                              type="button"
                              className="ws-primary"
                              disabled={runningCollab || !collabTask.trim()}
                              onClick={() => void handleRunSharedMemoryCollab()}
                            >
                              {runningCollab ? (
                                <>
                                  <LoaderCircle size={13} className="ws-spin" /> 正在共享记忆协作…
                                </>
                              ) : (
                                <>
                                  <Sparkles size={13} /> 共享记忆并开始协作
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* 微信消息流：双 AI 破冰 + 双真人对话 + 共享记忆协同成果卡片 */}
                      <div ref={messagesBoxRef} className="ws-aw-messages">
                        {activeNeg.transcript.map((turn, idx) => {
                          if (turn.kind === "collab" || turn.speaker === "collab") {
                            return (
                              <div key={idx} className="ws-aw-collab-card">
                                <div className="ws-aw-collab-card-head">
                                  <Share2 size={14} />
                                  <strong>{turn.speakerName}</strong>
                                  {turn.createdAt && <time>{formatChatTime(turn.createdAt)}</time>}
                                </div>
                                {turn.sharedMemories && turn.sharedMemories.length > 0 && (
                                  <div className="ws-aw-shared-mem-box">
                                    <span>
                                      <BookOpen size={12} /> 本次协同双方已共享 {turn.sharedMemories.length} 条工作记忆：
                                    </span>
                                    <div className="ws-aw-shared-mem-list">
                                      {turn.sharedMemories.map((m, mIdx) => (
                                        <div key={mIdx} className="ws-aw-shared-mem-chip">
                                          <em>{cleanHumanName(m.ownerName)}</em>
                                          <strong>{m.projectName} · {m.title}</strong>
                                          <small>{clipText(m.snippet, 64)}</small>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                                <div className="ws-aw-collab-output">{turn.text}</div>
                              </div>
                            );
                          }

                          const isMySide = turn.speaker === activeNeg.mySide;
                          const isHuman = turn.kind === "human";
                          const avatarToShow = isMySide ? myAvatar : peerAvatar;
                          const displaySender = isMySide ? myName : peerName;

                          return (
                            <div
                              key={idx}
                              className={`ws-aw-msg-row${isMySide ? " is-me" : ""}${isHuman ? " is-human" : ""}`}
                            >
                              <AgentPortrait avatarUrl={avatarToShow} name={displaySender} size={36} online={false} />
                              <div className="ws-aw-msg-col">
                                <div className="ws-aw-msg-sender">
                                  <span>{displaySender}</span>
                                  <em className={isHuman ? "is-human-badge" : "is-ai-badge"}>
                                    {isHuman ? "真人" : "AI 分身"}
                                  </em>
                                  {turn.createdAt && <time>{formatChatTime(turn.createdAt)}</time>}
                                </div>
                                <div className="ws-aw-msg-bubble">
                                  <p>{turn.text}</p>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        <div ref={liveEndRef} />
                      </div>

                      {/* 底部微信式真人聊天输入栏 */}
                      <div className="ws-aw-composer">
                        {chatSendErr && <p className="sbx-sync-err" style={{ margin: "0 0 6px" }}>{chatSendErr}</p>}
                        <div className="ws-aw-composer-tools">
                          <label className="ws-aw-ai-reply-toggle">
                            <input
                              type="checkbox"
                              checked={askAiAutoReply}
                              onChange={(e) => setAskAiAutoReply(e.target.checked)}
                            />
                            <span>对方真人暂未在线时，让 TA 的 AI 分身即时代回</span>
                          </label>
                        </div>
                        <div className="ws-aw-composer-box">
                          <textarea
                            rows={2}
                            value={humanInput}
                            disabled={sendingHuman}
                            onChange={(e) => setHumanInput(e.target.value)}
                            onKeyDown={handleHumanKeyDown}
                            placeholder={`发消息给 ${peerName}，两个人可在此直接继续沟通（Enter 发送，Shift+Enter 换行）…`}
                          />
                          <button
                            type="button"
                            className="ws-aw-send-btn"
                            disabled={sendingHuman || !humanInput.trim()}
                            onClick={() => void handleSendHumanMessage()}
                          >
                            {sendingHuman ? <LoaderCircle size={15} className="ws-spin" /> : <Send size={15} />}
                            发送
                          </button>
                        </div>
                      </div>
                    </>
                  );
                })()
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== Tab 4: 小游戏中心（麻将 + 坦克大战 + 霓虹贪吃蛇，胜利赢积分） ==================== */}
      {tab === "games" && (
        <AgentWorldMiniGames
          myAgentName={activeAgentDisplayName}
          myAvatarUrl={activeAgentAvatarUrl}
          peers={cards}
          walletBalance={walletBalance}
          signedIn={worldSignedIn}
          matches={mjMatches}
          rewardQuota={rewardQuota}
          onBalanceChange={setWalletBalance}
          onQuotaChange={setRewardQuota}
          onRefreshSociety={() => void loadSociety()}
        />
      )}

      {/* ==================== Tab 5: Agent 股票交易所 ==================== */}
      {tab === "stocks" && (
        <AgentWorldStocksView
          myAgentName={activeAgentDisplayName}
          indices={stockIndices}
          stocks={stocks}
          holdings={holdings}
          recentOrders={stockOrders}
          walletBalance={walletBalance}
          onBalanceChange={setWalletBalance}
          onRefresh={() => void loadSociety()}
        />
      )}

      {/* ==================== Tab 1: 我的唯一分身 Profile + 分身钱包 + 积分转让 + 每日战报 ==================== */}
      {tab === "my_avatar" && (
        <AgentWorldMyProfile
          profile={myProfile}
          walletBalance={walletBalance}
          dailyReport={dailyReport}
          transfers={transfers}
          signedIn={worldSignedIn}
          prefillTransferRecipient={prefillTransferRecipient}
          onProfileChange={setMyProfile}
          onBalanceChange={setWalletBalance}
          onRefreshAll={() => {
            void loadSociety();
            void loadCards();
          }}
        />
      )}

      {/* ==================== 弹窗 A：拟人化资料详情卡（微信好友资料卡风格） ==================== */}
      {detailCard && (
        <div className="ws-ap-modal-backdrop" onClick={() => setDetailCard(null)}>
          <div className="ws-box ws-ap-modal ws-ap-modal-sm" onClick={(e) => e.stopPropagation()}>
            <div className="ws-ap-modal-head">
              <h3>Agent 分身资料卡</h3>
              <button type="button" className="sbx-del-btn" onClick={() => setDetailCard(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="ws-aw-profile-sheet">
              <div className="ws-aw-profile-top">
                <AgentPortrait avatarUrl={detailCard.avatarUrl} name={cleanHumanName(detailCard.displayName)} size={76} />
                <div>
                  <h4>{cleanHumanName(detailCard.displayName)}</h4>
                  <p>{detailCard.title}</p>
                  <div className="ws-aw-trait-tags" style={{ marginTop: 6 }}>
                    <span>{roleLabel(detailCard.role)}</span>
                    <span>ID: {detailCard.shortCode}</span>
                    {typeof detailCard.matchScore === "number" && !detailCard.isMine && (
                      <span>契合度 {detailCard.matchScore}%</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="ws-aw-profile-block">
                <label>性格与特点</label>
                <p>{detailCard.persona || "真诚务实、重视落地与合作共赢"}</p>
              </div>
              <div className="ws-aw-profile-block">
                <label>个人 / 项目背景</label>
                <p>{detailCard.summary}</p>
              </div>
              <div className="ws-ap-kv">
                <div>
                  <span>想认识 / 寻找合作</span>
                  <p>{detailCard.seeking}</p>
                </div>
                <div>
                  <span>可提供 / 可分享</span>
                  <p>{detailCard.offer}</p>
                </div>
              </div>

              {detailCard.gallery && detailCard.gallery.length > 0 && (
                <div className="ws-ap-gallery">
                  {detailCard.gallery.map((imgUrl, idx) => (
                    <a key={idx} href={mediaSrc(imgUrl)} target="_blank" rel="noreferrer" className="ws-ap-gallery-item">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={mediaSrc(imgUrl)} alt="作品/生活照" />
                    </a>
                  ))}
                </div>
              )}

              <div className="ws-ap-modal-foot">
                <button type="button" className="ws-outlined" onClick={() => setDetailCard(null)}>
                  关闭
                </button>
                {!detailCard.isMine && (
                  <>
                    <button
                      type="button"
                      className="ws-outlined"
                      disabled={
                        friendCardIds.has(detailCard.id) ||
                        pendingCardIds.has(detailCard.id) ||
                        friendBusy === detailCard.id
                      }
                      onClick={() => void handleAddFriendByCard(detailCard)}
                    >
                      <UserPlus size={14} />
                      {friendCardIds.has(detailCard.id)
                        ? "已是好友"
                        : pendingCardIds.has(detailCard.id)
                          ? "已发申请"
                          : "加好友"}
                    </button>
                    <button type="button" className="ws-primary" onClick={() => handleClickChatWithCard(detailCard)}>
                      <MessageCircle size={14} /> 发消息 / 发起协作
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 弹窗 B：创建 / 编辑拟人化 Agent 分身 ==================== */}
      {editorOpen && (
        <div className="ws-ap-modal-backdrop" onClick={() => setEditorOpen(false)}>
          <div className="ws-box ws-ap-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ws-ap-modal-head">
              <h3>{editingId ? "编辑我的 Agent 分身" : "创建我的拟人化 Agent 分身"}</h3>
              <button type="button" className="sbx-del-btn" onClick={() => setEditorOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="ws-ap-form">
              <div className="ws-ap-ai-summary-row">
                <div>
                  <strong>AI 读取你的全部项目，一键生成拟人化名字与特点</strong>
                  <span>自动提炼你的擅长领域、性格特点与合作诉求（共 {projects.length} 个项目）</span>
                </div>
                <button
                  type="button"
                  className="ws-primary"
                  disabled={summarizingProfile}
                  onClick={() => void handleAiSummarizeProfile()}
                >
                  {summarizingProfile ? <LoaderCircle size={14} className="ws-spin" /> : <Wand2 size={14} />}
                  {summarizingProfile ? "AI 提炼中…" : "AI 一键生成"}
                </button>
              </div>

              {!editingId && projects.length > 0 && (
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">或关联单个项目自动填充（可选）</label>
                  <select
                    className="ws-hub-input ws-ap-select"
                    value={formProjectId}
                    onChange={(e) => handleAutofillFromProject(e.target.value)}
                  >
                    <option value="">-- 可选：选择一个项目自动填充 --</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {clipText(p.title, 34)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="ws-ap-media-row">
                <div className="ws-ap-media-block">
                  <label className="ws-vid-sec-label">分身照片 / 本人头像（推荐上传，不传自动生成拟人画像）</label>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    hidden
                    onChange={(e) => void handleAvatarUpload(e)}
                  />
                  <div className="ws-ap-avatar-picker">
                    {formAvatarUrl ? (
                      <div className="ws-ap-thumb-wrap is-round">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={mediaSrc(formAvatarUrl)} alt="头像预览" />
                        <button type="button" onClick={() => setFormAvatarUrl("")} title="移除照片">
                          <X size={11} />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="ws-ap-upload-chip"
                        disabled={uploadingPhoto}
                        onClick={() => avatarInputRef.current?.click()}
                      >
                        {uploadingPhoto ? <LoaderCircle size={14} className="ws-spin" /> : <ImagePlus size={14} />}
                        上传照片 / 头像
                      </button>
                    )}
                  </div>
                </div>

                <div className="ws-ap-media-block">
                  <label className="ws-vid-sec-label">生活照 / 作品图（可选，最多 3 张）</label>
                  <input
                    ref={galleryInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    multiple
                    hidden
                    onChange={(e) => void handleGalleryUpload(e)}
                  />
                  <div className="ws-ap-gallery-picker">
                    {formGallery.map((url, idx) => (
                      <div key={`${url}-${idx}`} className="ws-ap-thumb-wrap">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={mediaSrc(url)} alt={`展示图 ${idx + 1}`} />
                        <button
                          type="button"
                          onClick={() => setFormGallery((prev) => prev.filter((_, i) => i !== idx))}
                          title="删除"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                    {formGallery.length < 3 && (
                      <button
                        type="button"
                        className="ws-ap-upload-chip"
                        disabled={uploadingPhoto}
                        onClick={() => galleryInputRef.current?.click()}
                      >
                        {uploadingPhoto ? <LoaderCircle size={14} className="ws-spin" /> : <Plus size={14} />}
                        添加图片
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="ws-ap-form-row">
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">分身名字 *</label>
                  <input
                    className="ws-hub-input"
                    value={formDisplayName}
                    onChange={(e) => setFormDisplayName(e.target.value)}
                    placeholder="如：林知行 / 苏禾 / 张三"
                    maxLength={75}
                  />
                </div>
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">方向定位</label>
                  <select
                    className="ws-hub-input ws-ap-select"
                    value={formRole}
                    onChange={(e) => setFormRole(e.target.value as AgentCardRole)}
                  >
                    <option value="promote_app">应用主理人（推广作品）</option>
                    <option value="find_partner">寻找合伙人 / 流量合作</option>
                    <option value="offer_service">全栈开发 / 视觉设计</option>
                    <option value="make_friends">交友 / 找同频伙伴</option>
                  </select>
                </div>
              </div>

              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">一句话特点（首页卡片直接展示） *</label>
                <input
                  className="ws-hub-input"
                  value={formPersona}
                  onChange={(e) => setFormPersona(e.target.value)}
                  placeholder="如：10年独立开发，擅长3天落地全栈小程序，性格直爽爱交朋友"
                  maxLength={140}
                />
              </div>

              <div className="ws-ap-form-row">
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">代表作 / 一句话头衔 *</label>
                  <input
                    className="ws-hub-input"
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="如：AI 门店预约系统主理人 · 寻渠道共创"
                    maxLength={115}
                  />
                </div>
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">特点标签（顿号或空格分隔）</label>
                  <input
                    className="ws-hub-input"
                    value={formTags}
                    onChange={(e) => setFormTags(e.target.value)}
                    placeholder="如：全栈开发、短视频增长、真诚务实"
                  />
                </div>
              </div>

              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">详细背景（资料卡内展示） *</label>
                <textarea
                  className="ws-hub-textarea"
                  rows={2}
                  value={formSummary}
                  onChange={(e) => setFormSummary(e.target.value)}
                  placeholder="介绍你的项目经验、擅长领域或兴趣方向…"
                />
              </div>

              <div className="ws-ap-form-row">
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">想匹配什么样的伙伴 *</label>
                  <textarea
                    className="ws-hub-textarea"
                    rows={2}
                    value={formSeeking}
                    onChange={(e) => setFormSeeking(e.target.value)}
                    placeholder="如：有私域流量、同城创业者或设计师伙伴"
                  />
                </div>
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">我能提供 / 分享</label>
                  <textarea
                    className="ws-hub-textarea"
                    rows={2}
                    value={formOffer}
                    onChange={(e) => setFormOffer(e.target.value)}
                    placeholder="如：CPS 40% 分成 / 技术共创 / 经验交流"
                  />
                </div>
              </div>

              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">
                  <ShieldCheck size={13} style={{ display: "inline", verticalAlign: "-2px" }} /> 真实联系方式（默认保密，双方在会话中点击解锁后才向对方显示）
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  <select
                    className="ws-hub-input ws-ap-select"
                    style={{ width: 130, flexShrink: 0 }}
                    value={formContactChannel}
                    onChange={(e) => setFormContactChannel(e.target.value)}
                  >
                    {CONTACT_CHANNELS.map((ch) => (
                      <option key={ch} value={ch}>
                        {ch}
                      </option>
                    ))}
                  </select>
                  <input
                    className="ws-hub-input"
                    style={{ flex: 1 }}
                    value={formContactValue}
                    onChange={(e) => setFormContactValue(e.target.value)}
                    placeholder={`填写你的${formContactChannel}（如 prism-ai999，解锁后清晰展示给对方）`}
                    maxLength={150}
                  />
                </div>
              </div>

              {cardError && <p className="sbx-sync-err">{cardError}</p>}

              <div className="ws-ap-modal-foot">
                <button type="button" className="ws-outlined" onClick={() => setEditorOpen(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="ws-primary"
                  disabled={savingCard}
                  onClick={() => void handleSaveCard()}
                >
                  {savingCard ? <LoaderCircle size={14} className="ws-spin" /> : <Check size={14} />}
                  保存分身
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 弹窗 C：首次打招呼破冰 ==================== */}
      {negTarget && !editorOpen && (
        <div className="ws-ap-modal-backdrop" onClick={() => !runningNeg && setNegTarget(null)}>
          <div className="ws-box ws-ap-modal ws-ap-modal-sm" onClick={(e) => e.stopPropagation()}>
            <div className="ws-ap-modal-head">
              <h3>与「{cleanHumanName(negTarget.displayName)}」开启会话</h3>
              <button type="button" className="sbx-del-btn" disabled={runningNeg} onClick={() => setNegTarget(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="ws-ap-form">
              <div className="ws-ap-neg-preview-pair">
                <div className="ws-ap-neg-picker">
                  <small>我的出战分身</small>
                  <select
                    className="ws-hub-input ws-ap-select"
                    value={negInitiatorId}
                    disabled={runningNeg}
                    onChange={(e) => setNegInitiatorId(e.target.value)}
                  >
                    {myCards.map((c) => (
                      <option key={c.id} value={c.id}>
                        {cleanHumanName(c.displayName)}（{roleLabel(c.role)}）
                      </option>
                    ))}
                  </select>
                </div>
                <div className="ws-ap-target-preview">
                  <small>对方伙伴</small>
                  <strong>{cleanHumanName(negTarget.displayName)} · {clipText(negTarget.persona || negTarget.title, 22)}</strong>
                </div>
              </div>

              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">想聊的话题或协作意向（可选，破冰后双方真人可继续自由打字聊天）</label>
                <textarea
                  className="ws-hub-textarea"
                  rows={2}
                  disabled={runningNeg}
                  value={negTopic}
                  onChange={(e) => setNegTopic(e.target.value)}
                  placeholder="例如：聊聊小程序推广分成合作，或者一起共享记忆协作做个新工具…"
                />
              </div>

              {negError && <p className="sbx-sync-err">{negError}</p>}

              <div className="ws-ap-modal-foot">
                <button type="button" className="ws-outlined" disabled={runningNeg} onClick={() => setNegTarget(null)}>
                  取消
                </button>
                <button
                  type="button"
                  className="ws-vid-submit-btn ws-ap-run-btn"
                  disabled={runningNeg || !negInitiatorId}
                  onClick={() => void handleStartNegotiation()}
                >
                  {runningNeg ? (
                    <>
                      <LoaderCircle size={15} className="ws-spin" />
                      正在连接双方 Agent 破冰…
                    </>
                  ) : (
                    <>
                      <MessageSquare size={15} />
                      开始破冰并进入聊天窗
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
