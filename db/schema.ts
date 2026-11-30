import { sql } from "drizzle-orm";
import {
  bigint, boolean, char, decimal, index, int, longtext, mysqlTable, primaryKey, text, uniqueIndex, varchar,
} from "drizzle-orm/mysql-core";

const id = (name: string) => varchar(name, { length: 128 });
const time = (name: string) => varchar(name, { length: 32 });
const sequence = () => bigint("seq", { mode: "number" }).autoincrement().primaryKey();
const counter = (name: string) => bigint(name, { mode: "number", unsigned: true });
const provider = () => varchar("provider", { length: 32 }).notNull();
const model = () => varchar("model", { length: 191 }).notNull();

export const accounts = mysqlTable("accounts", {
  id: id("id").primaryKey(),
  email: varchar("email", { length: 254 }).notNull().unique(),
  displayName: varchar("display_name", { length: 128 }),
  membershipTier: varchar("membership_tier", { length: 16 }).notNull().default("free"),
  passwordHash: varchar("password_hash", { length: 255 }).notNull(),
  createdAt: time("created_at").notNull(),
});

// A guest's project owner stays stable when the guest links it to an account.
export const owners = mysqlTable("owners", {
  id: id("id").primaryKey(),
  accountId: id("account_id").references(() => accounts.id),
}, (table) => [index("owners_account_idx").on(table.accountId)]);

export const sessions = mysqlTable("sessions", {
  tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
  ownerId: id("owner_id").notNull().references(() => owners.id),
  expiresAt: counter("expires_at").notNull(),
}, (table) => [index("sessions_expiry_idx").on(table.expiresAt)]);

export const authLimits = mysqlTable("auth_limits", {
  key: varchar("key", { length: 80 }).primaryKey(),
  attempts: int("attempts", { unsigned: true }).notNull(),
  expiresAt: counter("expires_at").notNull(),
}, (table) => [index("auth_limits_expiry_idx").on(table.expiresAt)]);

export const projects = mysqlTable("projects", {
  seq: sequence(),
  id: id("id").notNull().unique(),
  ownerId: id("owner_id").notNull().references(() => owners.id),
  creationRequestId: id("creation_request_id").notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  provider: provider().default("deepseek"),
  model: model().default("deepseek-flash"),
  reasoningEffort: varchar("reasoning_effort", { length: 16 }),
  createdAt: time("created_at").notNull(),
  updatedAt: time("updated_at").notNull(),
}, (table) => [
  uniqueIndex("projects_owner_request_idx").on(table.ownerId, table.creationRequestId),
  index("projects_owner_updated_idx").on(table.ownerId, table.updatedAt, table.seq),
]);

