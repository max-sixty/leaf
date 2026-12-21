/**
 * The font Temml's sheet draws script capitals and primes from, made of KaTeX's glyphs.
 *
 * Temml's own file, `Temml.woff2`, says in its name table that it may not be used
 * commercially, text its editor added against its author's intent
 * (https://github.com/ronkok/Temml/issues/165). KaTeX's fonts, from which its capitals
 * come, are under the SIL Open Font License. So this takes KaTeX's capitals to the
 * characters MathML names them by, and KaTeX's prime to the single and repeated ones,
 * spaced as Temml's are, so a formula keeps its width. The license reserves KaTeX's font
 * names, so the result has a name of its own, and its text travels with the bundle.
 *
 * TODO: use Temml's own font again once a release replaces it.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fonteditor from "fonteditor-core";

const NAME = "Leaf Math Script";

// Unicode placed these script capitals before the block that holds the rest.
const EARLIER = { B: 0x212c, E: 0x2130, F: 0x2131, H: 0x210b, I: 0x2110, L: 0x2112, M: 0x2133, R: 0x211b }; // prettier-ignore
const scriptCapital = (code) =>
  EARLIER[String.fromCodePoint(code)] ?? 0x1d49c + code - 0x41;

const PRIME = 0x2032;
// How many primes each character draws, and their places in thousandths of an em.
const PRIMES = new Map([
  [PRIME, 1],
  [0x2033, 2],
  [0x2034, 3],
  [0x2057, 4],
]);
const PRIME_START = 37;
const PRIME_STEP = 240;
const PRIME_WIDTH = 407;

const katex = (face) => {
  const file = import.meta.resolve(`katex/dist/fonts/KaTeX_${face}-Regular.ttf`);
  return fonteditor.Font.create(readFileSync(fileURLToPath(file)), {
    type: "ttf",
    hinting: false,
  });
};
const drawing = (font, code) =>
  font.glyf.find((glyph) => glyph.unicode?.includes(code));

/** The font as a TrueType file, and the notice its license asks to travel with it. */
export function mathFont() {
  const built = katex("Script");
  const font = built.get();
  const prime = drawing(katex("Main").get(), PRIME);
  const capitals = Array.from({ length: 26 }, (_, i) => 0x41 + i);
  font.glyf = [
    font.glyf[0],
    ...capitals.map((code) => ({
      ...drawing(font, code),
      unicode: [scriptCapital(code)],
    })),
    ...[...PRIMES].map(([code, count]) => {
      const starts = Array.from(
        { length: count },
        (_, i) => PRIME_START + i * PRIME_STEP,
      );
      return {
        name: `prime${count}`,
        unicode: [code],
        advanceWidth: PRIME_WIDTH + (count - 1) * PRIME_STEP,
        leftSideBearing: prime.xMin + PRIME_START,
        xMin: prime.xMin + starts[0],
        xMax: prime.xMax + starts.at(-1),
        yMin: prime.yMin,
        yMax: prime.yMax,
        contours: starts.flatMap((start) =>
          prime.contours.map((contour) =>
            contour.map((point) => ({ ...point, x: point.x + start })),
          ),
        ),
      };
    }),
  ];
  const { copyright, licence, urlOfLicence } = font.name;
  font.name = {
    copyright,
    licence,
    urlOfLicence,
    fontFamily: NAME,
    fontSubFamily: "Regular",
    uniqueSubFamily: NAME,
    fullName: NAME,
    version: "Version 1.0",
    postScriptName: NAME.replaceAll(" ", ""),
  };
  built.set(font);
  const license = readFileSync(
    new URL("entries/temml/OFL.txt", import.meta.url),
    "utf8",
  );
  return {
    ttf: Buffer.from(built.write({ type: "ttf", hinting: false })),
    notice: `===== ${NAME}, from KaTeX_Script and KaTeX_Main (OFL-1.1) =====\n${copyright}\nwith Reserved Font Names KaTeX_Script and KaTeX_Main.\n\n${license.trim()}`,
  };
}
