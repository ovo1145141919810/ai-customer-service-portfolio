import { describe, expect, it, vi } from "vitest";

import type {
  ProductProfile,
  ResolvedPublicProduct,
  SentProductAnchor,
  PublicProductSource,
} from "../packages/product-knowledge/src/contracts.js";
import {
  createProductProfileResolver,
  normalizePublicProductName,
} from "../packages/product-knowledge/src/product-profile-resolver.js";
import type {
  ProductKnowledgeStore,
} from "../packages/product-knowledge/src/product-knowledge-store.js";

const CONVERSATION_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_CONVERSATION_ID = "22222222-2222-4222-8222-222222222222";
const NOW = "2026-10-05T02:00:00.000Z";

function product(index: number, publicName: string, specification = "30 ml"):
ResolvedPublicProduct {
  const suffix = String(index).padStart(12, "0");
  const profile: ProductProfile = Object.freeze({
    id: `30000000-0000-4000-8000-${suffix}`,
    publicName,
    specification,
    category: "Fictional skin care",
    aliases: Object.freeze([
      { locale: "en" as const, text: publicName },
      { locale: "zh" as const, text: `虚构产品 ${index}` },
      { locale: "ms" as const, text: `Produk Rekaan ${index}` },
    ]),
    state: "active" as const,
    profileVersion: index,
    sourceset: null,
    autocount: null,
  });
  return Object.freeze({
    profile,
    article: Object.freeze({
      articleId: `40000000-0000-4000-8000-${suffix}`,
      productId: profile.id,
      locale: "en" as const,
      version: index,
      facts: Object.freeze([{
        factId: `fact-${index}`,
        kind: "ingredients" as const,
        text: `Fictional public fact ${index}.`,
        required: true,
      }]),
      needTags: Object.freeze([]),
    }),
  });
}

function fakeStore(
  searchResults: readonly ResolvedPublicProduct[] = [],
  current: ReadonlyMap<string, ResolvedPublicProduct | null> = new Map(),
) {
  const searchPublished = vi.fn(async () => searchResults);
  const getPublished = vi.fn(async (id: string) => current.get(id) ?? null);
  const store = {
    searchPublished,
    getPublished,
  } as unknown as ProductKnowledgeStore;
  return { store, searchPublished, getPublished };
}

function anchor(
  candidates: readonly ResolvedPublicProduct[],
  overrides: Partial<SentProductAnchor> = {},
): SentProductAnchor {
  return Object.freeze({
    conversationId: CONVERSATION_ID,
    messageId: "50000000-0000-4000-8000-000000000001",
    sentAt: "2026-10-05T01:45:00.000Z",
    candidates: Object.freeze(candidates.map(({ profile, article }) => Object.freeze({
      productId: profile.id,
      profileVersion: profile.profileVersion,
      articleId: article?.articleId ?? null,
      articleVersion: article?.version ?? null,
      publicName: profile.publicName,
    }))),
    selectedProductId: null,
    ...overrides,
  });
}

