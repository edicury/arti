import {
  ARTIFACT_ASSET_MIME_TYPES,
  type ArtifactAssetMimeType,
  artifactAssetMimeTypeForPath,
  isArtifactAssetMimeType,
} from "@arti/shared";
import { unsupportedMediaType, validationError } from "../errors.js";
import { normalizePathOrThrow } from "./artifact-service.js";
import { sniffAllowedBinaryMimeType } from "./board-attachment-validation.js";

const AVIF_BRANDS: ReadonlySet<string> = new Set(["avif", "avis"]);
/** Size, "ftyp", major brand, minor version. */
const FTYP_HEADER_BYTES = 16;

function readFourCc(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

/** True when the file starts with a complete ISO BMFF `ftyp` box naming an AVIF brand. */
function isAvif(bytes: Uint8Array): boolean {
  if (bytes.byteLength < FTYP_HEADER_BYTES || readFourCc(bytes, 4) !== "ftyp") {
    return false;
  }
  const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  // The special sizes 0 (to end of file) and 1 (64-bit size) are never needed for `ftyp`.
  if (boxSize < FTYP_HEADER_BYTES || boxSize > bytes.byteLength || boxSize % 4 !== 0) {
    return false;
  }
  if (AVIF_BRANDS.has(readFourCc(bytes, 8))) {
    return true;
  }
  for (let offset = FTYP_HEADER_BYTES; offset < boxSize; offset += 4) {
    if (AVIF_BRANDS.has(readFourCc(bytes, offset))) {
      return true;
    }
  }
  return false;
}

export function sniffArtifactAssetMimeType(bytes: Uint8Array): ArtifactAssetMimeType | null {
  const sniffed = sniffAllowedBinaryMimeType(bytes);
  if (sniffed !== null) {
    return isArtifactAssetMimeType(sniffed) ? sniffed : null;
  }
  return isAvif(bytes) ? "image/avif" : null;
}

/** Checks that the bytes really are the image type the path's extension promises. */
export function validateArtifactAssetBytes(path: string, bytes: Uint8Array): ArtifactAssetMimeType {
  if (bytes.byteLength === 0) {
    throw validationError(`Asset "${path}" is empty`, { path });
  }
  const expected = artifactAssetMimeTypeForPath(path);
  const detected = sniffArtifactAssetMimeType(bytes);
  if (detected === null) {
    throw unsupportedMediaType(`Asset "${path}" is not a supported image`, {
      path,
      allowedMimeTypes: ARTIFACT_ASSET_MIME_TYPES,
    });
  }
  if (detected !== expected) {
    throw unsupportedMediaType(
      `Asset "${path}" contains ${detected}, which does not match its file extension`,
      { path, detectedMimeType: detected, expectedMimeType: expected },
    );
  }
  return detected;
}

/**
 * Normalizes asset paths; rejects non-asset extensions and paths equal ignoring case.
 *
 * Deliberately not `artifactAssetPathSchema.parse`: this reports every bad path as a 400.
 */
export function normalizeAssetPathsOrThrow(rawPaths: readonly string[]): string[] {
  const seen = new Map<string, string>();
  return rawPaths.map((rawPath) => {
    const path = normalizePathOrThrow(rawPath);
    if (artifactAssetMimeTypeForPath(path) === null) {
      throw validationError(
        `Asset path "${path}" must end in .png, .jpg, .jpeg, .gif, .webp, or .avif`,
        { path },
      );
    }
    const existing = seen.get(path.toLowerCase());
    if (existing !== undefined) {
      throw validationError(`Duplicate asset path: "${path}" conflicts with "${existing}"`, {
        path,
      });
    }
    seen.set(path.toLowerCase(), path);
    return path;
  });
}
