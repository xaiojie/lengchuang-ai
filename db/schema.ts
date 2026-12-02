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
  officialCostCny: decimal("official_cost_cny", { precision: 18, scale: 6 }),
  billedCostCny: decimal("billed_cost_cny", { precision: 18, scale: 6 }),
  billedCredits: bigint("billed_credits", { mode: "number" }),
  billingMultiplier: decimal("billing_multiplier", { precision: 8, scale: 4 }),
  createdAt: time("created_at").notNull(),
}, (table) => [
  index("model_usage_project_idx").on(table.projectId),
  index("model_usage_thread_idx").on(table.projectId, table.threadId, table.createdAt),
  index("model_usage_job_idx").on(table.jobId),
  index("model_usage_created_idx").on(table.createdAt),
]);

export const aiProviders = mysqlTable("ai_providers", {
  id: varchar("id", { length: 32 }).primaryKey(),
  name: varchar("name", { length: 64 }).notNull(),
  protocol: varchar("protocol", { length: 32 }).notNull().default("openai_chat"),
  baseUrl: varchar("base_url", { length: 512 }).notNull(),
  encryptedApiKey: text("encrypted_api_key"),
  isDomestic: boolean("is_domestic").notNull().default(true),
  enabled: boolean("enabled").notNull().default(true),
  sortOrder: int("sort_order").notNull().default(100),
  updatedAt: time("updated_at").notNull(),
}, (table) => [index("ai_providers_enabled_sort_idx").on(table.enabled, table.sortOrder)]);

export const aiModels = mysqlTable("ai_models", {
  id: id("id").primaryKey(),
  providerId: varchar("provider_id", { length: 32 }).notNull().references(() => aiProviders.id, { onDelete: "cascade" }),
  modelId: varchar("model_id", { length: 128 }).notNull(),
  displayName: varchar("display_name", { length: 128 }).notNull(),
  icon: varchar("icon", { length: 255 }),
  description: varchar("description", { length: 255 }),
  contextLength: int("context_length", { unsigned: true }).notNull().default(128000),
  effortOptionsJson: text("effort_options_json").notNull(),
  defaultEffort: varchar("default_effort", { length: 16 }).notNull().default("high"),
  officialInputCny: decimal("official_input_cny", { precision: 18, scale: 6 }).notNull().default("0.000000"),
  officialCacheReadCny: decimal("official_cache_read_cny", { precision: 18, scale: 6 }).notNull().default("0.000000"),
  officialOutputCny: decimal("official_output_cny", { precision: 18, scale: 6 }).notNull().default("0.000000"),
  billingMultiplier: decimal("billing_multiplier", { precision: 8, scale: 4 }),
  minTier: varchar("min_tier", { length: 16 }).notNull().default("free"),
  isDefault: boolean("is_default").notNull().default(false),
  enabled: boolean("enabled").notNull().default(true),
  sortOrder: int("sort_order").notNull().default(100),
  updatedAt: time("updated_at").notNull(),
}, (table) => [
  uniqueIndex("ai_models_provider_model_idx").on(table.providerId, table.modelId),
  index("ai_models_enabled_sort_idx").on(table.enabled, table.sortOrder),
]);

export const pricingPlans = mysqlTable("pricing_plans", {
  id: varchar("id", { length: 64 }).primaryKey(),
  kind: varchar("kind", { length: 24 }).notNull(),
  tier: varchar("tier", { length: 16 }),
  name: varchar("name", { length: 64 }).notNull(),
  description: varchar("description", { length: 255 }),
  badge: varchar("badge", { length: 64 }),
  priceFen: int("price_fen", { unsigned: true }).notNull().default(0),
  originalPriceFen: int("original_price_fen", { unsigned: true }),
  durationDays: int("duration_days", { unsigned: true }).notNull().default(0),
  grantCredits: bigint("grant_credits", { mode: "number" }).notNull().default(0),
  discountMultiplier: decimal("discount_multiplier", { precision: 8, scale: 4 }).notNull().default("1.0000"),
  maxProjects: int("max_projects", { unsigned: true }).notNull().default(1),
  maxSandboxes: int("max_sandboxes", { unsigned: true }).notNull().default(1),
  featuresJson: text("features_json").notNull(),
  isFeatured: boolean("is_featured").notNull().default(false),
  enabled: boolean("enabled").notNull().default(true),
  sortOrder: int("sort_order").notNull().default(100),
  updatedAt: time("updated_at").notNull(),
}, (table) => [index("pricing_plans_kind_enabled_idx").on(table.kind, table.enabled, table.sortOrder)]);

