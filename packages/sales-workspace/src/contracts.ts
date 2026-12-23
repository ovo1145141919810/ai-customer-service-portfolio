import { z } from "zod";
export const workspaceReadonlyHeader = "x-review-workspace-readonly";

const id = z.uuid();
const version = z.number().int().min(1).max(2_147_483_647);
const time = z.iso.datetime({ offset: true });
const text = z.string().min(1).max(128);
const mode = z.enum(["ai_assist", "human_only"]);
export const workspaceScopeSchema = z.enum(["all", "mine", "unassigned"]);
export const serviceStatusSchema = z.enum(["untriaged", "in_progress", "waiting_customer", "waiting_internal", "resolved"]).nullable();
export const salesStageSchema = z.enum(["inquiry", "requirements", "sampling", "quotation", "order_confirmation", "won", "lost"]).nullable();
const actionType = z.enum(["claim", "assign", "progress", "note", "takeover", "resume"]);
const actions = z.array(actionType).max(6).refine(value => new Set(value).size === value.length);
const employee = z.object({ id, displayName: text }).strict();
const common = { expectedWorkspaceVersion: version };
export const workspaceActionSchema = z.discriminatedUnion("type", [
  z.object({ ...common, type: z.literal("claim") }).strict(),
  z.object({ ...common, type: z.literal("assign"), assigneeId: id.nullable(), reason: z.string().trim().min(1).max(256) }).strict(),
  z.object({ ...common, type: z.literal("progress"), serviceStatus: serviceStatusSchema, salesStage: salesStageSchema }).strict(),
  z.object({ ...common, type: z.literal("note"), text: z.string().max(2000) }).strict(),
  z.object({ ...common, type: z.literal("takeover"), expectedConversationVersion: version }).strict(),
  z.object({ ...common, type: z.literal("resume"), expectedConversationVersion: version }).strict(),
]);
const search = z.string().trim().max(80).regex(/^\P{C}*$/u).default("");
const limit = z.number().int().min(1).max(100).default(50);
const cursor = z.string().min(1).max(2048).regex(/^[A-Za-z0-9_-]+$/);
export const workspaceListQuerySchema = z.object({
  scope: workspaceScopeSchema, q: search, limit, before: cursor.optional(),
}).strict();
export const workspaceAssigneesQuerySchema = z.object({ q: search, limit }).strict();
export const workspaceCapabilitiesSchema = z.object({
  actorId: id, role: z.enum(["agent", "manager", "admin"]), writesEnabled: z.boolean(), canAssign: z.boolean(),
  scopes: z.array(workspaceScopeSchema).min(1).max(3).refine(value => new Set(value).size === value.length),
}).strict().refine(value => !value.canAssign || value.role === "admin" && value.writesEnabled);
export const workspaceItemSchema = z.object({
  conversationId: id, label: text, preview: z.string().max(240).nullable(), lastMessageAt: time.nullable(),
  ownerId: id.nullable(), ownerName: text.nullable(), mode, workspaceVersion: version,
  serviceStatus: serviceStatusSchema, salesStage: salesStageSchema, canOpenDetail: z.boolean(),
}).strict().refine(value => (value.ownerId === null) === (value.ownerName === null));
export const workspacePageSchema = z.object({
  items: z.array(workspaceItemSchema).max(100), nextCursor: cursor.nullable(),
}).strict().refine(value => new Set(value.items.map(item => item.conversationId)).size === value.items.length);
export const workspaceStateSchema = z.object({
  conversationId: id, workspaceVersion: version, owner: employee.nullable(),
  serviceStatus: serviceStatusSchema, salesStage: salesStageSchema,
  note: z.object({ text: z.string().min(1).max(2000), editedBy: employee, editedAt: time }).strict().nullable(),
  allowedActions: actions,
  phoneOrderReviewRequired: z.boolean().optional(),
}).strict();
export const workspaceMutationResultSchema = z.object({
  state: workspaceStateSchema, mode, conversationVersion: version,
  takeoverStatus: z.enum(["active", "in_flight"]).nullable(),
}).strict().refine(value => value.takeoverStatus === null || value.mode === "human_only");
export const workspaceAssigneesSchema = z.object({
  items: z.array(employee).max(100), truncated: z.boolean(),
}).strict().refine(value => new Set(value.items.map(item => item.id)).size === value.items.length);

export type WorkspaceScope = z.infer<typeof workspaceScopeSchema>;
export type WorkspaceAction = z.infer<typeof workspaceActionSchema>;
export type WorkspaceListQuery = z.infer<typeof workspaceListQuerySchema>;
export type WorkspaceAssigneesQuery = z.infer<typeof workspaceAssigneesQuerySchema>;
export type WorkspaceCapabilities = z.infer<typeof workspaceCapabilitiesSchema>;
export type WorkspaceItem = z.infer<typeof workspaceItemSchema>;
export type WorkspacePage = z.infer<typeof workspacePageSchema>;
export type WorkspaceState = z.infer<typeof workspaceStateSchema>;
export type WorkspaceMutationResult = z.infer<typeof workspaceMutationResultSchema>;
export type WorkspaceAssignees = z.infer<typeof workspaceAssigneesSchema>;

export class SalesWorkspaceError extends Error {
  constructor(readonly category: "invalid_request" | "not_found" | "conflict" | "unavailable" | "invalid_response" | "read_only" | "service_window_closed") {
    super("sales_workspace_" + category);
  }
}
function parse<T>(schema: z.ZodType<T>, value: unknown, response = false): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new SalesWorkspaceError(response ? "invalid_response" : "invalid_request");
  return result.data;
}
export const parseWorkspaceId = (v: unknown) => parse(id, v);
export const parseWorkspaceAction = (v: unknown): WorkspaceAction => parse(workspaceActionSchema, v);
export const parseWorkspaceListQuery = (v: unknown): WorkspaceListQuery => parse(workspaceListQuerySchema, v);
export const parseWorkspaceAssigneesQuery = (v: unknown): WorkspaceAssigneesQuery => parse(workspaceAssigneesQuerySchema, v);
export const parseWorkspaceCapabilities = (v: unknown): WorkspaceCapabilities => parse(workspaceCapabilitiesSchema, v, true);
export const parseWorkspacePage = (v: unknown): WorkspacePage => parse(workspacePageSchema, v, true);
export const parseWorkspaceState = (v: unknown): WorkspaceState => parse(workspaceStateSchema, v, true);
export const parseWorkspaceMutationResult = (v: unknown): WorkspaceMutationResult => parse(workspaceMutationResultSchema, v, true);
export const parseWorkspaceAssignees = (v: unknown): WorkspaceAssignees => parse(workspaceAssigneesSchema, v, true);
