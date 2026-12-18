"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Coins, Flame, Gamepad2, LoaderCircle, Play, RotateCcw, Shield, Trophy } from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import type { AgentPlazaCard } from "@/lib/platform/agent-plaza";
import type { WorldMahjongMatchRecord } from "@/lib/platform/agent-world-society";
import type { WorldRewardQuota } from "@/lib/platform/agent-world-metaverse";
import { AgentWorldMahjong } from "./AgentWorldMahjong";

type MiniGameKey = "mahjong" | "tank" | "snake";

// ============================================================================
// 1. 经典街机 · 坦克大战 (Battle City Canvas)
// ============================================================================
const TILE = 40;
const COLS = 13;
const ROWS = 11;
const TANK_W = COLS * TILE; // 520
const TANK_H = ROWS * TILE; // 440

// 0 empty, 1 brick, 2 steel, 3 eagle base
function buildTankStageMap(stage: number): number[][] {
  const baseLayout = [
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0],
    [0, 1, 0, 1, 0, 1, 2, 1, 0, 1, 0, 1, 0],
    [0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 1, 0],
    [0, 0, 0, 0, 1, 1, 0, 1, 1, 0, 0, 0, 0],
    [2, 0, 1, 1, 0, 0, 0, 0, 0, 1, 1, 0, 2],
    [0, 0, 1, 0, 0, 1, 1, 1, 0, 0, 1, 0, 0],
    [0, 1, 1, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0],
    [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0],
    [0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 1, 3, 1, 0, 0, 0, 0, 0],
  ];
  const grid = baseLayout.map((r) => r.slice());
  if (stage >= 2) {
    grid[4][2] = 2;
    grid[4][10] = 2;
    grid[6][6] = 2;
  }
  if (stage >= 3) {
    grid[2][4] = 2;
    grid[2][8] = 2;
  }
  return grid;
}

type Dir = "up" | "down" | "left" | "right";

interface TankEntity {
  x: number;
  y: number;
  dir: Dir;
  hp: number;
  maxHp: number;
  cooldown: number;
  speed: number;
  aiTimer: number;
  color: string;
}

interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fromPlayer: boolean;
}

interface Boom {
  x: number;
  y: number;
  r: number;
  life: number;
  color: string;
}

