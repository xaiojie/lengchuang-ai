/**
 * 108-tile Sichuan/Standard Mahjong engine (万 / 筒 / 条, 1-9 × 4 copies).
 * Supports real shuffling, dealing, draw/discard, 碰 (Pong), 杠 (Kong),
 * 胡 (Standard 4-melds+pair & 七对子 Seven Pairs), and smart AI player decisioning.
 */

export type TileSuit = "wan" | "tong" | "tiao";

/** Encoded tile code, e.g. "1w".."9w" (万), "1p".."9p" (筒), "1s".."9s" (条). */
export type TileCode = string;

export interface TileDisplay {
  code: TileCode;
  suit: TileSuit;
  rank: number;
  topChar: string;
  bottomChar: string;
  label: string;
  colorClass: string;
}

export interface MeldGroup {
  type: "pong" | "kong";
  tile: TileCode;
  tiles: TileCode[];
}

export interface MahjongSeat {
  seatIndex: 0 | 1 | 2 | 3;
  wind: "东" | "南" | "西" | "北";
  name: string;
  avatarUrl?: string | null;
  isUserSeat: boolean;
  hand: TileCode[];
  melds: MeldGroup[];
  discards: TileCode[];
  speech: string;
}

export interface MahjongWinCheck {
  canWin: boolean;
  pattern: string;
  fan: number;
}

const SUITS: Array<{ key: "w" | "p" | "s"; suit: TileSuit; unit: string; colorClass: string }> = [
  { key: "w", suit: "wan", unit: "万", colorClass: "is-wan" },
  { key: "p", suit: "tong", unit: "筒", colorClass: "is-tong" },
  { key: "s", suit: "tiao", unit: "条", colorClass: "is-tiao" },
];

const CN_NUMS = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

export function parseTile(code: TileCode): TileDisplay {
  const rank = Number(code[0]) || 1;
  const key = code[1] as "w" | "p" | "s";
  const meta = SUITS.find((s) => s.key === key) ?? SUITS[0];
  return {
    code,
    suit: meta.suit,
    rank,
    topChar: CN_NUMS[rank] || String(rank),
    bottomChar: meta.unit,
    label: `${CN_NUMS[rank]}${meta.unit}`,
    colorClass: meta.colorClass,
  };
}

export function tileSortOrder(code: TileCode): number {
  const rank = Number(code[0]) || 0;
  const suitIdx = code[1] === "w" ? 0 : code[1] === "p" ? 1 : 2;
  return suitIdx * 10 + rank;
}

export function sortHand(hand: TileCode[]): TileCode[] {
  return [...hand].sort((a, b) => tileSortOrder(a) - tileSortOrder(b));
}

