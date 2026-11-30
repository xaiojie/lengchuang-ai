export interface DiffLine {
  type: "add" | "del" | "ctx";
  text: string;
}

export interface FileMutationResult {
  path: string;
  action: "create" | "update" | "edit" | "delete";
  addedLines: number;
  removedLines: number;
  diff: DiffLine[];
  bytes: number;
}

export interface ExecCommandResult {
  command: string;
  exitCode: number;
  output: string;
  durationMs: number;
  timedOut?: boolean;
}

export interface SandboxInfo {
  workspaceKey: string;
  containerName: string;
  status: "starting" | "running" | "stopped" | "error";
  previewUrl: string | null;
  port: number | null;
  lastActiveAt?: number;
  error?: string;
}

export interface PublishedRuntimeInfo {
  projectId: string;
  containerName: string;
  status: "running" | "stopped";
  port: number | null;
  internalUrl: string | null;
}

export interface SandboxStats {
  activeDevContainers: number;
  activePublishedContainers: number;
  maxContainers: number;
  idleTimeoutMs: number;
  networkName: string;
}

export interface SandboxFileEntry {
  path: string;
  size: number;
  lines: number;
}

export interface SandboxProvider {
  ensure(workspaceKey: string, seedFiles?: Record<string, string>): Promise<SandboxInfo>;
  status(workspaceKey: string): Promise<SandboxInfo>;
  listFiles(workspaceKey: string): Promise<SandboxFileEntry[]>;
  readFile(workspaceKey: string, relPath: string, startLine?: number, endLine?: number): Promise<{ path: string; content: string; totalLines: number; startLine: number; endLine: number }>;
  writeFile(workspaceKey: string, relPath: string, content: string): Promise<FileMutationResult>;
  editFile(workspaceKey: string, relPath: string, oldText: string, newText: string): Promise<FileMutationResult>;
  deleteFile(workspaceKey: string, relPath: string): Promise<FileMutationResult>;
  execCommand(
    workspaceKey: string,
    command: string,
    options?: { timeoutMs?: number; onChunk?: (chunk: string) => void; signal?: AbortSignal },
  ): Promise<ExecCommandResult>;
  getPreviewLogs(workspaceKey: string, tailLines?: number): Promise<string>;
  snapshotFiles(workspaceKey: string): Promise<Record<string, string>>;
}
