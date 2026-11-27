import {
  bigint, index, int, longtext, mysqlTable, primaryKey, text, uniqueIndex, varchar,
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
  createdAt: time("created_at").notNull(),
  updatedAt: time("updated_at").notNull(),
}, (table) => [
  uniqueIndex("projects_owner_request_idx").on(table.ownerId, table.creationRequestId),
  index("projects_owner_updated_idx").on(table.ownerId, table.updatedAt, table.seq),
]);

export const messages = mysqlTable("messages", {
  seq: sequence(),
  id: id("id").notNull().unique(),
  projectId: id("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  role: varchar("role", { length: 16, enum: ["user", "assistant"] }).notNull(),
  content: longtext("content").notNull(),
  requestId: id("request_id"),
  createdAt: time("created_at").notNull(),
}, (table) => [
  uniqueIndex("messages_project_request_idx").on(table.projectId, table.requestId),
  index("messages_project_idx").on(table.projectId, table.seq),
]);

export const jobs = mysqlTable("jobs", {
  seq: sequence(),
  id: id("id").notNull().unique(),
  projectId: id("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  messageId: id("message_id").notNull().unique().references(() => messages.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 16, enum: ["queued", "running", "ready", "failed"] }).notNull().default("queued"),
  detail: text("detail"),
  previewUrl: text("preview_url"),
  workspaceUrl: text("workspace_url"),
  provider: provider().default("deepseek"),
  model: model().default("deepseek-flash"),
  createdAt: time("created_at").notNull(),
  updatedAt: time("updated_at").notNull(),
}, (table) => [index("jobs_project_idx").on(table.projectId, table.seq)]);

export const versions = mysqlTable("versions", {
  seq: sequence(),
  id: id("id").notNull().unique(),
  projectId: id("project_id").notNull().references(() => projects.id),
  label: varchar("label", { length: 191 }).notNull(),
  html: longtext("html").notNull(),
  createdAt: time("created_at").notNull(),
}, (table) => [index("versions_project_idx").on(table.projectId, table.seq)]);

export const publications = mysqlTable("publications", {
  projectId: id("project_id").primaryKey().references(() => projects.id),
  versionId: id("version_id").notNull().references(() => versions.id),
  publishedAt: time("published_at").notNull(),
});

export const modelKeys = mysqlTable("model_keys", {
  identity: id("identity").notNull(),
  provider: provider(),
  encrypted: text("encrypted").notNull(),
}, (table) => [primaryKey({ columns: [table.identity, table.provider] })]);

export const modelUsage = mysqlTable("model_usage", {
  id: id("id").primaryKey(),
  projectId: id("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  jobId: id("job_id").references(() => jobs.id, { onDelete: "set null" }),
  provider: provider(),
  model: model(),
  keySource: varchar("key_source", { length: 16, enum: ["personal", "platform"] }).notNull(),
  status: varchar("status", { length: 16, enum: ["success", "failure"] }).notNull(),
  inputTokens: counter("input_tokens"),
  outputTokens: counter("output_tokens"),
  cacheReadTokens: counter("cache_read_tokens"),
  cacheWriteTokens: counter("cache_write_tokens"),
  createdAt: time("created_at").notNull(),
}, (table) => [
  index("model_usage_project_idx").on(table.projectId),
  index("model_usage_job_idx").on(table.jobId),
  index("model_usage_created_idx").on(table.createdAt),
]);
