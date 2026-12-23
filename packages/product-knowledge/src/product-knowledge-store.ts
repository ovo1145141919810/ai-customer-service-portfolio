import { z } from "zod";

import type { ReviewActor } from "../../review-auth/src/supabase-review-auth.js";
import type { SupabaseReviewClients } from "../../review-store/src/supabase-clients.js";
import {
  parseProductPage,
  parseProductProfile,
  parsePublicArticle,
  parseSaveArticleInput,
  parseSaveProfileInput,
  parseStaffArticle,
  parseStaffProductBrief,
  type ProductPage,
  type ProductProfile,
  type PublishedProduct,
  type ReplyLanguage,
  type ResolvedPublicProduct,
  type SaveArticleInput,
  type SaveProfileInput,
  type StaffArticle,
  type StaffProductBrief,
} from "./contracts.js";

export type ProductKnowledgeStoreErrorCategory =
  | "conflict"
  | "forbidden"
  | "not_found"
  | "invalid_request"
  | "invalid_response"
  | "source_unavailable";

export class ProductKnowledgeStoreError extends Error {
  constructor(readonly category: ProductKnowledgeStoreErrorCategory) {
    super(category);
    this.name = "ProductKnowledgeStoreError";
  }
}

export interface ProductKnowledgeMutationInput {
  readonly productId: string;
  readonly articleId: string;
  readonly expectedProfileVersion: number;
  readonly expectedArticleVersion: number;
}

export interface ProductKnowledgeStore {
  searchPublished(input: {
    readonly keyword: string;
    readonly locale: ReplyLanguage;
    readonly limit: 9;
  }): Promise<readonly ResolvedPublicProduct[]>;
  recommendPublished(input: {
    readonly needTags: readonly string[];
    readonly locale: ReplyLanguage;
    readonly limit: 3;
  }): Promise<readonly PublishedProduct[]>;
  getPublished(
    productId: string,
    locale: ReplyLanguage,
  ): Promise<ResolvedPublicProduct | null>;
  listForStaff(actor: ReviewActor, offset: number, limit: 50): Promise<ProductPage>;
  getForStaff(actor: ReviewActor, id: string): Promise<StaffProductBrief>;
  saveProfile(actor: ReviewActor, input: SaveProfileInput): Promise<StaffProductBrief>;
  saveArticle(actor: ReviewActor, input: SaveArticleInput): Promise<StaffProductBrief>;
  publish(actor: ReviewActor, input: ProductKnowledgeMutationInput): Promise<StaffProductBrief>;
  retire(actor: ReviewActor, input: ProductKnowledgeMutationInput): Promise<StaffProductBrief>;
  setState(actor: ReviewActor, input: {
    readonly productId: string;
    readonly expectedProfileVersion: number;
    readonly state: ProductProfile["state"];
  }): Promise<StaffProductBrief>;
}

const uuid = z.uuid();
const language = z.enum(["zh", "en", "ms"]);
const version = z.number().int().positive();
const timestamp = z.iso.datetime({ offset: true });
const actorSchema = z.object({
  id: uuid,
  role: z.enum(["agent", "manager", "admin"]),
  displayName: z.string().min(1).max(100),
}).strict();

const rawStaffProfile = z.object({
  id: uuid,
  public_name: z.string(),
  specification: z.string(),
  category: z.string(),
  aliases: z.unknown(),
  state: z.enum(["draft", "active", "disabled"]),
  profile_version: version,
  sourceset_source_id: z.string().nullable(),
  sourceset_uom: z.string().nullable(),
  sourceset_confirmed_by: uuid.nullable(),
  sourceset_confirmed_at: timestamp.nullable(),
  autocount_source_id: z.string().nullable(),
  autocount_uom: z.string().nullable(),
  autocount_confirmed_by: uuid.nullable(),
  autocount_confirmed_at: timestamp.nullable(),
}).strict();

const rawPublicArticle = z.object({
  id: uuid,
  product_id: uuid,
  language: z.enum(["zh-CN", "en", "ms"]),
  version,
  facts: z.unknown(),
  need_tags: z.unknown(),
}).passthrough();

const rawPublicArticleIdentity = z.object({ id: uuid }).strict();

const rawStaffArticle = z.object({
  id: uuid,
  product_id: uuid,
  language: z.enum(["zh-CN", "en", "ms"]),
  status: z.enum(["draft", "approved", "retired"]),
  audience: z.enum(["internal", "customer_public"]),
  version,
  title: z.string(),
  facts: z.unknown(),
  need_tags: z.unknown(),
  source_metadata: z.unknown(),
  created_by: uuid,
}).strict();

