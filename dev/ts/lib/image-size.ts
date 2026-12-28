/** The pixel size a PNG, JPEG, WebP or GIF file declares in its header, read by the
 *  file's own signature rather than its name. */
import fs from "node:fs";

interface ImageSize {
  readonly width: number;
  readonly height: number;
}

const ascii = (bytes: Buffer, at: number, text: string): boolean =>
  bytes.toString("latin1", at, at + text.length) === text;

/** The size in a JPEG's frame header, past any metadata segments before it. */
const jpegSize = (bytes: Buffer): ImageSize | null => {
  let at = 2;
  while (bytes[at] === 0xff) {
    const marker = bytes.readUInt8(at + 1);
    if (marker === 0xff) {
      at += 1; // A fill byte before the marker.
      continue;
    }
    // SOF0 to SOF15 all lay their frame out alike. C4, C8 and CC in their range are
    // Huffman tables, a reserved marker and arithmetic conditioning.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    }
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
};

const webpSize = (bytes: Buffer): ImageSize | null => {
  if (ascii(bytes, 12, "VP8X")) {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }
  if (ascii(bytes, 12, "VP8L") && bytes[20] === 0x2f) {
    const packed = bytes.readUInt32LE(21);
    return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 };
  }
  if (ascii(bytes, 12, "VP8 ") && ascii(bytes, 23, "\x9d\x01\x2a")) {
    // The top two bits of each are an upscaling hint.
    return {
      width: bytes.readUInt16LE(26) & 0x3fff,
      height: bytes.readUInt16LE(28) & 0x3fff,
    };
  }
  return null;
};

const headerSize = (bytes: Buffer): ImageSize | null => {
  if (ascii(bytes, 0, "\x89PNG\r\n\x1a\n") && ascii(bytes, 12, "IHDR")) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (ascii(bytes, 0, "GIF87a") || ascii(bytes, 0, "GIF89a")) {
    return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  }
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")) return webpSize(bytes);
  return ascii(bytes, 0, "\xff\xd8") ? jpegSize(bytes) : null;
};

export const readImageSize = (file: string): ImageSize => {
  const bytes = fs.readFileSync(file);
  let size: ImageSize | null;
  try {
    size = headerSize(bytes);
  } catch (error) {
    // Only a read past the end throws.
    throw new Error(`${file} ends before its image header states a size`, {
      cause: error,
    });
  }
  if (size === null) {
    throw new Error(`${file} holds no PNG, JPEG, WebP or GIF header with a size`);
  }
  return size;
};
