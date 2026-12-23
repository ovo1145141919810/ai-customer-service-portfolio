import { lstat, mkdir, open, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import {
  MARKETING_MAX_IMAGE_BYTES,
  MarketingError,
  type MarketingAssetMime,
} from "./contracts.js";
import { sha256Hex, validateMarketingImageStructure } from "./crypto.js";

const uuid = z.uuid();

export interface StoredMarketingImage {
  readonly storageKey: string;
  readonly mimeType: MarketingAssetMime;
  readonly byteSize: number;
  readonly sha256: string;
}

export interface MarketingAssetStorage {
  save(assetId: string, declaredMime: MarketingAssetMime, base64Data: string): Promise<StoredMarketingImage>;
  read(storageKey: string, expectedSha256: string, expectedMime: MarketingAssetMime): Promise<Buffer>;
}

function normalizeBase64(raw: string): Buffer {
  const trimmed = raw.trim();
  if (!trimmed || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed) || trimmed.length % 4 !== 0) {
    throw new MarketingError("invalid_request", "invalid_image_encoding");
  }
  const bytes = Buffer.from(trimmed, "base64");
  if (bytes.byteLength === 0 || bytes.byteLength > MARKETING_MAX_IMAGE_BYTES) {
    throw new MarketingError("invalid_request", "invalid_image_size");
  }
  return bytes;
}

function validatedAssetBytes(declaredMime: MarketingAssetMime, base64Data: string): {
  bytes: Buffer;
  mimeType: MarketingAssetMime;
  sha256: string;
} {
  const bytes = normalizeBase64(base64Data);
  const detected = validateMarketingImageStructure(bytes);
  if (!detected || detected.mimeType !== declaredMime) {
    throw new MarketingError("invalid_request", "invalid_image_type");
  }
  return {
    bytes,
    mimeType: detected.mimeType,
    sha256: sha256Hex(bytes),
  };
}

function safeStorageKey(assetId: string, mimeType: MarketingAssetMime): string {
  const parsed = uuid.safeParse(assetId);
  if (!parsed.success) {
    throw new MarketingError("invalid_request", "invalid_asset_id");
  }
  const ext = mimeType === "image/png" ? "png" : "jpg";
  return `${parsed.data.toLowerCase()}.${ext}`;
}

export function assertValidStorageKey(storageKey: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png)$/.test(storageKey)) {
    throw new MarketingError("invalid_request", "invalid_storage_key");
  }
  return storageKey;
}

export async function createFileMarketingAssetStorage(directory: string): Promise<MarketingAssetStorage> {
  if (!isAbsolute(directory)) {
    throw new MarketingError("invalid_request", "asset_directory_not_absolute");
  }
  const root = resolve(directory);
  const canonical = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const rootStat = await lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || canonical(await realpath(root)) !== canonical(root)) {
    throw new MarketingError("unavailable", "asset_root_invalid");
  }

  const storage: MarketingAssetStorage = {
    async save(assetId: string, declaredMime: MarketingAssetMime, base64Data: string): Promise<StoredMarketingImage> {
      const { bytes, mimeType, sha256 } = validatedAssetBytes(declaredMime, base64Data);
      const storageKey = safeStorageKey(assetId, mimeType);
      const target = join(root, storageKey);
      const handle = await open(target, "wx", 0o600);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close().catch(() => undefined);
      }
      return Object.freeze({
        storageKey,
        mimeType,
        byteSize: bytes.byteLength,
        sha256,
      });
    },
    async read(storageKey: string, expectedSha256: string, expectedMime: MarketingAssetMime): Promise<Buffer> {
      const safeKey = assertValidStorageKey(storageKey);
      const target = join(root, safeKey);
      const fileStat = await lstat(target).catch(() => null);
      if (!fileStat || !fileStat.isFile() || fileStat.isSymbolicLink() || fileStat.size <= 0 || fileStat.size > MARKETING_MAX_IMAGE_BYTES) {
        throw new MarketingError("not_found", "asset_missing");
      }
      if (canonical(await realpath(target)) !== canonical(target)) {
        throw new MarketingError("forbidden", "asset_symlink_disallowed");
      }
      const bytes = await readFile(target);
      const detected = validateMarketingImageStructure(bytes);
      if (!detected || detected.mimeType !== expectedMime || sha256Hex(bytes) !== expectedSha256) {
        throw new MarketingError("conflict", "asset_integrity_mismatch");
      }
      return bytes;
    },
  };
  return Object.freeze(storage);
}

export function createInMemoryMarketingAssetStorage(): MarketingAssetStorage {
  const blobs = new Map<string, { bytes: Buffer; mimeType: MarketingAssetMime; sha256: string }>();
  const storage: MarketingAssetStorage = {
    async save(assetId: string, declaredMime: MarketingAssetMime, base64Data: string): Promise<StoredMarketingImage> {
      const { bytes, mimeType, sha256 } = validatedAssetBytes(declaredMime, base64Data);
      const storageKey = safeStorageKey(assetId, mimeType);
      if (blobs.has(storageKey)) {
        throw new MarketingError("conflict", "asset_exists");
      }
      blobs.set(storageKey, { bytes: Buffer.from(bytes), mimeType, sha256 });
      return Object.freeze({ storageKey, mimeType, byteSize: bytes.byteLength, sha256 });
    },
    async read(storageKey: string, expectedSha256: string, expectedMime: MarketingAssetMime): Promise<Buffer> {
      const safeKey = assertValidStorageKey(storageKey);
      const entry = blobs.get(safeKey);
      if (!entry) throw new MarketingError("not_found", "asset_missing");
      const detected = validateMarketingImageStructure(entry.bytes);
      if (!detected || entry.mimeType !== expectedMime || entry.sha256 !== expectedSha256 || sha256Hex(entry.bytes) !== expectedSha256) {
        throw new MarketingError("conflict", "asset_integrity_mismatch");
      }
      return Buffer.from(entry.bytes);
    },
  };
  return Object.freeze(storage);
}
