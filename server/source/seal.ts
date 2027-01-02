/**
 * A comment that ends a file Leaf writes where the user may edit it or put their own, such
 * as an export. It holds the digest of the text before it, and so tells a file as Leaf
 * wrote it, which Leaf may replace, from any other.
 */
import { Result } from "effect";
import { sha256Digest } from "./html";
import { decodeUtf8Strict } from "./urls";

const textEncoder = new TextEncoder();

/** The comment named `name` that seals `text`. An editor's ordinary save keeps the digest,
 *  since it may change the line endings or drop the byte order mark. */
export const sealOf = (name: string, text: string): string => {
  const plain = text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  return `<!--${name} ${sha256Digest(textEncoder.encode(plain))}-->`;
};

/** The text that the seal named `name` closes in `file`, and whether it's as Leaf wrote it;
 *  undefined where the file has no such seal. */
export const readSealed = (
  name: string,
  file: Uint8Array,
): { readonly text: string; readonly asWritten: boolean } | undefined => {
  const whole = Result.getOrElse(decodeUtf8Strict(file), () => "");
  const at = whole.lastIndexOf(`<!--${name} `);
  if (at < 0) return undefined;
  const text = whole.slice(0, at);
  return { text, asWritten: whole.slice(at).trimEnd() === sealOf(name, text) };
};