export function createShuffledDeck(): TileCode[] {
  const deck: TileCode[] = [];
  for (const s of SUITS) {
    for (let r = 1; r <= 9; r++) {
      for (let c = 0; c < 4; c++) {
        deck.push(`${r}${s.key}`);
      }
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function toSuitBuckets(tiles: TileCode[]): [number[], number[], number[]] {
  const buckets: [number[], number[], number[]] = [
    Array(10).fill(0),
    Array(10).fill(0),
    Array(10).fill(0),
  ];
  for (const t of tiles) {
    const r = Number(t[0]);
    const si = t[1] === "w" ? 0 : t[1] === "p" ? 1 : 2;
    if (r >= 1 && r <= 9) buckets[si][r]++;
  }
  return buckets;
}

function canFormMeldsOnly(counts: number[]): boolean {
  let first = -1;
  for (let i = 1; i <= 9; i++) {
    if (counts[i] > 0) {
      first = i;
      break;
    }
  }
  if (first === -1) return true;

  // Try triplet
  if (counts[first] >= 3) {
    counts[first] -= 3;
    if (canFormMeldsOnly(counts)) {
      counts[first] += 3;
      return true;
    }
    counts[first] += 3;
  }

  // Try sequence
  if (first <= 7 && counts[first + 1] > 0 && counts[first + 2] > 0) {
    counts[first]--;
    counts[first + 1]--;
    counts[first + 2]--;
    if (canFormMeldsOnly(counts)) {
      counts[first]++;
      counts[first + 1]++;
      counts[first + 2]++;
      return true;
    }
    counts[first]++;
    counts[first + 1]++;
    counts[first + 2]++;
  }

  return false;
}

function canFormTripletsOnly(counts: number[]): boolean {
  for (let i = 1; i <= 9; i++) {
    if (counts[i] % 3 !== 0) return false;
  }
  return true;
}

export function checkMahjongWin(
  hand: TileCode[],
  melds: MeldGroup[],
  isSelfDraw: boolean,
): MahjongWinCheck {
  if (hand.length % 3 !== 2) {
    return { canWin: false, pattern: "", fan: 0 };
  }

  const allTiles = [...hand, ...melds.flatMap((m) => m.tiles)];
  const distinctSuits = new Set(allTiles.map((t) => t[1]));
  const isFlush = distinctSuits.size === 1;

  // Check Seven Pairs (七对子) when no open melds and 14 cards
  if (melds.length === 0 && hand.length === 14) {
    const counts = new Map<TileCode, number>();
    for (const t of hand) counts.set(t, (counts.get(t) ?? 0) + 1);
    const allEven = Array.from(counts.values()).every((v) => v % 2 === 0);
    if (allEven) {
      const fan = (isFlush ? 4 : 2) + (isSelfDraw ? 1 : 0);
      return {
        canWin: true,
        pattern: isFlush ? "清一色七对" : "七对子",
        fan,
      };
    }
  }

  const buckets = toSuitBuckets(hand);
  let standardWin = false;
  let allPungsWin = false;

  for (let si = 0; si < 3; si++) {
    for (let r = 1; r <= 9; r++) {
      if (buckets[si][r] >= 2) {
        buckets[si][r] -= 2;
        if (
          canFormMeldsOnly(buckets[0]) &&
          canFormMeldsOnly(buckets[1]) &&
          canFormMeldsOnly(buckets[2])
        ) {
          standardWin = true;
          if (
            canFormTripletsOnly(buckets[0]) &&
            canFormTripletsOnly(buckets[1]) &&
            canFormTripletsOnly(buckets[2])
          ) {
            allPungsWin = true;
          }
        }
        buckets[si][r] += 2;
        if (standardWin) break;
      }
    }
    if (standardWin) break;
  }

  if (!standardWin) {
    return { canWin: false, pattern: "", fan: 0 };
  }

  const labels: string[] = [];
  let fan = 1;
  if (isFlush) {
    labels.push("清一色");
    fan += 2;
  }
  if (allPungsWin) {
    labels.push("碰碰胡");
    fan += 1;
  }
  if (isSelfDraw) {
    labels.push("自摸");
    fan += 1;
  }
  if (labels.length === 0) labels.push("平胡");

  return {
    canWin: true,
    pattern: labels.join("·"),
    fan,
  };
}

export function canPong(hand: TileCode[], discarded: TileCode): boolean {
  let count = 0;
  for (const t of hand) {
    if (t === discarded) count++;
  }
  return count >= 2;
}

export function canKongFromDiscard(hand: TileCode[], discarded: TileCode): boolean {
  let count = 0;
  for (const t of hand) {
    if (t === discarded) count++;
  }
  return count >= 3;
}

export function findConcealedKongTile(hand: TileCode[]): TileCode | null {
  const counts = new Map<TileCode, number>();
  for (const t of hand) counts.set(t, (counts.get(t) ?? 0) + 1);
  for (const [tile, c] of counts.entries()) {
    if (c === 4) return tile;
  }
  return null;
}

/**
 * Evaluates a hand's meld/connectivity strength so the Agent AI chooses intelligent discards.
 */
function scoreRemainingHand(hand: TileCode[]): number {
  const buckets = toSuitBuckets(hand);
  const suitCounts = [0, 0, 0];
  let score = 0;

  for (let si = 0; si < 3; si++) {
    const b = buckets[si];
    for (let r = 1; r <= 9; r++) {
      suitCounts[si] += b[r];
      if (b[r] === 3) score += 14;
      else if (b[r] === 4) score += 16;
      else if (b[r] === 2) score += 7;
      // Sequence & near-sequence connectivity
      if (b[r] > 0) {
        if (r <= 7 && b[r + 1] > 0 && b[r + 2] > 0) score += 12;
        else if (r <= 8 && b[r + 1] > 0) score += 4.5;
        else if (r <= 7 && b[r + 2] > 0) score += 2.2;
        // Center tiles (3-7) are more flexible than terminals (1, 9)
        score += (5 - Math.abs(5 - r)) * 0.45;
      }
    }
  }

  // Slight bonus for leaning toward fewer suits (清一色 / 缺一门)
  const maxSuit = Math.max(...suitCounts);
  if (maxSuit >= 8) score += 5;

  return score;
}

export function pickAiDiscard(
  hand: TileCode[],
  melds: MeldGroup[],
): { discardIndex: number; tile: TileCode; banter: string } {
  let bestIdx = hand.length - 1;
  let bestScore = -Infinity;

  // Prefer discarding a tile that leaves a ready (听牌) hand if possible
  const uniqueChecked = new Set<TileCode>();
  for (let i = 0; i < hand.length; i++) {
    const candidate = hand[i];
    if (uniqueChecked.has(candidate)) continue;
    uniqueChecked.add(candidate);
    const rest = hand.slice(0, i).concat(hand.slice(i + 1));
    let s = scoreRemainingHand(rest);

    // Quick tenpai check (test 27 tiles for winning wait)
    let waits = 0;
    for (const suit of SUITS) {
      for (let r = 1; r <= 9; r++) {
        const probe = `${r}${suit.key}`;
        if (checkMahjongWin([...rest, probe], melds, false).canWin) {
          waits++;
        }
      }
    }
    if (waits > 0) s += 40 + waits * 8;

    if (s > bestScore) {
      bestScore = s;
      bestIdx = i;
    }
  }

  const chosen = hand[bestIdx];
  const label = parseTile(chosen).label;
  let banter = `打出一张 ${label}，先稳一手。`;
  if (bestScore >= 60) {
    banter = `这把牌型不错，打出 ${label}，已进入听牌节奏！`;
  } else if (chosen[0] === "1" || chosen[0] === "9") {
    banter = `边张 ${label} 留着太占手，先拆掉。`;
  } else {
    const lines = [
      `打出 ${label}，看看下家要不要。`,
      `思索半秒，决定弃掉 ${label}。`,
      `这手顺子有戏，先打 ${label} 探探路。`,
    ];
    banter = lines[(tileSortOrder(chosen) + hand.length) % lines.length];
  }
  return { discardIndex: bestIdx, tile: chosen, banter };
}

export function shouldAiPong(hand: TileCode[], melds: MeldGroup[], discarded: TileCode): boolean {
  if (!canPong(hand, discarded)) return false;
  const before = scoreRemainingHand(hand);
  let removed = 0;
  const rest = hand.filter((t) => {
    if (t === discarded && removed < 2) {
      removed++;
      return false;
    }
    return true;
  });
  const after = scoreRemainingHand(rest) + 15;
  return after >= before + 2 || melds.length >= 1;
}