describe("product profile resolver", () => {
  it.each([[false,false],[true,false],[false,true]])("selects an omitted size only with one complete live identity (%s/%s)",async(hasMore,otherSize)=>{
    const known=product(1,"Fictional Pimples Gel - 20gm","20gm");
    const products=(otherSize?[known,product(2,"Fictional Pimples Gel - 50gm","50gm")]:[known]).map(p=>({
      profile:p.profile,facts:[],needTags:[],missing:[],
      source:{kind:"sourceset" as const,sourceId:String(p.profile.profileVersion),versionHash:"a".repeat(64),policyHash:"b".repeat(64),queriedAt:NOW},
    }));
    const source={search:async()=>({products,hasMore}),read:async()=>null,recommend:async()=>[],close:async()=>{}} satisfies PublicProductSource;
    const resolver=createProductProfileResolver(source);
    const input={conversationId:CONVERSATION_ID,keyword:"Fictional Pimples Gel",reference:null,locale:"en" as const,now:NOW,anchors:[]};
    expect(await resolver.resolve({...input,allowUnqualifiedSize:true})).toMatchObject({status:hasMore||otherSize?"candidates":"selected"});
    expect(await resolver.resolve(input)).toMatchObject({status:"candidates"});
    expect(await resolver.resolve({...input,keyword:"Fictional Pimples Gel 21gm",allowUnqualifiedSize:true})).toMatchObject({status:"candidates"});
  });
  it.each(["current", 1] as const)("does not cross a newer unresolved typed selection for reference %s", async reference => {
    const old = product(1, "Fictional Old Balm");
    const value = fakeStore([],new Map([[old.profile.id,old]]));
    const result = await createProductProfileResolver(value.store).resolve({
      conversationId: CONVERSATION_ID, keyword: null, reference, locale: "en", now: NOW,
      anchors: [anchor([], {sentAt: "2026-10-05T01:50:00.000Z"}),
        anchor([old],{selectedProductId:old.profile.id})],
    });
    expect(result).toEqual({status:"clarify",missing:"product_selection"});
    expect(value.getPublished).not.toHaveBeenCalled();
  });
  it("keeps selected-only anchors and ordinal references to the preceding actual list", async () => {
    const first=product(1,"Fictional First Balm"), selected=product(2,"Fictional Selected Balm");
    const value=fakeStore([],new Map([[first.profile.id,first],[selected.profile.id,selected]]));
    const resolver=createProductProfileResolver(value.store);
    const input={conversationId:CONVERSATION_ID,keyword:null,locale:"en" as const,now:NOW,
      anchors:[anchor([],{sentAt:"2026-10-05T01:50:00.000Z",selectedProductId:selected.profile.id}),anchor([first])]};
    expect(await resolver.resolve({...input,reference:"current"})).toEqual({status:"selected",product:selected});
    expect(await resolver.resolve({...input,reference:1})).toEqual({status:"selected",product:first});
  });
  it("does not assume a public exact match is unique in a truncated retrieval",async()=>{
    const values=Array.from({length:9},(_,index)=>product(index+1,index===0?"Fictional Gel":"Fictional Gel Variant "+index));
    const source={search:async()=>({products:values.map(p=>({profile:p.profile,facts:[],needTags:[],missing:[],
      source:{kind:"sourceset" as const,sourceId:String(p.profile.profileVersion),versionHash:"a".repeat(64),policyHash:"b".repeat(64),queriedAt:NOW}})),hasMore:true}),
      read:async()=>null,recommend:async()=>[],close:async()=>{}} satisfies PublicProductSource;
    const resolution=await createProductProfileResolver(source).resolve({conversationId:CONVERSATION_ID,keyword:"Fictional Gel",reference:null,locale:"en",now:NOW,anchors:[]});
    expect(resolution.status).toBe("candidates");
    if(resolution.status==="candidates")expect(resolution.products).toHaveLength(8);
  });
  it("normalization_preserves_concentration", () => {
    expect(normalizePublicProductName(" Test A – 20gm "))
      .toBe(normalizePublicProductName("test a - 20gm"));
    expect(normalizePublicProductName("“TEST  A—20gm”"))
      .toBe(normalizePublicProductName("test a - 20gm"));
    expect(normalizePublicProductName("Test A 2% 20gm"))
      .not.toBe(normalizePublicProductName("Test A 5% 20gm"));
    expect(normalizePublicProductName("Balm 2%"))
      .not.toBe(normalizePublicProductName("Balm 2"));
    expect(normalizePublicProductName("İ Balm"))
      .not.toBe(normalizePublicProductName("i\u0307 Balm"));
  });

  it("selects one exact public name but not one merely related result", async () => {
    const exact = product(1, "Fictional Balm", "30 ml");
    const related = product(2, "Fictional Balm Plus", "50 ml");
    const exactValue = fakeStore([related, exact]);
    const exactResult = await createProductProfileResolver(exactValue.store).resolve({
      conversationId: CONVERSATION_ID,
      keyword: "fictional balm",
      reference: null,
      locale: "en",
      now: NOW,
      anchors: [],
    });
    expect(exactResult).toEqual({ status: "selected", product: exact });
    expect(exactValue.searchPublished).toHaveBeenCalledWith({
      keyword: "fictional balm",
      locale: "en",
      limit: 9,
    });

    const relatedValue = fakeStore([related]);
    await expect(createProductProfileResolver(relatedValue.store).resolve({
      conversationId: CONVERSATION_ID,
      keyword: "balm",
      reference: null,
      locale: "en",
      now: NOW,
      anchors: [],
    })).resolves.toEqual({
      status: "candidates",
      products: [related],
      hasMore: false,
    });
  });

  it("does not treat a different-language alias as an exact match", async () => {
    const related = product(3, "Rare Balm Plus");
    const withOtherLocaleAlias: ResolvedPublicProduct = {
      ...related,
      profile: {
        ...related.profile,
        aliases: [{ locale: "zh", text: "Rare Balm" }],
      },
    };
    const value = fakeStore([withOtherLocaleAlias]);
    await expect(createProductProfileResolver(value.store).resolve({
      conversationId: CONVERSATION_ID,
      keyword: "Rare Balm",
      reference: null,
      locale: "en",
      now: NOW,
      anchors: [],
    })).resolves.toEqual({
      status: "candidates",
      products: [withOtherLocaleAlias],
      hasMore: false,
    });
  });

  it("keeps ambiguous exact identities and truncates a ninth stable candidate", async () => {
    const sameNameA = product(1, "Fictional Balm", "30 ml");
    const sameNameB = product(2, "Fictional Balm", "50 ml");
    const ambiguous = fakeStore([sameNameA, sameNameB]);
    await expect(createProductProfileResolver(ambiguous.store).resolve({
      conversationId: CONVERSATION_ID,
      keyword: "Fictional Balm",
      reference: null,
      locale: "en",
      now: NOW,
      anchors: [],
    })).resolves.toMatchObject({ status: "candidates", products: [sameNameA, sameNameB] });

    const nine = Array.from({ length: 9 }, (_, index) => product(index + 1, `Related ${index + 1}`));
    const many = fakeStore(nine);
    await expect(createProductProfileResolver(many.store).resolve({
      conversationId: CONVERSATION_ID,
      keyword: "Related",
      reference: null,
      locale: "en",
      now: NOW,
      anchors: [],
    })).resolves.toEqual({
      status: "candidates",
      products: nine.slice(0, 8),
      hasMore: true,
    });
  });

  it("resolves the actually sent eighth candidate for zh en and ms", async () => {
    const products = Array.from({ length: 8 }, (_, index) => product(index + 1, `Candidate ${index + 1}`));
    const eighth = products[7]!;
    for (const locale of ["zh", "en", "ms"] as const) {
      const value = fakeStore([], new Map([[eighth.profile.id, eighth]]));
      const result = await createProductProfileResolver(value.store).resolve({
        conversationId: CONVERSATION_ID,
        keyword: null,
        reference: 8,
        locale,
        now: NOW,
        anchors: [anchor(products)],
      });
      expect(result.status === "selected" && result.product.profile.id)
        .toBe(eighth.profile.id);
      expect(value.getPublished).toHaveBeenCalledWith(eighth.profile.id, locale);
    }
  });

  it("uses a new explicit name before an older ordinal reference", async () => {
    const oldProducts = Array.from({ length: 8 }, (_, index) => product(index + 1, `Old ${index + 1}`));
    const next = product(20, "New Fictional Product");
    const value = fakeStore([next]);
    const result = await createProductProfileResolver(value.store).resolve({
      conversationId: CONVERSATION_ID,
      keyword: "New Fictional Product",
      reference: 8,
      locale: "en",
      now: NOW,
      anchors: [anchor(oldProducts)],
    });
    expect(result).toEqual({ status: "selected", product: next });
    expect(value.getPublished).not.toHaveBeenCalled();
  });

  it("rejects expired or cross-customer anchors and includes the exact 30-minute boundary", async () => {
    const selected = product(1, "Boundary Product");
    const current = new Map([[selected.profile.id, selected]]);
    const resolver = createProductProfileResolver(fakeStore([], current).store);
    const expired = anchor([selected], { sentAt: "2026-10-05T01:29:59.999Z" });
    const crossCustomer = anchor([selected], { conversationId: OTHER_CONVERSATION_ID });
    await expect(resolver.resolve({
      conversationId: CONVERSATION_ID,
      keyword: null,
      reference: 1,
      locale: "en",
      now: NOW,
      anchors: [expired, crossCustomer],
    })).resolves.toEqual({ status: "clarify", missing: "product_selection" });

    const boundary = anchor([selected], { sentAt: "2026-10-05T01:30:00.000Z" });
    await expect(resolver.resolve({
      conversationId: CONVERSATION_ID,
      keyword: null,
      reference: 1,
      locale: "en",
      now: NOW,
      anchors: [boundary],
    })).resolves.toEqual({ status: "selected", product: selected });
  });

  it("re-reads current publication state instead of trusting anchor names and versions", async () => {
    const sent = product(1, "Old Sent Name");
    const current = product(1, "Current Published Name", "50 ml");
    const value = fakeStore([], new Map([[sent.profile.id, current]]));
    const result = await createProductProfileResolver(value.store).resolve({
      conversationId: CONVERSATION_ID,
      keyword: null,
      reference: "current",
      locale: "en",
      now: NOW,
      anchors: [anchor([sent], { selectedProductId: sent.profile.id })],
    });
    expect(result).toEqual({ status: "selected", product: current });

    const withdrawn = fakeStore([], new Map([[sent.profile.id, null]]));
    await expect(createProductProfileResolver(withdrawn.store).resolve({
      conversationId: CONVERSATION_ID,
      keyword: null,
      reference: "current",
      locale: "en",
      now: NOW,
      anchors: [anchor([sent], { selectedProductId: sent.profile.id })],
    })).resolves.toEqual({ status: "clarify", missing: "product_selection" });
  });
});
