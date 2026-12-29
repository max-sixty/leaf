/**
 * Read helpers for TypeScript modules Leaf ships under `browser/` and
 * `packages/`, serving them as the JavaScript a browser loads.
 *
 * When a `.js` file exists on disk (plain-JS `syntax-languages.js` or a
 * compiled sibling), `readShipped` returns it verbatim. Otherwise, for a
 * `.js` path (excluding `.d.js`), it lazily strips the sibling `.ts` source
 * with `Bun.Transpiler` and caches the stripped bytes by source text.
 */
import { Effect, FileSystem, PlatformError } from "effect";
import { tsToJsName } from "./compiled";
import { getOrInsert } from "./util";

const transpiler = new Bun.Transpiler({ loader: "ts" });
const textEncoder = new TextEncoder();

/** Stripped bytes keyed by TypeScript source text, so a process strips each once. */
const strippedCache = new Map<string, Uint8Array>();

/** Strip TypeScript types from `source`, returning browser-loadable JavaScript. */
export const stripTypeScript = (source: string): string =>
  transpiler.transformSync(source);

/** Map file names to the served `.js` names a browser requests, each once (ignoring `.d.ts`). */
export const servedNames = (names: ReadonlyArray<string>): Array<string> => [
  ...new Set(
    names.flatMap((name) => (name.endsWith(".ts") ? (tsToJsName(name) ?? []) : [name])),
  ),
];

const isNotFound = (err: PlatformError.PlatformError): boolean =>
  err.reason._tag === "NotFound";

/** Read `target`, or lazily strip the sibling `.ts` source where no `.js` stands. */
export const readShipped = (
  target: string,
): Effect.Effect<Uint8Array, PlatformError.PlatformError, FileSystem.FileSystem> =>
  FileSystem.FileSystem.use((fs) => {
    const primary = fs.readFile(target);
    if (!target.endsWith(".js") || target.endsWith(".d.js")) return primary;
    const tsPath = `${target.slice(0, -3)}.ts`;
    return primary.pipe(
      Effect.catchIf(isNotFound, (missing) =>
        fs.readFileString(tsPath).pipe(
          Effect.catchIf(isNotFound, () => Effect.fail(missing)),
          Effect.flatMap((source) =>
            Effect.try({
              try: () =>
                getOrInsert(strippedCache, source, () =>
                  textEncoder.encode(stripTypeScript(source)),
                ),
              catch: (cause) =>
                PlatformError.systemError({
                  _tag: "Unknown",
                  module: "FileSystem",
                  method: "readFile",
                  pathOrDescriptor: tsPath,
                  cause,
                }),
            }),
          ),
        ),
      ),
    );
  });