export const userWallets = mysqlTable("user_wallets", {
  accountId: id("account_id").primaryKey().references(() => accounts.id, { onDelete: "cascade" }),
  balanceCredits: bigint("balance_credits", { mode: "number" }).notNull().default(0),
  frozenCredits: bigint("frozen_credits", { mode: "number" }).notNull().default(0),
  totalRechargedFen: counter("total_recharged_fen").notNull().default(0),
  totalSpentCredits: counter("total_spent_credits").notNull().default(0),
  membershipTier: varchar("membership_tier", { length: 16 }).notNull().default("free"),
  membershipExpiresAt: time("membership_expires_at"),
  status: varchar("status", { length: 16 }).notNull().default("active"),
  suspendReason: varchar("suspend_reason", { length: 255 }),
  updatedAt: time("updated_at").notNull(),
}, (table) => [index("user_wallets_tier_status_idx").on(table.membershipTier, table.status)]);

export const creditLedger = mysqlTable("credit_ledger", {
  id: id("id").primaryKey(),
  accountId: id("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  kind: varchar("kind", { length: 32 }).notNull(),
  deltaCredits: bigint("delta_credits", { mode: "number" }).notNull(),
  balanceAfter: bigint("balance_after", { mode: "number" }).notNull(),
  refType: varchar("ref_type", { length: 32 }),
  refId: id("ref_id"),
  detailJson: text("detail_json"),
  remark: varchar("remark", { length: 255 }),
  createdAt: time("created_at").notNull(),
}, (table) => [
  index("credit_ledger_account_created_idx").on(table.accountId, table.createdAt),
  index("credit_ledger_ref_idx").on(table.refType, table.refId),
]);

export const paymentOrders = mysqlTable("payment_orders", {
  orderNo: varchar("order_no", { length: 64 }).primaryKey(),
  tradeNo: varchar("trade_no", { length: 128 }).unique(),
  accountId: id("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  planId: varchar("plan_id", { length: 64 }).notNull(),
  planSnapshotJson: text("plan_snapshot_json").notNull(),
  amountFen: int("amount_fen", { unsigned: true }).notNull(),
  paidFen: int("paid_fen", { unsigned: true }).notNull().default(0),
  channel: varchar("channel", { length: 24 }).notNull(),
  status: varchar("status", { length: 24 }).notNull().default("pending"),
  paidAt: time("paid_at"),
  expiresAt: time("expires_at"),
  rawNotifyJson: longtext("raw_notify_json"),
  createdAt: time("created_at").notNull(),
}, (table) => [
  index("payment_orders_account_created_idx").on(table.accountId, table.createdAt),
  index("payment_orders_status_created_idx").on(table.status, table.createdAt),
]);

export const redemptionCodes = mysqlTable("redemption_codes", {
  code: varchar("code", { length: 64 }).primaryKey(),
  planId: varchar("plan_id", { length: 64 }),
  grantCredits: bigint("grant_credits", { mode: "number" }).notNull().default(0),
  membershipTier: varchar("membership_tier", { length: 16 }),
  durationDays: int("duration_days", { unsigned: true }).notNull().default(0),
  status: varchar("status", { length: 16 }).notNull().default("active"),
  usedByAccountId: id("used_by_account_id"),
  usedAt: time("used_at"),
  expiresAt: time("expires_at"),
  batchNote: varchar("batch_note", { length: 128 }),
  createdAt: time("created_at").notNull(),
}, (table) => [index("redemption_codes_status_idx").on(table.status, table.expiresAt)]);

export const systemSettings = mysqlTable("system_settings", {
  settingKey: varchar("setting_key", { length: 64 }).primaryKey(),
  settingValue: text("setting_value").notNull(),
  description: varchar("description", { length: 255 }),
  updatedBy: id("updated_by"),
  updatedAt: time("updated_at").notNull(),
});

export const queueLock = mysqlTable("queue_lock", {
  id: int("id").primaryKey(),
});

export const queueTenants = mysqlTable("queue_tenants", {
  tenantKey: id("tenant_key").primaryKey(),
  lastStartedAt: time("last_started_at").notNull(),
});
