/* Compiled from digest.ts by build/typescript.mjs; edit that file. */ /* A short name for a value, the same wherever the same value is read: in another tab,
   after a reload, or in a later version of Leaf. A widget gives each row it draws the
   digest of the part of its data the row shows (`datumMarks`, effect-widget.js), and a
   comment on the row keeps it, so the comment can tell whether that part has changed
   since. It is the first 16 hex digits of the MD5 of the value's JSON, an output Effect
   documents as stable enough to store. Hashing costs in proportion to the value, so
   take a digest as the value arrives rather than in a `view`. */
import { Digest, Hex } from "/vendor/effect-ui.js";

const utf8 = new TextEncoder();

/** The digest of `value`, a JSON value. */
export const valueDigest = (value         )         =>
  Hex.encode(
    Digest.md5.implementation (utf8.encode(JSON.stringify(value) ?? "")),
  ).slice(0, 16);
