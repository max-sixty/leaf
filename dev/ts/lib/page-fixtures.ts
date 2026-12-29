/**
 * Canonical authored fixture reading, companion data/media/files resolution,
 * seed admission, product document and corpus composition, and page preparation
 * shared by `leaf-dev preview`, `leaf-dev site`, and `leaf-dev generate`.
 */
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, type FileSystem, Layer, type Path } from "effect";
import type { CliError } from "effect/cli";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { RevisionCache } from "../../../server/source/revisions.ts";
import { tryUser } from "./cli.ts";
import { corpusCompositionInputs, corpusSourceRoot, generateCorpus } from "./corpus.ts";
import { productDocInputs } from "./docs.ts";
import {
  authoredSources,
  CORPUS,
  isProductDocument,
  PRODUCT_DOCS,
  SOURCE_DIRS,
} from "./fixtures.ts";
import { fileStem } from "./paths.ts";
import { REPO_ROOT } from "./repo.ts";

export * from "./fixtures.ts";

const CorpusLayer = Layer.mergeAll(FileLock.layer, RevisionCache.layer).pipe(
  Layer.provideMerge(BunServices.layer),
);

/** Materialize a generated corpus fixture before reading its markup and companions. */
export const refreshComposition = (
  source: string,
): Effect.Effect<void, CliError.UserError> => {
  const root = corpusSourceRoot(source);
  if (root === null) return Effect.void;
  return generateCorpus(root).pipe(Effect.asVoid, Effect.provide(CorpusLayer));
};

/** Composition inputs besides `source` and the asset pin, plus discovery trees. */
export const compositionInputs = (
  source: string,
): Effect.Effect<
  readonly [ReadonlyArray<string>, ReadonlyArray<string>],
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const resolved = path.resolve(source);
    const corpusRoot = corpusSourceRoot(resolved);
    if (corpusRoot !== null) {
      return yield* corpusCompositionInputs(corpusRoot);
    }
    if (isProductDocument(resolved)) {
      return yield* tryUser(() => [productDocInputs(resolved), []] as const);
    }
    return [[], []] as const;
  });

/** Synchronously resolve an example, developer gallery, regression fixture, product doc, or `corpus`. */
export const resolveNamedSource = (name: string, root: string = REPO_ROOT): string => {
  const stem = name.endsWith(".html") ? name.slice(0, -5) : name;
  const corpusPath = path.join(root, CORPUS);
  const all = [corpusPath, ...authoredSources(root, [...SOURCE_DIRS, PRODUCT_DOCS])];
  const found = all.filter((p) => fileStem(p) === stem);
  if (found.length > 1) {
    throw new Error(`${stem} names more than one source: ${found.join(", ")}`);
  }
  if (found.length === 0) {
    const names = [...new Set(all.map(fileStem))].sort();
    throw new Error(`no source named ${stem}; available: ${names.join(", ")}`);
  }
  return found[0]!;
};

/** Resolve an example, developer gallery, regression fixture, product doc, or `corpus`. */
export const namedSource = (
  name: string,
  root: string = REPO_ROOT,
): Effect.Effect<string, CliError.UserError> =>
  Effect.gen(function* () {
    const chosen = yield* tryUser(() => resolveNamedSource(name, root));
    if (chosen === path.join(root, CORPUS)) {
      yield* refreshComposition(chosen);
    }
    return chosen;
  });
