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
  /** The key of a line it names by the line's words, which only its file's text places. */
  name?: string;
  /** What that key names the line by: its words, or its number where they don't. */
  by?: string | number;
  side?: string;
  source?: true;
  oldLine?: number;
  newLine?: number;
};

export const diffFileKey = (path: string) => JSON.stringify([path, "file"]);

// How much of a long line its name holds, as of a minified file's one line.
const NAMED_LENGTH = 200;
// How many lines on either side a name holds: the fewest here that tell its line apart.
// Always holding a neighbor would keep a comment off the same words in an unrelated place
// once its line goes, but many more comments would lose a line that still stands.
const BESIDE = [0, 1, 3];

/** The key of each line of one side of a file, by its number, from the numbers and
 *  words of the lines the patch gives of it: [path, side, words], followed by the lines
 *  around it, in order, where another line of that side reads the same; and where those
 *  read the same too, its number, with a digest of the side's text, since a line that
 *  nothing tells apart is itself only in that text. */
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
  const names = new Map<number, string>();
  // Lines that read the same with more around them read the same with less, so only those
  // are asked again, and most lines of a long file make one name.
  let alike = [...words.keys()];
  for (const reach of BESIDE) {
    const named = new Map<string, number[]>();
    for (const line of alike) {
      const held: (string | null)[] = [path, side, words.get(line)!];
      for (let at = -reach; at <= reach; at++)
        if (at) held.push(words.get(line + at) ?? null);
      const name = JSON.stringify(held);
      const same = named.get(name);
      if (same) same.push(line);
      else named.set(name, [line]);
    }
    alike = [];
    for (const [name, same] of named)
      if (same.length === 1) names.set(same[0]!, name);
      else alike.push(...same);
  }
  if (alike.length) {
    const digest = valueDigest(lines);
    for (const line of alike)
      names.set(line, JSON.stringify([path, side, line, digest]));
  }
  return names;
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
  return (side === "old" || side === "new") &&
    (typeof first === "string" || typeof first === "number")
    ? { path, side, name: key, by: first }
    : null;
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
