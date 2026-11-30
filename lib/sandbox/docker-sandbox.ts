import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { computeDiff } from "./diff";
import type { ExecCommandResult, FileMutationResult, SandboxFileEntry, SandboxInfo, SandboxProvider } from "./types";

const execFileAsync = promisify(execFile);

const IMAGE_NAME = process.env.LC_SANDBOX_IMAGE || "lengchuang-sandbox-base:v1";
const WORKSPACE_ROOT = resolve(process.cwd(), ".sandbox-workspaces");
const TEMPLATE_DIR = resolve(process.cwd(), "docker/sandbox-base/template");

const IGNORED_NAMES = new Set(["node_modules", "dist", ".git", ".vite", "data", ".DS_Store"]);
const MAX_SNAPSHOT_FILES = 150;
const MAX_SNAPSHOT_FILE_BYTES = 256 * 1024;
const MAX_EXEC_OUTPUT = 24_000;

function safeWorkspaceDir(workspaceKey: string): string {
  const hash = createHash("sha256").update(workspaceKey).digest("hex").slice(0, 20);
  return join(WORKSPACE_ROOT, `ws-${hash}`);
}

function containerNameFor(workspaceKey: string): string {
  const hash = createHash("sha256").update(workspaceKey).digest("hex").slice(0, 14);
  return `lc-sbx-${hash}`;
}

function resolveSafePath(rootDir: string, relPath: string): { absPath: string; cleanRel: string } {
  const cleaned = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const normalized = normalize(cleaned).replace(/\\/g, "/");
  if (!normalized || normalized === "." || normalized.startsWith("..") || normalized.includes("/../")) {
    throw new Error(`非法文件路径：${relPath}`);
  }
  const firstSegment = normalized.split("/")[0];
  if (firstSegment === "node_modules" || firstSegment === ".git") {
    throw new Error(`禁止直接修改受保护目录：${normalized}`);
  }
  const absPath = resolve(rootDir, normalized);
  if (absPath !== rootDir && !absPath.startsWith(rootDir + sep)) {
    throw new Error(`路径超出项目工作区：${relPath}`);
  }
  return { absPath, cleanRel: normalized };
}

function copyTemplateDir(srcDir: string, dstDir: string) {
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const src = join(srcDir, entry.name);
    const dst = join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyTemplateDir(src, dst);
    } else if (entry.isFile() && !existsSync(dst)) {
      writeFileSync(dst, readFileSync(src));
    }
  }
}

function seedWorkspace(dir: string, seedFiles?: Record<string, string>) {
  mkdirSync(dir, { recursive: true });
  if (seedFiles && Object.keys(seedFiles).length > 0 && !existsSync(join(dir, "package.json"))) {
    // Only seed from stored snapshot if it looks like a standard Node sandbox project.
    if (typeof seedFiles["package.json"] === "string") {
      for (const [rel, content] of Object.entries(seedFiles)) {
        try {
          const { absPath } = resolveSafePath(dir, rel);
          mkdirSync(dirname(absPath), { recursive: true });
          writeFileSync(absPath, content, "utf8");
        } catch {
          // Skip invalid paths
        }
      }
    }
  }
  if (!existsSync(join(dir, "package.json")) && existsSync(TEMPLATE_DIR)) {
    copyTemplateDir(TEMPLATE_DIR, dir);
  }
}

async function dockerRun(args: string[], timeout = 30_000): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("docker", args, { timeout, maxBuffer: 4 * 1024 * 1024 });
}

async function getMappedPort(containerName: string): Promise<number | null> {
  try {
    const { stdout } = await dockerRun(["port", containerName, "5173/tcp"], 5000);
    const match = stdout.trim().match(/:(\d+)\s*$/m);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

async function waitForPreview(port: number, maxWaitMs = 20_000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) });
      if (res.status >= 200 && res.status < 500) return true;
    } catch {
      // keep waiting
    }
    await delay(400);
  }
  return false;
}

class DockerSandboxManager implements SandboxProvider {
  private inflightEnsures = new Map<string, Promise<SandboxInfo>>();

  async ensure(workspaceKey: string, seedFiles?: Record<string, string>): Promise<SandboxInfo> {
    const existing = this.inflightEnsures.get(workspaceKey);
    if (existing) return existing;

    const promise = this.doEnsure(workspaceKey, seedFiles).finally(() => {
      this.inflightEnsures.delete(workspaceKey);
    });
    this.inflightEnsures.set(workspaceKey, promise);
    return promise;
  }

