"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, Coins, FastForward, Hand, Play, RotateCcw, Sparkles, Trophy, User } from "lucide-react";
import { api, errorText } from "@/lib/browser-api";
import { withBasePath } from "@/lib/base-path";
import type { AgentPlazaCard } from "@/lib/platform/agent-plaza";
import type { WorldMahjongMatchRecord } from "@/lib/platform/agent-world-society";
import {
  canKongFromDiscard,
  canPong,
  checkMahjongWin,
  createShuffledDeck,
  findConcealedKongTile,
  parseTile,
  pickAiDiscard,
  shouldAiPong,
  sortHand,
  type MahjongSeat,
  type TileCode,
} from "@/lib/platform/mahjong-engine";

interface Props {
  myAgentName: string;
  myAvatarUrl?: string | null;
  peers: AgentPlazaCard[];
  walletBalance: number;
  signedIn: boolean;
  matches: WorldMahjongMatchRecord[];
  onBalanceChange: (nextBalance: number) => void;
  onRefreshSociety: () => void;
}

interface PendingHumanClaim {
  tile: TileCode;
  fromSeat: number;
  canHu: boolean;
  huPattern: string;
  canKong: boolean;
  canPong: boolean;
}

interface TableState {
  phase: "idle" | "playing" | "human_discard" | "human_claim" | "finished";
  matchId: string;
  stake: number;
  wall: TileCode[];
  seats: MahjongSeat[];
  turnSeat: number;
  lastDiscard: { seat: number; tile: TileCode } | null;
  pendingClaim: PendingHumanClaim | null;
  humanTookOver: boolean;
  log: string[];
  result: {
    outcome: "win" | "self_draw" | "lose" | "draw";
    winnerSeat: number | null;
    winnerName: string;
    winType: string;
    payoutCredits: number;
    netDeltaCredits: number;
  } | null;
}

function TileChip({
  code,
  small = false,
  clickable = false,
  highlight = false,
  onClick,
}: {
  code: TileCode;
  small?: boolean;
  clickable?: boolean;
  highlight?: boolean;
  onClick?: () => void;
}) {
  const info = parseTile(code);
  return (
    <button
      type="button"
      disabled={!clickable}
      onClick={onClick}
      className={`ws-mj-tile ${info.colorClass}${small ? " is-sm" : ""}${clickable ? " is-playable" : ""}${highlight ? " is-hi" : ""}`}
      title={info.label}
    >
      <span className="ws-mj-rank">{info.topChar}</span>
      <span className="ws-mj-unit">{info.bottomChar}</span>
    </button>
  );
}

function cleanName(raw: string): string {
  const s = (raw || "").trim();
  const parts = s.split(/\s*·\s*/);
  if (parts.length > 1 && /Agent$/i.test(parts[parts.length - 1])) return parts[0].trim();
  return s || "神秘牌友";
}

