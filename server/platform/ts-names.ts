/**
 * Pure filename mapping between shipped TypeScript sources and served `.js`
 * module paths.
 *
 * Kept free of `bun:*` and `effect` imports so both Node-typed bundles
 * (`worker/tsconfig.node.json` via `runtime-entries.ts`) and Bun server/build
 * scripts (`compiled.ts`, `join-runtime.ts`, `shipped-js.ts`) share one rule.
 */

/** Map a transpilable `.ts` path (excluding `.d.ts`) to its logical `.js` path, or `undefined`. */
export const tsToJsName = (name: string): string | undefined =>
  name.endsWith(".ts") && !name.endsWith(".d.ts")
    ? `${name.slice(0, -3)}.js`
    : undefined;

/** Map file names to the served `.js` names a browser requests, each once (ignoring `.d.ts`). */
export const servedNames = (names: ReadonlyArray<string>): Array<string> => [
  ...new Set(
    names.flatMap((name) => (name.endsWith(".ts") ? (tsToJsName(name) ?? []) : [name])),
  ),
];

/** Whether a repo-relative path (`browser/…` or `packages/…`) is a shipped page asset
 *  rather than type-check config (`browser/types/`) or package CLI scripts (`packages/…/scripts/`). */
export const isShippedAssetPath = (repoRel: string): boolean =>
  (repoRel.startsWith("browser/") && !repoRel.startsWith("browser/types/")) ||
  /^packages\/[^/]+\/(?!scripts\/)/.test(repoRel);

/** Whether a repo-relative path (`browser/…` or `packages/…`) is a shipped TypeScript module. */
export const isShippedTsPath = (repoRel: string): boolean =>
  tsToJsName(repoRel) !== undefined &&
  isShippedAssetPath(repoRel) &&
  !repoRel.split("/").includes("vendor");
