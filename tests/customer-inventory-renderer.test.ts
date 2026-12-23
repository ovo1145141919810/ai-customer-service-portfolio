import { describe, expect, it } from "vitest";

import {
  renderCustomerInventoryReply,
  type CustomerInventoryItemOutcome,
} from "../packages/inventory-agent/src/customer-inventory-renderer.js";

const QUERY_TIME = "2026-09-28T14:30:00+08:00";

function render(
  replyLanguage: "zh" | "en" | "ms",
  items: readonly CustomerInventoryItemOutcome[],
) {
  return renderCustomerInventoryReply({ replyLanguage, items, queriedAt: QUERY_TIME });
}

describe("customer inventory renderer", () => {
  it.each(["zh", "en", "ms"] as const)("does not mislabel an unsupported %s question as a stock failure", (replyLanguage) => {
    const reply = renderCustomerInventoryReply({ replyLanguage, routeOutcome: "unsupported" });
    expect(reply.status).toBe("human_required");
    expect(reply.customerText).not.toMatch(/库存数据|inventory information|Maklumat stok/iu);
    expect(reply.customerText).toMatch(/已确认|verified|disahkan/iu);
  });
  it("renders one resolved product in Chinese", () => {
    expect(render("zh", [{ kind: "resolved", productName: "Fictional Epoxy Primer", total: "12.34", uom: "TIN" }]))
      .toEqual({
        status: "reply_ready",
        customerText: "“Fictional Epoxy Primer”目前系统记录的总库存为 12.34 TIN。\n\n查询时间：2026-09-28 14:30（马来西亚时间）",
      });
  });

  it("renders one resolved product in English", () => {
    expect(render("en", [{ kind: "resolved", productName: "Fictional Epoxy Primer", total: "12.34", uom: "TIN" }]).customerText)
      .toBe("The current total inventory recorded in the system for “Fictional Epoxy Primer” is 12.34 TIN.\n\nChecked at: 2026-09-28 14:30 (Malaysia time)");
  });

  it("renders one resolved product in Malay", () => {
    expect(render("ms", [{ kind: "resolved", productName: "Fictional Epoxy Primer", total: "12.34", uom: "TIN" }]).customerText)
      .toBe("Jumlah stok keseluruhan yang direkodkan dalam sistem bagi “Fictional Epoxy Primer” ialah 12.34 TIN.\n\nMasa semakan: 2026-09-28 14:30 (waktu Malaysia)");
  });

  it("numbers two products with different original UOMs and one shared query time", () => {
    const reply = render("en", [
      { kind: "resolved", productName: "Fictional Primer", total: "10", uom: "TIN" },
      { kind: "resolved", productName: "Fictional Sealant", total: "3.5", uom: "CTG" },
    ]);

    expect(reply.customerText).toBe([
      "1. The current total inventory recorded in the system for “Fictional Primer” is 10 TIN.",
      "",
      "2. The current total inventory recorded in the system for “Fictional Sealant” is 3.5 CTG.",
      "",
      "Checked at: 2026-09-28 14:30 (Malaysia time)",
    ].join("\n"));
    expect(reply.customerText.match(/Checked at:/g)).toHaveLength(1);
  });

  it("renders zero inventory as 0", () => {
    const text = render("en", [
      { kind: "resolved", productName: "Fictional Empty Item", total: "0", uom: "PCS" },
    ]).customerText;
    expect(text).toContain("is 0 PCS.");
    expect(text).not.toMatch(/unavailable/i);
  });

  it("renders not found with only the safe keyword", () => {
    expect(render("en", [{ kind: "not_found", keyword: "fictional primer" }]).customerText)
      .toBe("No matching product was found for “fictional primer”. Please provide a more specific product name, model, or specification.\n\nChecked at: 2026-09-28 14:30 (Malaysia time)");
  });

  it("renders one-to-eight names-only candidates", () => {
    const reply = render("en", [{
      kind: "ambiguous",
      productNames: Array.from({ length: 8 }, (_, index) => `Fictional Primer ${index + 1}`),
    }]);
    expect(reply.status).toBe("clarification_required");
    expect(reply.customerText).toContain("- Fictional Primer 1");
    expect(reply.customerText).toContain("- Fictional Primer 8");
    expect(reply.customerText).not.toMatch(/code|quantity|\bPCS\b/i);
  });

  it("renders too many matches too many requested products unsupported and human verification", () => {
    expect(render("zh", [{ kind: "too_many_matches", keyword: "底漆" }])).toMatchObject({
      status: "clarification_required",
      customerText: expect.stringContaining("与“底漆”匹配的产品过多，请提供更具体的产品名称、型号或规格。"),
    });
    expect(renderCustomerInventoryReply({ replyLanguage: "en", routeOutcome: "too_many_products" })).toEqual({
      status: "clarification_required",
      customerText: "Up to 5 products can be checked in one message. Please split the products into smaller groups.",
    });
    expect(renderCustomerInventoryReply({ replyLanguage: "ms", routeOutcome: "unsupported" })).toEqual({
      status: "human_required",
      customerText: expect.stringContaining("maklumat produk yang disahkan"),
    });
    expect(render("en", [{ kind: "human_required" }])).toMatchObject({
      status: "human_required",
      customerText: expect.stringContaining("requires further verification by customer service"),
    });
  });

  it("preserves exact canonical decimal strings without floating-point conversion", () => {
    const exact = "900000000000000000000000000000.00000001";
    expect(render("en", [{ kind: "resolved", productName: "Fictional Bulk Item", total: exact, uom: "KG" }]).customerText)
      .toContain(`is ${exact} KG.`);
  });

  it("deeply freezes every rendered reply", () => {
    const reply = render("en", [{ kind: "not_found", keyword: "fictional" }]);
    expect(Object.isFrozen(reply)).toBe(true);
  });

  it("rejects control characters in inserted display text", () => {
    expect(() => renderCustomerInventoryReply({
      replyLanguage: "en",
      items: [{ kind: "resolved", productName: "Safe\r\nForged", total: "1", uom: "PCS" }],
      queriedAt: QUERY_TIME,
    })).toThrowError("unsafe_display_text");
  });

  it.each([
    { items: [{ kind: "not_found", keyword: "safe\u202eforged" }] },
    { items: [{ kind: "resolved", productName: "Safe", total: "1", uom: "PCS\nforged" }] },
    { items: [{ kind: "resolved", productName: "Safe", total: "1.0", uom: "PCS" }] },
    { items: [{ kind: "resolved", productName: "Safe", total: "-1", uom: "PCS" }] },
    { items: [{ kind: "ambiguous", productNames: Array.from({ length: 9 }, (_, index) => `Candidate ${index + 1}`) }] },
  ] as const)("rejects unsafe or non-canonical outcome data", ({ items }) => {
    expect(() => renderCustomerInventoryReply({ replyLanguage: "en", items, queriedAt: QUERY_TIME }))
      .toThrowError("unsafe_display_text");
  });

  it("rejects internal-field text and output longer than the WhatsApp text limit", () => {
    for (const productName of ["ItemCode PRIVATE-1", "Warehouse North", "SQL SELECT secret"]) {
      expect(() => render("en", [{ kind: "resolved", productName, total: "1", uom: "PCS" }]))
        .toThrowError("unsafe_display_text");
    }
    expect(() => render("en", [{
      kind: "resolved",
      productName: "A".repeat(4_000),
      total: "1",
      uom: "PCS",
    }])).toThrowError("unsafe_display_text");
  });

  it("keeps forbidden fields absent from every safe output", () => {
    const outputs = [
      render("zh", [{ kind: "not_found", keyword: "底漆" }]).customerText,
      render("en", [{ kind: "resolved", productName: "Fictional Primer", total: "1", uom: "TIN" }]).customerText,
      render("ms", [{ kind: "ambiguous", productNames: ["Fictional A", "Fictional B"] }]).customerText,
    ];
    for (const output of outputs) {
      expect(output.length).toBeLessThanOrEqual(4_096);
      expect(output).not.toMatch(/ItemCode|warehouse|database|schema|\bSQL\b|\bSELECT\b|source|@s\.whatsapp\.net/i);
    }
  });
});
