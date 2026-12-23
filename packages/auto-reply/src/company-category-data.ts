import { createHash } from 'node:crypto';

const entries = [
  {
    "id": "sample:skincare",
    "category": "skincare",
    "name": {
      "en": "Sheet masks",
      "zh": "面膜",
      "ms": "Topeng muka"
    },
    "description": {
      "en": "Fictional category for this demonstration.",
      "zh": "这是用于演示的虚构分类。",
      "ms": "Kategori rekaan untuk demo ini."
    },
    "basis": "synthetic",
    "sourceUrl": "https://example.org/skincare"
  },
  {
    "id": "sample:makeup",
    "category": "makeup",
    "name": {
      "en": "Lip colour",
      "zh": "唇彩",
      "ms": "Pewarna bibir"
    },
    "description": {
      "en": "Fictional category for this demonstration.",
      "zh": "这是用于演示的虚构分类。",
      "ms": "Kategori rekaan untuk demo ini."
    },
    "basis": "synthetic",
    "sourceUrl": "https://example.org/makeup"
  },
  {
    "id": "sample:personal",
    "category": "personal",
    "name": {
      "en": "Hand wash",
      "zh": "洗手液",
      "ms": "Sabun tangan"
    },
    "description": {
      "en": "Fictional category for this demonstration.",
      "zh": "这是用于演示的虚构分类。",
      "ms": "Kategori rekaan untuk demo ini."
    },
    "basis": "synthetic",
    "sourceUrl": "https://example.org/personal"
  },
  {
    "id": "sample:fragrance",
    "category": "fragrance",
    "name": {
      "en": "Mist",
      "zh": "香雾",
      "ms": "Semburan"
    },
    "description": {
      "en": "Fictional category for this demonstration.",
      "zh": "这是用于演示的虚构分类。",
      "ms": "Kategori rekaan untuk demo ini."
    },
    "basis": "synthetic",
    "sourceUrl": "https://example.org/fragrance"
  },
  {
    "id": "sample:spa",
    "category": "spa",
    "name": {
      "en": "Bath salts",
      "zh": "浴盐",
      "ms": "Garam mandian"
    },
    "description": {
      "en": "Fictional category for this demonstration.",
      "zh": "这是用于演示的虚构分类。",
      "ms": "Kategori rekaan untuk demo ini."
    },
    "basis": "synthetic",
    "sourceUrl": "https://example.org/spa"
  },
  {
    "id": "sample:hair",
    "category": "hair",
    "name": {
      "en": "Shampoo",
      "zh": "洗发水",
      "ms": "Syampu"
    },
    "description": {
      "en": "Fictional category for this demonstration.",
      "zh": "这是用于演示的虚构分类。",
      "ms": "Kategori rekaan untuk demo ini."
    },
    "basis": "synthetic",
    "sourceUrl": "https://example.org/hair"
  }
] as const;
export const companyCategoryData = {
  entries,
  sourceVersion: "demo-categories-v1",
  sourceHash: createHash('sha256').update(JSON.stringify(entries)).digest('hex'),
  verifiedAt: "2024-01-01T00:00:00.000Z",
  expiresAt: "2099-01-01T00:00:00.000Z",
  availabilityConfirmed: false,
  skuFactsConfirmed: false,
} as const;
