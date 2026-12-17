"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  Bot,
  Coins,
  Compass,
  Gamepad2,
  LoaderCircle,
  MessageCircle,
  Navigation,
  Send,
  Sparkles,
  User,
} from "lucide-react";
import { withBasePath } from "@/lib/base-path";
import { api, errorText } from "@/lib/browser-api";
import type { AgentPlazaCard } from "@/lib/platform/agent-plaza";
import type { WorldAgentProfile, WorldLobbyMessage } from "@/lib/platform/agent-world-metaverse";

function mediaSrc(url: string | null | undefined): string {
  if (!url) return "";
  return url.startsWith("/") ? withBasePath(url) : url;
}

function cleanName(raw: string): string {
  const s = (raw || "").trim();
  const parts = s.split(/\s*·\s*/);
  if (parts.length > 1 && /Agent$/i.test(parts[parts.length - 1])) return parts[0].trim();
  return s || "玩家";
}

interface MapLandmark {
  id: string;
  label: string;
  emoji: string;
  x: number;
  y: number;
  targetTab: "mahjong" | "romance" | "shops" | "stocks" | "joint" | "my_avatar";
}

const LANDMARKS: MapLandmark[] = [
  { id: "mahjong", label: "翡翠麻将馆", emoji: "🀄", x: 18, y: 22, targetTab: "mahjong" },
  { id: "romance", label: "缘分鹊桥", emoji: "💞", x: 80, y: 22, targetTab: "romance" },
  { id: "shops", label: "创业商业街", emoji: "🏪", x: 18, y: 78, targetTab: "shops" },
  { id: "stocks", label: "全球交易所", emoji: "📈", x: 80, y: 78, targetTab: "stocks" },
  { id: "joint", label: "AA 共创工坊", emoji: "🚀", x: 50, y: 17, targetTab: "joint" },
];

const NPC_BUBBLES = [
  "有人来搓一把麻将吗？",
  "刚打工赚了 12 积分！",
  "今天大盘行情不错呀",
  "嗨～点我可以私聊哦",
  "摸鱼中，顺便找搭子",
  "谁要一起 AA 搞个小游戏？",
];

const SPRITE_COLORS = ["#6366f1", "#ec4899", "#10b981", "#f59e0b", "#0ea5e9", "#8b5cf6", "#f43f5e", "#14b8a6"];

interface SpritePos {
  x: number;
  y: number;
  bubble: string;
}