function TankBattleArcade({
  signedIn,
  onRewardClaimed,
}: {
  signedIn: boolean;
  onRewardClaimed: (balanceAfter: number, quota: WorldRewardQuota, msg: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [stage, setStage] = useState(1);
  const [status, setStatus] = useState<"idle" | "playing" | "win" | "lose">("idle");
  const [hud, setHud] = useState({ score: 0, lives: 3, remaining: 6, killed: 0, total: 6 });
  const [claiming, setClaiming] = useState(false);
  const [banner, setBanner] = useState("");
  const [bannerErr, setBannerErr] = useState("");

  const keysRef = useRef<Record<string, boolean>>({});
  const stateRef = useRef<{
    running: boolean;
    stage: number;
    grid: number[][];
    player: TankEntity;
    enemies: TankEntity[];
    bullets: Bullet[];
    booms: Boom[];
    score: number;
    lives: number;
    toSpawn: number;
    totalEnemies: number;
    killed: number;
    spawnTimer: number;
    invuln: number;
  } | null>(null);

  const settleTankVictory = useCallback(
    async (clearedStage: number, finalScore: number) => {
      if (!signedIn) {
        setBanner(`🏆 第 ${clearedStage} 关胜利（${finalScore} 分）！登录后即可真实领取胜利积分奖励。`);
        return;
      }
      setClaiming(true);
      setBannerErr("");
      try {
        const res = await api<{
          grantedCredits: number;
          balanceAfter: number;
          quota: WorldRewardQuota;
          message: string;
        }>("/api/agent-world/society", {
          action: "arcade_reward_claim",
          game: "tank",
          stage: clearedStage,
          score: finalScore,
        });
        setBanner(res.message);
        onRewardClaimed(res.balanceAfter, res.quota, res.message);
      } catch (ex) {
        setBannerErr(errorText(ex));
      } finally {
        setClaiming(false);
      }
    },
    [onRewardClaimed, signedIn],
  );

  const startStage = useCallback((nextStage: number) => {
    const total = 4 + nextStage * 2; // Stage 1: 6, Stage 2: 8, Stage 3: 10
    setStage(nextStage);
    setBanner("");
    setBannerErr("");
    setStatus("playing");
    setHud({ score: 0, lives: 3, remaining: total, killed: 0, total });

    stateRef.current = {
      running: true,
      stage: nextStage,
      grid: buildTankStageMap(nextStage),
      player: {
        x: 4 * TILE + TILE / 2,
        y: 10 * TILE + TILE / 2,
        dir: "up",
        hp: 1,
        maxHp: 1,
        cooldown: 0,
        speed: 2.5,
        aiTimer: 0,
        color: "#facc15",
      },
      enemies: [],
      bullets: [],
      booms: [],
      score: 0,
      lives: 3,
      toSpawn: total,
      totalEnemies: total,
      killed: 0,
      spawnTimer: 20,
      invuln: 90,
    };
  }, []);

  // Keyboard bindings
  useEffect(() => {
    function onDown(e: globalThis.KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", " ", "j"].includes(k)) {
        if (stateRef.current?.running) e.preventDefault();
        keysRef.current[k] = true;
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

  // Main Canvas Game Loop
  useEffect(() => {
    let rafId = 0;
    const HALF = 15;

    function canOccupy(grid: number[][], nx: number, ny: number): boolean {
      if (nx - HALF < 2 || nx + HALF > TANK_W - 2 || ny - HALF < 2 || ny + HALF > TANK_H - 2) return false;
      const pts = [
        [nx - HALF, ny - HALF],
        [nx + HALF, ny - HALF],
        [nx - HALF, ny + HALF],
        [nx + HALF, ny + HALF],
      ];
      for (const [px, py] of pts) {
        const c = Math.floor(px / TILE);
        const r = Math.floor(py / TILE);
        if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return false;
        if (grid[r][c] !== 0) return false;
      }
      return true;
    }

    function dirVec(dir: Dir): [number, number] {
      if (dir === "up") return [0, -1];
      if (dir === "down") return [0, 1];
      if (dir === "left") return [-1, 0];
      return [1, 0];
    }

    function drawTank(ctx: CanvasRenderingContext2D, t: TankEntity, isPlayer: boolean, blink: boolean) {
      if (blink) return;
      ctx.save();
      ctx.translate(t.x, t.y);
      const angle =
        t.dir === "up" ? 0 : t.dir === "right" ? Math.PI / 2 : t.dir === "down" ? Math.PI : -Math.PI / 2;
      ctx.rotate(angle);

      // Tracks
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(-15, -14, 6, 28);
      ctx.fillRect(9, -14, 6, 28);

      // Hull
      ctx.fillStyle = t.color;
      ctx.fillRect(-10, -11, 20, 22);

      // Turret
      ctx.fillStyle = isPlayer ? "#fef08a" : t.hp > 1 ? "#f43f5e" : "#fca5a5";
      ctx.fillRect(-6, -6, 12, 12);

      // Cannon barrel
      ctx.fillStyle = "#e2e8f0";
      ctx.fillRect(-2, -18, 4, 14);
      ctx.restore();
    }

    const loop = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) {
        rafId = requestAnimationFrame(loop);
        return;
      }

      const st = stateRef.current;
      ctx.fillStyle = "#0a0f1d";
      ctx.fillRect(0, 0, TANK_W, TANK_H);

      // Subtle battlefield grid lines
      ctx.strokeStyle = "rgba(148, 163, 184, 0.06)";
      ctx.lineWidth = 1;
      for (let c = 0; c <= COLS; c++) {
        ctx.beginPath();
        ctx.moveTo(c * TILE, 0);
        ctx.lineTo(c * TILE, TANK_H);
        ctx.stroke();
      }
      for (let r = 0; r <= ROWS; r++) {
        ctx.beginPath();
        ctx.moveTo(0, r * TILE);
        ctx.lineTo(TANK_W, r * TILE);
        ctx.stroke();
      }

      if (!st) {
        // Draw preview stage map when idle
        const previewGrid = buildTankStageMap(stage);
        for (let r = 0; r < ROWS; r++) {
          for (let c = 0; c < COLS; c++) {
            const cell = previewGrid[r][c];
            if (cell === 1) {
              ctx.fillStyle = "#c2410c";
              ctx.fillRect(c * TILE + 2, r * TILE + 2, TILE - 4, TILE - 4);
              ctx.strokeStyle = "#fdba74";
              ctx.strokeRect(c * TILE + 4, r * TILE + 4, TILE - 8, TILE - 8);
            } else if (cell === 2) {
              ctx.fillStyle = "#64748b";
              ctx.fillRect(c * TILE + 2, r * TILE + 2, TILE - 4, TILE - 4);
            } else if (cell === 3) {
              ctx.fillStyle = "#facc15";
              ctx.font = "700 22px sans-serif";
              ctx.textAlign = "center";
              ctx.fillText("🦅", c * TILE + TILE / 2, r * TILE + 28);
            }
          }
        }
        rafId = requestAnimationFrame(loop);
        return;
      }

      if (st.running) {
        const keys = keysRef.current;
        const p = st.player;
        if (st.invuln > 0) st.invuln--;
        if (p.cooldown > 0) p.cooldown--;

        // Player movement
        let moveDir: Dir | null = null;
        if (keys["w"] || keys["arrowup"]) moveDir = "up";
        else if (keys["s"] || keys["arrowdown"]) moveDir = "down";
        else if (keys["a"] || keys["arrowleft"]) moveDir = "left";
        else if (keys["d"] || keys["arrowright"]) moveDir = "right";

        if (moveDir) {
          p.dir = moveDir;
          const [vx, vy] = dirVec(moveDir);
          const nx = p.x + vx * p.speed;
          const ny = p.y + vy * p.speed;
          if (canOccupy(st.grid, nx, ny)) {
            p.x = nx;
            p.y = ny;
          }
        }

        // Player fire
        if ((keys[" "] || keys["j"]) && p.cooldown === 0) {
          const [vx, vy] = dirVec(p.dir);
          st.bullets.push({
            x: p.x + vx * 18,
            y: p.y + vy * 18,
            vx: vx * 6.2,
            vy: vy * 6.2,
            fromPlayer: true,
          });
          p.cooldown = 16;
        }

        // Spawn enemy tanks (max 4 active at once)
        if (st.toSpawn > 0 && st.enemies.length < 4) {
          st.spawnTimer--;
          if (st.spawnTimer <= 0) {
            const slots = [
              [TILE / 2, TILE / 2],
              [6 * TILE + TILE / 2, TILE / 2],
              [12 * TILE + TILE / 2, TILE / 2],
            ];
            const [sx, sy] = slots[Math.floor(Math.random() * slots.length)];
            const blocked = st.enemies.some((e) => Math.hypot(e.x - sx, e.y - sy) < 34);
            if (!blocked) {
              const heavy = st.stage >= 2 && Math.random() < 0.35;
              st.enemies.push({
                x: sx,
                y: sy,
                dir: "down",
                hp: heavy ? 2 : 1,
                maxHp: heavy ? 2 : 1,
                cooldown: 35 + Math.floor(Math.random() * 40),
                speed: heavy ? 1.15 : 1.55,
                aiTimer: 45 + Math.floor(Math.random() * 55),
                color: heavy ? "#ef4444" : "#38bdf8",
              });
              st.toSpawn--;
              st.spawnTimer = 85;
            }
          }
        }

        // Update enemies
        const dirs: Dir[] = ["up", "down", "left", "right"];
        for (const en of st.enemies) {
          if (en.cooldown > 0) en.cooldown--;
          en.aiTimer--;
          const [vx, vy] = dirVec(en.dir);
          const nx = en.x + vx * en.speed;
          const ny = en.y + vy * en.speed;
          const hitOther =
            Math.hypot(nx - p.x, ny - p.y) < 30 ||
            st.enemies.some((o) => o !== en && Math.hypot(nx - o.x, ny - o.y) < 30);

          if (!hitOther && canOccupy(st.grid, nx, ny) && en.aiTimer > 0) {
            en.x = nx;
            en.y = ny;
          } else {
            // Bias slightly downward toward Eagle Base
            en.dir = Math.random() < 0.42 ? "down" : dirs[Math.floor(Math.random() * dirs.length)];
            en.aiTimer = 35 + Math.floor(Math.random() * 60);
          }

          if (en.cooldown === 0) {
            const [bvx, bvy] = dirVec(en.dir);
            st.bullets.push({
              x: en.x + bvx * 18,
              y: en.y + bvy * 18,
              vx: bvx * 4.4,
              vy: bvy * 4.4,
              fromPlayer: false,
            });
            en.cooldown = 68 + Math.floor(Math.random() * 45);
          }
        }

        // Update bullets & collisions
        for (let i = st.bullets.length - 1; i >= 0; i--) {
          const b = st.bullets[i];
          b.x += b.vx;
          b.y += b.vy;
          if (b.x < 0 || b.x > TANK_W || b.y < 0 || b.y > TANK_H) {
            st.bullets.splice(i, 1);
            continue;
          }

          const c = Math.floor(b.x / TILE);
          const r = Math.floor(b.y / TILE);
          if (r >= 0 && r < ROWS && c >= 0 && c < COLS) {
            const tile = st.grid[r][c];
            if (tile === 1) {
              st.grid[r][c] = 0;
              st.booms.push({ x: b.x, y: b.y, r: 12, life: 1, color: "#fb923c" });
              st.bullets.splice(i, 1);
              continue;
            } else if (tile === 2) {
              st.booms.push({ x: b.x, y: b.y, r: 8, life: 1, color: "#94a3b8" });
              st.bullets.splice(i, 1);
              continue;
            } else if (tile === 3) {
              st.grid[r][c] = 0;
              st.booms.push({ x: b.x, y: b.y, r: 30, life: 1, color: "#ef4444" });
              st.bullets.splice(i, 1);
              st.running = false;
              setStatus("lose");
              setBanner("💥 老鹰基地被摧毁！重整旗鼓再来一局吧！");
              continue;
            }
          }

          // Bullet hits enemy
          if (b.fromPlayer) {
            let hit = false;
            for (let ei = st.enemies.length - 1; ei >= 0; ei--) {
              const en = st.enemies[ei];
              if (Math.hypot(b.x - en.x, b.y - en.y) < 17) {
                hit = true;
                en.hp -= 1;
                st.booms.push({ x: en.x, y: en.y, r: en.hp <= 0 ? 22 : 11, life: 1, color: "#facc15" });
                if (en.hp <= 0) {
                  st.enemies.splice(ei, 1);
                  st.killed += 1;
                  st.score += en.maxHp > 1 ? 200 : 100;
                  setHud({
                    score: st.score,
                    lives: st.lives,
                    remaining: st.totalEnemies - st.killed,
                    killed: st.killed,
                    total: st.totalEnemies,
                  });
                }
                break;
              }
            }
            if (hit) {
              st.bullets.splice(i, 1);
              continue;
            }
          } else {
            // Enemy bullet hits player
            if (st.invuln === 0 && Math.hypot(b.x - p.x, b.y - p.y) < 16) {
              st.bullets.splice(i, 1);
              st.booms.push({ x: p.x, y: p.y, r: 24, life: 1, color: "#f43f5e" });
              st.lives -= 1;
              setHud({
                score: st.score,
                lives: st.lives,
                remaining: st.totalEnemies - st.killed,
                killed: st.killed,
                total: st.totalEnemies,
              });
              if (st.lives <= 0) {
                st.running = false;
                setStatus("lose");
                setBanner("💥 坦克生命耗尽！再接再厉赢积分！");
              } else {
                p.x = 4 * TILE + TILE / 2;
                p.y = 10 * TILE + TILE / 2;
                p.dir = "up";
                st.invuln = 110;
              }
              continue;
            }
          }
        }

        // Check Victory!
        if (st.running && st.toSpawn === 0 && st.enemies.length === 0) {
          st.running = false;
          setStatus("win");
          void settleTankVictory(st.stage, st.score);
        }
      }

      // Draw Map Tiles
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const cell = st.grid[r][c];
          if (cell === 1) {
            ctx.fillStyle = "#c2410c";
            ctx.fillRect(c * TILE + 2, r * TILE + 2, TILE - 4, TILE - 4);
            ctx.fillStyle = "#ea580c";
            ctx.fillRect(c * TILE + 5, r * TILE + 5, TILE - 10, TILE / 2 - 6);
            ctx.fillRect(c * TILE + 5, r * TILE + TILE / 2 + 1, TILE - 10, TILE / 2 - 6);
          } else if (cell === 2) {
            ctx.fillStyle = "#64748b";
            ctx.fillRect(c * TILE + 2, r * TILE + 2, TILE - 4, TILE - 4);
            ctx.strokeStyle = "#cbd5e1";
            ctx.lineWidth = 1.5;
            ctx.strokeRect(c * TILE + 5, r * TILE + 5, TILE - 10, TILE - 10);
          } else if (cell === 3) {
            ctx.fillStyle = "rgba(250, 204, 21, 0.16)";
            ctx.fillRect(c * TILE + 2, r * TILE + 2, TILE - 4, TILE - 4);
            ctx.strokeStyle = "#facc15";
            ctx.lineWidth = 2;
            ctx.strokeRect(c * TILE + 2, r * TILE + 2, TILE - 4, TILE - 4);
            ctx.font = "700 22px sans-serif";
            ctx.textAlign = "center";
            ctx.fillText("🦅", c * TILE + TILE / 2, r * TILE + 28);
          }
        }
      }

      // Draw Player & Enemies
      drawTank(ctx, st.player, true, st.invuln > 0 && Math.floor(st.invuln / 6) % 2 === 0);
      for (const en of st.enemies) {
        drawTank(ctx, en, false, false);
      }

      // Draw Bullets
      for (const b of st.bullets) {
        ctx.fillStyle = b.fromPlayer ? "#fde047" : "#fb7185";
        ctx.beginPath();
        ctx.arc(b.x, b.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw Explosions
      for (let i = st.booms.length - 1; i >= 0; i--) {
        const bm = st.booms[i];
        bm.life -= 0.06;
        if (bm.life <= 0) {
          st.booms.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = bm.life;
        ctx.fillStyle = bm.color;
        ctx.beginPath();
        ctx.arc(bm.x, bm.y, bm.r * (1.3 - bm.life * 0.4), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [settleTankVictory, stage]);

  function holdKey(k: string, down: boolean) {
    keysRef.current[k] = down;
  }

  return (
    <div className="ws-aw-arcade-stage">
      <div className="ws-aw-arcade-top">
        <div className="ws-aw-arcade-stats">
          <span>🪖 关卡：<strong>第 {stage} 关</strong></span>
          <span>🎯 剩余敌军：<strong>{hud.remaining}</strong>/{hud.total}</span>
          <span>❤️ 生命：<strong>{"♥".repeat(Math.max(0, hud.lives))}</strong></span>
          <span>🏆 得分：<strong>{hud.score}</strong></span>
          <span className="ws-aw-arcade-prize">
            <Coins size={13} /> 通关奖励 +{Math.min(25, 12 + stage * 3)} 积分
          </span>
        </div>
        <div className="ws-aw-arcade-btns">
          {[1, 2, 3].map((s) => (
            <button
              key={s}
              type="button"
              className={`ws-aw-ctrl-pill${stage === s && status === "playing" ? " is-active" : ""}`}
              onClick={() => startStage(s)}
            >
              第 {s} 关
            </button>
          ))}
        </div>
      </div>

      {banner && <div className="ws-soc-toast is-ok">{banner}</div>}
      {bannerErr && <div className="ws-soc-toast is-err">{bannerErr}</div>}

      <div className="ws-aw-arcade-board-wrap">
        <div className="ws-aw-arcade-canvas-holder">
          <canvas ref={canvasRef} width={TANK_W} height={TANK_H} className="ws-aw-arcade-canvas" />
          {status !== "playing" && (
            <div className="ws-aw-arcade-overlay">
              <h3>
                {status === "win"
                  ? `🏆 第 ${stage} 关大获全胜！`
                  : status === "lose"
                    ? "💥 基地失守，再来一局！"
                    : "🪖 经典坦克大战 · 守卫基地赢积分"}
              </h3>
              <p>WASD / 方向键移动，空格键 / J 键开炮，消灭全部敌方坦克即可通关领取积分！</p>
              <div className="ws-aw-arcade-overlay-acts">
                <button type="button" className="ws-primary" onClick={() => startStage(status === "win" ? Math.min(3, stage + 1) : stage)}>
                  {status === "win" ? <Play size={14} /> : <RotateCcw size={14} />}
                  {status === "win" ? (stage < 3 ? `挑战第 ${stage + 1} 关` : "重打第 3 关") : status === "idle" ? "开始第 1 关" : "重新挑战"}
                </button>
              </div>
            </div>
          )}
          {claiming && (
            <div className="ws-aw-gta-claiming">
              <LoaderCircle size={16} className="ws-spin" /> 正在发放胜利积分…
            </div>
          )}
        </div>

        <div className="ws-aw-arcade-side-pad">
          <div className="ws-aw-arcade-guide">
            <h4><Shield size={14} /> 战地操作指南</h4>
            <ul>
              <li><strong>移动：</strong>W A S D 或 方向键</li>
              <li><strong>开火：</strong>空格键 (Space) 或 J 键</li>
              <li><strong>目标：</strong>保护底部 🦅 老鹰基地，击毁全部敌军坦克</li>
              <li><strong>奖励：</strong>第 1/2/3 关胜利分别赢 +15 / +18 / +21 真实积分</li>
            </ul>
          </div>

          <div className="ws-aw-touch-pad">
            <div className="ws-aw-dpad is-inline">
              <button
                type="button"
                className="is-up"
                onMouseDown={() => holdKey("w", true)}
                onMouseUp={() => holdKey("w", false)}
                onMouseLeave={() => holdKey("w", false)}
                onTouchStart={(e) => {
                  e.preventDefault();
                  holdKey("w", true);
                }}
                onTouchEnd={() => holdKey("w", false)}
              >
                ▲
              </button>
              <button
                type="button"
                className="is-left"
                onMouseDown={() => holdKey("a", true)}
                onMouseUp={() => holdKey("a", false)}
                onMouseLeave={() => holdKey("a", false)}
                onTouchStart={(e) => {
                  e.preventDefault();
                  holdKey("a", true);
                }}
                onTouchEnd={() => holdKey("a", false)}
              >
                ◀
              </button>
              <button
                type="button"
                className="is-down"
                onMouseDown={() => holdKey("s", true)}
                onMouseUp={() => holdKey("s", false)}
                onMouseLeave={() => holdKey("s", false)}
                onTouchStart={(e) => {
                  e.preventDefault();
                  holdKey("s", true);
                }}
                onTouchEnd={() => holdKey("s", false)}
              >
                ▼
              </button>
              <button
                type="button"
                className="is-right"
                onMouseDown={() => holdKey("d", true)}
                onMouseUp={() => holdKey("d", false)}
                onMouseLeave={() => holdKey("d", false)}
                onTouchStart={(e) => {
                  e.preventDefault();
                  holdKey("d", true);
                }}
                onTouchEnd={() => holdKey("d", false)}
              >
                ▶
              </button>
            </div>
            <button
              type="button"
              className="ws-aw-fire-btn"
              onMouseDown={() => holdKey(" ", true)}
              onMouseUp={() => holdKey(" ", false)}
              onMouseLeave={() => holdKey(" ", false)}
              onTouchStart={(e) => {
                e.preventDefault();
                holdKey(" ", true);
              }}
              onTouchEnd={() => holdKey(" ", false)}
            >
              <Flame size={18} /> 开炮
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 2. 霓虹贪吃蛇 (达到 100 分即胜利领积分)
// ============================================================================
const SNAKE_GRID = 20;
const SNAKE_CELL = 21;
const SNAKE_SIZE = SNAKE_GRID * SNAKE_CELL; // 420
const SNAKE_WIN_SCORE = 100;

function NeonSnakeArcade({
  signedIn,
  onRewardClaimed,
}: {
  signedIn: boolean;
  onRewardClaimed: (balanceAfter: number, quota: WorldRewardQuota, msg: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState<"idle" | "playing" | "win" | "lose">("idle");
  const [score, setScore] = useState(0);
  const [banner, setBanner] = useState("");
  const [bannerErr, setBannerErr] = useState("");
  const [claiming, setClaiming] = useState(false);

  const gameRef = useRef({
    running: false,
    snake: [
      { x: 10, y: 10 },
      { x: 9, y: 10 },
      { x: 8, y: 10 },
    ],
    dir: { x: 1, y: 0 },
    nextDir: { x: 1, y: 0 },
    food: { x: 14, y: 10, golden: false },
    score: 0,
  });

  const settleSnakeWin = useCallback(
    async (finalScore: number) => {
      if (!signedIn) {
        setBanner(`🏆 霓虹贪吃蛇达成 ${finalScore} 分胜利！登录后即可真实领取胜利积分！`);
        return;
      }
      setClaiming(true);
      setBannerErr("");
      try {
        const res = await api<{
          grantedCredits: number;
          balanceAfter: number;
          quota: WorldRewardQuota;
          message: string;
        }>("/api/agent-world/society", {
          action: "arcade_reward_claim",
          game: "snake",
          stage: 1,
          score: finalScore,
        });
        setBanner(res.message);
        onRewardClaimed(res.balanceAfter, res.quota, res.message);
      } catch (ex) {
        setBannerErr(errorText(ex));
      } finally {
        setClaiming(false);
      }
    },
    [onRewardClaimed, signedIn],
  );

  function spawnFood(snake: Array<{ x: number; y: number }>) {
    for (let tries = 0; tries < 80; tries++) {
      const fx = Math.floor(Math.random() * SNAKE_GRID);
      const fy = Math.floor(Math.random() * SNAKE_GRID);
      if (!snake.some((s) => s.x === fx && s.y === fy)) {
        return { x: fx, y: fy, golden: Math.random() < 0.25 };
      }
    }
    return { x: 2, y: 2, golden: false };
  }

  function startSnake() {
    const initSnake = [
      { x: 10, y: 10 },
      { x: 9, y: 10 },
      { x: 8, y: 10 },
    ];
    gameRef.current = {
      running: true,
      snake: initSnake,
      dir: { x: 1, y: 0 },
      nextDir: { x: 1, y: 0 },
      food: spawnFood(initSnake),
      score: 0,
    };
    setScore(0);
    setBanner("");
    setBannerErr("");
    setStatus("playing");
  }

  const turn = useCallback((dx: number, dy: number) => {
    const cur = gameRef.current.dir;
    if (cur.x + dx === 0 && cur.y + dy === 0) return;
    gameRef.current.nextDir = { x: dx, y: dy };
  }, []);

  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      if (!gameRef.current.running) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const k = e.key.toLowerCase();
      if (k === "w" || k === "arrowup") {
        e.preventDefault();
        turn(0, -1);
      } else if (k === "s" || k === "arrowdown") {
        e.preventDefault();
        turn(0, 1);
      } else if (k === "a" || k === "arrowleft") {
        e.preventDefault();
        turn(-1, 0);
      } else if (k === "d" || k === "arrowright") {
        e.preventDefault();
        turn(1, 0);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [turn]);

  useEffect(() => {
    const draw = () => {
      const ctx = canvasRef.current?.getContext("2d");
      if (!ctx) return;
      const g = gameRef.current;

      ctx.fillStyle = "#0b0f1f";
      ctx.fillRect(0, 0, SNAKE_SIZE, SNAKE_SIZE);

      ctx.strokeStyle = "rgba(124, 58, 237, 0.14)";
      ctx.lineWidth = 1;
      for (let i = 0; i <= SNAKE_GRID; i++) {
        ctx.beginPath();
        ctx.moveTo(i * SNAKE_CELL, 0);
        ctx.lineTo(i * SNAKE_CELL, SNAKE_SIZE);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i * SNAKE_CELL);
        ctx.lineTo(SNAKE_SIZE, i * SNAKE_CELL);
        ctx.stroke();
      }

      // Food orb
      ctx.fillStyle = g.food.golden ? "#facc15" : "#ff4fd8";
      ctx.beginPath();
      ctx.arc(
        g.food.x * SNAKE_CELL + SNAKE_CELL / 2,
        g.food.y * SNAKE_CELL + SNAKE_CELL / 2,
        g.food.golden ? 8 : 6.5,
        0,
        Math.PI * 2,
      );
      ctx.fill();

      // Snake body
      g.snake.forEach((seg, idx) => {
        ctx.fillStyle = idx === 0 ? "#22d3ee" : idx % 2 === 0 ? "#38bdf8" : "#818cf8";
        ctx.fillRect(seg.x * SNAKE_CELL + 2, seg.y * SNAKE_CELL + 2, SNAKE_CELL - 4, SNAKE_CELL - 4);
      });
    };

    draw();
    const timer = setInterval(() => {
      const g = gameRef.current;
      if (!g.running) {
        draw();
        return;
      }

      g.dir = g.nextDir;
      const head = { x: g.snake[0].x + g.dir.x, y: g.snake[0].y + g.dir.y };
      const hitWall = head.x < 0 || head.x >= SNAKE_GRID || head.y < 0 || head.y >= SNAKE_GRID;
      const hitSelf = g.snake.some((s) => s.x === head.x && s.y === head.y);
      if (hitWall || hitSelf) {
        g.running = false;
        setStatus("lose");
        draw();
        return;
      }

      g.snake.unshift(head);
      if (head.x === g.food.x && head.y === g.food.y) {
        g.score += g.food.golden ? 20 : 10;
        setScore(g.score);
        g.food = spawnFood(g.snake);
        if (g.score >= SNAKE_WIN_SCORE) {
          g.running = false;
          setStatus("win");
          void settleSnakeWin(g.score);
        }
      } else {
        g.snake.pop();
      }
      draw();
    }, 118);

    return () => clearInterval(timer);
  }, [settleSnakeWin]);

  return (
    <div className="ws-aw-arcade-stage">
      <div className="ws-aw-arcade-top">
        <div className="ws-aw-arcade-stats">
          <span>🐍 当前得分：<strong>{score}</strong> / {SNAKE_WIN_SCORE} 分通关</span>
          <span className="ws-aw-arcade-prize">
            <Coins size={13} /> 达到 {SNAKE_WIN_SCORE} 分即胜利赢 +12 积分
          </span>
        </div>
        <button type="button" className="ws-primary" onClick={startSnake}>
          <Play size={13} /> {status === "playing" ? "重新开始" : "开始挑战"}
        </button>
      </div>

      {banner && <div className="ws-soc-toast is-ok">{banner}</div>}
      {bannerErr && <div className="ws-soc-toast is-err">{bannerErr}</div>}

      <div className="ws-aw-arcade-board-wrap">
        <div className="ws-aw-arcade-canvas-holder is-square">
          <canvas ref={canvasRef} width={SNAKE_SIZE} height={SNAKE_SIZE} className="ws-aw-arcade-canvas" />
          {status !== "playing" && (
            <div className="ws-aw-arcade-overlay">
              <h3>
                {status === "win"
                  ? `🎉 霓虹贪吃蛇通关胜利 (${score} 分)！`
                  : status === "lose"
                    ? `💥 撞墙啦！本局 ${score} 分`
                    : "🐍 霓虹贪吃蛇 · 吃满 100 分赢积分"}
              </h3>
              <p>粉色能量球 +10 分，金色超级球 +20 分，达到 100 分立刻胜利发积分！</p>
              <button type="button" className="ws-primary" onClick={startSnake}>
                <Play size={14} /> {status === "idle" ? "开始游戏" : "再来一局"}
              </button>
            </div>
          )}
          {claiming && (
            <div className="ws-aw-gta-claiming">
              <LoaderCircle size={16} className="ws-spin" /> 正在发放胜利积分…
            </div>
          )}
        </div>

        <div className="ws-aw-arcade-side-pad">
          <div className="ws-aw-arcade-guide">
            <h4><Trophy size={14} /> 规则说明</h4>
            <ul>
              <li>方向键或 WASD 控制移动方向</li>
              <li>粉色光球 +10 分，金色光球 +20 分</li>
              <li>累计达到 <strong>100 分</strong>即刻胜利，奖励真实积分入账</li>
            </ul>
          </div>
          <div className="ws-aw-dpad is-inline">
            <button type="button" className="is-up" onClick={() => turn(0, -1)}>▲</button>
            <button type="button" className="is-left" onClick={() => turn(-1, 0)}>◀</button>
            <button type="button" className="is-down" onClick={() => turn(0, 1)}>▼</button>
            <button type="button" className="is-right" onClick={() => turn(1, 0)}>▶</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 3. 小游戏中心容器（雀神麻将 + 坦克大战 + 霓虹贪吃蛇）
// ============================================================================
export function AgentWorldMiniGames({
  myAgentName,
  myAvatarUrl,
  peers,
  walletBalance,
  signedIn,
  matches,
  rewardQuota,
  onBalanceChange,
  onQuotaChange,
  onRefreshSociety,
}: {
  myAgentName: string;
  myAvatarUrl: string | null;
  peers: AgentPlazaCard[];
  walletBalance: number;
  signedIn: boolean;
  matches: WorldMahjongMatchRecord[];
  rewardQuota: WorldRewardQuota;
  onBalanceChange: (next: number) => void;
  onQuotaChange: (next: WorldRewardQuota) => void;
  onRefreshSociety: () => void;
}) {
  const [game, setGame] = useState<MiniGameKey>("mahjong");

  return (
    <div className="ws-aw-minigames-wrap">
      <div className="ws-box ws-aw-minigames-bar">
        <div className="ws-aw-minigames-tabs">
          <button
            type="button"
            className={game === "mahjong" ? "is-active" : ""}
            onClick={() => setGame("mahjong")}
          >
            🀄 雀神麻将
            <small>4 人积分桌 · 自摸通吃三家</small>
          </button>
          <button
            type="button"
            className={game === "tank" ? "is-active" : ""}
            onClick={() => setGame("tank")}
          >
            🪖 坦克大战
            <small>守卫基地 · 过关赢 +15~21 积分</small>
          </button>
          <button
            type="button"
            className={game === "snake" ? "is-active" : ""}
            onClick={() => setGame("snake")}
          >
            🐍 霓虹贪吃蛇
            <small>满 100 分通关赢 +12 积分</small>
          </button>
        </div>
        <div className="ws-aw-minigames-quota">
          <Gamepad2 size={14} />
          <span>
            今日街机胜场奖励：<strong>{rewardQuota.arcadeEarnedToday}</strong> / {rewardQuota.arcadeDailyCap} 积分
            <em>（胜 {rewardQuota.arcadeWinsToday} 局）</em>
          </span>
        </div>
      </div>

      {game === "mahjong" && (
        <AgentWorldMahjong
          myAgentName={myAgentName}
          myAvatarUrl={myAvatarUrl}
          peers={peers}
          walletBalance={walletBalance}
          signedIn={signedIn}
          matches={matches}
          onBalanceChange={onBalanceChange}
          onRefreshSociety={onRefreshSociety}
        />
      )}

      {game === "tank" && (
        <TankBattleArcade
          signedIn={signedIn}
          onRewardClaimed={(bal, quota) => {
            onBalanceChange(bal);
            onQuotaChange(quota);
            onRefreshSociety();
          }}
        />
      )}

      {game === "snake" && (
        <NeonSnakeArcade
          signedIn={signedIn}
          onRewardClaimed={(bal, quota) => {
            onBalanceChange(bal);
            onQuotaChange(quota);
            onRefreshSociety();
          }}
        />
      )}
    </div>
  );
}
