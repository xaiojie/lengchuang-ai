import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { withBasePath } from "@/lib/base-path";
import { computeDiff } from "./diff";
import type {
  ExecCommandResult,
  FileMutationResult,
  PublishedRuntimeInfo,
  SandboxFileEntry,
  SandboxInfo,
  SandboxProvider,
  SandboxStats,
} from "./types";

const execFileAsync = promisify(execFile);

const IMAGE_NAME = process.env.LC_SANDBOX_IMAGE || "lengchuang-sandbox-base:v1";
const NETWORK_NAME = process.env.LC_SANDBOX_NETWORK || "lc-sandbox-isolated";
const INTERNAL_NETWORK = process.env.LC_SANDBOX_INTERNAL_NET === "1";
const DEV_MEMORY = process.env.LC_SANDBOX_MEM || "768m";
const PUB_MEMORY = process.env.LC_PUBLISHED_MEM || "256m";
const MAX_CONTAINERS = Math.max(2, Number(process.env.LC_SANDBOX_MAX_CONTAINERS || 10));
const IDLE_TIMEOUT_MS = Math.max(60_000, Number(process.env.LC_SANDBOX_IDLE_MS || 15 * 60_000));
const PUB_IDLE_TIMEOUT_MS = Math.max(120_000, Number(process.env.LC_PUBLISHED_IDLE_MS || 30 * 60_000));

const DEFAULT_PROD_SANDBOX_DIR = "/srv/lengchuang-ai/sandboxes";
const SANDBOX_DATA_ROOT = process.env.LC_SANDBOX_DATA_DIR
  ? resolve(process.env.LC_SANDBOX_DATA_DIR)
  : existsSync(DEFAULT_PROD_SANDBOX_DIR)
    ? DEFAULT_PROD_SANDBOX_DIR
    : process.cwd();
const WORKSPACE_ROOT = join(SANDBOX_DATA_ROOT, ".sandbox-workspaces");
const PUBLISHED_ROOT = join(SANDBOX_DATA_ROOT, ".sandbox-published");
const TEMPLATE_DIR = resolve(process.cwd(), "docker/sandbox-base/template");

const IGNORED_NAMES = new Set(["node_modules", "dist", ".git", ".vite", "data", ".DS_Store"]);
const MAX_SNAPSHOT_FILES = 150;
const MAX_SNAPSHOT_FILE_BYTES = 256 * 1024;
const MAX_BINARY_SNAPSHOT_BYTES = 1 * 1024 * 1024;
const MAX_TOTAL_SNAPSHOT_BYTES = 6 * 1024 * 1024; // Keep bundle_json safely below MariaDB max_allowed_packet (16MB)
const BINARY_SNAPSHOT_PREFIX = "__LC_BASE64__:";
const BINARY_SNAPSHOT_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".ico",
  ".avif",
  ".woff",
  ".woff2",
]);
const MAX_EXEC_OUTPUT = 24_000;

function isBinaryAssetPath(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  for (const ext of BINARY_SNAPSHOT_EXTS) {
    if (lower.endsWith(ext)) return true;
  }
  return false;
}

function writeSnapshotEntry(absPath: string, content: string) {
  mkdirSync(dirname(absPath), { recursive: true });
  if (content.startsWith(BINARY_SNAPSHOT_PREFIX)) {
    const buf = Buffer.from(content.slice(BINARY_SNAPSHOT_PREFIX.length), "base64");
    writeFileSync(absPath, buf);
    return;
  }
  writeFileSync(absPath, content, "utf8");
}

function safeWorkspaceDir(workspaceKey: string): string {
  const hash = createHash("sha256").update(workspaceKey).digest("hex").slice(0, 20);
  return join(WORKSPACE_ROOT, `ws-${hash}`);
}

function safePublishedDir(projectId: string): string {
  const hash = createHash("sha256").update(projectId).digest("hex").slice(0, 20);
  return join(PUBLISHED_ROOT, `pub-${hash}`);
}

