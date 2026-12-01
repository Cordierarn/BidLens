import { inflateRawSync } from "node:zlib";

/**
 * Lecture minimale et défensive d'une archive ZIP : répertoire central et décompression
 * bornée d'une entrée. Volontairement sans dépendance, pour contrôler la structure réelle
 * d'un DOCX et sa taille décompressée AVANT de le confier à une bibliothèque d'extraction.
 */

export type ZipEntry = {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  /** 0 = stocké, 8 = deflate. */
  method: number;
  encrypted: boolean;
  localHeaderOffset: number;
};

export type ZipFailure = "not_zip" | "corrupted" | "too_many_entries" | "unsupported" | "too_large";

export class ZipError extends Error {
  readonly reason: ZipFailure;

  constructor(reason: ZipFailure) {
    super(reason);
    this.name = "ZipError";
    this.reason = reason;
  }
}

const LOCAL_FILE_HEADER = 0x04034b50;
const CENTRAL_DIRECTORY_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const EOCD_MIN_SIZE = 22;
const EOCD_MAX_COMMENT = 0xffff;

export function hasZipSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function findEndOfCentralDirectory(data: DataView): number {
  const lowest = Math.max(0, data.byteLength - EOCD_MIN_SIZE - EOCD_MAX_COMMENT);
  for (let offset = data.byteLength - EOCD_MIN_SIZE; offset >= lowest; offset--) {
    if (data.getUint32(offset, true) === END_OF_CENTRAL_DIRECTORY) return offset;
  }
  return -1;
}

/** Liste les entrées déclarées par le répertoire central, sans rien décompresser. */
export function readZipEntries(bytes: Uint8Array, maxEntries: number): ZipEntry[] {
  if (!hasZipSignature(bytes)) throw new ZipError("not_zip");
  const data = view(bytes);

  const eocd = findEndOfCentralDirectory(data);
  if (eocd < 0) throw new ZipError("corrupted");

  const entryCount = data.getUint16(eocd + 10, true);
  const directorySize = data.getUint32(eocd + 12, true);
  const directoryOffset = data.getUint32(eocd + 16, true);

  // ZIP64 (archives de plus de 4 Go ou 65 535 entrées) : sans objet pour un DOCX légitime.
  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new ZipError("unsupported");
  }
  if (entryCount > maxEntries) throw new ZipError("too_many_entries");
  if (directoryOffset + directorySize > eocd) throw new ZipError("corrupted");

  const decoder = new TextDecoder("utf-8");
  const entries: ZipEntry[] = [];
  let offset = directoryOffset;

  for (let index = 0; index < entryCount; index++) {
    if (offset + 46 > eocd || data.getUint32(offset, true) !== CENTRAL_DIRECTORY_HEADER) {
      throw new ZipError("corrupted");
    }
    const flags = data.getUint16(offset + 8, true);
    const method = data.getUint16(offset + 10, true);
    const compressedSize = data.getUint32(offset + 20, true);
    const uncompressedSize = data.getUint32(offset + 24, true);
    const nameLength = data.getUint16(offset + 28, true);
    const extraLength = data.getUint16(offset + 30, true);
    const commentLength = data.getUint16(offset + 32, true);
    const localHeaderOffset = data.getUint32(offset + 42, true);

    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      throw new ZipError("unsupported");
    }
    const nameStart = offset + 46;
    if (nameStart + nameLength > eocd) throw new ZipError("corrupted");

    entries.push({
      name: decoder.decode(bytes.subarray(nameStart, nameStart + nameLength)),
      compressedSize,
      uncompressedSize,
      method,
      encrypted: (flags & 0x1) === 0x1,
      localHeaderOffset,
    });
    offset = nameStart + nameLength + extraLength + commentLength;
  }
  return entries;
}

/**
 * Décompresse une entrée en plafonnant réellement la taille produite : la taille annoncée
 * par l'archive n'est jamais crue sur parole (protection contre les bombes de décompression).
 */
export function inflateZipEntry(bytes: Uint8Array, entry: ZipEntry, maxBytes: number): Uint8Array {
  if (entry.encrypted) throw new ZipError("unsupported");
  const data = view(bytes);
  const header = entry.localHeaderOffset;
  if (header + 30 > bytes.length || data.getUint32(header, true) !== LOCAL_FILE_HEADER) {
    throw new ZipError("corrupted");
  }
  const start = header + 30 + data.getUint16(header + 26, true) + data.getUint16(header + 28, true);
  const end = start + entry.compressedSize;
  if (end > bytes.length) throw new ZipError("corrupted");
  const compressed = bytes.subarray(start, end);

  if (entry.method === 0) {
    if (compressed.length > maxBytes) throw new ZipError("too_large");
    return compressed;
  }
  if (entry.method !== 8) throw new ZipError("unsupported");

  try {
    return inflateRawSync(compressed, { maxOutputLength: maxBytes });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "ERR_BUFFER_TOO_LARGE") throw new ZipError("too_large");
    throw new ZipError("corrupted");
  }
}
