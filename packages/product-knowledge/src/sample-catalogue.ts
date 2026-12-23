import {createHash} from "node:crypto";
import {catalogueDocumentHash, catalogueDocumentSchema} from "./workbook-catalogue-contracts.js";

// All records and translations were written for the portfolio. Each field
// keeps its source reference so a reviewer can inspect the selected evidence.
const samples = [
  {
    name: "Rainfall Sheet Mask", vector: [1, 0, 0],
    fields: {
      benefits: ["为干燥肌肤补充水分。", "Helps dry skin retain moisture.", "Membantu kulit kering mengekalkan kelembapan."],
      ingredients: ["甘油、燕麦提取物。", "Glycerin and oat extract.", "Gliserin dan ekstrak oat."],
      usage: ["洁面后敷十分钟，然后取下。", "Apply after cleansing and remove after ten minutes.", "Gunakan selepas mencuci muka dan tanggalkan selepas sepuluh minit."],
    },
  },
  {
    name: "Daybreak Face Wash", vector: [0, 1, 0],
    fields: {
      benefits: ["洗去肌肤表面污垢。", "Washes away surface dirt.", "Membersihkan kotoran pada permukaan kulit."],
      ingredients: ["甘油、芦荟。", "Glycerin and aloe.", "Gliserin dan aloe."],
      usage: ["加水揉开，再以清水洗净。", "Lather with water and rinse.", "Buihkan dengan air dan bilas."],
    },
  },
  {
    name: "Meadow Hand Cream", vector: [0, 0, 1],
    fields: {
      benefits: ["滋润双手。", "Moisturises hands.", "Melembapkan tangan."],
      ingredients: ["乳木果油。", "Shea butter.", "Mentega shea."],
    },
  },
] as const;

export function sampleVector(text:string):number[] {
  return [
    Number(/mask|hydrat|moisture|topeng|补水|面膜/iu.test(text)),
    Number(/wash|cleanse|洁面|pencuci/iu.test(text)),
    Number(/hand|cream|护手|tangan/iu.test(text)),
  ];
}

const documents = samples.map(({name, vector, fields}, index) => {
  const row = index + 7;
  const cells = {benefits: "F", ingredients: "I", usage: "K"} as const;
  const document = catalogueDocumentSchema.parse({
    row, publicName: name, specification: "Sample only", references: ["S" + row],
    cells: Object.fromEntries(Object.keys(fields).map(k => [k, "产品参考!" + cells[k as keyof typeof cells] + row])),
    facts: Object.fromEntries(Object.entries(fields).map(([k, text]) => [k, text[0]])),
  });
  return {document, documentHash: catalogueDocumentHash(document), vector};
});

const sourceSha256 = createHash("sha256").update(JSON.stringify(samples)).digest("hex");
export const demoCatalogue = {
  schemaVersion: 1, sourceFile: "sample-catalogue.ts", sourceSha256,
  model: "sandbox-embedding", dimensions: 3, documents,
};

function pack(locale:"en"|"ms") {
  return {
    schemaVersion: 1, sourceSha256,
    documents: Object.fromEntries(documents.map(item => [item.document.row, item.documentHash])),
    translations: samples.flatMap(({fields}) => Object.entries(fields).map(([field, line]) =>
      ({field, source: line[0], [locale]: line[locale === "en" ? 1 : 2]}))),
  };
}

export const languagePacks = {en: pack("en"), ms: pack("ms")};