function containerNameFor(workspaceKey: string): string {
  const hash = createHash("sha256").update(workspaceKey).digest("hex").slice(0, 14);
  return `lc-sbx-${hash}`;
}

function publishedContainerNameFor(projectId: string): string {
  const hash = createHash("sha256").update(projectId).digest("hex").slice(0, 14);
  return `lc-pub-${hash}`;
}

function applyEditMatch(before: string, oldText: string, newText: string, cleanRel: string): string {
  // Tier 1: exact byte match
  const exactIdx = before.indexOf(oldText);
  if (exactIdx !== -1) {
    if (before.indexOf(oldText, exactIdx + 1) !== -1) {
      throw new Error(`在 ${cleanRel} 中找到多处相同文本，请提供更多上下文行以唯一匹配。`);
    }
    return before.slice(0, exactIdx) + newText + before.slice(exactIdx + oldText.length);
  }

  const normalizedBefore = before.replace(/\r\n/g, "\n");
  const normalizedOld = oldText.replace(/\r\n/g, "\n");
  const eol = before.includes("\r\n") ? "\r\n" : "\n";
  const fileLines = normalizedBefore.split("\n");
  const needleLines = normalizedOld.split("\n");
  if (needleLines.length > 1 && needleLines[needleLines.length - 1] === "") {
    needleLines.pop();
  }
  if (!needleLines.length) {
    throw new Error(`在 ${cleanRel} 中未找到需要替换的文本片段，请先用 read_file 核对准确内容。`);
  }

  const findLineMatches = (normalizeLine: (s: string) => string): number[] => {
    const target = needleLines.map(normalizeLine);
    const hits: number[] = [];
    for (let i = 0; i <= fileLines.length - target.length; i++) {
      let ok = true;
      for (let j = 0; j < target.length; j++) {
        if (normalizeLine(fileLines[i + j]) !== target[j]) {
          ok = false;
          break;
        }
      }
      if (ok) hits.push(i);
    }
    return hits;
  };

  // Tier 2: ignore trailing spaces on each line
  let matches = findLineMatches((s) => s.replace(/[ \t]+$/g, ""));

  // Tier 3: ignore leading & trailing indentation when context is reasonably specific
  const nonEmptyNeedle = needleLines.filter((l) => l.trim().length > 0);
  if (!matches.length && (nonEmptyNeedle.length >= 2 || (nonEmptyNeedle[0]?.trim().length ?? 0) >= 16)) {
    matches = findLineMatches((s) => s.trim());
  }

  if (matches.length > 1) {
    throw new Error(`在 ${cleanRel} 中找到多处相似文本（${matches.length} 处），请提供更多上下文行以唯一匹配。`);
  }
  if (matches.length === 1) {
    const start = matches[0];
    const replacementLines = newText.replace(/\r\n/g, "\n").split("\n");
    const nextLines = [
      ...fileLines.slice(0, start),
      ...replacementLines,
      ...fileLines.slice(start + needleLines.length),
    ];
    return nextLines.join(eol);
  }

  throw new Error(`在 ${cleanRel} 中未找到需要替换的文本片段，请先用 read_file 核对准确内容。`);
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
    if (typeof seedFiles["package.json"] === "string") {
      for (const [rel, content] of Object.entries(seedFiles)) {
        try {
          const { absPath } = resolveSafePath(dir, rel);
          writeSnapshotEntry(absPath, content);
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

/**
 * Syncs source files into the published directory while preserving `/data` (SQLite DB) and `node_modules`.
 */
function syncPublishedFiles(dir: string, files: Record<string, string>) {
  mkdirSync(join(dir, "data"), { recursive: true });
  // Remove stale source files except data/ and dist/
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "data" || entry.name === "node_modules" || entry.name === "dist") continue;
    rmSync(join(dir, entry.name), { recursive: true, force: true });
  }
  for (const [rel, content] of Object.entries(files)) {
    if (rel === "data" || rel.startsWith("data/")) continue;
    try {
      const { absPath } = resolveSafePath(dir, rel);
      writeSnapshotEntry(absPath, content);
    } catch {
      // Skip invalid paths
    }
  }
  if (!existsSync(join(dir, "package.json")) && existsSync(TEMPLATE_DIR)) {
    copyTemplateDir(TEMPLATE_DIR, dir);
  }
}

async function dockerRun(args: string[], timeout = 30_000): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("docker", args, { timeout, maxBuffer: 4 * 1024 * 1024 });
}

async function getMappedPort(containerName: string, internalPort: number): Promise<number | null> {
  try {
    const { stdout } = await dockerRun(["port", containerName, `${internalPort}/tcp`], 5000);
    const match = stdout.trim().match(/:(\d+)\s*$/m);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

async function waitForHttp(url: string, maxWaitMs = 20_000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.status >= 200 && res.status < 500) return true;
    } catch {
      // keep waiting
    }
    await delay(350);
  }
  return false;
}

