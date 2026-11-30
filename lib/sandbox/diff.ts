import type { DiffLine } from "./types";

const MAX_DIFF_LINES = 240;

/**
 * Computes a compact unified-style diff between two text strings.
 * Uses LCS for normal files and falls back to bounded line-window comparison for huge files.
 */
export function computeDiff(before: string, after: string): {
  addedLines: number;
  removedLines: number;
  diff: DiffLine[];
} {
  const oldLines = before === "" ? [] : before.replace(/\r\n/g, "\n").split("\n");
  const newLines = after === "" ? [] : after.replace(/\r\n/g, "\n").split("\n");

  if (oldLines.length === 0) {
    const diff: DiffLine[] = newLines.slice(0, MAX_DIFF_LINES).map((text) => ({ type: "add", text }));
    return { addedLines: newLines.length, removedLines: 0, diff };
  }
  if (newLines.length === 0) {
    const diff: DiffLine[] = oldLines.slice(0, MAX_DIFF_LINES).map((text) => ({ type: "del", text }));
    return { addedLines: 0, removedLines: oldLines.length, diff };
  }

  // Strip common prefix and suffix to keep DP tiny & fast.
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);

  const raw: DiffLine[] = [];
  if (prefix > 0) {
    const ctxStart = Math.max(0, prefix - 2);
    for (let i = ctxStart; i < prefix; i++) raw.push({ type: "ctx", text: oldLines[i] });
  }

  let addedLines = 0;
  let removedLines = 0;

  if (midOld.length * midNew.length <= 200_000) {
    const m = midOld.length;
    const n = midNew.length;
    const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
        else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        raw.push({ type: "ctx", text: midOld[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        raw.push({ type: "del", text: midOld[i] });
        removedLines++;
        i++;
      } else {
        raw.push({ type: "add", text: midNew[j] });
        addedLines++;
        j++;
      }
    }
    while (i < m) {
      raw.push({ type: "del", text: midOld[i++] });
      removedLines++;
    }
    while (j < n) {
      raw.push({ type: "add", text: midNew[j++] });
      addedLines++;
    }
  } else {
    for (const line of midOld) {
      raw.push({ type: "del", text: line });
      removedLines++;
    }
    for (const line of midNew) {
      raw.push({ type: "add", text: line });
      addedLines++;
    }
  }

  if (suffix > 0) {
    const suffixStart = oldLines.length - suffix;
    const ctxEnd = Math.min(oldLines.length, suffixStart + 2);
    for (let i = suffixStart; i < ctxEnd; i++) raw.push({ type: "ctx", text: oldLines[i] });
  }

  // Collapse long unchanged context runs to keep UI cards crisp.
  const compact: DiffLine[] = [];
  let ctxRun = 0;
  for (let i = 0; i < raw.length && compact.length < MAX_DIFF_LINES; i++) {
    const item = raw[i];
    if (item.type === "ctx") {
      ctxRun++;
      const nextChangeSoon = raw.slice(i + 1, i + 3).some((x) => x.type !== "ctx");
      if (ctxRun <= 2 || nextChangeSoon) compact.push(item);
    } else {
      ctxRun = 0;
      compact.push(item);
    }
  }

  return { addedLines, removedLines, diff: compact };
}
