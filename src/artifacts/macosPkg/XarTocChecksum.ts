import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";

import { MACOS_PKG_FORMAT } from "../../domain/macosPkgFormat.js";
import { readArtifactFileBytes } from "../ArtifactFileRange.js";
import type { XarTocChecksumLocation } from "./XarToc.js";

const XAR_CHECKSUM_NONE = 0;

const HEADER_DIGESTS: Readonly<Record<number, string>> = {
  1: "sha1",
  2: "md5",
};

const TOC_STYLE_DIGESTS: ReadonlySet<string> = new Set([
  "sha1",
  "md5",
  "sha224",
  "sha256",
  "sha384",
  "sha512",
]);

const tocDigestAlgorithm = (
  headerAlgorithmId: number,
  location: XarTocChecksumLocation | null,
): string | undefined => {
  const fromHeader = HEADER_DIGESTS[headerAlgorithmId];
  if (fromHeader !== undefined) return fromHeader;
  const style = location?.style ?? undefined;
  return style !== undefined && TOC_STYLE_DIGESTS.has(style)
    ? style
    : undefined;
};

export const xarTocChecksumLimitation = async ({
  handle,
  fileSize,
  heapOffset,
  headerAlgorithmId,
  compressedToc,
  location,
  signal,
}: {
  readonly handle: Pick<FileHandle, "read">;
  readonly fileSize: number;
  readonly heapOffset: number;
  readonly headerAlgorithmId: number;
  readonly compressedToc: Buffer;
  readonly location: XarTocChecksumLocation | null;
  readonly signal: AbortSignal | undefined;
}): Promise<string | undefined> => {
  if (headerAlgorithmId === XAR_CHECKSUM_NONE) return undefined;
  const algorithm = tocDigestAlgorithm(headerAlgorithmId, location);
  if (algorithm === undefined) return undefined;
  if (location === null)
    return `XAR header names a ${algorithm} TOC checksum, but the TOC declares no readable checksum location, so the compressed TOC was not verified.`;
  const computed = createHash(algorithm).update(compressedToc).digest();
  const storedAt = heapOffset + location.offset;
  if (location.size !== computed.length)
    return `XAR TOC checksum at file offset ${String(storedAt)} declares ${String(location.size)} byte(s), but a ${algorithm} digest is ${String(computed.length)} bytes, so the compressed TOC was not verified.`;
  const heapLength = Math.max(0, fileSize - heapOffset);
  if (location.offset > heapLength - location.size)
    return `XAR TOC checksum at file offset ${String(storedAt)} extends past the ${String(heapLength)}-byte heap, so the compressed TOC was not verified.`;
  const stored = await readArtifactFileBytes(
    MACOS_PKG_FORMAT,
    handle,
    storedAt,
    location.size,
    fileSize,
    signal,
  );
  if (stored.equals(computed)) return undefined;
  return `XAR TOC ${algorithm} checksum at file offset ${String(storedAt)} is ${stored.toString("hex")}, but the compressed TOC hashes to ${computed.toString("hex")}; the names, sizes and heap ranges read from the TOC are not verified.`;
};