class DockerSandboxManager implements SandboxProvider {
  private inflightEnsures = new Map<string, Promise<SandboxInfo>>();
  private inflightPublished = new Map<string, Promise<PublishedRuntimeInfo>>();
  private lastActivity = new Map<string, number>();
  private networkReady = false;
  private reaperStarted = false;

  constructor() {
    this.startReaper();
  }

  touch(containerName: string) {
    this.lastActivity.set(containerName, Date.now());
  }

  private startReaper() {
    if (this.reaperStarted) return;
    this.reaperStarted = true;
    const timer = setInterval(() => {
      void this.reapIdleContainers().catch(() => {});
    }, 60_000);
    if (typeof timer.unref === "function") timer.unref();
  }

  private async ensureIsolatedNetwork() {
    if (this.networkReady) return;
    try {
      await dockerRun(["network", "inspect", NETWORK_NAME], 5000);
      this.networkReady = true;
      return;
    } catch {
      // Create dedicated bridge network with inter-container communication disabled (ICC=false)
      // so one tenant's sandbox can never talk to another tenant's sandbox!
      const args = [
        "network",
        "create",
        "--driver",
        "bridge",
        "-o",
        "com.docker.network.bridge.enable_icc=false",
        ...(INTERNAL_NETWORK ? ["--internal"] : []),
        NETWORK_NAME,
      ];
      try {
        await dockerRun(args, 10_000);
      } catch {
        // Race condition if another worker created it concurrently
      }
      this.networkReady = true;
    }
  }