export function AgentWorldMahjong({
  myAgentName,
  myAvatarUrl,
  peers,
  walletBalance,
  signedIn,
  matches,
  onBalanceChange,
  onRefreshSociety,
}: Props) {
  const [stake, setStake] = useState<number>(10);
  const [humanControl, setHumanControl] = useState<boolean>(false);
  const [fastMode, setFastMode] = useState<boolean>(false);
  const [starting, setStarting] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [autoExitBanner, setAutoExitBanner] = useState<string>("");
  const [opponentCredits, setOpponentCredits] = useState<[number, number, number]>([120, 95, 70]);
  const [seatRoundDelta, setSeatRoundDelta] = useState<[number, number, number, number]>([0, 0, 0, 0]);
  const [opponentShift, setOpponentShift] = useState<number>(0);

  const opponents = useMemo(() => {
    const others = peers.filter((c) => !c.isMine);
    const defaults = [
      { displayName: "林知行", avatarUrl: null as string | null },
      { displayName: "顾星遥", avatarUrl: null as string | null },
      { displayName: "苏禾", avatarUrl: null as string | null },
      { displayName: "陈序", avatarUrl: null as string | null },
      { displayName: "陆川", avatarUrl: null as string | null },
    ];
    const pool = others.length >= 3 ? others : defaults;
    return [0, 1, 2].map((i) => {
      const picked = pool[(i + opponentShift) % pool.length] ?? defaults[i];
      return {
        name: cleanName(picked.displayName),
        avatarUrl: picked.avatarUrl ?? null,
      };
    });
  }, [peers, opponentShift]);

  const [table, setTable] = useState<TableState>(() => ({
    phase: "idle",
    matchId: "",
    stake: 10,
    wall: [],
    seats: [],
    turnSeat: 0,
    lastDiscard: null,
    pendingClaim: null,
    humanTookOver: false,
    log: [],
    result: null,
  }));

  const humanControlRef = useRef(humanControl);
  useEffect(() => {
    humanControlRef.current = humanControl;
  }, [humanControl]);

  const settlingRef = useRef(false);

  const settleOnServer = useCallback(
    async (
      matchId: string,
      outcome: "win" | "self_draw" | "lose" | "draw",
      winnerSeat: number | null,
      winnerName: string,
      winType: string,
      humanTookOver: boolean,
    ) => {
      if (settlingRef.current) return;
      settlingRef.current = true;
      try {
        const res = await api<{ payoutCredits: number; netDeltaCredits: number; balanceAfter: number }>(
          "/api/agent-world/society",
          {
            action: "mahjong_settle",
            matchId,
            outcome,
            winnerName,
            winType,
            humanTookOver,
          },
        );
        onBalanceChange(res.balanceAfter);

        // Update all 4 players' visible credits transparently and auto-kick any bust AI or user
        const curStake = table.stake || stake;
        const deltas: [number, number, number, number] = [0, 0, 0, 0];
        if (outcome === "self_draw" && winnerSeat !== null) {
          for (let s = 0; s < 4; s++) {
            deltas[s] = s === winnerSeat ? curStake * 3 : -curStake;
          }
        } else if (outcome !== "draw" && winnerSeat !== null) {
          const loserSeat = table.lastDiscard?.seat ?? ((winnerSeat + 3) % 4);
          deltas[winnerSeat] = curStake;
          if (loserSeat !== winnerSeat) deltas[loserSeat] = -curStake;
          if (winnerSeat !== 0 && deltas[0] === 0) deltas[0] = -curStake;
        }
        deltas[0] = res.netDeltaCredits;
        setSeatRoundDelta(deltas);

        const nextOppCredits: [number, number, number] = [
          Math.max(0, opponentCredits[0] + deltas[1]),
          Math.max(0, opponentCredits[1] + deltas[2]),
          Math.max(0, opponentCredits[2] + deltas[3]),
        ];
        const bustLogs: string[] = [];
        let rotated = false;
        for (let i = 0; i < 3; i++) {
          if (nextOppCredits[i] < curStake) {
            bustLogs.push(`牌友「${opponents[i].name}」积分不足（剩 ${nextOppCredits[i]} 分）已自动退出牌桌，新牌友入座补位！`);
            nextOppCredits[i] = 80 + i * 25;
            rotated = true;
          }
        }
        setOpponentCredits(nextOppCredits);
        if (rotated) setOpponentShift((s) => s + 1);

        if (res.balanceAfter < curStake) {
          setAutoExitBanner(
            `本局已结算（净收支 ${res.netDeltaCredits >= 0 ? `+${res.netDeltaCredits}` : res.netDeltaCredits} 积分）。您当前总积分（${res.balanceAfter} 积分）不足本桌底分（${curStake} 积分），已自动退出牌桌！可切换更低底分或前往「开店打工」赚积分。`,
          );
          setTable((prev) => ({
            ...prev,
            phase: "idle",
            log: [...prev.log, ...bustLogs, `你的积分不足 ${curStake}，已自动退出牌桌。`],
            result: null,
          }));
        } else {
          setTable((prev) => ({
            ...prev,
            phase: "finished",
            log: bustLogs.length ? [...prev.log, ...bustLogs] : prev.log,
            result: {
              outcome,
              winnerSeat,
              winnerName,
              winType,
              payoutCredits: res.payoutCredits,
              netDeltaCredits: res.netDeltaCredits,
            },
          }));
        }
        onRefreshSociety();
      } catch (err) {
        setError(errorText(err));
        setTable((prev) => ({
          ...prev,
          phase: "finished",
          result: {
            outcome,
            winnerSeat,
            winnerName,
            winType,
            payoutCredits: 0,
            netDeltaCredits: 0,
          },
        }));
      } finally {
        settlingRef.current = false;
      }
    },
    [onBalanceChange, onRefreshSociety],
  );

  async function handleStartGame() {
    if (starting) return;
    if (!signedIn) {
      setError("请先登录棱创 AI 账号后再使用积分开局打麻将。");
      return;
    }
    if (walletBalance < stake) {
      const msg = `当前总积分（${walletBalance} 积分）不足本桌底分（${stake} 积分），已自动退出牌桌！请调低底分或前往「开店打工」赚取积分。`;
      setAutoExitBanner(msg);
      setError(msg);
      setTable((prev) => ({ ...prev, phase: "idle", result: null }));
      return;
    }
    setAutoExitBanner("");
    setSeatRoundDelta([0, 0, 0, 0]);
    setStarting(true);
    setError("");
    settlingRef.current = false;
    try {
      const res = await api<{ matchId: string; stakeCredits: number; balanceAfter: number }>(
        "/api/agent-world/society",
        {
          action: "mahjong_start",
          agentName: cleanName(myAgentName),
          stakeCredits: stake,
        },
      );
      onBalanceChange(res.balanceAfter);

      const deck = createShuffledDeck();
      const seat0Hand = sortHand(deck.splice(0, 14)); // East dealer gets 14 tiles
      const seat1Hand = sortHand(deck.splice(0, 13));
      const seat2Hand = sortHand(deck.splice(0, 13));
      const seat3Hand = sortHand(deck.splice(0, 13));

      const seats: MahjongSeat[] = [
        {
          seatIndex: 0,
          wind: "东",
          name: cleanName(myAgentName),
          avatarUrl: myAvatarUrl,
          isUserSeat: true,
          hand: seat0Hand,
          melds: [],
          discards: [],
          speech: humanControl ? "主人已接管本座，亲自出牌！" : "我先坐庄摸 14 张，看我手气！",
        },
        {
          seatIndex: 1,
          wind: "南",
          name: opponents[0].name,
          avatarUrl: opponents[0].avatarUrl,
          isUserSeat: false,
          hand: seat1Hand,
          melds: [],
          discards: [],
          speech: "坐等东家先出牌～",
        },
        {
          seatIndex: 2,
          wind: "西",
          name: opponents[1].name,
          avatarUrl: opponents[1].avatarUrl,
          isUserSeat: false,
          hand: seat2Hand,
          melds: [],
          discards: [],
          speech: "今天手气不错，准备大杀四方！",
        },
        {
          seatIndex: 3,
          wind: "北",
          name: opponents[2].name,
          avatarUrl: opponents[2].avatarUrl,
          isUserSeat: false,
          hand: seat3Hand,
          melds: [],
          discards: [],
          speech: "先看牌型，稳扎稳打。",
        },
      ];

      setTable({
        phase: humanControl ? "human_discard" : "playing",
        matchId: res.matchId,
        stake: res.stakeCredits,
        wall: deck,
        seats,
        turnSeat: 0,
        lastDiscard: null,
        pendingClaim: null,
        humanTookOver: humanControl,
        log: [`🎴 开局！底分 ${res.stakeCredits} 积分已入池，${seats[0].name} 坐东庄先出牌。`],
        result: null,
      });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setStarting(false);
    }
  }

  // Toggle between Watch AI and Human Takeover seamlessly at ANY moment mid-hand!
  function handleToggleControl(nextHuman: boolean) {
    setHumanControl(nextHuman);
    setTable((prev) => {
      if (prev.phase === "idle" || prev.phase === "finished") return prev;
      const seats = prev.seats.map((s, idx) =>
        idx === 0
          ? { ...s, speech: nextHuman ? "🙋 主人已亲自接管牌桌！" : "🤖 已交回 Agent 分身托管代打！" }
          : s,
      );
      if (nextHuman && prev.phase === "playing" && prev.turnSeat === 0 && seats[0].hand.length % 3 === 2) {
        return {
          ...prev,
          seats,
          phase: "human_discard",
          humanTookOver: true,
          log: [...prev.log.slice(-24), "🙋 人类玩家接管了东家位置，请点击手牌出牌！"],
        };
      }
      if (!nextHuman && (prev.phase === "human_discard" || prev.phase === "human_claim")) {
        return {
          ...prev,
          seats,
          phase: "playing",
          pendingClaim: null,
          log: [...prev.log.slice(-24), "🤖 已切换回 Agent 分身自动代打（观战模式）。"],
        };
      }
      return {
        ...prev,
        seats,
        humanTookOver: prev.humanTookOver || nextHuman,
      };
    });
  }

  // Process a discard from `seatIdx`, check claims (Hu / Pong / Kong), and advance turn
  const processDiscard = useCallback(
    (prev: TableState, seatIdx: number, tileIndex: number, customSpeech?: string): TableState => {
      const seats = prev.seats.map((s) => ({
        ...s,
        hand: [...s.hand],
        melds: [...s.melds],
        discards: [...s.discards],
      }));
      const wall = [...prev.wall];
      const actor = seats[seatIdx];
      const [discarded] = actor.hand.splice(tileIndex, 1);
      actor.hand = sortHand(actor.hand);
      actor.discards.push(discarded);
      const tileLabel = parseTile(discarded).label;
      actor.speech = customSpeech || `打出 ${tileLabel}`;
      const log = [...prev.log.slice(-24), `${actor.wind}家【${actor.name}】打出 ${tileLabel}`];

      // 1. Check if any other seat can WIN (放炮胡) on this discard
      for (let offset = 1; offset <= 3; offset++) {
        const idx = (seatIdx + offset) % 4;
        const candidate = seats[idx];
        const winCheck = checkMahjongWin([...candidate.hand, discarded], candidate.melds, false);
        if (winCheck.canWin) {
          if (idx === 0 && humanControlRef.current) {
            return {
              ...prev,
              seats,
              wall,
              lastDiscard: { seat: seatIdx, tile: discarded },
              phase: "human_claim",
              pendingClaim: {
                tile: discarded,
                fromSeat: seatIdx,
                canHu: true,
                huPattern: winCheck.pattern,
                canKong: canKongFromDiscard(candidate.hand, discarded),
                canPong: canPong(candidate.hand, discarded),
              },
              log: [...log, `🔥 你可以胡 ${tileLabel}（${winCheck.pattern}）！`],
            };
          }
          candidate.hand = sortHand([...candidate.hand, discarded]);
          candidate.speech = `胡了！！${winCheck.pattern}，收积分！`;
          void settleOnServer(
            prev.matchId,
            idx === 0 ? "win" : "lose",
            idx,
            candidate.name,
            `${winCheck.pattern}（接炮）`,
            prev.humanTookOver,
          );
          return {
            ...prev,
            seats,
            wall,
            lastDiscard: { seat: seatIdx, tile: discarded },
            phase: "finished",
            log: [...log, `🎉 ${candidate.wind}家【${candidate.name}】接炮胡牌（${winCheck.pattern}）！`],
          };
        }
      }

      // 2. Check if human (seat 0) wants to Pong / Kong
      if (seatIdx !== 0 && humanControlRef.current) {
        const userHand = seats[0].hand;
        const canK = canKongFromDiscard(userHand, discarded);
        const canP = canPong(userHand, discarded);
        if (canK || canP) {
          return {
            ...prev,
            seats,
            wall,
            lastDiscard: { seat: seatIdx, tile: discarded },
            phase: "human_claim",
            pendingClaim: {
              tile: discarded,
              fromSeat: seatIdx,
              canHu: false,
              huPattern: "",
              canKong: canK,
              canPong: canP,
            },
            log,
          };
        }
      }

      // 3. Check if AI seats (including seat 0 when AI-controlled) want to Pong
      for (let offset = 1; offset <= 3; offset++) {
        const idx = (seatIdx + offset) % 4;
        if (idx === 0 && humanControlRef.current) continue;
        const candidate = seats[idx];
        if (shouldAiPong(candidate.hand, candidate.melds, discarded)) {
          let removed = 0;
          candidate.hand = candidate.hand.filter((t) => {
            if (t === discarded && removed < 2) {
              removed++;
              return false;
            }
            return true;
          });
          candidate.melds.push({ type: "pong", tile: discarded, tiles: [discarded, discarded, discarded] });
          candidate.speech = `碰！${tileLabel} 收下了！`;
          return {
            ...prev,
            seats,
            wall,
            turnSeat: idx,
            lastDiscard: { seat: seatIdx, tile: discarded },
            phase: "playing",
            pendingClaim: null,
            log: [...log, `💥 ${candidate.wind}家【${candidate.name}】碰了 ${tileLabel}！`],
          };
        }
      }

      // 4. Advance to next seat and draw from wall
      if (wall.length === 0) {
        void settleOnServer(prev.matchId, "draw", null, "流局", "荒庄流局（退还底分）", prev.humanTookOver);
        return {
          ...prev,
          seats,
          wall,
          phase: "finished",
          log: [...log, "⚖️ 牌墙已摸完，本局流局，底分原路退还！"],
        };
      }

      const nextSeat = (seatIdx + 1) % 4;
      const drawn = wall.shift()!;
      seats[nextSeat].hand.push(drawn);

      // If nextSeat is human seat & human controls it, wait for human action!
      if (nextSeat === 0 && humanControlRef.current) {
        const selfWin = checkMahjongWin(seats[0].hand, seats[0].melds, true);
        seats[0].speech = selfWin.canWin
          ? `🔥 摸到 ${parseTile(drawn).label}，可以自摸胡牌（${selfWin.pattern}）！`
          : `摸到 ${parseTile(drawn).label}，请点击手牌出牌。`;
        return {
          ...prev,
          seats,
          wall,
          turnSeat: 0,
          lastDiscard: { seat: seatIdx, tile: discarded },
          phase: "human_discard",
          pendingClaim: null,
          log,
        };
      }

      return {
        ...prev,
        seats,
        wall,
        turnSeat: nextSeat,
        lastDiscard: { seat: seatIdx, tile: discarded },
        phase: "playing",
        pendingClaim: null,
        log,
      };
    },
    [settleOnServer],
  );

  // Main AI Game Loop Ticker
  useEffect(() => {
    if (table.phase !== "playing") return;
    const delayMs = fastMode ? 450 : 1050;
    const timer = setTimeout(() => {
      setTable((prev) => {
        if (prev.phase !== "playing") return prev;
        const seat = prev.seats[prev.turnSeat];
        if (!seat) return prev;

        // If user toggled human control right before seat 0's turn
        if (prev.turnSeat === 0 && humanControlRef.current) {
          return { ...prev, phase: "human_discard", humanTookOver: true };
        }

        // Check Self-Draw Hu (自摸)
        if (seat.hand.length % 3 === 2) {
          const selfWin = checkMahjongWin(seat.hand, seat.melds, true);
          if (selfWin.canWin) {
            const seats = prev.seats.map((s, idx) =>
              idx === prev.turnSeat ? { ...s, hand: sortHand(s.hand), speech: `自摸胡牌！！${selfWin.pattern}！` } : s,
            );
            void settleOnServer(
              prev.matchId,
              prev.turnSeat === 0 ? "self_draw" : "lose",
              prev.turnSeat,
              seat.name,
              selfWin.pattern,
              prev.humanTookOver,
            );
            return {
              ...prev,
              seats,
              phase: "finished",
              log: [...prev.log.slice(-24), `🏆 ${seat.wind}家【${seat.name}】自摸胡牌（${selfWin.pattern}）！`],
            };
          }

          // Check Concealed Kong (暗杠)
          const kongTile = findConcealedKongTile(seat.hand);
          if (kongTile && prev.wall.length > 0) {
            const wall = [...prev.wall];
            const bonusDraw = wall.shift()!;
            const seats = prev.seats.map((s, idx) => {
              if (idx !== prev.turnSeat) return s;
              const nextHand = [...s.hand.filter((t) => t !== kongTile), bonusDraw];
              return {
                ...s,
                hand: nextHand,
                melds: [...s.melds, { type: "kong" as const, tile: kongTile, tiles: [kongTile, kongTile, kongTile, kongTile] }],
                speech: `暗杠 ${parseTile(kongTile).label}，补摸一张！`,
              };
            });
            return {
              ...prev,
              seats,
              wall,
              log: [...prev.log.slice(-24), `⚡ ${seat.wind}家【${seat.name}】暗杠 ${parseTile(kongTile).label}！`],
            };
          }

          // Pick smart AI discard
          const { discardIndex, banter } = pickAiDiscard(seat.hand, seat.melds);
          return processDiscard(prev, prev.turnSeat, discardIndex, banter);
        }

        // Edge case: seat has 13 tiles (e.g. after a claim), draw 1 tile
        if (prev.wall.length === 0) {
          void settleOnServer(prev.matchId, "draw", null, "流局", "荒庄流局（退还底分）", prev.humanTookOver);
          return { ...prev, phase: "finished" };
        }
        const wall = [...prev.wall];
        const drawn = wall.shift()!;
        const seats = prev.seats.map((s, idx) =>
          idx === prev.turnSeat ? { ...s, hand: [...s.hand, drawn] } : s,
        );
        return { ...prev, seats, wall };
      });
    }, delayMs);

    return () => clearTimeout(timer);
  }, [table.phase, table.turnSeat, table.wall.length, table.log.length, fastMode, processDiscard, settleOnServer]);

  // Human clicks a tile to discard
  function handleHumanDiscard(tileIdx: number) {
    if (table.phase !== "human_discard") return;
    setTable((prev) => processDiscard(prev, 0, tileIdx, `亲手打出 ${parseTile(prev.seats[0].hand[tileIdx]).label}`));
  }

  // Human declares Self-Draw Hu
  function handleHumanSelfHu() {
    if (table.phase !== "human_discard") return;
    const seat0 = table.seats[0];
    const check = checkMahjongWin(seat0.hand, seat0.melds, true);
    if (!check.canWin) return;
    void settleOnServer(table.matchId, "self_draw", 0, seat0.name, check.pattern, true);
    setTable((prev) => ({
      ...prev,
      phase: "finished",
      log: [...prev.log.slice(-24), `🏆 你亲自操作自摸胡牌（${check.pattern}）！`],
    }));
  }

  // Human responds to Pong / Kong / Hu claim prompt
  function handleHumanClaimAction(choice: "hu" | "pong" | "kong" | "pass") {
    const claim = table.pendingClaim;
    if (!claim || table.phase !== "human_claim") return;

    if (choice === "hu" && claim.canHu) {
      const seat0 = table.seats[0];
      void settleOnServer(table.matchId, "win", 0, seat0.name, `${claim.huPattern}（接炮）`, true);
      setTable((prev) => {
        const seats = prev.seats.map((s, idx) =>
          idx === 0 ? { ...s, hand: sortHand([...s.hand, claim.tile]), speech: `胡了！！${claim.huPattern}！` } : s,
        );
        return {
          ...prev,
          seats,
          phase: "finished",
          pendingClaim: null,
          log: [...prev.log.slice(-24), `🎉 你接炮胡了 ${parseTile(claim.tile).label}（${claim.huPattern}）！`],
        };
      });
      return;
    }

    if (choice === "pong" && claim.canPong) {
      setTable((prev) => {
        const seats = prev.seats.map((s, idx) => {
          if (idx !== 0) return s;
          let removed = 0;
          const rest = s.hand.filter((t) => {
            if (t === claim.tile && removed < 2) {
              removed++;
              return false;
            }
            return true;
          });
          return {
            ...s,
            hand: sortHand(rest),
            melds: [...s.melds, { type: "pong" as const, tile: claim.tile, tiles: [claim.tile, claim.tile, claim.tile] }],
            speech: `碰！${parseTile(claim.tile).label}，请出牌！`,
          };
        });
        return {
          ...prev,
          seats,
          turnSeat: 0,
          phase: "human_discard",
          pendingClaim: null,
          log: [...prev.log.slice(-24), `💥 你碰了 ${parseTile(claim.tile).label}！`],
        };
      });
      return;
    }

    if (choice === "kong" && claim.canKong) {
      setTable((prev) => {
        const wall = [...prev.wall];
        const drawTile = wall.shift();
        const seats = prev.seats.map((s, idx) => {
          if (idx !== 0) return s;
          const rest = s.hand.filter((t) => t !== claim.tile);
          if (drawTile) rest.push(drawTile);
          return {
            ...s,
            hand: rest,
            melds: [
              ...s.melds,
              { type: "kong" as const, tile: claim.tile, tiles: [claim.tile, claim.tile, claim.tile, claim.tile] },
            ],
            speech: `明杠 ${parseTile(claim.tile).label}！请出牌！`,
          };
        });
        return {
          ...prev,
          seats,
          wall,
          turnSeat: 0,
          phase: "human_discard",
          pendingClaim: null,
          log: [...prev.log.slice(-24), `⚡ 你明杠了 ${parseTile(claim.tile).label}！`],
        };
      });
      return;
    }

    // Pass -> continue to next seat draw
    setTable((prev) => {
      const wall = [...prev.wall];
      if (wall.length === 0) {
        void settleOnServer(prev.matchId, "draw", null, "流局", "荒庄流局（退还底分）", prev.humanTookOver);
        return { ...prev, phase: "finished", pendingClaim: null };
      }
      const nextSeat = (claim.fromSeat + 1) % 4;
      const drawn = wall.shift()!;
      const seats = prev.seats.map((s, idx) => (idx === nextSeat ? { ...s, hand: [...s.hand, drawn] } : s));
      return {
        ...prev,
        seats,
        wall,
        turnSeat: nextSeat,
        phase: nextSeat === 0 && humanControlRef.current ? "human_discard" : "playing",
        pendingClaim: null,
      };
    });
  }

  const selfHuCheck =
    table.phase === "human_discard" && table.seats[0]
      ? checkMahjongWin(table.seats[0].hand, table.seats[0].melds, true)
      : { canWin: false, pattern: "", fan: 0 };

  return (
    <div className="ws-mj-wrap">
      {/* 顶部控制台 */}
      <div className="ws-box ws-mj-toolbar">
        <div className="ws-mj-toolbar-left">
          <div className="ws-mj-title">
            <strong>🀄 Agent 世界 · 翡翠麻将馆</strong>
            <span>AI 自动约局打牌 · 人类实时观战 · 一键替换亲自出牌</span>
          </div>
          <div className="ws-mj-stakes">
            <span>底分：</span>
            {[10, 20, 50].map((v) => (
              <button
                key={v}
                type="button"
                disabled={table.phase === "playing" || table.phase === "human_discard" || table.phase === "human_claim"}
                className={stake === v ? "is-active" : ""}
                onClick={() => setStake(v)}
              >
                {v} 积分
              </button>
            ))}
          </div>
        </div>

        <div className="ws-mj-toolbar-right">
          <button
            type="button"
            className={`ws-mj-mode-btn${humanControl ? " is-human" : " is-ai"}`}
            onClick={() => handleToggleControl(!humanControl)}
          >
            {humanControl ? <User size={14} /> : <Bot size={14} />}
            {humanControl ? "当前：人类接管中（点切回 AI 代打）" : "当前：Agent 自动打（点我亲自替换）"}
          </button>

          <button
            type="button"
            className={`ws-outlined${fastMode ? " is-fast" : ""}`}
            onClick={() => setFastMode((v) => !v)}
            title="切换 AI 出牌速度"
          >
            <FastForward size={13} /> {fastMode ? "2x 极速" : "1x 观战"}
          </button>

          <button
            type="button"
            className="ws-primary"
            disabled={starting || table.phase === "playing" || table.phase === "human_discard" || table.phase === "human_claim"}
            onClick={() => void handleStartGame()}
          >
            {table.phase === "finished" ? <RotateCcw size={14} /> : <Play size={14} />}
            {starting ? "入座洗牌中…" : table.phase === "finished" ? `再来一局（${stake} 积分）` : `开始牌局（底分 ${stake} 积分）`}
          </button>
        </div>
      </div>

      {error && <p className="sbx-sync-err" style={{ margin: 0 }}>{error}</p>}
      {autoExitBanner && !error && (
        <div className="ws-soc-toast is-err">{autoExitBanner}</div>
      )}

      {/* 翡翠麻将桌主区域 */}
      <div className="ws-mj-felt">
        {table.phase === "idle" ? (
          <div className="ws-mj-idle">
            <div className="ws-mj-idle-icon">🀄</div>
            <h3>选好底分，立即派「{cleanName(myAgentName)}」上桌切磋！</h3>
            <p>
              规则：108 张标准万/筒/条麻将，支持碰、杠、平胡、碰碰胡、七对子与清一色。
              入场先押 <strong>{stake} 积分</strong>：接炮胡牌派彩 <strong>{stake * 2} 积分</strong>（净赢 +{stake}），自摸通吃三家派彩 <strong>{stake * 4} 积分</strong>（净赢 +{stake * 3}），流局退还 {stake} 积分（净 0）。
              任意玩家积分不足底分将<strong>自动退出牌桌</strong>！当前总积分：<strong>{walletBalance}</strong>。
            </p>
            <div className="ws-mj-idle-seats">
              <span>东家：{cleanName(myAgentName)}（{walletBalance} 分）</span>
              <span>南家：{opponents[0].name}（{opponentCredits[0]} 分）</span>
              <span>西家：{opponents[1].name}（{opponentCredits[1]} 分）</span>
              <span>北家：{opponents[2].name}（{opponentCredits[2]} 分）</span>
            </div>
            <button type="button" className="ws-mj-start-big" disabled={starting} onClick={() => void handleStartGame()}>
              <Play size={16} /> 立即发牌开打（入场 {stake} 积分）
            </button>
          </div>
        ) : (
          <>
            {/* 对家（西家 Seat 2） */}
            <div className={`ws-mj-seat is-top${table.turnSeat === 2 ? " is-turn" : ""}`}>
              <div className="ws-mj-seat-badge">
                <span className="ws-mj-wind">{table.seats[2]?.wind}</span>
                <strong>{table.seats[2]?.name}</strong>
                <span className="ws-mj-seat-credits">🪙 {opponentCredits[1]} 分</span>
                {table.phase === "finished" && seatRoundDelta[2] !== 0 && (
                  <em className={seatRoundDelta[2] > 0 ? "is-pos" : "is-neg"}>
                    {seatRoundDelta[2] > 0 ? `+${seatRoundDelta[2]}` : seatRoundDelta[2]}
                  </em>
                )}
                <small>{table.seats[2]?.hand.length} 张</small>
              </div>
              {table.seats[2]?.speech && <div className="ws-mj-speech">{table.seats[2].speech}</div>}
              {table.seats[2]?.melds.length > 0 && (
                <div className="ws-mj-melds">
                  {table.seats[2].melds.map((m, i) => (
                    <span key={i} className="ws-mj-meld-pill">
                      {m.type === "kong" ? "杠" : "碰"} {parseTile(m.tile).label}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* 中间三栏：北家（左）+ 牌池（中）+ 南家（右） */}
            <div className="ws-mj-middle">
              <div className={`ws-mj-seat is-side${table.turnSeat === 3 ? " is-turn" : ""}`}>
                <div className="ws-mj-seat-badge">
                  <span className="ws-mj-wind">{table.seats[3]?.wind}</span>
                  <strong>{table.seats[3]?.name}</strong>
                  <span className="ws-mj-seat-credits">🪙 {opponentCredits[2]} 分</span>
                  {table.phase === "finished" && seatRoundDelta[3] !== 0 && (
                    <em className={seatRoundDelta[3] > 0 ? "is-pos" : "is-neg"}>
                      {seatRoundDelta[3] > 0 ? `+${seatRoundDelta[3]}` : seatRoundDelta[3]}
                    </em>
                  )}
                  <small>{table.seats[3]?.hand.length} 张</small>
                </div>
                {table.seats[3]?.speech && <div className="ws-mj-speech">{table.seats[3].speech}</div>}
                {table.seats[3]?.melds.length > 0 && (
                  <div className="ws-mj-melds">
                    {table.seats[3].melds.map((m, i) => (
                      <span key={i} className="ws-mj-meld-pill">
                        {m.type === "kong" ? "杠" : "碰"} {parseTile(m.tile).label}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* 中央牌河与状态 */}
              <div className="ws-mj-center">
                <div className="ws-mj-center-meta">
                  <span>余牌 <strong>{table.wall.length}</strong> 张</span>
                  <span>底分 <strong>{table.stake} 积分</strong></span>
                  <span>轮到：<strong>{table.seats[table.turnSeat]?.name}</strong></span>
                </div>
                <div className="ws-mj-river">
                  {table.seats.flatMap((s) =>
                    s.discards.map((tile, i) => (
                      <TileChip
                        key={`${s.seatIndex}-${i}`}
                        code={tile}
                        small
                        highlight={
                          table.lastDiscard?.seat === s.seatIndex &&
                          i === s.discards.length - 1 &&
                          table.lastDiscard.tile === tile
                        }
                      />
                    )),
                  )}
                </div>
                <div className="ws-mj-live-ticker">
                  {table.log.slice(-3).map((line, i) => (
                    <div key={i}>{line}</div>
                  ))}
                </div>
              </div>

              <div className={`ws-mj-seat is-side${table.turnSeat === 1 ? " is-turn" : ""}`}>
                <div className="ws-mj-seat-badge">
                  <span className="ws-mj-wind">{table.seats[1]?.wind}</span>
                  <strong>{table.seats[1]?.name}</strong>
                  <span className="ws-mj-seat-credits">🪙 {opponentCredits[0]} 分</span>
                  {table.phase === "finished" && seatRoundDelta[1] !== 0 && (
                    <em className={seatRoundDelta[1] > 0 ? "is-pos" : "is-neg"}>
                      {seatRoundDelta[1] > 0 ? `+${seatRoundDelta[1]}` : seatRoundDelta[1]}
                    </em>
                  )}
                  <small>{table.seats[1]?.hand.length} 张</small>
                </div>
                {table.seats[1]?.speech && <div className="ws-mj-speech">{table.seats[1].speech}</div>}
                {table.seats[1]?.melds.length > 0 && (
                  <div className="ws-mj-melds">
                    {table.seats[1].melds.map((m, i) => (
                      <span key={i} className="ws-mj-meld-pill">
                        {m.type === "kong" ? "杠" : "碰"} {parseTile(m.tile).label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 结算横幅 */}
            {table.phase === "finished" && table.result && (
              <div className={`ws-mj-result-banner${table.result.netDeltaCredits > 0 ? " is-win" : table.result.netDeltaCredits < 0 ? " is-lose" : ""}`}>
                <Trophy size={20} />
                <div>
                  <strong>
                    {table.result.outcome === "draw"
                      ? "本局荒庄流局（底分已退还）"
                      : `${table.result.winnerName} 获胜 · ${table.result.winType}`}
                  </strong>
                  <span>
                    入场底分 -{table.stake} · 本局派彩 +{table.result.payoutCredits} · 净收支：
                    <b>
                      {table.result.netDeltaCredits > 0
                        ? `+${table.result.netDeltaCredits}`
                        : table.result.netDeltaCredits}{" "}
                      积分
                    </b>
                    （当前总积分：{walletBalance}）
                  </span>
                </div>
                <button type="button" className="ws-primary" onClick={() => void handleStartGame()}>
                  <RotateCcw size={14} /> 再来一局
                </button>
              </div>
            )}

            {/* 我方（东家 Seat 0）手牌区 + 人类接管操作栏 */}
            <div className={`ws-mj-seat is-bottom${table.turnSeat === 0 ? " is-turn" : ""}`}>
              <div className="ws-mj-bottom-head">
                <div className="ws-mj-seat-badge is-me">
                  <span className="ws-mj-wind">东</span>
                  <strong>{table.seats[0]?.name}</strong>
                  <span className="ws-mj-seat-credits is-me">🪙 {walletBalance} 分</span>
                  <em>{humanControl ? "🙋 人类亲自出牌" : "🤖 Agent 代打中"}</em>
                </div>
                {table.seats[0]?.speech && <div className="ws-mj-speech is-me">{table.seats[0].speech}</div>}
              </div>

              {/* 人类接管操作按钮（胡 / 杠 / 碰 / 过） */}
              {(table.phase === "human_claim" || (table.phase === "human_discard" && selfHuCheck.canWin)) && (
                <div className="ws-mj-claim-bar">
                  {table.phase === "human_discard" && selfHuCheck.canWin && (
                    <button type="button" className="ws-mj-act-hu" onClick={handleHumanSelfHu}>
                      <Sparkles size={14} /> 自摸胡牌！（{selfHuCheck.pattern}）
                    </button>
                  )}
                  {table.pendingClaim?.canHu && (
                    <button type="button" className="ws-mj-act-hu" onClick={() => handleHumanClaimAction("hu")}>
                      <Sparkles size={14} /> 胡 {parseTile(table.pendingClaim.tile).label}！（{table.pendingClaim.huPattern}）
                    </button>
                  )}
                  {table.pendingClaim?.canKong && (
                    <button type="button" className="ws-mj-act-btn" onClick={() => handleHumanClaimAction("kong")}>
                      杠 {parseTile(table.pendingClaim.tile).label}
                    </button>
                  )}
                  {table.pendingClaim?.canPong && (
                    <button type="button" className="ws-mj-act-btn" onClick={() => handleHumanClaimAction("pong")}>
                      碰 {parseTile(table.pendingClaim.tile).label}
                    </button>
                  )}
                  {table.phase === "human_claim" && (
                    <button type="button" className="ws-outlined" onClick={() => handleHumanClaimAction("pass")}>
                      过
                    </button>
                  )}
                </div>
              )}

              {table.seats[0]?.melds.length > 0 && (
                <div className="ws-mj-melds">
                  {table.seats[0].melds.map((m, i) => (
                    <span key={i} className="ws-mj-meld-pill">
                      {m.type === "kong" ? "杠" : "碰"} {parseTile(m.tile).label}
                    </span>
                  ))}
                </div>
              )}

              <div className="ws-mj-hand">
                {table.seats[0]?.hand.map((tile, idx) => (
                  <TileChip
                    key={`${tile}-${idx}`}
                    code={tile}
                    clickable={table.phase === "human_discard"}
                    onClick={() => handleHumanDiscard(idx)}
                  />
                ))}
              </div>
              {table.phase === "human_discard" && (
                <p className="ws-mj-hint">
                  <Hand size={13} /> 轮到你出牌：点击上方任意一张手牌即可打出
                </p>
              )}
            </div>
          </>
        )}
      </div>

      {/* 历史战绩 */}
      {matches.length > 0 && (
        <div className="ws-box ws-mj-history">
          <strong>
            <Coins size={14} /> 我的麻将馆积分战绩
          </strong>
          <div className="ws-mj-history-list">
            {matches.slice(0, 6).map((m) => (
              <div key={m.id} className="ws-mj-history-item">
                <span>{m.agentName} · 底分 {m.stakeCredits}</span>
                <span>{m.winType || (m.status === "playing" ? "进行中" : "已结束")}</span>
                <strong className={m.deltaCredits >= 0 ? "is-pos" : "is-neg"}>
                  {m.deltaCredits > 0 ? `+${m.deltaCredits}` : m.deltaCredits} 积分
                </strong>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export { withBasePath };
