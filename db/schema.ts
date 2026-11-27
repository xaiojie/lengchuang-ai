import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  displayName: text("display_name"),
  passwordHash: text("password_hash").notNull(),
  createdAt: text("created_at").notNull(),
});

// A guest's project owner stays stable when the guest links it to an account.
export const owners = sqliteTable("owners", {
  id: text("id").primaryKey(),
  accountId: text("account_id").references(() => accounts.id),
}, (table) => [index("owners_account_idx").on(table.accountId)]);

export const sessions = sqliteTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  ownerId: text("owner_id").notNull().references(() => owners.id),
  expiresAt: integer("expires_at").notNull(),
}, (table) => [index("sessions_expiry_idx").on(table.expiresAt)]);

export const authLimits = sqliteTable("auth_limits", {
  key: text("key").primaryKey(),
  attempts: integer("attempts").notNull(),
  expiresAt: integer("expires_at").notNull(),
}, (table) => [index("auth_limits_expiry_idx").on(table.expiresAt)]);

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull().references(() => owners.id),
  creationRequestId: text("creation_request_id").notNull(),
  title: text("title").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("projects_owner_request_idx").on(table.ownerId, table.creationRequestId),
  index("projects_owner_updated_idx").on(table.ownerId, table.updatedAt),
]);

export const messages = sqliteTable("messages", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["user", "assistant"] }).notNull(),
  content: text("content").notNull(),
  requestId: text("request_id"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("messages_project_request_idx").on(table.projectId, table.requestId),
  index("messages_project_idx").on(table.projectId),
]);

export const jobs = sqliteTable("jobs", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  messageId: text("message_id").notNull().unique().references(() => messages.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["queued", "running", "ready", "failed"] }).notNull().default("queued"),
  detail: text("detail"),
  previewUrl: text("preview_url"),
  workspaceUrl: text("workspace_url"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [index("jobs_project_idx").on(table.projectId)]);

export const versions = sqliteTable("versions", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id),
  label: text("label").notNull(),
  html: text("html").notNull(),
  createdAt: text("created_at").notNull(),
}, table => [index("versions_project_idx").on(table.projectId)]);

export const publications = sqliteTable("publications", {
  projectId: text("project_id").primaryKey().references(() => projects.id),
  versionId: text("version_id").notNull().references(() => versions.id),
  publishedAt: text("published_at").notNull(),
});

export const modelKeys = sqliteTable("model_keys", {
  identity: text("identity").primaryKey(),
  encrypted: text("encrypted").notNull(),
});