  private async doEnsure(workspaceKey: string, seedFiles?: Record<string, string>): Promise<SandboxInfo> {
    const dir = safeWorkspaceDir(workspaceKey);
    const containerName = containerNameFor(workspaceKey);
    seedWorkspace(dir, seedFiles);

    // Check if container already exists
    let state = "";
    try {
      const { stdout } = await dockerRun(["inspect", "-f", "{{.State.Status}}", containerName], 5000);
      state = stdout.trim();
    } catch {
      state = "";
    }

    if (state === "running") {
      const port = await getMappedPort(containerName);
      if (port) {
        return {
          workspaceKey,
          containerName,
          status: "running",
          port,
          previewUrl: `http://127.0.0.1:${port}`,
        };
      }
      await dockerRun(["rm", "-f", containerName], 10_000).catch(() => {});
      state = "";
    }

    if (state && state !== "running") {
      try {
        await dockerRun(["start", containerName], 10_000);
        const port = await getMappedPort(containerName);
        if (port) {
          await waitForPreview(port, 12_000);
          return {
            workspaceKey,
            containerName,
            status: "running",
            port,
            previewUrl: `http://127.0.0.1:${port}`,
          };
        }
      } catch {
        await dockerRun(["rm", "-f", containerName], 10_000).catch(() => {});
      }
    }

    // Launch fresh isolated Docker container bound to host workspace dir
    await dockerRun(
      [
        "run",
        "-d",
        "--name",
        containerName,
        "--memory",
        "1024m",
        "--cpus",
        "1.5",
        "--pids-limit",
        "256",
        "-p",
        "127.0.0.1:0:5173",
        "-v",
        `${dir}:/workspace`,
        "--label",
        "lengchuang.sandbox=1",
        "--label",
        `lengchuang.workspace=${workspaceKey}`,
        IMAGE_NAME,
      ],
      20_000,
    );

    const port = await getMappedPort(containerName);
    if (!port) {
      throw new Error("沙箱容器已启动，但未能获取预览端口映射。");
    }

    await waitForPreview(port, 20_000);
    return {
      workspaceKey,
      containerName,
      status: "running",
      port,
      previewUrl: `http://127.0.0.1:${port}`,
    };
  }

  async status(workspaceKey: string): Promise<SandboxInfo> {
    const containerName = containerNameFor(workspaceKey);
    try {
      const { stdout } = await dockerRun(["inspect", "-f", "{{.State.Status}}", containerName], 4000);
      const st = stdout.trim();
      if (st === "running") {
        const port = await getMappedPort(containerName);
        return {
          workspaceKey,
          containerName,
          status: port ? "running" : "starting",
          port,
          previewUrl: port ? `http://127.0.0.1:${port}` : null,
        };
      }
      return { workspaceKey, containerName, status: "stopped", port: null, previewUrl: null };
    } catch {
      return { workspaceKey, containerName, status: "stopped", port: null, previewUrl: null };
    }
  }

