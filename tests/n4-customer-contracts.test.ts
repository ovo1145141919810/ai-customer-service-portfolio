import { describe, expect, it } from "vitest";

import { InventoryAgentError } from "../packages/inventory-agent/src/errors.js";
import {
  parseCustomerInventoryPreviewRequest,
  parseCustomerInventoryRoute,
} from "../packages/inventory-agent/src/customer-inventory-contracts.js";

function expectInvalid(parser: (input: unknown) => unknown, input: unknown): void {
  try {
    parser(input);
    throw new Error("expected invalid input");
  } catch (error) {
    expect(error).toBeInstanceOf(InventoryAgentError);
    expect(error).toMatchObject({ category: "invalid_request" });
    expect(String(error)).toBe("InventoryAgentError: invalid_request");
  }
}

const validRoute = () => ({
  action: "inventory_search",
  products: [{ keyword: "primer" }, { keyword: "sealant" }],
  replyLanguage: "en",
});

describe("customer inventory contracts", () => {
  it("trims and deeply freezes a valid customer message", () => {
    const parsed = parseCustomerInventoryPreviewRequest({ message: "  epoxy  " });

    expect(parsed).toEqual({ message: "epoxy" });
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  it("accepts ordinary line breaks in a bounded customer message", () => {
    expect(parseCustomerInventoryPreviewRequest({ message: "primer\nsealant" }))
      .toEqual({ message: "primer\nsealant" });
  });

  it.each([
    { message: " " },
    { message: "a" },
    { message: "x".repeat(501) },
    {},
    { message: 123 },
  ])("rejects a customer message outside the exact contract", (input) => {
    expectInvalid(parseCustomerInventoryPreviewRequest, input);
  });

  it.each([
    { message: "epoxy", callerIdentity: "customer" },
    { message: "epoxy", jid: "12025550110@s.whatsapp.net" },
    { message: "epoxy", sql: "SELECT value" },
    { message: "epoxy", timeout: 1 },
    { message: "epoxy", delivery: "send" },
  ])("rejects customer-controlled routing or delivery metadata", (input) => {
    expectInvalid(parseCustomerInventoryPreviewRequest, input);
  });

  it("accepts and deeply freezes an exact inventory route", () => {
    const input = validRoute();
    const parsed = parseCustomerInventoryRoute(input);

    expect(parsed).toEqual(validRoute());
    expect(Object.isFrozen(parsed)).toBe(true);
    if (parsed.action !== "inventory_search") throw new Error("expected inventory route");
    expect(Object.isFrozen(parsed.products)).toBe(true);
    expect(parsed.products.every(Object.isFrozen)).toBe(true);

    input.products[0]!.keyword = "changed";
    expect(parsed.products[0]?.keyword).toBe("primer");
  });

  it.each(["zh", "en", "ms"] as const)("accepts the supported %s reply language", (replyLanguage) => {
    expect(parseCustomerInventoryRoute({
      action: "inventory_search",
      products: [{ keyword: "primer" }],
      replyLanguage,
    })).toMatchObject({ replyLanguage });
  });

  it.each([
    { ...validRoute(), products: [] },
    { ...validRoute(), products: Array.from({ length: 6 }, (_, index) => ({ keyword: `item-${index}` })) },
    { ...validRoute(), products: [{ keyword: "x" }] },
    { ...validRoute(), products: [{ keyword: "x".repeat(81) }] },
    { ...validRoute(), replyLanguage: "zh-CN" },
    { action: "unsupported", replyLanguage: "en", products: [] },
    { action: "too_many_products", replyLanguage: "en", reason: "six" },
  ])("rejects routes outside the closed action schema", (input) => {
    expectInvalid(parseCustomerInventoryRoute, input);
  });

  it.each(["primer\rforged", "primer\nforged", "primer\0forged", "primer\u202eforged"])(
    "rejects a keyword containing Unicode control data",
    (keyword) => {
      expectInvalid(parseCustomerInventoryRoute, {
        action: "inventory_search",
        products: [{ keyword }],
        replyLanguage: "en",
      });
    },
  );

  it("rejects unknown properties at every route object boundary", () => {
    expectInvalid(parseCustomerInventoryRoute, { ...validRoute(), sql: "SELECT value" });
    expectInvalid(parseCustomerInventoryRoute, {
      ...validRoute(),
      products: [{ keyword: "primer", itemCode: "PRIVATE-1" }],
    });
  });

  it("rejects arrays inherited metadata and symbol metadata", () => {
    expectInvalid(parseCustomerInventoryPreviewRequest, ["epoxy"]);
    expectInvalid(parseCustomerInventoryRoute, Object.assign(
      Object.create({ sql: "SELECT value" }) as Record<string, unknown>,
      validRoute(),
    ));

    const symbolRoute = validRoute() as Record<PropertyKey, unknown>;
    symbolRoute[Symbol("delivery")] = "send";
    expectInvalid(parseCustomerInventoryRoute, symbolRoute);

    const symbolProduct = { keyword: "primer" } as Record<PropertyKey, unknown>;
    symbolProduct[Symbol("itemCode")] = "PRIVATE-1";
    expectInvalid(parseCustomerInventoryRoute, {
      action: "inventory_search",
      products: [symbolProduct],
      replyLanguage: "en",
    });
  });
});
