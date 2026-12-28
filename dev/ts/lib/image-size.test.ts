import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readImageSize } from "./image-size.ts";

let scratch = "";
beforeAll(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-image-size-"));
});
afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

const sizeOf = (bytes: Uint8Array) => {
  const file = path.join(scratch, "image");
  fs.writeFileSync(file, bytes);
  return readImageSize(file);
};

const u16 = (value: number): [number, number] => [value >> 8, value & 0xff];

/** A JPEG segment: its marker, its length and its body. */
const segment = (marker: number, body: ReadonlyArray<number>) => [
  0xff,
  marker,
  ...u16(body.length + 2),
  ...body,
];

const frame = (marker: number, width: number, height: number) =>
  segment(marker, [8, ...u16(height), ...u16(width), 1, 1, 0x11, 0]);

const jpeg = (...segments: ReadonlyArray<ReadonlyArray<number>>) =>
  Uint8Array.from([0xff, 0xd8, ...segments.flat()]);

const png = (width: number, height: number) => {
  const bytes = Buffer.alloc(33);
  bytes.write("\x89PNG\r\n\x1a\n\0\0\0\rIHDR", "latin1");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
};

/** 37 × 21 images an encoder wrote. */
const ENCODED = {
  "WebP VP8":
    "UklGRkgAAABXRUJQVlA4IDwAAAAwAwCdASolABUAPm02l0ikIyIhJWgAgA2JZwB2AABfF1UwAP7wG9//oUbKJin//9pZ/9Sz/6ln+KgAAAA=",
  "WebP VP8L": "UklGRh4AAABXRUJQVlA4TBEAAAAvJAAFAAdQjyIXpf+BiOh/AAA=",
  "WebP VP8X":
    "UklGRmwAAABXRUJQVlA4WAoAAAAQAAAAJAAAFAAAQUxQSAoAAAABB1CtiAhERP8DVlA4IDwAAAAwAwCdASolABUAPm02l0ikIyIhJWgAgA2JZwB2AABfF1UwAP7wG9//oUbKJin//9pZ/9Sz/6ln+KgAAAA=",
  GIF89a:
    "R0lGODlhJQAVAIEAAMgeKAAAAAAAAAAAACwAAAAAJQAVAEAILwABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqRJkgEBADs=",
} as const;

describe("readImageSize", () => {
  it.each(Object.entries(ENCODED))("reads an encoded %s image", (_format, data) => {
    expect(sizeOf(Buffer.from(data, "base64"))).toEqual({ width: 37, height: 21 });
  });

  it("reads PNG and GIF87a sizes past one byte", () => {
    expect(sizeOf(png(70_000, 517))).toEqual({ width: 70_000, height: 517 });
    const gif = Buffer.from("GIF87a\x2c\x01\x05\x02", "latin1");
    expect(sizeOf(gif)).toEqual({ width: 300, height: 517 });
  });

  it("reads each WebP layout's own packing past one byte", () => {
    const webp = (kind: string, data: ReadonlyArray<number>) =>
      sizeOf(Buffer.from([...Buffer.from(`RIFF\0\0\0\0WEBP${kind}\0\0\0\0`), ...data]));
    // The top two bits of a lossy size are a scaling hint, not part of it.
    expect(webp("VP8 ", [0, 0, 0, 0x9d, 1, 0x2a, 0x2c, 0x41, 5, 0x82])).toEqual({
      width: 300,
      height: 517,
    });
    const packed = Buffer.alloc(4);
    packed.writeUInt32LE((299 | (516 << 14)) >>> 0);
    expect(webp("VP8L", [0x2f, ...packed])).toEqual({ width: 300, height: 517 });
    expect(webp("VP8X", [0, 0, 0, 0, 0x6f, 0x11, 1, 4, 2, 0])).toEqual({
      width: 70_000,
      height: 517,
    });
  });

  it.each([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
  ])("reads the JPEG frame that marker %i starts", (marker) => {
    expect(sizeOf(jpeg(frame(marker, 300, 517)))).toEqual({ width: 300, height: 517 });
  });

  it("passes a JPEG's metadata, tables and fill bytes on the way to its frame", () => {
    // The EXIF thumbnail is a JPEG with a frame of its own.
    const thumbnail = [...jpeg(frame(0xc0, 16, 12))];
    const exif = segment(0xe1, [...Buffer.from("Exif\0\0"), ...thumbnail]);
    const tables = [0xc4, 0xc8, 0xcc].map((marker) => frame(marker, 1, 1));
    expect(sizeOf(jpeg(exif, ...tables, [0xff, 0xff], frame(0xc2, 300, 517)))).toEqual({
      width: 300,
      height: 517,
    });
  });

  it("names the file it can't read a size from", () => {
    const image = path.join(scratch, "image");
    const encoded = Object.values(ENCODED).map((data) => Buffer.from(data, "base64"));
    const cut = [
      png(1, 1).subarray(0, 18),
      jpeg(frame(0xc0, 1, 1)).subarray(0, 8),
      jpeg(segment(0xe1, [1, 2, 3])).subarray(0, 3),
      encoded[0]!.subarray(0, 27),
      encoded[1]!.subarray(0, 23),
      encoded[2]!.subarray(0, 26),
      encoded[3]!.subarray(0, 8),
    ];
    for (const bytes of cut) {
      expect(() => sizeOf(bytes)).toThrow(`${image} ends before its image header`);
    }
    const other = ["", "<svg/>", "RIFF\0\0\0\0WAVEfmt ", "\x89PNG but not"];
    for (const bytes of [
      ...other.map((text) => Buffer.from(text, "latin1")),
      jpeg(segment(0xe0, [1]), [0, 0]),
    ]) {
      expect(() => sizeOf(bytes)).toThrow(`${image} holds no PNG, JPEG, WebP or GIF`);
    }
  });
});