const mutationResult = z.object({
  productId: uuid,
  articleId: uuid.optional(),
  profileVersion: version,
  articleVersion: version.nullable(),
}).strict();

const mutationInputSchema = z.object({
  productId: uuid,
  articleId: uuid,
  expectedProfileVersion: version,
  expectedArticleVersion: version,
}).strict();

const stateInputSchema = z.object({
  productId: uuid,
  expectedProfileVersion: version,
  state: z.enum(["draft", "active", "disabled"]),
}).strict();

const publicProfileColumns = [
  "id",
  "public_name",
  "specification",
  "category",
  "aliases",
  "state",
  "profile_version",
].join(",");

const staffProfileColumns = [
  publicProfileColumns,
  "sourceset_source_id",
  "sourceset_uom",
  "sourceset_confirmed_by",
  "sourceset_confirmed_at",
  "autocount_source_id",
  "autocount_uom",
  "autocount_confirmed_by",
  "autocount_confirmed_at",
].join(",");

const publicArticleColumns = "id,product_id,language,version,facts,need_tags";
const staffArticleColumns = [
  "id",
  "product_id",
  "language",
  "status",
  "audience",
  "version",
  "title",
  "facts",
  "need_tags",
  "source_metadata",
  "created_by",
].join(",");

function parseRaw<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ProductKnowledgeStoreError("invalid_response");
  return result.data;
}

function parseInput<T>(parse: (value: unknown) => T, value: unknown): T {
  try {
    return parse(value);
  } catch {
    throw new ProductKnowledgeStoreError("invalid_request");
  }
}

function mapDatabaseError(error: unknown): never {
  const record = error !== null && typeof error === "object"
    ? error as { code?: unknown; message?: unknown }
    : {};
  const code = String(record.code ?? "");
  const message = String(record.message ?? "");
  if (code === "42501") throw new ProductKnowledgeStoreError("forbidden");
  if (code === "P0002") throw new ProductKnowledgeStoreError("not_found");
  if (code === "P0001" || code === "23505" ||
      message === "product_article_immutable") {
    throw new ProductKnowledgeStoreError("conflict");
  }
  if (code === "22023" || code === "55000") {
    throw new ProductKnowledgeStoreError("invalid_request");
  }
  throw new ProductKnowledgeStoreError("source_unavailable");
}

function assertActor(value: ReviewActor): ReviewActor {
  const parsed = actorSchema.safeParse(value);
  if (!parsed.success) throw new ProductKnowledgeStoreError("forbidden");
  return parsed.data;
}

function dbLanguage(locale: ReplyLanguage): "zh-CN" | "en" | "ms" {
  return locale === "zh" ? "zh-CN" : locale;
}

function replyLanguage(value: "zh-CN" | "en" | "ms"): ReplyLanguage {
  return value === "zh-CN" ? "zh" : value;
}

function sourceLink(
  source: "sourceset" | "autocount",
  sourceId: string | null,
  uom: string | null,
  confirmedBy: string | null,
  confirmedAt: string | null,
) {
  if (sourceId === null && uom === null && confirmedBy === null && confirmedAt === null) {
    return null;
  }
  if (sourceId === null || confirmedBy === null || confirmedAt === null) {
    throw new ProductKnowledgeStoreError("invalid_response");
  }
  return { sourceId, uom, confirmedBy, confirmedAt, source } as const;
}

function staffProfileValue(row: z.infer<typeof rawStaffProfile>): ProductProfile {
  return parseProductProfile({
    id: row.id,
    publicName: row.public_name,
    specification: row.specification,
    category: row.category,
    aliases: row.aliases,
    state: row.state,
    profileVersion: row.profile_version,
    sourceset: sourceLink(
      "sourceset",
      row.sourceset_source_id,
      row.sourceset_uom,
      row.sourceset_confirmed_by,
      row.sourceset_confirmed_at,
    ),
    autocount: sourceLink(
      "autocount",
      row.autocount_source_id,
      row.autocount_uom,
      row.autocount_confirmed_by,
      row.autocount_confirmed_at,
    ),
  });
}

function publicArticleValue(row: z.infer<typeof rawPublicArticle>) {
  return parsePublicArticle({
    articleId: row.id,
    productId: row.product_id,
    locale: replyLanguage(row.language),
    version: row.version,
    facts: row.facts,
    needTags: row.need_tags,
  });
}

