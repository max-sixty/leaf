import { valueDigest } from "/runtime/lib/digest.js";

/* Diff owns durable datum keys and transient source locations.
 * A file's key is [destinationPath, "file"]. A line's names it by its words, so a comment
 * stays on the line as edits above it change its number, and tells the agent which line
 * it is about (`lineNames`). An unchanged line is named in the new text.
 * Source links use [sourcePath, "source", "old"|"new", line]. A rename or copy's old source
 * path names its preimage. A rename owns that original identity; a copy shares it,
 * so copies and an edited original leave an old-source request ambiguous.
 * Source requests never enter the projection: commenting on their destination records
 * its durable datum key. An address matches only its named side's number.
 * Ambiguous addresses detach rather than choose a file by order. Decoding validates
 * the external key once; file and line lookup consume that reading. */
export type DiffCoordinate = {
  path: string;
  file?: true;
  /** The key of the line it names by its words, which only its file's text places. */
  name?: string;
  side?: string;
  source?: true;
  oldLine?: number;
  newLine?: number;
};

export const diffFileKey = (path: string) => JSON.stringify([path, "file"]);

// How much of a long line its name holds, as of a minified file's one line.
const NAMED_LENGTH = 200;

/** The key of each line of one side of a file, by its number, from the numbers and
 *  words of the lines the patch gives of it: [path, side, words] where no other line of
 *  that side reads the same; [path, side, words, before, after], with the lines on
 *  either side, where those tell it apart; and else its number, with a digest of the
 *  side's text, since a line that nothing tells apart is itself only in that text. */
export function lineNames(
  path: string,
  side: "old" | "new",
  lines: readonly (readonly [line: number, words: string])[],
): ReadonlyMap<number, string> {
  const words = new Map(
    lines.map(([line, text]) => [
      line,
      text.length > NAMED_LENGTH
        ? `${text.slice(0, NAMED_LENGTH)}… ${valueDigest(text)}`
        : text,
    ]),
  );
  const names = [...words].map(([line, own]) => {
    const beside = [words.get(line - 1) ?? null, words.get(line + 1) ?? null];
    return {
      line,
      names: [
        [path, side, own],
        [path, side, own, ...beside],
      ].map((name) => JSON.stringify(name)),
    };
  });
  const seen = new Map<string, number>();
  for (const name of names.flatMap(({ names }) => names))
    seen.set(name, (seen.get(name) ?? 0) + 1);
  let digest: string | null = null;
  return new Map(
    names.map(({ line, names }) => [
      line,
      names.find((name) => seen.get(name) === 1) ??
        JSON.stringify([path, side, line, (digest ??= valueDigest(lines))]),
    ]),
  );
}

export const diffLocationKey = (path: string, side: string, line: number) =>
  JSON.stringify([path, "source", side, line]);

export function readDiffCoordinate(key: string): DiffCoordinate | null {
  let parts: unknown;
  try {
    parts = JSON.parse(key);
  } catch {
    return null;
  }
  if (!Array.isArray(parts) || typeof parts[0] !== "string") return null;
  const [path, side, first, second] = parts;
  if (side === "file") return parts.length === 2 ? { path, file: true } : null;
  if (side === "source") {
    if (
      parts.length !== 4 ||
      !["old", "new"].includes(first) ||
      !Number.isInteger(second) ||
      second < 1
    )
      return null;
    return {
      path,
      source: true,
      side: first,
      ...(first === "old" ? { oldLine: second } : { newLine: second }),
    };
  }
  return (side === "old" || side === "new") && first !== undefined
    ? { path, side, name: key }
    : null;
}

/** The words the key of a line names it by, or null where it holds its number. */
export function namedWords(key: string): string | null {
  const [, , words] = JSON.parse(key);
  return typeof words === "string" ? words : null;
}

export function findDiffFile<
  Entry extends {
    record: {
      path: string;
      previousPath?: string | null | undefined;
      operation?: string | undefined;
    };
  },
>(entries: readonly Entry[] | null | undefined, coordinate: DiffCoordinate | null) {
  if (!coordinate || !entries) return null;
  if (coordinate.source && coordinate.side === "old") {
    const renamed = entries.filter(
      ({ record }) =>
        record.operation === "rename" && record.previousPath === coordinate.path,
    );
    const [first, extra] = renamed;
    if (first) return extra ? null : first;
  }
  const matching = entries.filter(
    ({ record }) =>
      (coordinate.source && coordinate.side === "old"
        ? (record.previousPath ?? record.path)
        : record.path) === coordinate.path,
  );
  const [first, extra] = matching;
  return first && !extra ? first : null;
}

// File lookup has already chosen the source's owner; its lines carry destination paths.
export function findDiffLine<
  Line extends {
    side: string;
    oldLine?: number | null | undefined;
    newLine?: number | null | undefined;
  },
>(lines: readonly Line[], coordinate: DiffCoordinate | null) {
  if (!coordinate) return null;
  const matching = lines.filter((line) =>
    coordinate.side === "old"
      ? line.side !== "new" && line.oldLine === coordinate.oldLine
      : line.side !== "old" && line.newLine === coordinate.newLine,
  );
  const [first, extra] = matching;
  return first && !extra ? first : null;
}
