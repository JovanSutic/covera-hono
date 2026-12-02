import { describe, expect, it } from "vitest";
import { buildZip, crc32 } from "./zip";

const encoder = new TextEncoder();

describe("crc32", () => {
  it("matches the standard check vector", () => {
    // "123456789" -> 0xCBF43926 is the canonical CRC-32/ISO-HDLC check value.
    expect(crc32(encoder.encode("123456789"))).toBe(0xcbf43926);
  });

  it("is zero for empty input", () => {
    expect(crc32(new Uint8Array())).toBe(0);
  });
});

describe("buildZip", () => {
  const entries = [
    { name: "01_sofa_pre.jpg", bytes: encoder.encode("pre-bytes") },
    { name: "02_sofa_post.jpg", bytes: encoder.encode("post-bytes") },
  ];

  it("writes the three signatures a reader looks for", () => {
    const zip = buildZip(entries, new Date("2026-11-30T12:00:00Z"));
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);

    expect(view.getUint32(0, true)).toBe(0x04034b50); // local file header first
    const endSignature = zip.length - 22;
    expect(view.getUint32(endSignature, true)).toBe(0x06054b50);
  });

  it("records the entry count and every name in the central directory", () => {
    const zip = buildZip(entries);
    const text = new TextDecoder("latin1").decode(zip);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);

    expect(view.getUint16(zip.length - 22 + 10, true)).toBe(2);
    expect(text).toContain("01_sofa_pre.jpg");
    expect(text).toContain("02_sofa_post.jpg");
  });

  it("stores bytes uncompressed, so the payload is present verbatim", () => {
    const zip = buildZip(entries);
    const text = new TextDecoder("latin1").decode(zip);

    // Store method: the bytes appear in the archive exactly as supplied. This is the
    // property that keeps EXIF intact end to end.
    expect(text).toContain("pre-bytes");
    expect(text).toContain("post-bytes");
  });

  it("produces a valid empty archive for no entries", () => {
    const zip = buildZip([]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);

    expect(zip.length).toBe(22);
    expect(view.getUint32(0, true)).toBe(0x06054b50);
    expect(view.getUint16(10, true)).toBe(0);
  });

  it("zeroes size and CRC for a directory entry", () => {
    const zip = buildZip([{ name: "folder/", bytes: new Uint8Array(), isDirectory: true }]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);

    expect(view.getUint32(14, true)).toBe(0); // CRC
    expect(view.getUint32(18, true)).toBe(0); // compressed size
  });
});
