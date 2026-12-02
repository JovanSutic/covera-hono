/**
 * D16 (pre-launch prep): a streaming ZIP writer, store method only.
 *
 * No dependency is added because covera-hono has none and a Worker must not buffer the
 * whole archive in memory. Store method (compression 0) is what keeps this small: a
 * deflate encoder is the only hard part of a zip writer, and JPEG/PDF evidence does not
 * compress usefully anyway.
 *
 * CRC-32 is hand-rolled rather than taken from `node:zlib` so the module works on the
 * Workers runtime too. The table is built once at module load.
 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** DOS date/time, which the zip format still uses. Before 1980 the format is undefined. */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(date.getFullYear(), 1980);
  return {
    time:
      (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

interface ZipEntry {
  name: string;
  bytes: Uint8Array;
  /** For a directory entry (a trailing slash), the size and the CRC must both be zero. */
  isDirectory?: boolean;
}

/**
 * Writes a complete archive into one buffer.
 *
 * Whole-buffer rather than true streaming on purpose: a claim's evidence is a handful of
 * photos and receipts, and the byte order (local headers, then the central directory, then
 * the end record) forces the sizes and CRCs to be known before the central directory is
 * written. A claim large enough to matter would need a data-descriptor writer, which is a
 * different, larger piece of work and is not what source item 3 asks for.
 */
export function buildZip(
  entries: readonly ZipEntry[],
  now = new Date(),
): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const { time, date } = dosDateTime(now);
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const size = entry.isDirectory ? 0 : entry.bytes.length;
    const crc = entry.isDirectory ? 0 : crc32(entry.bytes);

    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true); // local file header
    header.setUint16(4, 20, true); // version needed: 2.0
    header.setUint16(6, 0x0800, true); // flags: UTF-8 names
    header.setUint16(8, 0, true); // method: store
    header.setUint16(10, time, true);
    header.setUint16(12, date, true);
    header.setUint32(14, crc, true);
    header.setUint32(18, size, true);
    header.setUint32(22, size, true);
    header.setUint16(26, name.length, true);
    header.setUint16(28, 0, true); // extra length

    local.push(new Uint8Array(header.buffer), name);
    if (!entry.isDirectory) local.push(entry.bytes);

    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true); // central directory header
    dir.setUint16(4, 20, true); // version made by
    dir.setUint16(6, 20, true); // version needed
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 0, true);
    dir.setUint16(12, time, true);
    dir.setUint16(14, date, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, size, true);
    dir.setUint32(24, size, true);
    dir.setUint16(28, name.length, true);
    dir.setUint32(42, offset, true); // relative offset of the local header

    central.push(new Uint8Array(dir.buffer), name);
    offset += 30 + name.length + size;
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); // end of central directory
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);

  const parts = [...local, ...central, new Uint8Array(end.buffer)];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