  private async listManagedRunningContainers(): Promise<Array<{ name: string; kind: "dev" | "pub" }>> {
    try {
      const { stdout } = await dockerRun(
        ["ps", "--filter", "label=lengchuang.sandbox=1", "--format", "{{.Names}}\t{{.Label \"lengchuang.kind\"}}"],
        5000,
      );
      return stdout
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const [name, kind] = line.split("\t");
          return { name, kind: kind === "pub" ? "pub" : "dev" };
        });
    } catch {
      return [];
    }
  }

  /**
   * Stops containers that have been idle longer than their timeout to free host RAM.
   */
  async reapIdleContainers(): Promise<number> {
    const running = await this.listManagedRunningContainers();
    const now = Date.now();
    let stopped = 0;

    for (const item of running) {
      const last = this.lastActivity.get(item.name);
      if (last === undefined) {
        // Container existed before server restart — seed timestamp so it gets one full grace window.
        this.lastActivity.set(item.name, now);
        continue;
      }
      const ttl = item.kind === "pub" ? PUB_IDLE_TIMEOUT_MS : IDLE_TIMEOUT_MS;
      if (now - last > ttl) {
        await dockerRun(["stop", "-t", "3", item.name], 10_000).catch(() => {});
        this.lastActivity.delete(item.name);
        stopped++;
      }
    }
    return stopped;
  }

  /**
   * Enforces the global active container cap using LRU eviction before launching a new container.
   */
  private async enforceContainerCap(exemptContainer: string) {
    const running = await this.listManagedRunningContainers();
    const others = running.filter((c) => c.name !== exemptContainer);
    if (others.length < MAX_CONTAINERS) return;

    // Sort oldest-activity first (LRU)
    others.sort((a, b) => (this.lastActivity.get(a.name) ?? 0) - (this.lastActivity.get(b.name) ?? 0));
    const toEvict = others.slice(0, others.length - MAX_CONTAINERS + 1);
    for (const victim of toEvict) {
      await dockerRun(["stop", "-t", "3", victim.name], 10_000).catch(() => {});
      this.lastActivity.delete(victim.name);
    }
  }

  async stats(): Promise<SandboxStats> {
    const running = await this.listManagedRunningContainers();
    return {
      activeDevContainers: running.filter((c) => c.kind === "dev").length,
      activePublishedContainers: running.filter((c) => c.kind === "pub").length,
      maxContainers: MAX_CONTAINERS,
      idleTimeoutMs: IDLE_TIMEOUT_MS,
      networkName: NETWORK_NAME,
    };
  }

  prepareWorkspaceDir(workspaceKey: string, seedFiles?: Record<string, string>): void {
    const dir = safeWorkspaceDir(workspaceKey);
    seedWorkspace(dir, seedFiles);
    this.touch(containerNameFor(workspaceKey));
  }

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
    this.touch(containerName);

    let state = "";
    try {
      const { stdout } = await dockerRun(["inspect", "-f", "{{.State.Status}}", containerName], 5000);
      state = stdout.trim();
    } catch {
      state = "";
    }

    if (state === "running") {
      const port = await getMappedPort(containerName, 5173);
      if (port) {
        const alive = await waitForHttp(`http://127.0.0.1:${port}/`, 3000);
        if (alive) {
          return {
            workspaceKey,
            containerName,
            status: "running",
            port,
            previewUrl: `http://127.0.0.1:${port}`,
            lastActiveAt: this.lastActivity.get(containerName),
          };
        }
        // Container is running but Vite dev server died/froze; auto-restart once to self-heal
        try {
          await dockerRun(["restart", "-t", "3", containerName], 15_000);
          const restartedPort = await getMappedPort(containerName, 5173);
          if (restartedPort && (await waitForHttp(`http://127.0.0.1:${restartedPort}/`, 15_000))) {
            this.touch(containerName);
            return {
              workspaceKey,
              containerName,
              status: "running",
              port: restartedPort,
              previewUrl: `http://127.0.0.1:${restartedPort}`,
              lastActiveAt: this.lastActivity.get(containerName),
            };
          }
        } catch {
          // fall through to recreate container cleanly
        }
      }
      await dockerRun(["rm", "-f", containerName], 10_000).catch(() => {});
      state = "";
    }

    await this.ensureIsolatedNetwork();
    await this.enforceContainerCap(containerName);

    if (state && state !== "running") {
      try {
        await dockerRun(["start", containerName], 10_000);
        const port = await getMappedPort(containerName, 5173);
        if (port) {
          await waitForHttp(`http://127.0.0.1:${port}/`, 12_000);
          this.touch(containerName);
          return {
            workspaceKey,
            containerName,
            status: "running",
            port,
            previewUrl: `http://127.0.0.1:${port}`,
            lastActiveAt: this.lastActivity.get(containerName),
          };
        }
      } catch {
        await dockerRun(["rm", "-f", containerName], 10_000).catch(() => {});
      }
    }

    await dockerRun(
      [
        "run",
        "-d",
        "--name",
        containerName,
        "--network",
        NETWORK_NAME,
        "--add-host",
        "host.docker.internal:127.0.0.1",
        "--security-opt",
        "no-new-privileges:true",
        "--memory",
        DEV_MEMORY,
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
        "lengchuang.kind=dev",
        "--label",
        `lengchuang.workspace=${workspaceKey}`,
        IMAGE_NAME,
      ],
      20_000,
    );

    const port = await getMappedPort(containerName, 5173);
    if (!port) {
      throw new Error("沙箱容器已启动，但未能获取预览端口映射。");
    }

    await waitForHttp(`http://127.0.0.1:${port}/`, 20_000);
    this.touch(containerName);
    return {
      workspaceKey,
      containerName,
      status: "running",
      port,
      previewUrl: `http://127.0.0.1:${port}`,
      lastActiveAt: this.lastActivity.get(containerName),
    };
  }

  /**
   * Builds and starts a lightweight production container (`NODE_ENV=production` Express + SQLite)
   * for a published app at `/p/<projectId>/`, preserving its persistent SQLite database across re-publishes.
   */
  async deployPublished(
    projectId: string,
    files: Record<string, string>,
  ): Promise<{ runtime: PublishedRuntimeInfo; buildOutput: string }> {
    const dir = safePublishedDir(projectId);
    const containerName = publishedContainerNameFor(projectId);
    syncPublishedFiles(dir, files);

    await this.ensureIsolatedNetwork();

    // 1. Run production TypeScript check + Vite build rooted at /p/<projectId>/ (with BASE_PATH if set) inside a one-shot isolated container
    const basePath = withBasePath(`/p/${encodeURIComponent(projectId)}/`);
    const buildCmd = [
      "set -e",
      "mkdir -p /workspace/data",
      "if [ ! -e /workspace/node_modules ]; then ln -s /opt/sandbox-template/node_modules /workspace/node_modules; fi",
      "export PATH=/opt/sandbox-template/node_modules/.bin:$PATH",
      "npx tsc --noEmit",
      `npx vite build --base=${JSON.stringify(basePath)}`,
    ].join(" && ");

    const buildRes = await new Promise<ExecCommandResult>((resolvePromise) => {
      const started = Date.now();
      const child = spawn(
        "docker",
        [
          "run",
          "--rm",
          "--network",
          "none",
          "--security-opt",
          "no-new-privileges:true",
          "--memory",
          "1024m",
          "--cpus",
          "2",
          "-v",
          `${dir}:/workspace`,
          "--entrypoint",
          "bash",
          IMAGE_NAME,
          "-lc",
          buildCmd,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let output = "";
      const collect = (buf: Buffer) => {
        if (output.length < MAX_EXEC_OUTPUT) output += buf.toString("utf8");
      };
      child.stdout.on("data", collect);
      child.stderr.on("data", collect);
      const timer = setTimeout(() => child.kill("SIGKILL"), 90_000);
      child.on("close", (code) => {
        clearTimeout(timer);
        resolvePromise({ command: "vite build", exitCode: code ?? 1, output, durationMs: Date.now() - started });
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        resolvePromise({ command: "vite build", exitCode: 1, output: err.message, durationMs: Date.now() - started });
      });
    });

    if (buildRes.exitCode !== 0) {
      throw new Error(`发布构建失败（退出码 ${buildRes.exitCode}）：\n${buildRes.output.slice(-1500)}`);
    }

    // 2. Replace production container with fresh lightweight Express + SQLite process
    await dockerRun(["rm", "-f", containerName], 10_000).catch(() => {});
    const runtime = await this.doEnsurePublished(projectId);
    return { runtime, buildOutput: buildRes.output };
  }

  /**
   * Ensures a published project's lightweight production container is running (auto-wakes if asleep).
   */
  async ensurePublished(projectId: string, seedFiles?: Record<string, string>): Promise<PublishedRuntimeInfo> {
    const existing = this.inflightPublished.get(projectId);
    if (existing) return existing;

    const promise = this.doEnsurePublished(projectId, seedFiles).finally(() => {
      this.inflightPublished.delete(projectId);
    });
    this.inflightPublished.set(projectId, promise);
    return promise;
  }

  private async doEnsurePublished(projectId: string, seedFiles?: Record<string, string>): Promise<PublishedRuntimeInfo> {
    const dir = safePublishedDir(projectId);
    const containerName = publishedContainerNameFor(projectId);
    this.touch(containerName);

    let state = "";
    try {
      const { stdout } = await dockerRun(["inspect", "-f", "{{.State.Status}}", containerName], 5000);
      state = stdout.trim();
    } catch {
      state = "";
    }

    if (state === "running") {
      const port = await getMappedPort(containerName, 3001);
      if (port) {
        return {
          projectId,
          containerName,
          status: "running",
          port,
          internalUrl: `http://127.0.0.1:${port}`,
        };
      }
      await dockerRun(["rm", "-f", containerName], 10_000).catch(() => {});
      state = "";
    }

    // If published dist/ doesn't exist yet on disk (e.g. cold server restore from MySQL), build from seedFiles
    if (!existsSync(join(dir, "dist", "index.html"))) {
      if (seedFiles && Object.keys(seedFiles).length > 0) {
        const { runtime } = await this.deployPublished(projectId, seedFiles);
        return runtime;
      }
      return { projectId, containerName, status: "stopped", port: null, internalUrl: null };
    }

    await this.ensureIsolatedNetwork();
    await this.enforceContainerCap(containerName);

    if (state && state !== "running") {
      try {
        await dockerRun(["start", containerName], 10_000);
        const port = await getMappedPort(containerName, 3001);
        if (port) {
          await waitForHttp(`http://127.0.0.1:${port}/`, 10_000);
          this.touch(containerName);
          return {
            projectId,
            containerName,
            status: "running",
            port,
            internalUrl: `http://127.0.0.1:${port}`,
          };
        }
      } catch {
        await dockerRun(["rm", "-f", containerName], 10_000).catch(() => {});
      }
    }

    const startScript = [
      "mkdir -p /workspace/data",
      "if [ ! -e /workspace/node_modules ]; then ln -s /opt/sandbox-template/node_modules /workspace/node_modules; fi",
      "export PATH=/opt/sandbox-template/node_modules/.bin:$PATH",
      "export NODE_ENV=production",
      "export API_PORT=3001",
      "cd /workspace",
      "exec npx tsx server/index.ts",
    ].join(" && ");

    await dockerRun(
      [
        "run",
        "-d",
        "--name",
        containerName,
        "--network",
        NETWORK_NAME,
        "--add-host",
        "host.docker.internal:127.0.0.1",
        "--security-opt",
        "no-new-privileges:true",
        "--memory",
        PUB_MEMORY,
        "--cpus",
        "0.75",
        "--pids-limit",
        "128",
        "-p",
        "127.0.0.1:0:3001",
        "-v",
        `${dir}:/workspace`,
        "--label",
        "lengchuang.sandbox=1",
        "--label",
        "lengchuang.kind=pub",
        "--label",
        `lengchuang.project=${projectId}`,
        "--entrypoint",
        "bash",
        IMAGE_NAME,
        "-lc",
        startScript,
      ],
      20_000,
    );

    const port = await getMappedPort(containerName, 3001);
    if (!port) {
      throw new Error("生产容器已启动，但未能获取端口映射。");
    }

    await waitForHttp(`http://127.0.0.1:${port}/`, 12_000);
    this.touch(containerName);
    return {
      projectId,
      containerName,
      status: "running",
      port,
      internalUrl: `http://127.0.0.1:${port}`,
    };
  }

  async status(workspaceKey: string): Promise<SandboxInfo> {
    const containerName = containerNameFor(workspaceKey);
    try {
      const { stdout } = await dockerRun(["inspect", "-f", "{{.State.Status}}", containerName], 4000);
      const st = stdout.trim();
      if (st === "running") {
        const port = await getMappedPort(containerName, 5173);
        if (port) this.touch(containerName);
        return {
          workspaceKey,
          containerName,
          status: port ? "running" : "starting",
          port,
          previewUrl: port ? `http://127.0.0.1:${port}` : null,
          lastActiveAt: this.lastActivity.get(containerName),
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

  async readRawBuffer(workspaceKey: string, relPath: string): Promise<Buffer> {
    const dir = safeWorkspaceDir(workspaceKey);
    const { absPath, cleanRel } = resolveSafePath(dir, relPath);
    if (!existsSync(absPath)) throw new Error(`文件不存在：${cleanRel}`);
    return readFileSync(absPath);
  }

  resolveWorkspaceFilePath(workspaceKey: string, relPath: string): { absPath: string; cleanRel: string } {
    const dir = safeWorkspaceDir(workspaceKey);
    const { absPath, cleanRel } = resolveSafePath(dir, relPath);
    if (!existsSync(absPath)) throw new Error(`工作区文件不存在：${cleanRel}`);
    return { absPath, cleanRel };
  }

  async writeBinaryFile(workspaceKey: string, relPath: string, data: Buffer): Promise<{ path: string; bytes: number }> {
    const dir = safeWorkspaceDir(workspaceKey);
    const { absPath, cleanRel } = resolveSafePath(dir, relPath);
    this.touch(containerNameFor(workspaceKey));
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, data);
    return { path: cleanRel, bytes: data.byteLength };
  }

  async writeFile(workspaceKey: string, relPath: string, content: string): Promise<FileMutationResult> {
    const dir = safeWorkspaceDir(workspaceKey);
    const { absPath, cleanRel } = resolveSafePath(dir, relPath);
    this.touch(containerNameFor(workspaceKey));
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
    this.touch(containerNameFor(workspaceKey));
    if (!existsSync(absPath)) {
      throw new Error(`无法编辑，文件不存在：${cleanRel}`);
    }
    const before = readFileSync(absPath, "utf8");
    const after = applyEditMatch(before, oldText, newText, cleanRel);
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
    this.touch(containerNameFor(workspaceKey));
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
    this.touch(containerName);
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
    // Prioritize source/config files before large binary or uploaded data files so code is never dropped
    const ordered = [...entries].sort((a, b) => {
      const aScore = (isBinaryAssetPath(a.path) ? 2 : 0) + (a.path.startsWith("uploads/") || a.path.endsWith(".json") && a.size > 120_000 ? 1 : 0);
      const bScore = (isBinaryAssetPath(b.path) ? 2 : 0) + (b.path.startsWith("uploads/") || b.path.endsWith(".json") && b.size > 120_000 ? 1 : 0);
      return aScore - bScore || a.size - b.size;
    });
    let totalBytes = 0;
    for (const entry of ordered.slice(0, MAX_SNAPSHOT_FILES)) {
      const isBinary = isBinaryAssetPath(entry.path);
      const limit = isBinary ? MAX_BINARY_SNAPSHOT_BYTES : MAX_SNAPSHOT_FILE_BYTES;
      if (entry.size > limit) continue;
      const full = join(dir, entry.path);
      try {
        const st = statSync(full);
        if (!st.isFile()) continue;
        const value = isBinary
          ? BINARY_SNAPSHOT_PREFIX + readFileSync(full).toString("base64")
          : readFileSync(full, "utf8");
        const entryBytes = Buffer.byteLength(entry.path, "utf8") + Buffer.byteLength(value, "utf8") + 16;
        if (totalBytes + entryBytes > MAX_TOTAL_SNAPSHOT_BYTES) continue;
        snapshot[entry.path] = value;
        totalBytes += entryBytes;
      } catch {
        // skip
      }
    }
    return snapshot;
  }
}

const globalSandbox = globalThis as unknown as { __lcDockerSandbox?: DockerSandboxManager };
export const sandboxManager = (globalSandbox.__lcDockerSandbox ??= new DockerSandboxManager());