export const projectThreads = mysqlTable("project_threads", {
  id: id("id").primaryKey(),
  projectId: id("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  creationRequestId: id("creation_request_id"),
  baseMode: varchar("base_mode", { length: 16 }).notNull().default("empty"),
  title: varchar("title", { length: 255 }).notNull(),
  goalSpec: text("goal_spec"),
  goalRevision: int("goal_revision", {unsigned: true}).notNull().default(0),
  provider: provider(),
  model: model(),
  reasoningEffort: varchar("reasoning_effort", { length: 16 }),
  baseVersionId: id("base_version_id"),
  headVersionId: id("head_version_id"),
  publishedBaseVersionId: id("published_base_version_id"),
  createdAt: time("created_at").notNull(),
  updatedAt: time("updated_at").notNull(),
}, (table) => [
  uniqueIndex("threads_project_request_idx").on(table.projectId, table.creationRequestId),
  index("threads_project_updated_idx").on(table.projectId, table.updatedAt),
]);

export const messages = mysqlTable("messages", {
  seq: sequence(),
  id: id("id").notNull().unique(),
  projectId: id("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  threadId: id("thread_id"),
  requestThreadId: id("request_thread_id").generatedAlwaysAs(sql`coalesce(\`thread_id\`, \`project_id\`)`, { mode: "virtual" }),
  role: varchar("role", { length: 16, enum: ["user", "assistant"] }).notNull(),
  content: longtext("content").notNull(),
  requestId: id("request_id"),
  createdAt: time("created_at").notNull(),
}, (table) => [
  uniqueIndex("messages_thread_request_idx").on(table.requestThreadId, table.requestId),
  index("messages_thread_idx").on(table.projectId, table.threadId, table.seq),
  index("messages_project_idx").on(table.projectId, table.seq),
]);

export const jobs = mysqlTable("jobs", {
  seq: sequence(),
  id: id("id").notNull().unique(),
  projectId: id("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  threadId: id("thread_id"),
  baseVersionId: id("base_version_id"),
  startedAt: time("started_at"),
  cancelRequestedAt: time("cancel_requested_at"),
  messageId: id("message_id").notNull().unique().references(() => messages.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 16, enum: ["queued", "running", "waiting_key", "cancelling", "cancelled", "ready", "failed"] }).notNull().default("queued"),
  detail: text("detail"),
  activityRevision: int("activity_revision", { unsigned: true }).notNull().default(0),
  activitySnapshot: text("activity_snapshot"),
  goalSnapshot: text("goal_snapshot"),
  previewUrl: text("preview_url"),
  workspaceUrl: text("workspace_url"),
  provider: provider().default("deepseek"),
  model: model().default("deepseek-flash"),
  reasoningEffort: varchar("reasoning_effort", { length: 16 }),
  createdAt: time("created_at").notNull(),
  updatedAt: time("updated_at").notNull(),
}, (table) => [
  index("jobs_project_idx").on(table.projectId, table.seq),
  index("jobs_thread_idx").on(table.projectId, table.threadId, table.seq),
  index("jobs_queue_idx").on(table.status, table.createdAt, table.seq),
]);

export const versions = mysqlTable("versions", {
  seq: sequence(),
  id: id("id").notNull().unique(),
  projectId: id("project_id").notNull().references(() => projects.id),
  threadId: id("thread_id"),
  publishedBaseVersionId: id("published_base_version_id"),
  parentVersionId: id("parent_version_id"),
  parentKnown: boolean("parent_known").notNull().default(false),
  restoredFromVersionId: id("restored_from_version_id"),
  editHash: char("edit_hash", {length: 64}),
  detached: boolean("detached").notNull().default(false),
  label: varchar("label", { length: 191 }).notNull(),
  html: longtext("html").notNull(),
  createdAt: time("created_at").notNull(),
}, (table) => [
  index("versions_project_idx").on(table.projectId, table.seq),
  index("versions_thread_idx").on(table.projectId, table.threadId, table.seq),
  uniqueIndex("versions_thread_edit_idx").on(table.threadId, table.editHash),
]);

export const publications = mysqlTable("publications", {
  projectId: id("project_id").primaryKey().references(() => projects.id),
  versionId: id("version_id").notNull().references(() => versions.id),
  publishedAt: time("published_at").notNull(),
});

// The HTML column remains safe to serve to older public-page readers.
export const versionBundles = mysqlTable("version_bundles", {
  versionId: id("version_id").primaryKey().references(() => versions.id, { onDelete: "cascade" }),
  projectId: id("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  runtime: varchar("runtime", { length: 16 }).notNull(),
  bundleJson: longtext("bundle_json").notNull(),
});

export const appStates = mysqlTable("app_states", {
  scopeId: char("scope_id", { length: 64 }).primaryKey(),
  projectId: id("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  revision: counter("revision").notNull(),
  stateJson: longtext("state_json").notNull(),
  sizeBytes: int("size_bytes", { unsigned: true }).notNull(),
}, (table) => [index("app_states_project_idx").on(table.projectId)]);

// Public visitors may serialize business-data writes without write access to studio projects.
export const appWriteLocks = mysqlTable("app_write_locks", {
  projectId: id("project_id").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
});

export const appRequests = mysqlTable("app_requests", {
  id: char("id", { length: 64 }).primaryKey(),
  projectId: id("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  fingerprint: char("fingerprint", { length: 64 }).notNull(),
  resultJson: longtext("result_json").notNull(),
  sizeBytes: int("size_bytes", { unsigned: true }).notNull(),
  expiresAt: counter("expires_at").notNull(),
}, (table) => [index("app_requests_project_expiry_idx").on(table.projectId, table.expiresAt)]);

export const modelKeys = mysqlTable("model_keys", {
  identity: id("identity").notNull(),
  provider: provider(),
  encrypted: text("encrypted").notNull(),
}, (table) => [primaryKey({ columns: [table.identity, table.provider] })]);

export const modelUsage = mysqlTable("model_usage", {
  id: id("id").primaryKey(),
  projectId: id("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  threadId: id("thread_id"),
  jobId: id("job_id").references(() => jobs.id, { onDelete: "set null" }),
  provider: provider(),
  model: model(),
  keySource: varchar("key_source", { length: 16, enum: ["personal", "platform"] }).notNull(),
  status: varchar("status", { length: 16, enum: ["pending", "success", "failure"] }).notNull(),
  upstreamStatus: int("upstream_status", { unsigned: true }),
  failureKind: varchar("failure_kind", { length: 32 }),
  inputTokens: counter("input_tokens"),
  outputTokens: counter("output_tokens"),
  cacheReadTokens: counter("cache_read_tokens"),
  cacheWriteTokens: counter("cache_write_tokens"),
  pricingState: varchar("pricing_state", { length: 24 }),
  rateSnapshot: text("rate_snapshot"),
  costCny: decimal("cost_cny", { precision: 36, scale: 12 }),
  createdAt: time("created_at").notNull(),
}, (table) => [
  index("model_usage_project_idx").on(table.projectId),
  index("model_usage_thread_idx").on(table.projectId, table.threadId, table.createdAt),
  index("model_usage_job_idx").on(table.jobId),
  index("model_usage_created_idx").on(table.createdAt),
]);

export const queueLock = mysqlTable("queue_lock", {
  id: int("id").primaryKey(),
});

export const queueTenants = mysqlTable("queue_tenants", {
  tenantKey: id("tenant_key").primaryKey(),
  lastStartedAt: time("last_started_at").notNull(),
});