function staffArticleValue(row: z.infer<typeof rawStaffArticle>): StaffArticle {
  return parseStaffArticle({
    id: row.id,
    locale: replyLanguage(row.language),
    status: row.status,
    audience: row.audience,
    version: row.version,
    title: row.title,
    facts: row.facts,
    needTags: row.need_tags,
    sourceMetadata: row.source_metadata,
  });
}

function permissions(
  actor: ReviewActor,
  profile: ProductProfile,
  rows: readonly z.infer<typeof rawStaffArticle>[],
) {
  const enabled = profile.state !== "disabled";
  const editable = rows.some((row) =>
    row.status === "draft" && (actor.role === "admin" || row.created_by === actor.id));
  return {
    canCreateDraft: enabled,
    canEditDraft: enabled && editable,
    canManageProfile: actor.role === "admin",
    canPublish: actor.role === "admin" && profile.state !== "disabled",
  } as const;
}

export function createProductKnowledgeStore(
  client: SupabaseReviewClients["serviceClient"],
): ProductKnowledgeStore {
  async function loadPublicProfile(productId: string): Promise<ProductProfile | null> {
    const result = await client
      .from("product_profiles")
      .select(staffProfileColumns)
      .eq("id", productId)
      .eq("state", "active")
      .maybeSingle();
    if (result.error) mapDatabaseError(result.error);
    if (result.data === null) return null;
    const row = parseRaw(rawStaffProfile, result.data);
    if (row.state !== "active") throw new ProductKnowledgeStoreError("invalid_response");
    // Server-only bindings are retained here; the public packet projects them out.
    return staffProfileValue(row);
  }

  async function loadPublicArticle(productId: string, locale: ReplyLanguage) {
    const result = await client
      .from("knowledge_articles")
      .select(publicArticleColumns)
      .eq("product_id", productId)
      .eq("language", dbLanguage(locale))
      .eq("audience", "customer_public")
      .eq("status", "approved")
      .maybeSingle();
    if (result.error) mapDatabaseError(result.error);
    return result.data === null
      ? null
      : publicArticleValue(parseRaw(rawPublicArticle, result.data));
  }

  async function hasAnyPublicArticle(productId: string): Promise<boolean> {
    const result = await client
      .from("knowledge_articles")
      .select("id")
      .eq("product_id", productId)
      .eq("audience", "customer_public")
      .eq("status", "approved")
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (result.error) mapDatabaseError(result.error);
    if (result.data === null) return false;
    parseRaw(rawPublicArticleIdentity, result.data);
    return true;
  }

  async function loadStaffArticles(productId: string, actor: ReviewActor) {
    const rows: z.infer<typeof rawStaffArticle>[] = [];
    const ids = new Set<string>();
    const append = (values: readonly z.infer<typeof rawStaffArticle>[]) => {
      for (const value of values) {
        if (!ids.has(value.id) && rows.length < 200) {
          ids.add(value.id);
          rows.push(value);
        }
      }
    };
    const read = async (query: PromiseLike<{ data: unknown; error: unknown }>) => {
      const result = await query;
      if (result.error) mapDatabaseError(result.error);
      return parseRaw(z.array(rawStaffArticle).max(200), result.data);
    };

    append(await read(client
      .from("knowledge_articles")
      .select(staffArticleColumns)
      .eq("product_id", productId)
      .eq("status", "approved")
      .eq("audience", "customer_public")
      .order("language", { ascending: true })
      .order("version", { ascending: false })
      .order("id", { ascending: true })
      .limit(3)));

    let remaining = 200 - rows.length;
    if (remaining > 0) {
      append(await read(client
        .from("knowledge_articles")
        .select(staffArticleColumns)
        .eq("product_id", productId)
        .eq("status", "draft")
        .eq("created_by", actor.id)
        .order("language", { ascending: true })
        .order("version", { ascending: false })
        .order("id", { ascending: true })
        .limit(remaining)));
    }

    if (actor.role !== "agent") {
      remaining = 200 - rows.length;
      if (remaining > 0) {
        append(await read(client
          .from("knowledge_articles")
          .select(staffArticleColumns)
          .eq("product_id", productId)
          .eq("status", "draft")
          .neq("created_by", actor.id)
          .order("language", { ascending: true })
          .order("version", { ascending: false })
          .order("id", { ascending: true })
          .limit(remaining)));
      }

      remaining = 200 - rows.length;
      if (remaining > 0) {
        append(await read(client
          .from("knowledge_articles")
          .select(staffArticleColumns)
          .eq("product_id", productId)
          .eq("audience", "internal")
          .neq("status", "draft")
          .order("language", { ascending: true })
          .order("version", { ascending: false })
          .order("id", { ascending: true })
          .limit(remaining)));
      }
    }

    return rows;
  }

  function briefFor(
    actor: ReviewActor,
    row: z.infer<typeof rawStaffProfile>,
    allRows: readonly z.infer<typeof rawStaffArticle>[],
  ): StaffProductBrief {
    const profile = staffProfileValue(row);
    const visibleRows = actor.role === "agent"
      ? allRows.filter((article) =>
          (article.status === "approved" && article.audience === "customer_public") ||
          (article.status === "draft" && article.created_by === actor.id))
      : [...allRows];
    if (actor.role === "agent" && profile.state !== "active" && visibleRows.length === 0) {
      throw new ProductKnowledgeStoreError("forbidden");
    }
    return parseStaffProductBrief({
      profile,
      articles: visibleRows.map((article) => ({
        ...staffArticleValue(article),
        canEditDraft: profile.state !== "disabled" && article.status === "draft" &&
          (actor.role === "admin" || article.created_by === actor.id),
      })),
      permissions: permissions(actor, profile, allRows),
    });
  }

  async function getForStaff(actorValue: ReviewActor, id: string): Promise<StaffProductBrief> {
    const actor = assertActor(actorValue);
    const parsedId = uuid.safeParse(id);
    if (!parsedId.success) throw new ProductKnowledgeStoreError("not_found");
    const result = await client
      .from("product_profiles")
      .select(staffProfileColumns)
      .eq("id", parsedId.data)
      .maybeSingle();
    if (result.error) mapDatabaseError(result.error);
    if (result.data === null) throw new ProductKnowledgeStoreError("not_found");
    const row = parseRaw(rawStaffProfile, result.data);
    return briefFor(actor, row, await loadStaffArticles(row.id, actor));
  }

  async function runMutation(
    name: string,
    args: Record<string, unknown>,
    actor: ReviewActor,
  ): Promise<StaffProductBrief> {
    const result = await client.rpc(name, args);
    if (result.error) mapDatabaseError(result.error);
    const changed = parseRaw(mutationResult, result.data);
    return getForStaff(actor, changed.productId);
  }

  const store: ProductKnowledgeStore = {
    async getPublished(productId, localeValue) {
      const parsedId = uuid.safeParse(productId);
      const parsedLocale = language.safeParse(localeValue);
      if (!parsedId.success || !parsedLocale.success) {
        throw new ProductKnowledgeStoreError("invalid_request");
      }
      const profile = await loadPublicProfile(parsedId.data);
      if (profile === null) return null;
      const article = await loadPublicArticle(parsedId.data, parsedLocale.data);
      if (article === null && !await hasAnyPublicArticle(parsedId.data)) return null;
      return Object.freeze({
        profile,
        article,
      });
    },

    async searchPublished(input) {
      const parsed = z.object({
        keyword: z.string().min(1).max(300).refine((value) => value.trim() === value),
        locale: language,
        limit: z.number().int().min(1).max(9),
      }).strict().safeParse(input);
      if (!parsed.success) throw new ProductKnowledgeStoreError("invalid_request");
      const { keyword, locale, limit } = parsed.data;
      const result = await client.rpc("pk_search_published_profile_ids", {
        p_keyword: keyword,
        p_locale: locale,
        p_limit: limit,
      });
      if (result.error) mapDatabaseError(result.error);
      const ids = parseRaw(z.array(z.object({ product_id: uuid }).strict()).max(9), result.data);
      const results: ResolvedPublicProduct[] = [];
      for (const { product_id: productId } of ids) {
        const current = await store.getPublished(productId, locale);
        if (current !== null) results.push(current);
      }
      return results;
    },

    async recommendPublished(input) {
      const parsed = z.object({
        needTags: z.array(z.string().min(1).max(300)).min(1).max(5)
          .refine((values) => new Set(values).size === values.length),
        locale: language,
        limit: z.number().int().min(1).max(3),
      }).strict().safeParse(input);
      if (!parsed.success) throw new ProductKnowledgeStoreError("invalid_request");
      const articles = new Map<string, ReturnType<typeof publicArticleValue>>();
      for (const tag of parsed.data.needTags) {
        const result = await client
          .from("knowledge_articles")
          .select(`${publicArticleColumns},product_profiles!inner(state)`)
          .eq("language", dbLanguage(parsed.data.locale))
          .eq("audience", "customer_public")
          .eq("status", "approved")
          .eq("product_profiles.state", "active")
          .contains("need_tags", [{ tag }])
          .order("product_id", { ascending: true })
          .order("id", { ascending: true })
          .limit(parsed.data.limit);
        if (result.error) mapDatabaseError(result.error);
        for (const row of parseRaw(
          z.array(rawPublicArticle).max(parsed.data.limit),
          result.data,
        )) {
          const article = publicArticleValue(row);
          articles.set(article.articleId, article);
        }
      }
      const published: PublishedProduct[] = [];
      for (const article of [...articles.values()]
        .sort((left, right) => left.productId.localeCompare(right.productId, "en") ||
          left.articleId.localeCompare(right.articleId, "en"))) {
        const profile = await loadPublicProfile(article.productId);
        if (profile !== null) published.push(Object.freeze({ profile, article }));
        if (published.length === parsed.data.limit) break;
      }
      return published;
    },

    async listForStaff(actorValue, offset, limit) {
      const actor = assertActor(actorValue);
      if (!Number.isInteger(offset) || offset < 0 ||
          !Number.isInteger(limit) || limit < 1 || limit > 50) {
        throw new ProductKnowledgeStoreError("invalid_request");
      }
      const groups: readonly (readonly [string, number])[] = [
        ["published", 3],
        ["own_drafts", 200],
        ...(actor.role === "agent" ? [] : [["other_drafts", 200], ["internal_history", 200]] as const),
      ];
      const articleSelect = groups.map(([name]) => name + ":knowledge_articles!product_id(" + staffArticleColumns + ")");
      let query = client
        .from("product_profiles")
        .select([staffProfileColumns, ...articleSelect].join(","))
        .eq("published.audience", "customer_public")
        .eq("published.status", "approved")
        .eq("own_drafts.status", "draft")
        .eq("own_drafts.created_by", actor.id)
        .order("public_name", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + limit);
      if (actor.role !== "agent") {
        query = query.eq("other_drafts.status", "draft").neq("other_drafts.created_by", actor.id)
          .eq("internal_history.audience", "internal").neq("internal_history.status", "draft");
      }
      for (const [name, groupLimit] of groups) {
        query = query.order("language", { referencedTable: name, ascending: true })
          .order("version", { referencedTable: name, ascending: false })
          .order("id", { referencedTable: name, ascending: true })
          .limit(groupLimit, { referencedTable: name });
      }
      const result = await query;
      if (result.error) mapDatabaseError(result.error);
      const articleRows = z.array(rawStaffArticle).max(200);
      const common = rawStaffProfile.extend({ published: z.array(rawStaffArticle).max(3), own_drafts: articleRows });
      const shape = actor.role === "agent" ? common : common.extend({ other_drafts: articleRows, internal_history: articleRows });
      const rows = parseRaw(z.array(shape).max(51), result.data);
      const items: StaffProductBrief[] = [];
      for (const record of rows.slice(0, limit)) {
        const { published, own_drafts, other_drafts, internal_history, ...row } = record as
          z.infer<typeof common> & { other_drafts?: z.infer<typeof articleRows>; internal_history?: z.infer<typeof articleRows> };
        const articles = [...published, ...own_drafts, ...(other_drafts ?? []), ...(internal_history ?? [])].slice(0, 200);
        if (articles.some((article) => article.product_id !== row.id)) throw new ProductKnowledgeStoreError("invalid_response");
        try {
          items.push(briefFor(actor, row, articles));
        } catch (error) {
          if (!(error instanceof ProductKnowledgeStoreError) || error.category !== "forbidden") {
            throw error;
          }
        }
      }
      return parseProductPage({
        canManageProfiles: actor.role === "admin",
        items,
        nextOffset: rows.length > limit ? offset + limit : null,
      });
    },

    getForStaff,

    async saveProfile(actorValue, inputValue) {
      const actor = assertActor(actorValue);
      if (actor.role !== "admin") throw new ProductKnowledgeStoreError("forbidden");
      const input = parseInput(parseSaveProfileInput, inputValue);
      return runMutation("pk_save_profile", {
        p_actor_id: actor.id,
        p_input: input,
      }, actor);
    },

    async saveArticle(actorValue, inputValue) {
      const actor = assertActor(actorValue);
      const input = parseInput(parseSaveArticleInput, inputValue);
      return runMutation("pk_save_article", {
        p_actor_id: actor.id,
        p_input: input,
      }, actor);
    },

    async publish(actorValue, inputValue) {
      const actor = assertActor(actorValue);
      if (actor.role !== "admin") throw new ProductKnowledgeStoreError("forbidden");
      const parsed = mutationInputSchema.safeParse(inputValue);
      if (!parsed.success) throw new ProductKnowledgeStoreError("invalid_request");
      return runMutation("pk_publish_article", {
        p_actor_id: actor.id,
        p_product_id: parsed.data.productId,
        p_article_id: parsed.data.articleId,
        p_expected_profile_version: parsed.data.expectedProfileVersion,
        p_expected_article_version: parsed.data.expectedArticleVersion,
      }, actor);
    },

    async retire(actorValue, inputValue) {
      const actor = assertActor(actorValue);
      if (actor.role !== "admin") throw new ProductKnowledgeStoreError("forbidden");
      const parsed = mutationInputSchema.safeParse(inputValue);
      if (!parsed.success) throw new ProductKnowledgeStoreError("invalid_request");
      return runMutation("pk_retire_article", {
        p_actor_id: actor.id,
        p_product_id: parsed.data.productId,
        p_article_id: parsed.data.articleId,
        p_expected_profile_version: parsed.data.expectedProfileVersion,
        p_expected_article_version: parsed.data.expectedArticleVersion,
      }, actor);
    },

    async setState(actorValue, inputValue) {
      const actor = assertActor(actorValue);
      if (actor.role !== "admin") throw new ProductKnowledgeStoreError("forbidden");
      const parsed = stateInputSchema.safeParse(inputValue);
      if (!parsed.success) throw new ProductKnowledgeStoreError("invalid_request");
      return runMutation("pk_set_profile_state", {
        p_actor_id: actor.id,
        p_product_id: parsed.data.productId,
        p_expected_profile_version: parsed.data.expectedProfileVersion,
        p_state: parsed.data.state,
      }, actor);
    },
  };
  return Object.freeze(store);
}

