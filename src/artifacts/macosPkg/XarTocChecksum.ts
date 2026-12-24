import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";

import {
  MACOS_PKG_FORMAT,
  XAR_CHECKSUM_ALGORITHMS,
} from "../../domain/macosPkgFormat.js";
import { readArtifactFileBytes } from "../ArtifactFileRange.js";
import type { XarTocChecksumLocation } from "./XarToc.js";

const XAR_CHECKSUM_NONE = 0;

const COMPUTABLE_DIGESTS: ReadonlySet<string> = new Set([
  "sha1",
  "md5",
  "sha224",
  "sha256",
  "sha384",
  "sha512",
]);

type TocDigest =
  | { readonly algorithm: string }
  | { readonly unverified: string | undefined };

const tocDigest = (
  headerAlgorithmId: number,
  location: XarTocChecksumLocation | null,
  heapOffset: number,
): TocDigest => {
  const style = location?.style ?? null;
  if (headerAlgorithmId === XAR_CHECKSUM_NONE)
    return {
      unverified:
        location === null
          ? undefined
          : `XAR header names no TOC checksum algorithm, but the TOC declares a checksum at file offset ${String(heapOffset + location.offset)}, so the compressed TOC was not verified.`,
    };
  const fromHeader = XAR_CHECKSUM_ALGORITHMS[headerAlgorithmId];
  if (fromHeader !== undefined) {
    if (style !== null && style !== fromHeader)
      return {
        unverified: `XAR header names a ${fromHeader} TOC checksum, but the TOC checksum style is ${style}, so the compressed TOC was not verified.`,
      };
    return { algorithm: fromHeader };
  }
  if (style !== null && COMPUTABLE_DIGESTS.has(style))
    return { algorithm: style };
  return {
    unverified: `XAR header names TOC checksum algorithm ${String(headerAlgorithmId)} and the TOC checksum style is ${style ?? "absent"}, which REA does not compute, so the compressed TOC was not verified.`,
  };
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
  const digest = tocDigest(headerAlgorithmId, location, heapOffset);
  if ("unverified" in digest) return digest.unverified;
  const { algorithm } = digest;
  if (location === null)
    return `XAR header names a ${algorithm} TOC checksum, but the TOC declares no readable checksum location, so the compressed TOC was not verified.`;
  const computed = createHash(algorithm).update(compressedToc).digest();
  const storedAt = heapOffset + location.offset;
  if (location.size !== computed.length)
    return `XAR TOC checksum at file offset ${String(storedAt)} declares ${String(location.size)} byte(s), but a ${algorithm} digest is ${String(computed.length)} bytes, so the compressed TOC was not verified.`;
  const heapLength = fileSize - heapOffset;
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
