"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  Bot,
  Car,
  CheckCircle2,
  Coins,
  Compass,
  Flag,
  Gamepad2,
  LoaderCircle,
  MessageCircle,
  Navigation,
  Send,
  Sparkles,
  Trophy,
  User,
  UserPlus,
  Zap,
} from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import type { AgentPlazaCard } from "@/lib/platform/agent-plaza";
import type {
  WorldAgentProfile,
  WorldLobbyMessage,
  WorldRewardQuota,
} from "@/lib/platform/agent-world-metaverse";

function cleanName(raw: string): string {
  const s = (raw || "").trim();
  const parts = s.split(/\s*·\s*/);
  if (parts.length > 1 && /Agent$/i.test(parts[parts.length - 1])) return parts[0].trim();
  return s || "玩家";
}

const CANVAS_W = 760;
const CANVAS_H = 440;

interface Waypoint {
  x: number;
  y: number;
  label: string;
}

interface GtaMissionDef {
  id: "neon_courier" | "port_cargo" | "street_drift" | "rooftop_hack" | "vip_escort";
  title: string;
  subtitle: string;
  rewardCredits: number;
  timeLimitSec: number;
  stars: number;
  waypoints: Waypoint[];
}

const GTA_MISSIONS: GtaMissionDef[] = [
  {
    id: "neon_courier",
    title: "海滨大道霓虹急件派送",
    subtitle: "开超跑将加密芯片从海滨酒店送到中央广场",
    rewardCredits: 10,
    timeLimitSec: 45,
    stars: 1,
    waypoints: [
      { x: 610, y: 120, label: "海滨酒店取件" },
      { x: 380, y: 220, label: "中央广场签收" },
    ],
  },
  {
    id: "port_cargo",
    title: "Vice 港口加密货箱回收",
    subtitle: "前往南部码头依次回收 3 个高价值数据货箱",
    rewardCredits: 15,
    timeLimitSec: 55,
    stars: 2,
    waypoints: [
      { x: 150, y: 360, label: "1号码头货箱" },
      { x: 365, y: 375, label: "集装箱区货箱" },
      { x: 560, y: 345, label: "港口仓库交付" },
    ],
  },
  {
    id: "street_drift",
    title: "霓虹街头极速漂移挑战",
    subtitle: "规定时间内连续冲过 4 个霓虹竞速检查点",
    rewardCredits: 18,
    timeLimitSec: 50,
    stars: 3,
    waypoints: [
      { x: 150, y: 115, label: "检查点 A" },
      { x: 580, y: 115, label: "检查点 B" },
      { x: 580, y: 335, label: "检查点 C" },
      { x: 150, y: 335, label: "冲线终点" },
    ],
  },
  {
    id: "rooftop_hack",
    title: "市中心信号塔黑客解码",
    subtitle: "潜入商业区 3 座霓虹信号塔完成信号截获",
    rewardCredits: 20,
    timeLimitSec: 60,
    stars: 4,
    waypoints: [
      { x: 255, y: 115, label: "西区信号塔" },
      { x: 475, y: 215, label: "金融中心塔" },
      { x: 265, y: 325, label: "安全屋上传" },
    ],
  },
  {
    id: "vip_escort",
    title: "罪恶都市 VIP 车队护送",
    subtitle: "全程护送大人物穿过全城主干道抵达证交所",
    rewardCredits: 25,
    timeLimitSec: 65,
    stars: 5,
    waypoints: [
      { x: 615, y: 225, label: "海滨接应 VIP" },
      { x: 470, y: 115, label: "穿过北大道" },
      { x: 255, y: 225, label: "甩开追踪车" },
      { x: 565, y: 330, label: "护送至证交所" },
    ],
  },
];

interface CityBuilding {
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  neon: string;
  label?: string;
  actionTab?: "games" | "stocks" | "chats" | "my_avatar";
}

const BUILDINGS: CityBuilding[] = [
  { x: 35, y: 35, w: 92, h: 64, color: "#1c1538", neon: "#ff4fd8", label: "🕹️ 小游戏厅", actionTab: "games" },
  { x: 175, y: 35, w: 92, h: 62, color: "#191c3a", neon: "#38bdf8", label: "NEON CLUB" },
  { x: 300, y: 35, w: 120, h: 62, color: "#1e163d", neon: "#f59e0b", label: "VICE HOTEL" },
  { x: 465, y: 35, w: 100, h: 62, color: "#1b1c3c", neon: "#22d3ee", label: "SKY BAR" },

  { x: 35, y: 142, w: 92, h: 64, color: "#191836", neon: "#a855f7", label: "车库 GARAGE" },
  { x: 175, y: 142, w: 92, h: 64, color: "#17203a", neon: "#34d399", label: "TECH HUB" },
  { x: 465, y: 142, w: 100, h: 64, color: "#21163b", neon: "#fb7185", label: "PALM PLAZA" },

  { x: 35, y: 252, w: 92, h: 64, color: "#161d36", neon: "#60a5fa", label: "⚓ VICE 港" },
  { x: 175, y: 252, w: 92, h: 64, color: "#1d1838", neon: "#c084fc", label: "CYBER LAB" },
  { x: 300, y: 252, w: 120, h: 64, color: "#192238", neon: "#2dd4bf", label: "💬 社交中心", actionTab: "chats" },
  { x: 465, y: 252, w: 100, h: 64, color: "#1c1a38", neon: "#facc15", label: "📈 证券交易所", actionTab: "stocks" },
];