/** Service-only identity lookup; no Article publication or public client access. */
export function createProductBindingReader(client: SupabaseReviewClients["serviceClient"]) {
  return async (input: {kind: "productId" | "sourceId"; id: string}): Promise<ProductProfile | null> => {
    if (input.kind === "productId" ? !uuid.safeParse(input.id).success : !/^[1-9][0-9]{0,9}$/u.test(input.id)) {
      throw new ProductKnowledgeStoreError("invalid_request");
    }
    const result = await client.from("product_profiles").select(staffProfileColumns)
      .eq(input.kind === "productId" ? "id" : "sourceset_source_id", input.id).limit(2).abortSignal(AbortSignal.timeout(8_000));
    if (result.error) mapDatabaseError(result.error);
    const rows = parseRaw(z.array(rawStaffProfile).max(2), result.data);
    if (rows.length > 1) throw new ProductKnowledgeStoreError("conflict");
    return rows.length === 0 ? null : staffProfileValue(rows[0]!);
  };
}

/** Read-only, policy-scoped identity export for the sealed service-quality candidate. */
export function createProductBindingSnapshotReader(client:SupabaseReviewClients['serviceClient']){
  return async(sourceProductIds:readonly number[]):Promise<readonly ProductProfile[]>=>{
    const ids=z.array(z.number().int().positive()).min(1).max(2112).parse(sourceProductIds);
    if(new Set(ids).size!==ids.length)throw new ProductKnowledgeStoreError('invalid_request');
    const profiles:ProductProfile[]=[],seen=new Set<string>();
    for(let offset=0;offset<ids.length;offset+=150){
      const selected=ids.slice(offset,offset+150).map(String);
      const result=await client.from('product_profiles').select(staffProfileColumns).in('sourceset_source_id',selected)
        .limit(selected.length*2).abortSignal(AbortSignal.timeout(15_000));
      if(result.error)mapDatabaseError(result.error);
      for(const row of parseRaw(z.array(rawStaffProfile).max(selected.length*2),result.data)){
        if(!row.sourceset_source_id||!selected.includes(row.sourceset_source_id)||seen.has(row.sourceset_source_id))throw new ProductKnowledgeStoreError('conflict');
        seen.add(row.sourceset_source_id);profiles.push(staffProfileValue(row));
      }
    }
    return profiles;
  };
}
