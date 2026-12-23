import { createHash } from "node:crypto";
import type { MarketingAssetMime } from "./contracts.js";

const MAX_IMAGE_DIMENSION = 10_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i += 1) {
    c = CRC32_TABLE[(c ^ buffer[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export interface ValidatedImageInfo {
  readonly mimeType: MarketingAssetMime;
  readonly width: number;
  readonly height: number;
}

function validatePngStructure(bytes: Buffer): ValidatedImageInfo | null {
  if (bytes.byteLength < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return null;
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIhdr = false;
  let idatDataBytes = 0;
  let sawIend = false;

  while (offset + 12 <= bytes.byteLength) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (length > 0x7fffffff || dataEnd + 4 > bytes.byteLength) {
      return null;
    }
    const expectedCrc = bytes.readUInt32BE(dataEnd);
    const actualCrc = crc32(bytes, offset + 4, dataEnd);
    if (actualCrc !== expectedCrc) {
      return null;
    }
    if (!sawIhdr) {
      if (type !== "IHDR" || length !== 13) return null;
      width = bytes.readUInt32BE(dataStart);
      height = bytes.readUInt32BE(dataStart + 4);
      if (width < 1 || height < 1 || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
        return null;
      }
      sawIhdr = true;
    } else if (type === "IDAT") {
      idatDataBytes += length;
    } else if (type === "IEND") {
      if (length !== 0) return null;
      sawIend = true;
      offset = dataEnd + 4;
      break;
    }
    offset = dataEnd + 4;
  }

  if (!sawIhdr || idatDataBytes <= 0 || !sawIend || offset !== bytes.byteLength) {
    return null;
  }
  return { mimeType: "image/png", width, height };
}

function validateJpegStructure(bytes: Buffer): ValidatedImageInfo | null {
  if (bytes.byteLength < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }
  if (bytes[bytes.byteLength - 2] !== 0xff || bytes[bytes.byteLength - 1] !== 0xd9) {
    return null;
  }
  let offset = 2;
  let width = 0;
  let height = 0;
  let sawSof = false;

  while (offset < bytes.byteLength - 1) {
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.byteLength && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.byteLength) return null;
    const marker = bytes[offset]!;
    offset += 1;

    if (marker === 0xd9) {
      return sawSof && offset === bytes.byteLength ? { mimeType: "image/jpeg", width, height } : null;
    }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      continue;
    }
    if (offset + 2 > bytes.byteLength) return null;
    const segmentLength = bytes.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) {
      return null;
    }

    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (segmentLength < 7) return null;
      height = bytes.readUInt16BE(offset + 3);
      width = bytes.readUInt16BE(offset + 5);
      if (width < 1 || height < 1 || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
        return null;
      }
      sawSof = true;
    }
    if (marker === 0xda) {
      // SOS enters entropy-coded scan data until EOI (FF D9) at the end of the image.
      return sawSof ? { mimeType: "image/jpeg", width, height } : null;
    }
    offset += segmentLength;
  }
  return null;
}

export function validateMarketingImageStructure(bytes: Buffer): ValidatedImageInfo | null {
  return validatePngStructure(bytes) ?? validateJpegStructure(bytes);
}

export function detectImageMimeFromMagicBytes(bytes: Buffer): MarketingAssetMime | null {
  return validateMarketingImageStructure(bytes)?.mimeType ?? null;
}

export function sha256Hex(input: Buffer | string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function computeCaptionDigest(renderedCaption: string): string {
  return sha256Hex(Buffer.from(renderedCaption, "utf8"));
}

export function computePreviewHash(input: {
  readonly campaignId: string;
  readonly campaignVersion: number;
  readonly assetId: string;
  readonly imageSha256: string;
  readonly contentSha256: string;
  readonly scheduledAtMyt: string | null;
  readonly groupIds: readonly string[];
  readonly recipientSignatures: readonly string[];
}): string {
  const canonical = JSON.stringify({
    campaignId: input.campaignId,
    campaignVersion: input.campaignVersion,
    assetId: input.assetId,
    imageSha256: input.imageSha256,
    contentSha256: input.contentSha256,
    scheduledAtMyt: input.scheduledAtMyt,
    groupIds: [...input.groupIds].sort(),
    recipientSignatures: [...input.recipientSignatures].sort(),
  });
  return sha256Hex(canonical);
}