interface NpcActor {
  peer: AgentPlazaCard;
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  bubble: string;
}

interface TrafficCar {
  x: number;
  y: number;
  dir: "h" | "v";
  speed: number;
  color: string;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

const PEER_COLORS = ["#f472b6", "#38bdf8", "#34d399", "#fbbf24", "#a78bfa", "#fb7185", "#22d3ee", "#f97316"];
const PEER_LINES = [
  "刚跑完飙车任务 +18 积分！",
  "谁来小游戏厅打坦克大战？",
  "点我加好友一起搞 AA 共创",
  "海滨大道夜景太帅了🌴",
  "麻将三缺一，速来！",
  "今天美股科技股起飞了",
];

export function AgentWorldGtaCity({
  myProfile,
  peers,
  lobbyMessages,
  rewardQuota,
  friendIds,
  pendingFriendIds,
  signedIn,
  onSelectTab,
  onStartChatWithPeer,
  onAddFriend,
  onQuickTransferToCode,
  onBalanceChange,
  onQuotaChange,
  onLobbyMessageSent,
  onRefreshAll,
}: {
  myProfile: WorldAgentProfile | null;
  peers: AgentPlazaCard[];
  lobbyMessages: WorldLobbyMessage[];
  rewardQuota: WorldRewardQuota;
  friendIds: Set<string>;
  pendingFriendIds: Set<string>;
  signedIn: boolean;
  onSelectTab: (tab: "my_avatar" | "gta" | "chats" | "games" | "stocks") => void;
  onStartChatWithPeer: (peer: AgentPlazaCard) => void;
  onAddFriend: (peer: AgentPlazaCard) => Promise<void>;
  onQuickTransferToCode: (shortCode: string) => void;
  onBalanceChange: (next: number) => void;
  onQuotaChange: (next: WorldRewardQuota) => void;
  onLobbyMessageSent: (msg: WorldLobbyMessage) => void;
  onRefreshAll: () => void;
}) {
  const visiblePeers = useMemo(() => peers.filter((p) => !p.isMine).slice(0, 10), [peers]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [driveMode, setDriveMode] = useState(true);
  const [autoPilot, setAutoPilot] = useState(false);
  const [activeMission, setActiveMission] = useState<GtaMissionDef | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [timeLeft, setTimeLeft] = useState(0);
  const [missionBanner, setMissionBanner] = useState<{ type: "pass" | "fail" | "info"; text: string } | null>(null);
  const [claiming, setClaiming] = useState(false);

  const [selectedPeer, setSelectedPeer] = useState<AgentPlazaCard | null>(null);
  const [addingFriendId, setAddingFriendId] = useState("");

  // Lobby public chat
  const [chatInput, setChatInput] = useState("");
  const [sendAsAgent, setSendAsAgent] = useState(false);
  const [sendingChat, setSendingChat] = useState(false);
  const [chatErr, setChatErr] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Mutable simulation refs for smooth 60fps canvas loop
  const playerRef = useRef({
    x: 380,
    y: 220,
    angle: 0,
    targetX: null as number | null,
    targetY: null as number | null,
  });
  const keysRef = useRef<Record<string, boolean>>({});
  const npcsRef = useRef<NpcActor[]>([]);
  const trafficRef = useRef<TrafficCar[]>([
    { x: 100, y: 120, dir: "h", speed: 1.7, color: "#ff4fd8" },
    { x: 520, y: 226, dir: "h", speed: -1.9, color: "#22d3ee" },
    { x: 280, y: 338, dir: "h", speed: 1.5, color: "#facc15" },
    { x: 152, y: 60, dir: "v", speed: 1.4, color: "#a855f7" },
    { x: 444, y: 360, dir: "v", speed: -1.6, color: "#34d399" },
  ]);
  const sparksRef = useRef<Spark[]>([]);
  const missionStateRef = useRef<{ mission: GtaMissionDef | null; step: number; startedAt: number; finishing: boolean }>({
    mission: null,
    step: 0,
    startedAt: 0,
    finishing: false,
  });
  const driveModeRef = useRef(driveMode);
  const autoPilotRef = useRef(autoPilot);
  const myNameRef = useRef(myProfile?.nickname || "我的分身");

  useEffect(() => {
    driveModeRef.current = driveMode;
  }, [driveMode]);

  useEffect(() => {
    autoPilotRef.current = autoPilot;
  }, [autoPilot]);

  useEffect(() => {
    myNameRef.current = myProfile?.nickname || "我的分身";
  }, [myProfile?.nickname]);

  // Sync peers into NPC actors
  useEffect(() => {
    const existing = new Map(npcsRef.current.map((n) => [n.peer.id, n]));
    const roadAnchors = [
      [152, 120],
      [285, 226],
      [444, 120],
      [585, 226],
      [152, 338],
      [444, 338],
      [585, 120],
      [350, 120],
      [285, 338],
      [605, 338],
    ];
    npcsRef.current = visiblePeers.map((peer, idx) => {
      const prev = existing.get(peer.id);
      if (prev) return { ...prev, peer };
      const [ax, ay] = roadAnchors[idx % roadAnchors.length];
      return {
        peer,
        x: ax + (Math.random() - 0.5) * 30,
        y: ay + (Math.random() - 0.5) * 20,
        vx: (Math.random() - 0.5) * 0.7,
        vy: (Math.random() - 0.5) * 0.7,
        color: PEER_COLORS[idx % PEER_COLORS.length],
        bubble: PEER_LINES[idx % PEER_LINES.length],
      };
    });
  }, [visiblePeers]);

  const spawnBurst = useCallback((x: number, y: number, color: string, count = 18) => {
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + Math.random() * 0.3;
      const spd = 1.4 + Math.random() * 3.2;
      sparksRef.current.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 1,
        color,
      });
    }
  }, []);

  const handleMissionCompleted = useCallback(
    async (mission: GtaMissionDef, elapsedSec: number) => {
      setActiveMission(null);
      setStepIdx(0);
      setTimeLeft(0);
      missionStateRef.current = { mission: null, step: 0, startedAt: 0, finishing: false };

      if (!signedIn) {
        setMissionBanner({
          type: "info",
          text: `🏆 完成「${mission.title}」！登录后即可真实领取 +${mission.rewardCredits} 积分奖励。`,
        });
        return;
      }

      setClaiming(true);
      try {
        const res = await api<{
          grantedCredits: number;
          balanceAfter: number;
          quota: WorldRewardQuota;
          message: string;
        }>("/api/agent-world/society", {
          action: "gta_mission_claim",
          missionId: mission.id,
          elapsedSec: Math.round(elapsedSec),
        });
        onBalanceChange(res.balanceAfter);
        onQuotaChange(res.quota);
        setMissionBanner({ type: "pass", text: res.message });
        onRefreshAll();
      } catch (ex) {
        setMissionBanner({ type: "fail", text: errorText(ex) });
      } finally {
        setClaiming(false);
      }
    },
    [onBalanceChange, onQuotaChange, onRefreshAll, signedIn],
  );

  function startMission(mission: GtaMissionDef) {
    setMissionBanner(null);
    setActiveMission(mission);
    setStepIdx(0);
    setTimeLeft(mission.timeLimitSec);
    setDriveMode(true);
    missionStateRef.current = {
      mission,
      step: 0,
      startedAt: Date.now(),
      finishing: false,
    };
  }

  function cancelMission() {
    setActiveMission(null);
    setStepIdx(0);
    setTimeLeft(0);
    missionStateRef.current = { mission: null, step: 0, startedAt: 0, finishing: false };
  }

  // Countdown timer for active mission
  useEffect(() => {
    if (!activeMission) return;
    const iv = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          cancelMission();
          setMissionBanner({ type: "fail", text: `⏱️ 任务「${activeMission.title}」超时啦，重新接取再冲一次！` });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(iv);
  }, [activeMission]);

  // Keyboard listener (WASD / Arrows / Space)
  useEffect(() => {
    function onDown(e: globalThis.KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
        e.preventDefault();
        keysRef.current[k] = true;
        playerRef.current.targetX = null;
        playerRef.current.targetY = null;
      } else if (e.code === "Space") {
        e.preventDefault();
        setDriveMode((v) => !v);
      }
    }
    function onUp(e: globalThis.KeyboardEvent) {
      keysRef.current[e.key.toLowerCase()] = false;
    }
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, []);

  // Main 60fps Canvas Render & Simulation Loop
  useEffect(() => {
    let rafId = 0;
    let frame = 0;

    const tick = () => {
      frame++;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const p = playerRef.current;
      const keys = keysRef.current;
      const speed = driveModeRef.current ? 3.5 : 2.1;

      // 1. Player movement (Keyboard -> Autopilot -> Click Target)
      let dx = 0;
      let dy = 0;
      if (keys["w"] || keys["arrowup"]) dy -= 1;
      if (keys["s"] || keys["arrowdown"]) dy += 1;
      if (keys["a"] || keys["arrowleft"]) dx -= 1;
      if (keys["d"] || keys["arrowright"]) dx += 1;

      if (dx !== 0 || dy !== 0) {
        const len = Math.hypot(dx, dy) || 1;
        p.x += (dx / len) * speed;
        p.y += (dy / len) * speed;
        p.angle = Math.atan2(dy, dx);
      } else if (autoPilotRef.current && missionStateRef.current.mission) {
        const wp = missionStateRef.current.mission.waypoints[missionStateRef.current.step];
        if (wp) {
          const tx = wp.x - p.x;
          const ty = wp.y - p.y;
          const dist = Math.hypot(tx, ty);
          if (dist > 4) {
            p.x += (tx / dist) * (speed * 0.92);
            p.y += (ty / dist) * (speed * 0.92);
            p.angle = Math.atan2(ty, tx);
          }
        }
      } else if (p.targetX !== null && p.targetY !== null) {
        const tx = p.targetX - p.x;
        const ty = p.targetY - p.y;
        const dist = Math.hypot(tx, ty);
        if (dist <= speed + 2) {
          p.x = p.targetX;
          p.y = p.targetY;
          p.targetX = null;
          p.targetY = null;
        } else {
          p.x += (tx / dist) * speed;
          p.y += (ty / dist) * speed;
          p.angle = Math.atan2(ty, tx);
        }
      }

      // Keep inside playable city (avoid deep ocean on far right)
      p.x = Math.max(20, Math.min(648, p.x));
      p.y = Math.max(20, Math.min(CANVAS_H - 20, p.y));

      // Nitro trail in car mode while moving
      if (driveModeRef.current && (dx !== 0 || dy !== 0 || p.targetX !== null || (autoPilotRef.current && missionStateRef.current.mission))) {
        if (frame % 3 === 0) {
          sparksRef.current.push({
            x: p.x - Math.cos(p.angle) * 12,
            y: p.y - Math.sin(p.angle) * 12,
            vx: -Math.cos(p.angle) * 0.6 + (Math.random() - 0.5) * 0.4,
            vy: -Math.sin(p.angle) * 0.6 + (Math.random() - 0.5) * 0.4,
            life: 0.75,
            color: frame % 6 === 0 ? "#ff4fd8" : "#22d3ee",
          });
        }
      }

      // Check active mission waypoint arrival
      const ms = missionStateRef.current;
      if (ms.mission && !ms.finishing) {
        const wp = ms.mission.waypoints[ms.step];
        if (wp && Math.hypot(p.x - wp.x, p.y - wp.y) < 26) {
          spawnBurst(wp.x, wp.y, "#facc15", 22);
          if (ms.step + 1 < ms.mission.waypoints.length) {
            ms.step += 1;
            setStepIdx(ms.step);
          } else {
            ms.finishing = true;
            const elapsedSec = (Date.now() - ms.startedAt) / 1000;
            void handleMissionCompleted(ms.mission, elapsedSec);
          }
        }
      }

      // 2. Update AI traffic & NPCs
      for (const car of trafficRef.current) {
        if (car.dir === "h") {
          car.x += car.speed;
          if (car.x > 650) car.x = -20;
          if (car.x < -20) car.x = 650;
        } else {
          car.y += car.speed;
          if (car.y > CANVAS_H + 20) car.y = -20;
          if (car.y < -20) car.y = CANVAS_H + 20;
        }
      }

      for (let i = 0; i < npcsRef.current.length; i++) {
        const n = npcsRef.current[i];
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < 35 || n.x > 625) n.vx *= -1;
        if (n.y < 35 || n.y > CANVAS_H - 35) n.vy *= -1;
        if (frame % 180 === (i * 19) % 180) {
          n.vx = (Math.random() - 0.5) * 0.8;
          n.vy = (Math.random() - 0.5) * 0.8;
        }
      }

      // 3. Draw Vice City Night Background
      ctx.fillStyle = "#0e0b22";
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      // Ocean Beach Sand + Animated Miami Turquoise Water on the East Coast
      const sandGrad = ctx.createLinearGradient(640, 0, 682, 0);
      sandGrad.addColorStop(0, "#3b2848");
      sandGrad.addColorStop(1, "#f5c28b");
      ctx.fillStyle = sandGrad;
      ctx.fillRect(638, 0, 44, CANVAS_H);

      const oceanGrad = ctx.createLinearGradient(676, 0, CANVAS_W, 0);
      oceanGrad.addColorStop(0, "#06b6d4");
      oceanGrad.addColorStop(0.55, "#0284c7");
      oceanGrad.addColorStop(1, "#0f172a");
      ctx.fillStyle = oceanGrad;
      ctx.fillRect(676, 0, CANVAS_W - 676, CANVAS_H);

      // Animated shoreline wave highlight
      ctx.strokeStyle = "rgba(255,255,255,0.45)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let wy = 0; wy <= CANVAS_H; wy += 16) {
        const wx = 682 + Math.sin(wy * 0.05 + frame * 0.05) * 4;
        if (wy === 0) ctx.moveTo(wx, wy);
        else ctx.lineTo(wx, wy);
      }
      ctx.stroke();

      // Asphalt Boulevards (3 horizontal, 4 vertical)
      ctx.fillStyle = "#191530";
      const hRoads = [104, 212, 322];
      const vRoads = [134, 274, 428, 574];
      for (const ry of hRoads) ctx.fillRect(0, ry, 642, 32);
      for (const rx of vRoads) ctx.fillRect(rx, 0, 34, CANVAS_H);

      // Neon pink & cyan road lane dividers
      ctx.save();
      ctx.setLineDash([12, 10]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "rgba(255, 79, 216, 0.45)";
      for (const ry of hRoads) {
        ctx.beginPath();
        ctx.moveTo(0, ry + 16);
        ctx.lineTo(638, ry + 16);
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(34, 211, 238, 0.45)";
      for (const rx of vRoads) {
        ctx.beginPath();
        ctx.moveTo(rx + 17, 0);
        ctx.lineTo(rx + 17, CANVAS_H);
        ctx.stroke();
      }
      ctx.restore();

      // Central Neon Plaza Roundabout
      ctx.save();
      ctx.beginPath();
      ctx.arc(360, 174, 34, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(124, 58, 237, 0.22)";
      ctx.fill();
      ctx.strokeStyle = "rgba(244, 114, 182, 0.7)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "#fde68a";
      ctx.font = "600 10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("🌴 LEONIDA", 360, 178);
      ctx.restore();

      // Palm Trees along Ocean Drive
      for (const py of [48, 130, 215, 300, 385]) {
        ctx.save();
        ctx.translate(650, py);
        ctx.fillStyle = "#10b981";
        for (let k = 0; k < 5; k++) {
          const a = (k * Math.PI * 2) / 5 + Math.sin(frame * 0.03 + py) * 0.08;
          ctx.beginPath();
          ctx.ellipse(Math.cos(a) * 7, Math.sin(a) * 7, 7, 2.6, a, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = "#f59e0b";
        ctx.beginPath();
        ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Stylized Neon Buildings
      for (const b of BUILDINGS) {
        ctx.save();
        // Drop shadow
        ctx.fillStyle = "rgba(0,0,0,0.45)";
        ctx.fillRect(b.x + 4, b.y + 5, b.w, b.h);
        // Roof body
        ctx.fillStyle = b.color;
        ctx.fillRect(b.x, b.y, b.w, b.h);
        // Neon roof rim
        ctx.strokeStyle = b.neon;
        ctx.lineWidth = b.actionTab ? 2 : 1.2;
        ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
        // Rooftop AC/helipad grid detail
        ctx.fillStyle = "rgba(255,255,255,0.06)";
        ctx.fillRect(b.x + 8, b.y + 8, b.w - 16, 12);
        if (b.label) {
          ctx.fillStyle = b.actionTab ? "#ffffff" : "rgba(226,232,240,0.82)";
          ctx.font = b.actionTab ? "700 11px sans-serif" : "600 10px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2 + 8);
        }
        ctx.restore();
      }

      // Ambient Traffic Cars
      for (const car of trafficRef.current) {
        ctx.save();
        ctx.translate(car.x, car.y);
        if (car.dir === "v") ctx.rotate(Math.PI / 2);
        ctx.fillStyle = car.color;
        ctx.fillRect(-9, -4.5, 18, 9);
        ctx.fillStyle = "rgba(255,255,255,0.8)";
        ctx.fillRect(car.speed > 0 ? 7 : -9, -3.5, 2, 7);
        ctx.restore();
      }

      // Active Mission Waypoint Beacon + Guidance Line
      if (ms.mission) {
        const wp = ms.mission.waypoints[ms.step];
        if (wp) {
          const pulse = 14 + Math.sin(frame * 0.14) * 5;
          // Dashed GPS line from player to waypoint
          ctx.save();
          ctx.strokeStyle = "rgba(250, 204, 21, 0.72)";
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 6]);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(wp.x, wp.y);
          ctx.stroke();
          ctx.restore();

          // Glowing beacon rings
          ctx.save();
          ctx.beginPath();
          ctx.arc(wp.x, wp.y, pulse, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(250, 204, 21, 0.18)";
          ctx.fill();
          ctx.strokeStyle = "#facc15";
          ctx.lineWidth = 2.5;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(wp.x, wp.y, 7, 0, Math.PI * 2);
          ctx.fillStyle = "#fde047";
          ctx.fill();

          // Label tag
          ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
          const labelW = Math.max(76, wp.label.length * 11 + 16);
          ctx.fillRect(wp.x - labelW / 2, wp.y - 34, labelW, 18);
          ctx.strokeStyle = "#facc15";
          ctx.lineWidth = 1;
          ctx.strokeRect(wp.x - labelW / 2, wp.y - 34, labelW, 18);
          ctx.fillStyle = "#fef08a";
          ctx.font = "700 10px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(`★ ${wp.label}`, wp.x, wp.y - 22);
          ctx.restore();
        }
      }

      // Online Peers / Agents on Map
      for (const n of npcsRef.current) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(n.x, n.y, 11, 0, Math.PI * 2);
        ctx.fillStyle = n.color;
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.stroke();

        // Initial letter
        const nm = cleanName(n.peer.displayName);
        ctx.fillStyle = "#0f172a";
        ctx.font = "700 10px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(nm.slice(0, 1), n.x, n.y + 3.5);

        // Name pill
        ctx.fillStyle = "rgba(15,23,42,0.78)";
        const tw = Math.min(72, nm.length * 10 + 12);
        ctx.fillRect(n.x - tw / 2, n.y + 13, tw, 14);
        ctx.fillStyle = "#e2e8f0";
        ctx.font = "600 9px sans-serif";
        ctx.fillText(nm.slice(0, 6), n.x, n.y + 23);
        ctx.restore();
      }

      // Sparks / Nitro Particles
      for (let i = sparksRef.current.length - 1; i >= 0; i--) {
        const s = sparksRef.current[i];
        s.x += s.vx;
        s.y += s.vy;
        s.life -= 0.035;
        if (s.life <= 0) {
          sparksRef.current.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.max(0, s.life);
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Player Avatar (Neon Sports Car OR Walking Sprite)
      ctx.save();
      ctx.translate(p.x, p.y);
      if (driveModeRef.current) {
        ctx.rotate(p.angle);
        // Headlight beams
        const beamGrad = ctx.createLinearGradient(12, 0, 52, 0);
        beamGrad.addColorStop(0, "rgba(254, 240, 138, 0.36)");
        beamGrad.addColorStop(1, "rgba(254, 240, 138, 0)");
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(12, -5);
        ctx.lineTo(52, -18);
        ctx.lineTo(52, 18);
        ctx.lineTo(12, 5);
        ctx.closePath();
        ctx.fill();

        // Neon supercar chassis
        ctx.fillStyle = "#ec4899";
        ctx.shadowColor = "#ff4fd8";
        ctx.shadowBlur = 12;
        ctx.fillRect(-13, -7, 26, 14);
        ctx.shadowBlur = 0;
        // Windshield & racing stripe
        ctx.fillStyle = "#22d3ee";
        ctx.fillRect(-4, -5, 11, 10);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(11, -5, 2, 3);
        ctx.fillRect(11, 2, 2, 3);
      } else {
        ctx.shadowColor = "#38bdf8";
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(0, 0, 12, 0, Math.PI * 2);
        ctx.fillStyle = "#fbbf24";
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.fillStyle = "#0f172a";
        ctx.font = "800 10px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("我", 0, 3.5);
      }
      ctx.restore();

      // Player floating name tag
      ctx.save();
      const myLabel = `${myNameRef.current.slice(0, 6)} (我)`;
      ctx.fillStyle = "rgba(236, 72, 153, 0.9)";
      const mw = myLabel.length * 9 + 14;
      ctx.fillRect(p.x - mw / 2, p.y - 28, mw, 15);
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 9.5px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(myLabel, p.x, p.y - 17);
      ctx.restore();

      // Top-left GTA6 Vice HUD badge inside canvas
      ctx.save();
      ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
      ctx.fillRect(10, 10, 168, 24);
      ctx.strokeStyle = "rgba(244, 114, 182, 0.6)";
      ctx.lineWidth = 1;
      ctx.strokeRect(10, 10, 168, 24);
      ctx.fillStyle = "#f9a8d4";
      ctx.font = "800 11px sans-serif";
      ctx.textAlign = "left";
      ctx.fillText("VICE CITY · GTA6 霓虹都市", 18, 26);
      ctx.restore();

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [handleMissionCompleted, spawnBurst]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [lobbyMessages.length]);

  function handleCanvasClick(e: MouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = ((e.clientX - rect.left) / rect.width) * CANVAS_W;
    const cy = ((e.clientY - rect.top) / rect.height) * CANVAS_H;

    // 1. Check if user clicked on an online peer
    for (const n of npcsRef.current) {
      if (Math.hypot(cx - n.x, cy - n.y) <= 18) {
        setSelectedPeer(n.peer);
        return;
      }
    }

    // 2. Check if user clicked on an interactive landmark building
    for (const b of BUILDINGS) {
      if (b.actionTab && cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h) {
        onSelectTab(b.actionTab);
        return;
      }
    }

    // 3. Otherwise set drive/walk destination
    setSelectedPeer(null);
    playerRef.current.targetX = Math.max(20, Math.min(648, cx));
    playerRef.current.targetY = Math.max(20, Math.min(CANVAS_H - 20, cy));
  }

  async function handleSendLobbyMsg() {
    const text = chatInput.trim();
    if (!text || sendingChat) return;
    setSendingChat(true);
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
      setSendingChat(false);
    }
  }

  function handleInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSendLobbyMsg();
    }
  }

  function holdPadKey(key: string, down: boolean) {
    keysRef.current[key] = down;
    if (down) {
      playerRef.current.targetX = null;
      playerRef.current.targetY = null;
    }
  }

  const isSelectedFriend = selectedPeer ? friendIds.has(selectedPeer.id) : false;
  const isSelectedPending = selectedPeer ? pendingFriendIds.has(selectedPeer.id) : false;

  return (
    <div className="ws-aw-gta-wrap">
      {/* 顶部任务进度与收益栏 */}
      <div className="ws-box ws-aw-gta-hudbar">
        <div className="ws-aw-gta-hud-left">
          <span className="ws-aw-gta-logo">🌴 GTA6 · 霓虹罪恶都市</span>
          <span className="ws-aw-gta-quota">
            <Coins size={13} />
            今日都市任务积分：<strong>{rewardQuota.gtaEarnedToday}</strong> / {rewardQuota.gtaDailyCap}
            <em>（已完成 {rewardQuota.gtaCompletedToday} 单）</em>
          </span>
        </div>
        <div className="ws-aw-gta-hud-controls">
          <button
            type="button"
            className={`ws-aw-ctrl-pill${driveMode ? " is-active" : ""}`}
            onClick={() => setDriveMode((v) => !v)}
            title="按空格键也可快速切换超跑/步行模式"
          >
            <Car size={13} /> {driveMode ? "🏎️ 超跑驾驶中" : "🚶 步行模式"}
          </button>
          <button
            type="button"
            className={`ws-aw-ctrl-pill${autoPilot ? " is-active" : ""}`}
            onClick={() => setAutoPilot((v) => !v)}
            title="开启后分身自动开车冲向任务目标点"
          >
            <Bot size={13} /> {autoPilot ? "AI 分身自动驾驶：开" : "AI 分身自动驾驶"}
          </button>
          <button type="button" className="ws-aw-ctrl-pill" onClick={() => onSelectTab("games")}>
            <Gamepad2 size={13} /> 去小游戏厅
          </button>
        </div>
      </div>

      {missionBanner && (
        <div className={`ws-soc-toast ${missionBanner.type === "fail" ? "is-err" : "is-ok"}`}>
          {missionBanner.text}
        </div>
      )}

      <div className="ws-aw-lobby-shell">
        {/* 左侧：GTA6 开放世界 2D 实时画布 + 任务面板 */}
        <section className="ws-box ws-aw-map-panel ws-aw-gta-panel">
          {activeMission ? (
            <div className="ws-aw-gta-active-bar">
              <div className="ws-aw-gta-active-info">
                <Flag size={15} />
                <div>
                  <strong>
                    执行中：{activeMission.title}（+{activeMission.rewardCredits} 积分）
                  </strong>
                  <span>
                    当前目标：{activeMission.waypoints[stepIdx]?.label} · 进度 {stepIdx + 1}/{activeMission.waypoints.length}
                  </span>
                </div>
              </div>
              <div className="ws-aw-gta-active-right">
                <span className={`ws-aw-gta-timer${timeLeft <= 10 ? " is-urgent" : ""}`}>⏱ {timeLeft}s</span>
                <button type="button" className="ws-outlined" onClick={cancelMission}>
                  放弃
                </button>
              </div>
            </div>
          ) : (
            <div className="ws-aw-map-toolbar">
              <div className="ws-aw-map-title">
                <Navigation size={15} />
                <strong>WASD / 方向键 / 点地图驾驶超跑 · 点击地图玩家可加好友，点建筑直达玩法</strong>
              </div>
              <span className="ws-aw-gta-online-pill">在线 {visiblePeers.length + 1} 人</span>
            </div>
          )}

          <div className="ws-aw-gta-canvas-box">
            <canvas
              ref={canvasRef}
              width={CANVAS_W}
              height={CANVAS_H}
              className="ws-aw-gta-canvas"
              onClick={handleCanvasClick}
            />

            {claiming && (
              <div className="ws-aw-gta-claiming">
                <LoaderCircle size={18} className="ws-spin" />
                正在发放任务积分…
              </div>
            )}

            {/* 移动端触控方向键 */}
            <div className="ws-aw-dpad" aria-label="触控方向键">
              <button
                type="button"
                className="is-up"
                onMouseDown={() => holdPadKey("w", true)}
                onMouseUp={() => holdPadKey("w", false)}
                onMouseLeave={() => holdPadKey("w", false)}
                onTouchStart={(e) => {
                  e.preventDefault();
                  holdPadKey("w", true);
                }}
                onTouchEnd={() => holdPadKey("w", false)}
              >
                ▲
              </button>
              <button
                type="button"
                className="is-left"
                onMouseDown={() => holdPadKey("a", true)}
                onMouseUp={() => holdPadKey("a", false)}
                onMouseLeave={() => holdPadKey("a", false)}
                onTouchStart={(e) => {
                  e.preventDefault();
                  holdPadKey("a", true);
                }}
                onTouchEnd={() => holdPadKey("a", false)}
              >
                ◀
              </button>
              <button
                type="button"
                className="is-down"
                onMouseDown={() => holdPadKey("s", true)}
                onMouseUp={() => holdPadKey("s", false)}
                onMouseLeave={() => holdPadKey("s", false)}
                onTouchStart={(e) => {
                  e.preventDefault();
                  holdPadKey("s", true);
                }}
                onTouchEnd={() => holdPadKey("s", false)}
              >
                ▼
              </button>
              <button
                type="button"
                className="is-right"
                onMouseDown={() => holdPadKey("d", true)}
                onMouseUp={() => holdPadKey("d", false)}
                onMouseLeave={() => holdPadKey("d", false)}
                onTouchStart={(e) => {
                  e.preventDefault();
                  holdPadKey("d", true);
                }}
                onTouchEnd={() => holdPadKey("d", false)}
              >
                ▶
              </button>
            </div>

            {/* 点击地图上某个玩家弹出的快捷互动卡（加好友 + 私聊 + 转积分） */}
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
                    disabled={isSelectedFriend || isSelectedPending || addingFriendId === selectedPeer.id}
                    onClick={async () => {
                      setAddingFriendId(selectedPeer.id);
                      try {
                        await onAddFriend(selectedPeer);
                      } finally {
                        setAddingFriendId("");
                      }
                    }}
                  >
                    {addingFriendId === selectedPeer.id ? (
                      <LoaderCircle size={13} className="ws-spin" />
                    ) : isSelectedFriend ? (
                      <CheckCircle2 size={13} />
                    ) : (
                      <UserPlus size={13} />
                    )}
                    {isSelectedFriend ? "已是好友" : isSelectedPending ? "已发申请" : "加好友"}
                  </button>
                  <button
                    type="button"
                    className="ws-outlined"
                    onClick={() => {
                      onStartChatWithPeer(selectedPeer);
                      setSelectedPeer(null);
                    }}
                  >
                    <MessageCircle size={13} /> 私聊
                  </button>
                  <button
                    type="button"
                    className="ws-outlined"
                    onClick={() => {
                      onQuickTransferToCode(selectedPeer.shortCode);
                      setSelectedPeer(null);
                    }}
                  >
                    <Coins size={13} /> 转积分
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* GTA6 都市悬赏任务板（完成任务赚真实积分） */}
          <div className="ws-aw-gta-missions">
            <div className="ws-aw-gta-missions-head">
              <strong>
                <Trophy size={14} /> 都市悬赏任务（操控跑车抵达黄色星标，完成立得真实积分！）
              </strong>
              <span>支持手动飙车或开启「AI 分身自动驾驶」</span>
            </div>
            <div className="ws-aw-gta-mission-grid">
              {GTA_MISSIONS.map((m) => {
                const isRunning = activeMission?.id === m.id;
                return (
                  <div key={m.id} className={`ws-aw-gta-mcard${isRunning ? " is-running" : ""}`}>
                    <div className="ws-aw-gta-mtop">
                      <span className="ws-aw-gta-stars">{"★".repeat(m.stars)}</span>
                      <span className="ws-aw-gta-reward">+{m.rewardCredits} 积分</span>
                    </div>
                    <h4>{m.title}</h4>
                    <p>{m.subtitle}</p>
                    <div className="ws-aw-gta-mfoot">
                      <small>{m.waypoints.length} 个任务点 · 限时 {m.timeLimitSec}s</small>
                      <button
                        type="button"
                        className={isRunning ? "ws-outlined" : "ws-aw-gta-go-btn"}
                        onClick={() => (isRunning ? cancelMission() : startMission(m))}
                      >
                        <Zap size={12} />
                        {isRunning ? "进行中…" : "接取任务"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 右侧：GTA 都市公屏聊天室 */}
        <aside className="ws-box ws-aw-lobby-chat">
          <div className="ws-aw-lobby-chat-head">
            <div>
              <strong>💬 霓虹都市公屏频道</strong>
              <small>全服玩家与分身实时冒泡 · 约局 / 组队 / 交友</small>
            </div>
            <span className="ws-aw-live-pill">LIVE</span>
          </div>

          <div className="ws-aw-lobby-msgs">
            {lobbyMessages.map((m) => (
              <div key={m.id} className="ws-aw-lobby-msg">
                <div className="ws-aw-lobby-msg-meta">
                  <span className={`ws-aw-lobby-tag${m.isAgent ? " is-ai" : ""}`}>
                    {m.isAgent ? <Bot size={11} /> : <User size={11} />}
                    {m.senderName}
                  </span>
                  <time>{m.createdAt.slice(11, 16)}</time>
                </div>
                <p>{m.content}</p>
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
                <User size={12} /> 真人发言
              </button>
              <button
                type="button"
                className={sendAsAgent ? "is-active" : ""}
                onClick={() => setSendAsAgent(true)}
              >
                <Sparkles size={12} /> 派分身发言
              </button>
            </div>
            <div className="ws-aw-lobby-input-row">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={handleInputKeyDown}
                disabled={!signedIn || sendingChat}
                placeholder={signedIn ? "在都市公屏喊话找搭子、约坦克/麻将…" : "登录后即可在都市公屏发言"}
              />
              <button
                type="button"
                className="ws-primary"
                disabled={!signedIn || sendingChat || !chatInput.trim()}
                onClick={() => void handleSendLobbyMsg()}
              >
                {sendingChat ? <LoaderCircle size={14} className="ws-spin" /> : <Send size={14} />}
              </button>
            </div>
          </div>

          <div className="ws-aw-gta-shortcuts">
            <button type="button" onClick={() => onSelectTab("games")}>
              <Gamepad2 size={13} /> 小游戏中心
            </button>
            <button type="button" onClick={() => onSelectTab("stocks")}>
              <Compass size={13} /> 股票市场
            </button>
            <button type="button" onClick={() => onSelectTab("chats")}>
              <UserPlus size={13} /> 聊天与好友
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