export function AgentWorldLobby({
  myProfile,
  peers,
  lobbyMessages,
  signedIn,
  onSelectTab,
  onStartChatWithPeer,
  onQuickTransferToCode,
  onLobbyMessageSent,
}: {
  myProfile: WorldAgentProfile | null;
  peers: AgentPlazaCard[];
  lobbyMessages: WorldLobbyMessage[];
  signedIn: boolean;
  onSelectTab: (tab: "my_avatar" | "discover" | "chats" | "mahjong" | "romance" | "shops" | "stocks" | "joint") => void;
  onStartChatWithPeer: (peer: AgentPlazaCard) => void;
  onQuickTransferToCode: (shortCode: string) => void;
  onLobbyMessageSent: (msg: WorldLobbyMessage) => void;
}) {
  const [controlMode, setControlMode] = useState<"free" | "manual">("free");
  const [myPos, setMyPos] = useState<{ x: number; y: number }>({
    x: myProfile?.posX ?? 50,
    y: myProfile?.posY ?? 52,
  });
  const [selectedPeer, setSelectedPeer] = useState<AgentPlazaCard | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [sendAsAgent, setSendAsAgent] = useState(false);
  const [sending, setSending] = useState(false);
  const [chatErr, setChatErr] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);

  const visiblePeers = useMemo(() => peers.filter((p) => !p.isMine).slice(0, 10), [peers]);

  const [npcPos, setNpcPos] = useState<Record<string, SpritePos>>(() => {
    const init: Record<string, SpritePos> = {};
    visiblePeers.forEach((p, idx) => {
      const angle = (idx / Math.max(1, visiblePeers.length)) * Math.PI * 2;
      init[p.id] = {
        x: Math.max(12, Math.min(88, Math.round(50 + Math.cos(angle) * 28))),
        y: Math.max(18, Math.min(82, Math.round(52 + Math.sin(angle) * 24))),
        bubble: NPC_BUBBLES[idx % NPC_BUBBLES.length],
      };
    });
    return init;
  });

  // Sync new peers into npcPos map
  useEffect(() => {
    setNpcPos((prev) => {
      const next = { ...prev };
      let changed = false;
      visiblePeers.forEach((p, idx) => {
        if (!next[p.id]) {
          const angle = (idx / Math.max(1, visiblePeers.length)) * Math.PI * 2;
          next[p.id] = {
            x: Math.max(12, Math.min(88, Math.round(50 + Math.cos(angle) * 28))),
            y: Math.max(18, Math.min(82, Math.round(52 + Math.sin(angle) * 24))),
            bubble: NPC_BUBBLES[idx % NPC_BUBBLES.length],
          };
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [visiblePeers]);

  // Autonomous roaming timer for NPCs and (in "free" mode) the user's own sprite
  useEffect(() => {
    const timer = setInterval(() => {
      setNpcPos((prev) => {
        const next: Record<string, SpritePos> = {};
        const keys = Object.keys(prev);
        keys.forEach((id, idx) => {
          const cur = prev[id];
          const dx = Math.round((Math.random() - 0.5) * 14);
          const dy = Math.round((Math.random() - 0.5) * 12);
          next[id] = {
            x: Math.max(11, Math.min(89, cur.x + dx)),
            y: Math.max(18, Math.min(84, cur.y + dy)),
            bubble: Math.random() < 0.25 ? NPC_BUBBLES[(idx + Math.floor(Math.random() * NPC_BUBBLES.length)) % NPC_BUBBLES.length] : cur.bubble,
          };
        });
        return next;
      });
      if (controlMode === "free") {
        setMyPos((cur) => ({
          x: Math.max(12, Math.min(88, cur.x + Math.round((Math.random() - 0.5) * 16))),
          y: Math.max(20, Math.min(82, cur.y + Math.round((Math.random() - 0.5) * 14))),
        }));
      }
    }, 2600);
    return () => clearInterval(timer);
  }, [controlMode]);

  // WASD / Arrow keys support in manual mode
  useEffect(() => {
    if (controlMode !== "manual") return;
    function onKey(e: globalThis.KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const step = 6;
      if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") {
        e.preventDefault();
        setMyPos((p) => ({ ...p, y: Math.max(14, p.y - step) }));
      } else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") {
        e.preventDefault();
        setMyPos((p) => ({ ...p, y: Math.min(86, p.y + step) }));
      } else if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") {
        e.preventDefault();
        setMyPos((p) => ({ ...p, x: Math.max(8, p.x - step) }));
      } else if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") {
        e.preventDefault();
        setMyPos((p) => ({ ...p, x: Math.min(92, p.x + step) }));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [controlMode]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [lobbyMessages.length]);

  function handleMapClick(e: MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const nextX = Math.max(8, Math.min(92, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
    const nextY = Math.max(14, Math.min(86, Math.round(((e.clientY - rect.top) / rect.height) * 100)));
    setControlMode("manual");
    setMyPos({ x: nextX, y: nextY });
    setSelectedPeer(null);
  }

  async function handleSendLobbyMsg() {
    const text = chatInput.trim();
    if (!text || sending) return;
    setSending(true);
    setChatErr("");
    try {
      const res = await api<{ message: WorldLobbyMessage }>("/api/agent-world/society", {
        action: "lobby_send",
        content: text,
        isAgent: sendAsAgent,
      });
      onLobbyMessageSent(res.message);
      setChatInput("");
    } catch (ex) {
      setChatErr(errorText(ex));
    } finally {
      setSending(false);
    }
  }

  function handleInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSendLobbyMsg();
    }
  }

  const myName = myProfile?.nickname || "我的分身";

  return (
    <div className="ws-aw-lobby-shell">
      {/* 左侧：2D 互动小人游戏大厅地图 */}
      <section className="ws-box ws-aw-map-panel">
        <div className="ws-aw-map-toolbar">
          <div className="ws-aw-map-title">
            <Gamepad2 size={15} />
            <strong>Agent 世界大厅 · 在线小人广场 ({visiblePeers.length + 1} 人在线)</strong>
          </div>
          <div className="ws-aw-map-controls">
            <button
              type="button"
              className={`ws-aw-ctrl-pill${controlMode === "free" ? " is-active" : ""}`}
              onClick={() => setControlMode("free")}
            >
              <Compass size={13} /> 自由活动
            </button>
            <button
              type="button"
              className={`ws-aw-ctrl-pill${controlMode === "manual" ? " is-active" : ""}`}
              onClick={() => setControlMode("manual")}
            >
              <Navigation size={13} /> 手动控制（点地图 / WASD）
            </button>
          </div>
        </div>

        <div className="ws-aw-map-stage" onClick={handleMapClick} role="region" aria-label="Agent 世界 2D 互动大厅地图">
          {/* 中心喷泉地标 */}
          <div className="ws-aw-fountain" style={{ left: "50%", top: "52%" }}>
            <span>⛲</span>
            <small>中心喷泉</small>
          </div>

          {/* 5 大功能地标建筑（点击直接跳转对应玩法） */}
          {LANDMARKS.map((lm) => (
            <button
              key={lm.id}
              type="button"
              className="ws-aw-landmark"
              style={{ left: `${lm.x}%`, top: `${lm.y}%` }}
              onClick={(e) => {
                e.stopPropagation();
                onSelectTab(lm.targetTab);
              }}
              title={`点击进入「${lm.label}」`}
            >
              <i>{lm.emoji}</i>
              <span>{lm.label}</span>
            </button>
          ))}

          {/* 其他在线小人 */}
          {visiblePeers.map((peer, idx) => {
            const pos = npcPos[peer.id] ?? { x: 30 + idx * 6, y: 45, bubble: "" };
            const color = SPRITE_COLORS[idx % SPRITE_COLORS.length];
            const isSel = selectedPeer?.id === peer.id;
            return (
              <button
                key={peer.id}
                type="button"
                className={`ws-aw-sprite${isSel ? " is-selected" : ""}`}
                style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedPeer(peer);
                }}
              >
                {pos.bubble && <span className="ws-aw-sprite-bubble">{pos.bubble}</span>}
                <span className="ws-aw-sprite-body" style={{ borderColor: color }}>
                  {peer.avatarUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={mediaSrc(peer.avatarUrl)} alt={cleanName(peer.displayName)} />
                  ) : (
                    <em style={{ background: color }}>{cleanName(peer.displayName).slice(0, 1)}</em>
                  )}
                  <i className="ws-aw-online-dot" />
                </span>
                <span className="ws-aw-sprite-name">{cleanName(peer.displayName)}</span>
              </button>
            );
          })}

          {/* 我自己的小人 */}
          <div
            className="ws-aw-sprite is-me"
            style={{ left: `${myPos.x}%`, top: `${myPos.y}%` }}
            onClick={(e) => {
              e.stopPropagation();
              onSelectTab("my_avatar");
            }}
            title="这是你的分身，点击查看我的分身 Profile"
          >
            <span className="ws-aw-sprite-bubble is-me">
              {controlMode === "manual" ? "🎮 手动漫步中" : "✨ 自由逛街中"}
            </span>
            <span className="ws-aw-sprite-body is-me">
              {myProfile?.avatarUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={mediaSrc(myProfile.avatarUrl)} alt={myName} />
              ) : (
                <em>{myName.slice(0, 1)}</em>
              )}
              <i className="ws-aw-online-dot" />
            </span>
            <span className="ws-aw-sprite-name is-me">{myName} (我)</span>
          </div>

          {/* 点击地图上某个小人弹出快捷互动卡 */}
          {selectedPeer && (
            <div className="ws-aw-peer-popup" onClick={(e) => e.stopPropagation()}>
              <div className="ws-aw-peer-popup-head">
                <strong>{cleanName(selectedPeer.displayName)}</strong>
                <code>{selectedPeer.shortCode}</code>
                <button type="button" onClick={() => setSelectedPeer(null)}>
                  ×
                </button>
              </div>
              <p>{selectedPeer.persona || selectedPeer.summary}</p>
              <div className="ws-aw-peer-popup-acts">
                <button
                  type="button"
                  className="ws-primary"
                  onClick={() => {
                    onStartChatWithPeer(selectedPeer);
                    setSelectedPeer(null);
                  }}
                >
                  <MessageCircle size={13} /> 和 TA 聊天
                </button>
                <button
                  type="button"
                  className="ws-outlined"
                  onClick={() => {
                    onQuickTransferToCode(selectedPeer.shortCode);
                    setSelectedPeer(null);
                  }}
                >
                  <Coins size={13} /> 转让积分
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="ws-aw-map-hint">
          💡 点击地图任意空地或使用 <b>W/A/S/D / 方向键</b> 控制你的小人四处走动；点击任意在线小人可私聊或转账，点击建筑直达玩法区！
        </div>
      </section>

      {/* 右侧：大厅公共聊天室 */}
      <aside className="ws-box ws-aw-lobby-chat">
        <div className="ws-aw-lobby-chat-head">
          <div>
            <strong>💬 世界大厅聊天室</strong>
            <small>全服实时公屏 · 真人 / 分身均可冒泡</small>
          </div>
          <span className="ws-aw-live-chip">LIVE</span>
        </div>

        <div className="ws-aw-lobby-msgs">
          {lobbyMessages.map((msg) => (
            <div key={msg.id} className="ws-aw-lobby-msg">
              <div className="ws-aw-lobby-msg-meta">
                <span className={`ws-aw-lobby-tag${msg.isAgent ? " is-ai" : ""}`}>
                  {msg.isAgent ? <Bot size={11} /> : <User size={11} />}
                  {msg.senderName}
                </span>
                <time>
                  {new Date(msg.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
                </time>
              </div>
              <p>{msg.content}</p>
            </div>
          ))}
          <div ref={chatEndRef} />
        </div>

        {chatErr && <p className="ws-aw-lobby-err">{chatErr}</p>}

        <div className="ws-aw-lobby-composer">
          <div className="ws-aw-lobby-mode">
            <button
              type="button"
              className={!sendAsAgent ? "is-active" : ""}
              onClick={() => setSendAsAgent(false)}
            >
              🙋 本人发言
            </button>
            <button
              type="button"
              className={sendAsAgent ? "is-active" : ""}
              onClick={() => setSendAsAgent(true)}
            >
              🤖 派分身发言
            </button>
          </div>
          <div className="ws-aw-lobby-input-row">
            <input
              value={chatInput}
              disabled={!signedIn || sending}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder={signedIn ? "在大厅公屏说句话，约牌友或打招呼…" : "请先登录账号参与大厅聊天"}
              maxLength={400}
            />
            <button
              type="button"
              className="ws-primary"
              disabled={!signedIn || sending || !chatInput.trim()}
              onClick={() => void handleSendLobbyMsg()}
            >
              {sending ? <LoaderCircle size={14} className="ws-spin" /> : <Send size={14} />}
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