  async listFiles(workspaceKey: string): Promise<SandboxFileEntry[]> {
    const dir = safeWorkspaceDir(workspaceKey);
    if (!existsSync(dir)) return [];
    const results: SandboxFileEntry[] = [];

    const walk = (current: string) => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        if (IGNORED_NAMES.has(entry.name) || entry.name.startsWith(".")) continue;
        const full = join(current, entry.name);
        let st;
        try {
          st = lstatSync(full);
        } catch {
          continue;
        }
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          walk(full);
        } else if (st.isFile()) {
          const rel = relative(dir, full).replace(/\\/g, "/");
          let lines = 0;
          if (st.size <= MAX_SNAPSHOT_FILE_BYTES) {
            try {
              const text = readFileSync(full, "utf8");
              lines = text ? text.split("\n").length : 0;
            } catch {
              lines = 0;
            }
          }
          results.push({ path: rel, size: st.size, lines });
        }
      }
    };
    walk(dir);
    results.sort((a, b) => a.path.localeCompare(b.path));
    return results;
  }

  async readFile(workspaceKey: string, relPath: string, startLine?: number, endLine?: number) {
    const dir = safeWorkspaceDir(workspaceKey);
    const { absPath, cleanRel } = resolveSafePath(dir, relPath);
    if (!existsSync(absPath)) {
      throw new Error(`文件不存在：${cleanRel}`);
    }
    const raw = readFileSync(absPath, "utf8");
    const lines = raw.replace(/\r\n/g, "\n").split("\n");
    const totalLines = lines.length;
    const from = Math.max(1, startLine ?? 1);
    const to = Math.min(totalLines, endLine ?? Math.min(totalLines, from + 399));
    const slice = lines.slice(from - 1, to);
    const numbered = slice.map((line, idx) => `${from + idx}: ${line}`).join("\n");
    return { path: cleanRel, content: numbered, totalLines, startLine: from, endLine: to };
  }

  async readRawFile(workspaceKey: string, relPath: string): Promise<string> {
    const dir = safeWorkspaceDir(workspaceKey);
    const { absPath, cleanRel } = resolveSafePath(dir, relPath);
    if (!existsSync(absPath)) throw new Error(`文件不存在：${cleanRel}`);
    return readFileSync(absPath, "utf8");
  }

  async writeFile(workspaceKey: string, relPath: string, content: string): Promise<FileMutationResult> {
    const dir = safeWorkspaceDir(workspaceKey);
    const { absPath, cleanRel } = resolveSafePath(dir, relPath);
    const existed = existsSync(absPath);
    const before = existed ? readFileSync(absPath, "utf8") : "";
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, content, "utf8");
    const { addedLines, removedLines, diff } = computeDiff(before, content);
    return {
      path: cleanRel,
      action: existed ? "update" : "create",
      addedLines,
      removedLines,
      diff,
      bytes: Buffer.byteLength(content, "utf8"),
    };
  }

  async editFile(workspaceKey: string, relPath: string, oldText: string, newText: string): Promise<FileMutationResult> {
    const dir = safeWorkspaceDir(workspaceKey);
    const { absPath, cleanRel } = resolveSafePath(dir, relPath);
    if (!existsSync(absPath)) {
      throw new Error(`无法编辑，文件不存在：${cleanRel}`);
    }
    const before = readFileSync(absPath, "utf8");
    const idx = before.indexOf(oldText);
    if (idx === -1) {
      throw new Error(`在 ${cleanRel} 中未找到需要替换的文本片段，请先用 read_file 核对准确内容。`);
    }
    if (before.indexOf(oldText, idx + 1) !== -1) {
      throw new Error(`在 ${cleanRel} 中找到多处相同文本，请提供更多上下文行以唯一匹配。`);
    }
    const after = before.slice(0, idx) + newText + before.slice(idx + oldText.length);
    writeFileSync(absPath, after, "utf8");
    const { addedLines, removedLines, diff } = computeDiff(before, after);
    return {
      path: cleanRel,
      action: "edit",
      addedLines,
      removedLines,
      diff,
      bytes: Buffer.byteLength(after, "utf8"),
    };
  }

  async deleteFile(workspaceKey: string, relPath: string): Promise<FileMutationResult> {
    const dir = safeWorkspaceDir(workspaceKey);
    const { absPath, cleanRel } = resolveSafePath(dir, relPath);
    if (!existsSync(absPath)) {
      throw new Error(`文件不存在：${cleanRel}`);
    }
    const before = readFileSync(absPath, "utf8");
    rmSync(absPath, { force: true });
    const { addedLines, removedLines, diff } = computeDiff(before, "");
    return {
      path: cleanRel,
      action: "delete",
      addedLines,
      removedLines,
      diff,
      bytes: 0,
    };
  }

  async execCommand(
    workspaceKey: string,
    command: string,
    options?: { timeoutMs?: number; onChunk?: (chunk: string) => void; signal?: AbortSignal },
  ): Promise<ExecCommandResult> {
    const containerName = containerNameFor(workspaceKey);
    const timeoutMs = Math.min(options?.timeoutMs ?? 60_000, 120_000);
    const started = Date.now();

    return new Promise<ExecCommandResult>((resolvePromise) => {
      const child = spawn(
        "docker",
        [
          "exec",
          "-w",
          "/workspace",
          "-e",
          "PATH=/opt/sandbox-template/node_modules/.bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
          containerName,
          "bash",
          "-lc",
          command,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );

      let output = "";
      let timedOut = false;

      const append = (buf: Buffer) => {
        const text = buf.toString("utf8");
        if (output.length < MAX_EXEC_OUTPUT) {
          output += text.slice(0, MAX_EXEC_OUTPUT - output.length);
        }
        options?.onChunk?.(text);
      };

      child.stdout.on("data", append);
      child.stderr.on("data", append);

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);

      const onAbort = () => {
        child.kill("SIGKILL");
      };
      options?.signal?.addEventListener("abort", onAbort, { once: true });

      child.on("close", (code) => {
        clearTimeout(timer);
        options?.signal?.removeEventListener("abort", onAbort);
        resolvePromise({
          command,
          exitCode: timedOut ? 124 : (code ?? 1),
          output: timedOut ? output + "\n[命令执行超时已终止]" : output,
          durationMs: Date.now() - started,
          timedOut,
        });
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        options?.signal?.removeEventListener("abort", onAbort);
        resolvePromise({
          command,
          exitCode: 1,
          output: output + `\n[执行失败: ${err.message}]`,
          durationMs: Date.now() - started,
        });
      });
    });
  }

  async getPreviewLogs(workspaceKey: string, tailLines = 80): Promise<string> {
    const containerName = containerNameFor(workspaceKey);
    try {
      const { stdout } = await dockerRun(
        ["exec", containerName, "bash", "-lc", `tail -n ${Math.max(10, Math.min(tailLines, 300))} /tmp/dev-server.log 2>/dev/null || true`],
        5000,
      );
      return stdout;
    } catch {
      return "";
    }
  }

  async snapshotFiles(workspaceKey: string): Promise<Record<string, string>> {
    const entries = await this.listFiles(workspaceKey);
    const dir = safeWorkspaceDir(workspaceKey);
    const snapshot: Record<string, string> = {};
    for (const entry of entries.slice(0, MAX_SNAPSHOT_FILES)) {
      if (entry.size > MAX_SNAPSHOT_FILE_BYTES) continue;
      const full = join(dir, entry.path);
      try {
        const st = statSync(full);
        if (st.isFile()) snapshot[entry.path] = readFileSync(full, "utf8");
      } catch {
        // skip
      }
    }
    return snapshot;
  }
}

const globalSandbox = globalThis as unknown as { __lcDockerSandbox?: DockerSandboxManager };
export const sandboxManager = (globalSandbox.__lcDockerSandbox ??= new DockerSandboxManager());
