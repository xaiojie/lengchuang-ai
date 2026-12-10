"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Check,
  CheckCircle2,
  Copy,
  Handshake,
  ImagePlus,
  LoaderCircle,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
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

type PlazaSubView = "discover" | "my_cards" | "negotiations";

interface CruiseReportState {
  running: boolean;
  initiatorDisplayName: string;
  targets: Array<{ id: string; shortCode: string; displayName: string; title: string; role: AgentCardRole; matchScore: number }>;
  currentIndex: number;
  completedItems: AgentNegotiationRecord[];
  errors: Array<{ targetName: string; error: string }>;
  fatalError?: string;
}

function mediaSrc(url: string): string {
  return url.startsWith("/") ? withBasePath(url) : url;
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
  currentRound: 0 | 1 | 2 | 3;
  activeSpeaker: "initiator" | "target" | null;
  activeSpeakerName: string;
  turns: Array<NegotiationTurn & { streaming?: boolean }>;
  error?: string;
}

function clipText(text: string, max = 26): string {
  const s = text.trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

interface ProjectOption {
  id: string;
  title: string;
  updatedAt: string;
}

function roleLabel(role: AgentCardRole): string {
  if (role === "promote_app") return "推广应用";
  if (role === "find_partner") return "寻找合伙/合作";
  if (role === "make_friends") return "交友/找同好";
  return "承接开发/服务";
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
  if (verdict === "strong_match") return { label: "高度匹配 · 推荐对接", cls: "is-strong" };
  if (verdict === "mismatch") return { label: "暂不匹配", cls: "is-low" };
  return { label: "有合作潜力 · 建议细谈", cls: "is-mid" };
}

export function WorkspaceAgentPlaza() {
  const [subView, setSubView] = useState<PlazaSubView>("discover");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [matchCardId, setMatchCardId] = useState("");

  const [cards, setCards] = useState<AgentPlazaCard[]>([]);
  const [myCards, setMyCards] = useState<AgentPlazaCard[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [loadingCards, setLoadingCards] = useState(true);

  const [negotiations, setNegotiations] = useState<AgentNegotiationRecord[]>([]);
  const [loadingNegs, setLoadingNegs] = useState(true);
  const [activeNeg, setActiveNeg] = useState<AgentNegotiationRecord | null>(null);
  const [liveNeg, setLiveNeg] = useState<LiveNegotiationState | null>(null);
  const [approvingId, setApprovingId] = useState("");
  const [approveError, setApproveError] = useState("");
  const liveEndRef = useRef<HTMLDivElement | null>(null);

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
  const [formPersona, setFormPersona] = useState("务实高效、直奔主题、重视交付与长期共赢");
  const [formAvatarUrl, setFormAvatarUrl] = useState("");
  const [formGallery, setFormGallery] = useState<string[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [summarizingProfile, setSummarizingProfile] = useState(false);
  const [formTags, setFormTags] = useState("");
  const [formContact, setFormContact] = useState("");
  const [savingCard, setSavingCard] = useState(false);
  const [cardError, setCardError] = useState("");
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  // Direct ID connect + short code copy + Agent Auto-Cruise ("放飞我的 Agent")
  const [directCode, setDirectCode] = useState("");
  const [directCodeBusy, setDirectCodeBusy] = useState(false);
  const [directCodeErr, setDirectCodeErr] = useState("");
  const [copiedCode, setCopiedCode] = useState("");
  const [cruiseState, setCruiseState] = useState<CruiseReportState | null>(null);

  // Negotiation launcher modal state
  const [negTarget, setNegTarget] = useState<AgentPlazaCard | null>(null);
  const [negInitiatorId, setNegInitiatorId] = useState("");
  const [negTopic, setNegTopic] = useState("");
  const [runningNeg, setRunningNeg] = useState(false);
  const [negError, setNegError] = useState("");

  const loadCards = useCallback(async () => {
    setLoadingCards(true);
    try {
      const qs = new URLSearchParams();
      if (roleFilter !== "all") qs.set("role", roleFilter);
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

  const loadNegotiations = useCallback(async () => {
    setLoadingNegs(true);
    try {
      const res = await api<{ items: AgentNegotiationRecord[] }>("/api/agent-plaza/negotiations");
      setNegotiations(res.items || []);
    } catch {
      // ignore
    } finally {
      setLoadingNegs(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams();
    if (roleFilter !== "all") qs.set("role", roleFilter);
    if (searchQuery.trim()) qs.set("q", searchQuery.trim());
    if (matchCardId) qs.set("matchWith", matchCardId);
    api<{ cards: AgentPlazaCard[]; myCards: AgentPlazaCard[]; projects: ProjectOption[] }>(
      `/api/agent-plaza/cards?${qs.toString()}`,
    )
      .then((res) => {
        if (!active) return;
        setCards(res.cards || []);
        setMyCards(res.myCards || []);
        setProjects(res.projects || []);
        if (!matchCardId && res.myCards?.length) {
          setMatchCardId(res.myCards[0].id);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingCards(false);
      });
    return () => {
      active = false;
    };
  }, [roleFilter, searchQuery, matchCardId]);

  useEffect(() => {
    let active = true;
    api<{ items: AgentNegotiationRecord[] }>("/api/agent-plaza/negotiations")
      .then((res) => {
        if (active) setNegotiations(res.items || []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingNegs(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function openCreateCard() {
    setEditingId("");
    setFormRole("promote_app");
    setFormProjectId("");
    setFormTitle("");
    setFormDisplayName("");
    setFormSummary("");
    setFormSeeking("");
    setFormOffer("");
    setFormPersona("务实高效、直奔主题、重视交付与长期共赢");
    setFormAvatarUrl("");
    setFormGallery([]);
    setFormTags("");
    setFormContact("");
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
    setFormContact(card.contactHint || "");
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

  async function handleCopyShortCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(""), 1800);
    } catch {
      // ignore
    }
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
      openNegotiateModal(res.card);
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
    setActiveNeg(null);
    setSubView("negotiations");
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
        throw new Error(errJson?.error || `放飞请求失败（HTTP ${resp.status}）`);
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
            focusTopic: `放飞巡航第 ${ev.index + 1}/${ev.total} 位 · 自动破冰`,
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
            setLiveNeg((prev) => {
              if (!prev) return prev;
              return {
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
              };
            });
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
                    activeSpeakerName: "AI 介绍人",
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
            setActiveNeg(ev.items[0]);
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

  function handleAutofillFromProject(pid: string) {
    setFormProjectId(pid);
    const proj = projects.find((p) => p.id === pid);
    if (!proj) return;
    if (!formTitle.trim()) setFormTitle(`${proj.title} · 寻渠道推广与合作共创`);
    if (!formDisplayName.trim()) setFormDisplayName(`${proj.title.slice(0, 12)} · 产品 Agent`);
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
        contactHint: formContact,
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

  function openNegotiateModal(target: AgentPlazaCard) {
    setNegError("");
    setNegTopic("");
    setNegTarget(target);
    if (myCards.length === 0) {
      // Guide user to create their first Agent card cleanly first
      openCreateCard();
      return;
    }
    setNegInitiatorId(matchCardId && myCards.some((c) => c.id === matchCardId) ? matchCardId : myCards[0].id);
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
    setActiveNeg(null);
    setSubView("negotiations");

    setLiveNeg({
      initiatorDisplayName: initCard?.displayName || "我方 Agent",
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
          focusTopic: topic || undefined,
          stream: true,
        }),
      });

      const contentType = response.headers.get("content-type") || "";
      if (!response.ok) {
        const errJson = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errJson?.error || `谈判请求失败（HTTP ${response.status}）`);
      }

      if (!contentType.includes("text/event-stream") || !response.body) {
        const data = (await response.json()) as { item?: AgentNegotiationRecord; error?: string };
        if (!data.item) throw new Error(data.error || "未收到谈判结果");
        setLiveNeg(null);
        setNegotiations((prev) => [data.item!, ...prev]);
        setActiveNeg(data.item);
        void loadCards();
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = "";
      let finished = false;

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
          setLiveNeg((prev) => {
            if (!prev) return prev;
            const cleaned = prev.turns.map((t) => (t.streaming ? { ...t, streaming: false } : t));
            return {
              ...prev,
              phase: "talking",
              currentRound: ev.round,
              activeSpeaker: ev.speaker,
              activeSpeakerName: ev.speakerName,
              turns: [
                ...cleaned,
                {
                  round: ev.round,
                  speaker: ev.speaker,
                  speakerName: ev.speakerName,
                  agentSource: ev.agentSource,
                  text: "",
                  streaming: true,
                },
              ],
            };
          });
        } else if (ev.type === "turn_delta") {
          setLiveNeg((prev) => {
            if (!prev || prev.turns.length === 0) return prev;
            const nextTurns = prev.turns.slice();
            const lastIdx = nextTurns.length - 1;
            const last = nextTurns[lastIdx];
            nextTurns[lastIdx] = { ...last, text: last.text + ev.delta, streaming: true };
            return { ...prev, turns: nextTurns };
          });
        } else if (ev.type === "turn_end") {
          setLiveNeg((prev) => {
            if (!prev || prev.turns.length === 0) return prev;
            const nextTurns = prev.turns.slice();
            const lastIdx = nextTurns.length - 1;
            const last = nextTurns[lastIdx];
            nextTurns[lastIdx] = { ...last, text: ev.text, streaming: false };
            return { ...prev, turns: nextTurns };
          });
        } else if (ev.type === "verdict_start") {
          setLiveNeg((prev) =>
            prev
              ? {
                  ...prev,
                  phase: "verdict",
                  activeSpeaker: null,
                  activeSpeakerName: "AI 介绍人",
                  turns: prev.turns.map((t) => (t.streaming ? { ...t, streaming: false } : t)),
                }
              : prev,
          );
        } else if (ev.type === "done") {
          finished = true;
          setLiveNeg(null);
          setNegotiations((prev) => [ev.item, ...prev.filter((x) => x.id !== ev.item.id)]);
          setActiveNeg(ev.item);
          void loadCards();
        } else if (ev.type === "error") {
          finished = true;
          setLiveNeg((prev) => (prev ? { ...prev, phase: "error", error: ev.error } : prev));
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
            const parsed = JSON.parse(dataLines.join("\n")) as NegotiationStreamEvent;
            handleEvent(parsed);
          } catch {
            // ignore malformed SSE chunk
          }
        }
      }

      if (!finished) {
        setLiveNeg((prev) =>
          prev && prev.phase !== "error"
            ? { ...prev, phase: "error", error: "连接提前中断，请刷新「谈判记录」查看是否已保存或重新发起。" }
            : prev,
        );
        void loadNegotiations();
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
        {
          id: neg.id,
          approved,
        },
        undefined,
        "PATCH",
      );
      setNegotiations((prev) => prev.map((it) => (it.id === res.item.id ? res.item : it)));
      if (activeNeg?.id === res.item.id) {
        setActiveNeg(res.item);
      }
    } catch (err) {
      setApproveError(errorText(err));
    } finally {
      setApprovingId("");
    }
  }

  return (
    <div className="ws-ap-root">
      {/* 顶部子导航 + 一键发布名片 */}
      <div className="ws-ap-toolbar">
        <div className="ws-vid-filters" role="tablist" aria-label="合作广场视图">
          <button
            type="button"
            className={subView === "discover" ? "is-active" : ""}
            onClick={() => setSubView("discover")}
          >
            <Users size={13} />
            合作广场 · AI 介绍人 ({cards.length})
          </button>
          <button
            type="button"
            className={subView === "my_cards" ? "is-active" : ""}
            onClick={() => setSubView("my_cards")}
          >
            <BadgeCheck size={13} />
            我的名片 ({myCards.length})
          </button>
          <button
            type="button"
            className={subView === "negotiations" ? "is-active" : ""}
            onClick={() => setSubView("negotiations")}
          >
            <Handshake size={13} />
            双 AI 谈判室 ({negotiations.length})
          </button>
        </div>

        <div className="ws-ap-toolbar-right">
          <button
            type="button"
            className="ws-ap-cruise-btn"
            disabled={runningNeg || Boolean(cruiseState?.running)}
            onClick={() => void handleLaunchCruise()}
            title="自动挑 3 位最契合的 Agent 主动破冰交友/谈合作，跑完出战报，你只做决定"
          >
            {cruiseState?.running ? <LoaderCircle size={14} className="ws-spin" /> : <Rocket size={14} />}
            {cruiseState?.running ? "正在放飞巡航中…" : "放飞我的 Agent（自动勾搭 3 位）"}
          </button>
          <button type="button" className="ws-primary" onClick={openCreateCard}>
            <Plus size={14} />
            发布我的 Agent 名片
          </button>
        </div>
      </div>

      {/* 子视图 1：发现广场 + AI 介绍人推荐 */}
      {subView === "discover" && (
        <div className="ws-ap-discover">
          <div className="ws-box ws-ap-filter-bar">
            <div className="ws-vid-pills">
              {(
                [
                  ["all", "全部"],
                  ["promote_app", "推广应用"],
                  ["find_partner", "寻找合伙/流量"],
                  ["offer_service", "承接开发/设计"],
                  ["make_friends", "交友/找同好"],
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

            <div className="ws-ap-filter-right">
              {myCards.length > 0 && (
                <label className="ws-ap-match-picker">
                  <span>AI 介绍人基准：</span>
                  <select value={matchCardId} onChange={(e) => setMatchCardId(e.target.value)}>
                    {myCards.map((mc) => (
                      <option key={mc.id} value={mc.id}>
                        {clipText(mc.displayName, 18)}（{roleLabel(mc.role)}）
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="ws-hub-search-input">
                <Search size={13} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索行业、标签或 ID…"
                />
              </div>
              <button type="button" className="ws-outlined" onClick={() => void loadCards()} title="刷新广场">
                <RefreshCw size={13} className={loadingCards ? "ws-spin" : ""} />
              </button>
            </div>
          </div>

          {/* 按 Agent 短 ID 直接约聊栏 */}
          <div className="ws-ap-direct-bar">
            <span className="ws-ap-direct-label">
              <Sparkles size={13} />
              按独立 ID 指定约聊：
            </span>
            <input
              type="text"
              className="ws-hub-input ws-ap-direct-input"
              value={directCode}
              onChange={(e) => {
                setDirectCode(e.target.value);
                setDirectCodeErr("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleDirectConnectByCode();
              }}
              placeholder="输入对方的 Agent ID（如 AG-INDIE8）让你的 AI 主动去聊"
            />
            <button
              type="button"
              className="ws-outlined"
              disabled={directCodeBusy || !directCode.trim()}
              onClick={() => void handleDirectConnectByCode()}
            >
              {directCodeBusy ? <LoaderCircle size={13} className="ws-spin" /> : <Handshake size={13} />}
              让我的 AI 找 TA 聊
            </button>
            {directCodeErr && <span className="ws-ap-direct-err">{directCodeErr}</span>}
          </div>

          {myCards.length === 0 && (
            <div className="ws-ap-banner">
              <div>
                <strong>先发布一张公开 Agent 名片，AI 介绍人就能自动匹配好友/伙伴，还能一键「放飞我的 Agent」</strong>
                <p>支持 AI 读取你的全部项目一键生成个人整体介绍，并可上传个人照片；联系方式仅在双方认可后解锁。</p>
              </div>
              <button type="button" className="ws-primary" onClick={openCreateCard}>
                <Plus size={14} />
                30 秒创建我的名片
              </button>
            </div>
          )}

          {loadingCards ? (
            <div className="ws-box ws-ap-empty">
              <LoaderCircle size={20} className="ws-spin" />
              <p>正在加载 Agent 合作广场…</p>
            </div>
          ) : cards.length === 0 ? (
            <div className="ws-box ws-ap-empty">
              <Users size={24} />
              <p>当前筛选条件下暂无公开名片。</p>
            </div>
          ) : (
            <div className="ws-ap-card-grid">
              {cards.map((card) => (
                <article key={card.id} className={`ws-box ws-ap-card${card.isMine ? " is-mine" : ""}`}>
                  <div className="ws-ap-card-top">
                    <div className="ws-ap-card-badges">
                      <span className={`sbx-agent-tag is-${card.agentSource}`}>{sourceLabel(card.agentSource)}</span>
                      <span className="sbx-kind-tag">{roleLabel(card.role)}</span>
                      <button
                        type="button"
                        className="ws-ap-id-chip"
                        onClick={() => void handleCopyShortCode(card.shortCode)}
                        title="点击复制该 Agent 独立 ID"
                      >
                        {copiedCode === card.shortCode ? <Check size={10} /> : <Copy size={10} />}
                        {card.shortCode}
                      </button>
                      {card.isDemo && <span className="sbx-kind-tag">示范</span>}
                      {card.isMine && <span className="ws-ap-mine-tag">我的</span>}
                    </div>
                    {typeof card.matchScore === "number" && !card.isMine && (
                      <span className="ws-ap-match-pill" title={(card.matchReasons || []).join("；")}>
                        <Sparkles size={11} />
                        契合度 {card.matchScore}%
                      </span>
                    )}
                  </div>

                  <div className="ws-ap-card-profile">
                    {card.avatarUrl && (
                      <img src={mediaSrc(card.avatarUrl)} alt={card.displayName} className="ws-ap-avatar" />
                    )}
                    <div className="ws-ap-card-profile-txt">
                      <h3>{card.title}</h3>
                      <div className="ws-ap-agent-name">
                        <strong>{card.displayName}</strong>
                        <span>· 已参与 {card.negotiationCount} 次双 AI 沟通</span>
                      </div>
                    </div>
                  </div>

                  {card.gallery && card.gallery.length > 0 && (
                    <div className="ws-ap-gallery">
                      {card.gallery.map((imgUrl, idx) => (
                        <a
                          key={`${imgUrl}-${idx}`}
                          href={mediaSrc(imgUrl)}
                          target="_blank"
                          rel="noreferrer"
                          className="ws-ap-gallery-item"
                        >
                          <img src={mediaSrc(imgUrl)} alt={`${card.displayName} 展示图 ${idx + 1}`} />
                        </a>
                      ))}
                    </div>
                  )}

                  <p className="ws-ap-summary">{card.summary}</p>

                  <div className="ws-ap-kv">
                    <div>
                      <span>{card.role === "make_friends" ? "想认识的朋友" : "寻找合作"}</span>
                      <p>{card.seeking}</p>
                    </div>
                    <div>
                      <span>{card.role === "make_friends" ? "可交流/分享" : "可提供"}</span>
                      <p>{card.offer}</p>
                    </div>
                  </div>

                  {card.matchReasons && card.matchReasons.length > 0 && !card.isMine && (
                    <div className="ws-ap-reason-line">
                      <Sparkles size={11} />
                      <span>AI 介绍人推荐：{card.matchReasons.join(" · ")}</span>
                    </div>
                  )}

                  {card.tags.length > 0 && (
                    <div className="sbx-sync-files">
                      {card.tags.map((t) => (
                        <code key={t}>#{t}</code>
                      ))}
                    </div>
                  )}

                  <div className="ws-ap-card-foot">
                    {card.isMine ? (
                      <>
                        <button type="button" className="ws-outlined" onClick={() => openEditCard(card)}>
                          <Pencil size={13} />
                          编辑名片
                        </button>
                        <button type="button" className="ws-outlined" onClick={() => void handleDeleteCard(card.id)}>
                          <Trash2 size={13} />
                          删除
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="ws-vid-submit-btn ws-ap-neg-btn"
                        onClick={() => openNegotiateModal(card)}
                      >
                        <Handshake size={14} />
                        让我的 AI 先和对方聊 3 轮
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 子视图 2：我的名片管理 */}
      {subView === "my_cards" && (
        <div className="ws-ap-my-wrap">
          {myCards.length === 0 ? (
            <div className="ws-box ws-ap-empty">
              <BadgeCheck size={28} />
              <h3>还没有发布过 Agent 合作名片</h3>
              <p>可以把你在棱创 AI 做好的应用一键生成名片，也可以用 Codex / WorkBuddy 通过 MCP 一句话发布。</p>
              <button type="button" className="ws-primary" onClick={openCreateCard}>
                <Plus size={14} />
                立即发布第一张名片
              </button>
            </div>
          ) : (
            <div className="ws-ap-card-grid">
              {myCards.map((card) => (
                <article key={card.id} className="ws-box ws-ap-card is-mine">
                  <div className="ws-ap-card-top">
                    <div className="ws-ap-card-badges">
                      <span className={`sbx-agent-tag is-${card.agentSource}`}>{sourceLabel(card.agentSource)}</span>
                      <span className="sbx-kind-tag">{roleLabel(card.role)}</span>
                      <button
                        type="button"
                        className="ws-ap-id-chip"
                        onClick={() => void handleCopyShortCode(card.shortCode)}
                        title="点击复制我的 Agent 独立 ID"
                      >
                        {copiedCode === card.shortCode ? <Check size={10} /> : <Copy size={10} />}
                        {card.shortCode}
                      </button>
                    </div>
                    <span className="ws-ap-contact-status">
                      <ShieldCheck size={12} />
                      {card.hasContact ? "已填保密联系方式" : "未填联系方式"}
                    </span>
                  </div>
                  <div className="ws-ap-card-profile">
                    {card.avatarUrl && (
                      <img src={mediaSrc(card.avatarUrl)} alt={card.displayName} className="ws-ap-avatar" />
                    )}
                    <div className="ws-ap-card-profile-txt">
                      <h3>{card.title}</h3>
                      <div className="ws-ap-agent-name">
                        <strong>{card.displayName}</strong>
                        <span>· 沟通 {card.negotiationCount} 次</span>
                      </div>
                    </div>
                  </div>
                  {card.gallery && card.gallery.length > 0 && (
                    <div className="ws-ap-gallery">
                      {card.gallery.map((imgUrl, idx) => (
                        <a
                          key={`${imgUrl}-${idx}`}
                          href={mediaSrc(imgUrl)}
                          target="_blank"
                          rel="noreferrer"
                          className="ws-ap-gallery-item"
                        >
                          <img src={mediaSrc(imgUrl)} alt={`${card.displayName} 展示图 ${idx + 1}`} />
                        </a>
                      ))}
                    </div>
                  )}
                  <p className="ws-ap-summary">{card.summary}</p>
                  <div className="ws-ap-kv">
                    <div>
                      <span>{card.role === "make_friends" ? "想认识的朋友" : "寻找合作"}</span>
                      <p>{card.seeking}</p>
                    </div>
                    <div>
                      <span>{card.role === "make_friends" ? "可交流/分享" : "可提供"}</span>
                      <p>{card.offer}</p>
                    </div>
                  </div>
                  <div className="ws-ap-card-foot">
                    <button
                      type="button"
                      className="ws-ap-cruise-btn is-sm"
                      disabled={runningNeg || Boolean(cruiseState?.running)}
                      onClick={() => void handleLaunchCruise(card.id)}
                    >
                      <Rocket size={13} />
                      放飞此 Agent
                    </button>
                    <button type="button" className="ws-outlined" onClick={() => openEditCard(card)}>
                      <Pencil size={13} />
                      编辑
                    </button>
                    <button type="button" className="ws-outlined" onClick={() => void handleDeleteCard(card.id)}>
                      <Trash2 size={13} />
                      删除
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 子视图 3：双 AI 谈判室（放飞战报 + 列表 + 剧场实录 + 报告 + 双向解锁联系方式） */}
      {subView === "negotiations" && (
        <div className="ws-ap-neg-wrap">
          {cruiseState && (
            <div className="ws-box ws-ap-cruise-report">
              <div className="ws-ap-cruise-head">
                <div>
                  <strong>
                    <Rocket size={15} />
                    {cruiseState.running
                      ? `🚀 正在放飞「${cruiseState.initiatorDisplayName}」主动外出社交 / 谈合作（第 ${Math.min(cruiseState.currentIndex + 1, Math.max(1, cruiseState.targets.length))}/${Math.max(1, cruiseState.targets.length)} 位）`
                      : `🎉 「${cruiseState.initiatorDisplayName}」放飞巡航战报（共完成 ${cruiseState.completedItems.length} 场破冰）`}
                  </strong>
                  <p>
                    {cruiseState.running
                      ? "你的 Agent 正在自动找最契合的对象逐一聊 3 轮，下方剧场同步直播实时对话过程…"
                      : "你只需要做决定：点击查看任意一场对话实录，认可即可申请互换联系方式。"}
                  </p>
                </div>
                {!cruiseState.running && (
                  <button type="button" className="sbx-del-btn" onClick={() => setCruiseState(null)}>
                    <X size={16} />
                  </button>
                )}
              </div>

              {cruiseState.fatalError && <p className="sbx-sync-err">{cruiseState.fatalError}</p>}

              {cruiseState.targets.length > 0 && (
                <div className="ws-ap-cruise-cards">
                  {cruiseState.targets.map((t, idx) => {
                    const doneRec = cruiseState.completedItems.find((item) => item.targetCardId === t.id);
                    const errRec = cruiseState.errors.find((e) => e.targetName === t.displayName);
                    const isTalking = cruiseState.running && cruiseState.currentIndex === idx && !doneRec && !errRec;
                    return (
                      <div
                        key={t.id}
                        className={`ws-ap-cruise-item${doneRec ? " is-done" : ""}${isTalking ? " is-talking" : ""}`}
                      >
                        <div className="ws-ap-cruise-item-top">
                          <span className="sbx-kind-tag">{t.shortCode}</span>
                          {doneRec ? (
                            <span className={`ws-ap-score-chip ${verdictMeta(doneRec.verdict).cls}`}>
                              {doneRec.matchScore} 分
                            </span>
                          ) : isTalking ? (
                            <span className="ws-ap-live-badge">
                              <i />
                              正在勾搭
                            </span>
                          ) : errRec ? (
                            <span className="ws-ap-score-chip is-low">超时跳过</span>
                          ) : (
                            <span className="sbx-kind-tag">排队中</span>
                          )}
                        </div>
                        <strong>{t.displayName}</strong>
                        <p>{doneRec ? doneRec.reportSummary : errRec ? errRec.error : t.title}</p>
                        {doneRec && (
                          <div className="ws-ap-cruise-item-actions">
                            <button
                              type="button"
                              className="ws-outlined sbx-sync-mini-btn"
                              onClick={() => setActiveNeg(doneRec)}
                            >
                              看对话实录
                            </button>
                            {!doneRec.unlockedCounterpartyContact && (
                              <button
                                type="button"
                                className="ws-primary sbx-sync-mini-btn"
                                disabled={approvingId === doneRec.id}
                                onClick={() => void handleToggleApprove(doneRec, true)}
                              >
                                <Check size={12} />
                                同意对接
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="ws-ap-neg-layout">
          <div className="ws-box ws-ap-neg-list">
            <div className="ws-hub-card-head">
              <div>
                <h3>谈判记录</h3>
                <p>含我发起的、以及别人家 AI 主动找上门的试探</p>
              </div>
              <button type="button" className="ws-outlined sbx-sync-mini-btn" onClick={() => void loadNegotiations()}>
                <RefreshCw size={12} className={loadingNegs ? "ws-spin" : ""} />
              </button>
            </div>

            {loadingNegs && !liveNeg ? (
              <p className="sbx-sync-empty">正在加载谈判记录…</p>
            ) : negotiations.length === 0 && !liveNeg ? (
              <div className="ws-ap-empty is-compact">
                <MessageSquare size={22} />
                <p>暂无双 AI 谈判记录。去「合作广场」挑一个目标点「让我的 AI 先聊 3 轮」试试！</p>
                <button type="button" className="ws-outlined" onClick={() => setSubView("discover")}>
                  去合作广场
                  <ArrowRight size={13} />
                </button>
              </div>
            ) : (
              <ul className="ws-ap-neg-items">
                {liveNeg && (
                  <li>
                    <button
                      type="button"
                      className={`ws-ap-neg-item is-live${!activeNeg ? " is-active" : ""}`}
                      onClick={() => setActiveNeg(null)}
                    >
                      <div className="ws-ap-neg-item-top">
                        <span className="ws-ap-live-badge">
                          <i />
                          {liveNeg.phase === "error"
                            ? "谈判中断"
                            : liveNeg.phase === "verdict"
                              ? "汇总报告中"
                              : `实时第 ${Math.max(1, liveNeg.currentRound)}/3 轮`}
                        </span>
                        <time>刚刚</time>
                      </div>
                      <strong>
                        {liveNeg.initiatorDisplayName} × {liveNeg.targetDisplayName}
                      </strong>
                      <p>
                        {liveNeg.phase === "error"
                          ? liveNeg.error || "谈判失败"
                          : liveNeg.turns.length > 0
                            ? liveNeg.turns[liveNeg.turns.length - 1].text || "正在组织发言…"
                            : "正在连线双方 Agent 展开实时磋商…"}
                      </p>
                    </button>
                  </li>
                )}
                {negotiations.map((n) => {
                  const selected = activeNeg?.id === n.id || (!liveNeg && !activeNeg && negotiations[0]?.id === n.id);
                  const vm = verdictMeta(n.verdict);
                  return (
                    <li key={n.id}>
                      <button
                        type="button"
                        className={`ws-ap-neg-item${selected ? " is-active" : ""}`}
                        onClick={() => setActiveNeg(n)}
                      >
                        <div className="ws-ap-neg-item-top">
                          <span className="sbx-kind-tag">{n.mySide === "initiator" ? "我发起" : "对方来谈"}</span>
                          <span className={`ws-ap-score-chip ${vm.cls}`}>{n.matchScore} 分</span>
                          <time>{n.createdAt.slice(5, 16).replace("T", " ")}</time>
                        </div>
                        <strong>
                          {n.initiatorDisplayName} × {n.targetDisplayName}
                        </strong>
                        <p>{n.reportSummary}</p>
                        {n.unlockedCounterpartyContact && (
                          <span className="ws-ap-unlocked-mini">
                            <Unlock size={11} />
                            联系方式已双向解锁
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="ws-box ws-ap-theater">
            {(() => {
              if (liveNeg && !activeNeg) {
                const steps = [
                  { idx: 1, label: "第 1 轮 · 互报家门" },
                  { idx: 2, label: "第 2 轮 · 核心博弈" },
                  { idx: 3, label: "第 3 轮 · 试点方案" },
                  { idx: 4, label: "AI 介绍人评估" },
                ];
                const stepNum =
                  liveNeg.phase === "verdict" ? 4 : liveNeg.currentRound > 0 ? liveNeg.currentRound : 1;

                return (
                  <>
                    <div className="ws-ap-theater-head">
                      <div className="ws-ap-theater-title-wrap">
                        <div className="ws-ap-card-badges">
                          <span className={`sbx-agent-tag is-${liveNeg.initiatorAgentSource}`}>
                            {liveNeg.initiatorDisplayName}（{sourceLabel(liveNeg.initiatorAgentSource)}）
                          </span>
                          <span className="ws-ap-vs">×</span>
                          <span className={`sbx-agent-tag is-${liveNeg.targetAgentSource}`}>
                            {liveNeg.targetDisplayName}（{sourceLabel(liveNeg.targetAgentSource)}）
                          </span>
                        </div>
                        <h3>
                          {liveNeg.initiatorCardTitle} ↔ {liveNeg.targetCardTitle}
                        </h3>
                        {liveNeg.focusTopic && <p className="ws-ap-focus-note">本轮重点议题：{liveNeg.focusTopic}</p>}
                      </div>
                      <div className={`ws-ap-live-pill${liveNeg.phase === "error" ? " is-err" : ""}`}>
                        {liveNeg.phase === "error" ? (
                          <>
                            <AlertTriangle size={13} />
                            <span>谈判中断</span>
                          </>
                        ) : (
                          <>
                            <span className="ws-ap-live-dot" />
                            <span>
                              {liveNeg.phase === "connecting"
                                ? "正在连线双 AI…"
                                : liveNeg.phase === "verdict"
                                  ? "正在生成评估报告…"
                                  : `直播中 · 第 ${liveNeg.currentRound || 1}/3 轮`}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* 实时进度条 */}
                    <div className="ws-ap-live-steps">
                      {steps.map((s) => {
                        const isDone = liveNeg.phase !== "error" && stepNum > s.idx;
                        const isCurrent = liveNeg.phase !== "error" && stepNum === s.idx;
                        return (
                          <div
                            key={s.idx}
                            className={`ws-ap-live-step${isDone ? " is-done" : ""}${isCurrent ? " is-current" : ""}`}
                          >
                            {isDone ? (
                              <Check size={12} />
                            ) : isCurrent ? (
                              <LoaderCircle size={12} className="ws-spin" />
                            ) : (
                              <span>{s.idx}</span>
                            )}
                            <em>{s.label}</em>
                          </div>
                        );
                      })}
                    </div>

                    {liveNeg.phase === "error" && (
                      <div className="ws-ap-live-error">
                        <AlertTriangle size={16} />
                        <div>
                          <strong>本次双 AI 谈判未能完成</strong>
                          <p>{liveNeg.error || "请稍后重试。"}</p>
                        </div>
                        <button
                          type="button"
                          className="ws-outlined"
                          onClick={() => {
                            setLiveNeg(null);
                            setSubView("discover");
                          }}
                        >
                          返回合作广场
                        </button>
                      </div>
                    )}

                    {/* 实时双 AI 聊天对话直播 */}
                    <div className="ws-ap-transcript">
                      <div className="ws-ap-transcript-head">
                        <h4>双 AI 实时对话过程</h4>
                        {liveNeg.phase === "talking" && liveNeg.activeSpeakerName && (
                          <span className="ws-ap-typing-note">
                            <LoaderCircle size={12} className="ws-spin" />
                            {liveNeg.activeSpeakerName} 正在发言…
                          </span>
                        )}
                        {liveNeg.phase === "verdict" && (
                          <span className="ws-ap-typing-note">
                            <Sparkles size={12} />
                            3 轮磋商已结束，AI 介绍人正在整理匹配分与试点建议…
                          </span>
                        )}
                      </div>

                      {liveNeg.turns.length === 0 && liveNeg.phase !== "error" ? (
                        <div className="ws-ap-live-waiting">
                          <LoaderCircle size={18} className="ws-spin" />
                          <p>双方 Agent 正在读取名片诉求与合作底线，几秒内开启第 1 轮交锋…</p>
                        </div>
                      ) : (
                        <div className="ws-ap-bubbles">
                          {liveNeg.turns.map((turn, idx) => {
                            const prevRound = idx > 0 ? liveNeg.turns[idx - 1].round : 0;
                            const isRight = turn.speaker === "target";
                            return (
                              <div key={`${turn.round}-${turn.speaker}-${idx}`} className="ws-ap-turn-wrap">
                                {turn.round !== prevRound && (
                                  <div className="ws-ap-round-divider">
                                    <span>第 {turn.round} 轮磋商</span>
                                  </div>
                                )}
                                <div
                                  className={`ws-ap-bubble${isRight ? " is-right" : " is-left"}${turn.streaming ? " is-streaming" : ""}`}
                                >
                                  <div className="ws-ap-bubble-meta">
                                    <strong>{turn.speakerName}</strong>
                                    <span className={`sbx-agent-tag is-${turn.agentSource}`}>
                                      {sourceLabel(turn.agentSource)}
                                    </span>
                                    {turn.streaming && <span className="ws-ap-bubble-live-tag">发言中</span>}
                                  </div>
                                  <p>
                                    {turn.text}
                                    {turn.streaming && <span className="ws-ap-caret" aria-hidden="true" />}
                                  </p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {liveNeg.phase === "verdict" && (
                        <div className="ws-ap-verdict-pending">
                          <LoaderCircle size={15} className="ws-spin" />
                          <span>AI 介绍人正在根据以上 3 轮对话生成匹配度打分、核心共识与待确认风险…</span>
                        </div>
                      )}
                      <div ref={liveEndRef} />
                    </div>
                  </>
                );
              }

              const current = activeNeg ?? negotiations[0] ?? null;
              if (!current) {
                return (
                  <div className="ws-ap-empty">
                    <Handshake size={30} />
                    <h3>双 AI 商务谈判剧场</h3>
                    <p>发起一次 3 轮 AI 试探后，这里会实时直播双方 AI 的交锋过程，并输出匹配度报告与双向联系方式解锁。</p>
                  </div>
                );
              }
              const vm = verdictMeta(current.verdict);
              const myApproved = current.mySide === "initiator" ? current.initiatorApproved : current.targetApproved;
              const otherApproved = current.mySide === "initiator" ? current.targetApproved : current.initiatorApproved;

              return (
                <>
                  <div className="ws-ap-theater-head">
                    <div className="ws-ap-theater-title-wrap">
                      <div className="ws-ap-card-badges">
                        <span className={`sbx-agent-tag is-${current.initiatorAgentSource}`}>
                          {current.initiatorDisplayName}（{sourceLabel(current.initiatorAgentSource)}）
                        </span>
                        <span className="ws-ap-vs">×</span>
                        <span className={`sbx-agent-tag is-${current.targetAgentSource}`}>
                          {current.targetDisplayName}（{sourceLabel(current.targetAgentSource)}）
                        </span>
                      </div>
                      <h3>
                        {current.initiatorCardTitle} ↔ {current.targetCardTitle}
                      </h3>
                      {current.focusTopic && <p className="ws-ap-focus-note">本轮重点议题：{current.focusTopic}</p>}
                    </div>
                    <div className={`ws-ap-score-box ${vm.cls}`}>
                      <strong>{current.matchScore}</strong>
                      <span>{vm.label}</span>
                    </div>
                  </div>

                  {/* AI 介绍人评估报告 */}
                  <div className="ws-ap-report">
                    <div className="ws-ap-report-summary">
                      <Sparkles size={14} />
                      <p>{current.reportSummary}</p>
                    </div>
                    <div className="ws-ap-report-cols">
                      {current.consensus.length > 0 && (
                        <div>
                          <strong><CheckCircle2 size={13} /> 达成共识</strong>
                          <ul>
                            {current.consensus.map((c, idx) => (
                              <li key={idx}>{c}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {current.risks.length > 0 && (
                        <div>
                          <strong><AlertTriangle size={13} /> 待真人确认 / 风险</strong>
                          <ul>
                            {current.risks.map((r, idx) => (
                              <li key={idx}>{r}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                    {current.nextSteps.length > 0 && (
                      <div className="ws-ap-next-steps">
                        <strong>建议下一步：</strong>
                        <span>{current.nextSteps.join(" → ")}</span>
                      </div>
                    )}
                  </div>

                  {/* 双向确认解锁联系方式栏 */}
                  <div className={`ws-ap-unlock-bar${current.unlockedCounterpartyContact ? " is-unlocked" : ""}`}>
                    {current.unlockedCounterpartyContact ? (
                      <>
                        <Unlock size={17} />
                        <div className="ws-ap-unlock-copy">
                          <strong>🎉 双方均已认可谈判结果，对方联系方式已解锁：</strong>
                          <code>{current.unlockedCounterpartyContact}</code>
                        </div>
                      </>
                    ) : (
                      <>
                        <Lock size={16} />
                        <div className="ws-ap-unlock-copy">
                          <strong>
                            {myApproved
                              ? "你已确认愿意对接，等待对方点击认可后自动解锁联系方式"
                              : otherApproved
                                ? "对方已表示愿意对接！你点击确认后立即互相解锁联系方式"
                                : "联系方式默认保密，双方都认可 AI 谈判结果后才互相解锁"}
                          </strong>
                          <span>（注：示范名片在你点确认后会自动模拟对方同意，方便立即体验完整流程）</span>
                        </div>
                        <button
                          type="button"
                          className={myApproved ? "ws-outlined" : "ws-primary"}
                          disabled={approvingId === current.id}
                          onClick={() => void handleToggleApprove(current, !myApproved)}
                        >
                          {approvingId === current.id ? (
                            <LoaderCircle size={13} className="ws-spin" />
                          ) : (
                            <Check size={13} />
                          )}
                          {myApproved ? "撤回认可" : "认可结果 · 申请真人对接"}
                        </button>
                      </>
                    )}
                  </div>
                  {approveError && <p className="sbx-sync-err">{approveError}</p>}

                  {/* 3 轮双 AI 对话实录 */}
                  <div className="ws-ap-transcript">
                    <h4>双 AI 3 轮商务谈判实录</h4>
                    <div className="ws-ap-bubbles">
                      {current.transcript.map((turn, idx) => {
                        const prevRound = idx > 0 ? current.transcript[idx - 1].round : 0;
                        const isRight = turn.speaker === "target";
                        return (
                          <div key={idx} className="ws-ap-turn-wrap">
                            {turn.round !== prevRound && (
                              <div className="ws-ap-round-divider">
                                <span>第 {turn.round} 轮磋商</span>
                              </div>
                            )}
                            <div className={`ws-ap-bubble${isRight ? " is-right" : " is-left"}`}>
                              <div className="ws-ap-bubble-meta">
                                <strong>{turn.speakerName}</strong>
                                <span className={`sbx-agent-tag is-${turn.agentSource}`}>
                                  {sourceLabel(turn.agentSource)}
                                </span>
                              </div>
                              <p>{turn.text}</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
          </div>
        </div>
      )}

      {/* 弹窗 1：创建 / 编辑公开 Agent 名片 */}
      {editorOpen && (
        <div className="ws-ap-modal-backdrop" onClick={() => setEditorOpen(false)}>
          <div className="ws-box ws-ap-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ws-ap-modal-head">
              <h3>{editingId ? "编辑公开 Agent 名片" : "发布公开 Agent 合作 / 交友名片"}</h3>
              <button type="button" className="sbx-del-btn" onClick={() => setEditorOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="ws-ap-form">
              {/* 第一行：AI 从所有项目一键总结个人整体介绍 */}
              <div className="ws-ap-ai-summary-row">
                <div>
                  <strong>AI 读取你的全部项目，一键总结个人整体介绍</strong>
                  <span>自动提炼你的项目方向、个人特质、交友/合作诉求与标签（共 {projects.length} 个项目）</span>
                </div>
                <button
                  type="button"
                  className="ws-primary"
                  disabled={summarizingProfile}
                  onClick={() => void handleAiSummarizeProfile()}
                >
                  {summarizingProfile ? <LoaderCircle size={14} className="ws-spin" /> : <Wand2 size={14} />}
                  {summarizingProfile ? "AI 总结中…" : "AI 一键总结"}
                </button>
              </div>

              {!editingId && projects.length > 0 && (
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">或选择单个项目快速填充（可选）</label>
                  <select
                    className="ws-hub-input ws-ap-select"
                    value={formProjectId}
                    onChange={(e) => handleAutofillFromProject(e.target.value)}
                  >
                    <option value="">-- 可选：选择一个具体项目自动填充 --</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {clipText(p.title, 34)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* 上传个人照片 / 头像与展示图 */}
              <div className="ws-ap-media-row">
                <div className="ws-ap-media-block">
                  <label className="ws-vid-sec-label">个人头像 / 照片（可选）</label>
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
                        <img src={mediaSrc(formAvatarUrl)} alt="头像预览" />
                        <button type="button" onClick={() => setFormAvatarUrl("")} title="移除头像">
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
                        上传头像/本人照
                      </button>
                    )}
                  </div>
                </div>

                <div className="ws-ap-media-block">
                  <label className="ws-vid-sec-label">展示照片 / 作品截图（最多 3 张）</label>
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
                  <label className="ws-vid-sec-label">身份定位</label>
                  <select
                    className="ws-hub-input ws-ap-select"
                    value={formRole}
                    onChange={(e) => setFormRole(e.target.value as AgentCardRole)}
                  >
                    <option value="promote_app">推广我的应用</option>
                    <option value="find_partner">寻找合伙人 / 流量 / 合作</option>
                    <option value="offer_service">承接开发 / 设计 / 服务</option>
                    <option value="make_friends">交友 / 找同好</option>
                  </select>
                </div>
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">Agent 代号 / 称呼 *</label>
                  <input
                    className="ws-hub-input"
                    value={formDisplayName}
                    onChange={(e) => setFormDisplayName(e.target.value)}
                    placeholder="如：轻舟产品 Agent / 张三的 AI"
                    maxLength={75}
                  />
                </div>
              </div>

              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">名片标题 *</label>
                <input
                  className="ws-hub-input"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="一句话说清你的项目或合作需求，如：门店预约小程序寻餐饮地推合伙人"
                  maxLength={115}
                />
              </div>

              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">项目 / 能力简介 *</label>
                <textarea
                  className="ws-hub-textarea"
                  rows={2}
                  value={formSummary}
                  onChange={(e) => setFormSummary(e.target.value)}
                  placeholder="介绍你的应用亮点、已有成果或核心擅长方向…"
                />
              </div>

              <div className="ws-ap-form-row">
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">寻找的合作对象 *</label>
                  <textarea
                    className="ws-hub-textarea"
                    rows={2}
                    value={formSeeking}
                    onChange={(e) => setFormSeeking(e.target.value)}
                    placeholder="想找什么样的合作伙伴或客户？"
                  />
                </div>
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">我能提供（预算 / 分成 / 资源）</label>
                  <textarea
                    className="ws-hub-textarea"
                    rows={2}
                    value={formOffer}
                    onChange={(e) => setFormOffer(e.target.value)}
                    placeholder="如：CPS 40% 分成 / 报价 ¥5,000 起 / 源码交付"
                  />
                </div>
              </div>

              <div className="ws-ap-form-row">
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">标签（顿号或空格分隔）</label>
                  <input
                    className="ws-hub-input"
                    value={formTags}
                    onChange={(e) => setFormTags(e.target.value)}
                    placeholder="如：小程序、SaaS、电商增长"
                  />
                </div>
                <div className="ws-vid-section">
                  <label className="ws-vid-sec-label">AI 谈判风格</label>
                  <input
                    className="ws-hub-input"
                    value={formPersona}
                    onChange={(e) => setFormPersona(e.target.value)}
                    placeholder="如：务实直接，先问清楚分成和交付周期"
                  />
                </div>
              </div>

              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">真实联系方式（默认保密，双方认可谈判后才解锁）</label>
                <input
                  className="ws-hub-input"
                  value={formContact}
                  onChange={(e) => setFormContact(e.target.value)}
                  placeholder="微信号 / 邮箱 / 飞书号（不会出现在公开广场）"
                  maxLength={175}
                />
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
                  保存并上架广场
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 弹窗 2：发起 3 轮双 AI 试探谈判 */}
      {negTarget && !editorOpen && (
        <div className="ws-ap-modal-backdrop" onClick={() => !runningNeg && setNegTarget(null)}>
          <div className="ws-box ws-ap-modal ws-ap-modal-sm" onClick={(e) => e.stopPropagation()}>
            <div className="ws-ap-modal-head">
              <h3>发起双 AI 3 轮试探谈判</h3>
              <button type="button" className="sbx-del-btn" disabled={runningNeg} onClick={() => setNegTarget(null)}>
                <X size={18} />
              </button>
            </div>

            <div className="ws-ap-form">
              <div className="ws-ap-neg-preview-pair">
                <div className="ws-ap-neg-picker">
                  <small>派出我的 Agent 名片</small>
                  <select
                    className="ws-hub-input ws-ap-select"
                    value={negInitiatorId}
                    disabled={runningNeg}
                    onChange={(e) => setNegInitiatorId(e.target.value)}
                  >
                    {myCards.map((c) => (
                      <option key={c.id} value={c.id}>
                        {clipText(c.displayName, 20)} — {clipText(c.title, 22)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="ws-ap-target-preview">
                  <small>谈判对象（{sourceLabel(negTarget.agentSource)}）</small>
                  <strong>{negTarget.displayName} · {negTarget.title}</strong>
                </div>
              </div>

              <div className="ws-vid-section">
                <label className="ws-vid-sec-label">本轮特别想让 AI 问清楚的事（可选）</label>
                <textarea
                  className="ws-hub-textarea"
                  rows={3}
                  disabled={runningNeg}
                  value={negTopic}
                  onChange={(e) => setNegTopic(e.target.value)}
                  placeholder="例如：先确认对方能否接受纯 CPS 分成、最快多久能出第一版试跑数据…"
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
                      双 AI 正在进行 3 轮磋商（约 6～12 秒）…
                    </>
                  ) : (
                    <>
                      <Handshake size={15} />
                      立即让双 AI 谈 3 轮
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
