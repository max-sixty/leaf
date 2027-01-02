/**
 * What stops a browser loading the modules a page runs, as far as its files show: a
 * script that doesn't parse, or a static import of a module or a name that nothing
 * provides. A browser runs none of a module whose import fails, so one such import costs
 * the page every widget and script that module holds.
 *
 * It follows the page's scripts and declared widgets through their static imports. A
 * script of the page's that nothing loads, such as the source of a bundle, may be written
 * in any dialect. A dynamic import may name what a page can do without.
 */
import { Effect, type FileSystem, Path, type PlatformError, Result } from "effect";
import {
  isExecutableScript,
  scriptKind,
} from "../../browser/runtime/shared/script-kind";
import { type StructuredFinding, toStructuredFinding } from "../platform/refusals";
import { readShipped } from "../platform/shipped-js";
import { pluginRoot } from "../storage/files";
import { jsSyntaxFinding } from "./js-lint";
import { type AstNode, parseProgramResult, type ScriptUse } from "./scripts";
import { captureFinding, type ReadScript } from "./urls";

/** One script the page's markup runs: an inline one, with the line its element stands on,
 *  or the path of a file. */
export interface RunScript {
  readonly script: ReadScript | string;
  readonly use: ScriptUse;
  readonly line?: number;
}

/** What the browser runs a `<script>` with `attrs` as, or null where it runs none. */
export const scriptUse = (attrs: Readonly<Record<string, string>>): ScriptUse | null =>
  !isExecutableScript(attrs)
    ? null
    : scriptKind(attrs) === "module"
      ? "module"
      : "classic";

/** The names a module's file exports itself, and whether an `export *` adds any of
 *  another's but `default`. Null where Bun can't read what acorn could. */
interface Exports {
  readonly names: ReadonlySet<string>;
  readonly more: boolean;
}
const exportsOf = (source: string, program?: AstNode): Exports | null =>
  Result.getOrNull(
    Result.try(() => ({
      names: new Set(new Bun.Transpiler({ loader: "js" }).scan(source).exports),
      more: ((program?.["body"] ?? []) as ReadonlyArray<AstNode>).some(
        (node) => node.type === "ExportAllDeclaration" && node["exported"] === null,
      ),
    })),
  );

/** Why the browser can't parse a JSON module of these bytes, or null where it can. */
const jsonError = (data?: Uint8Array): string | null =>
  data === undefined
    ? null
    : Result.match(
        Result.try({
          try: (): unknown => JSON.parse(new TextDecoder().decode(data)),
          catch: String,
        }),
        { onFailure: (error) => error, onSuccess: () => null },
      );

export const moduleFaults = Effect.fn("moduleLinks.moduleFaults")(function* (page: {
  readonly scripts: ReadonlyArray<RunScript>;
  /** Each widget's module, by its address under `/widgets/` (`widgetAliases`). */
  readonly aliases: Readonly<Record<string, string>>;
  /** Each script the page holds under `page/`, by its path. */
  readonly held: ReadonlyMap<string, ReadScript>;
  /** Each file the page's revision holds, by its path. */
  readonly resources: ReadonlyMap<string, { readonly data: Uint8Array }>;
  readonly publicModules: ReadonlySet<string>;
  readonly layerPaths: ReadonlySet<string>;
}): Effect.fn.Return<
  ReadonlyArray<StructuredFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const browser = pathService.join(yield* pluginRoot(), "browser");
  const faults: Array<StructuredFinding> = [];
  const exported = new Map<string, Exports | null>();

  const exportsAt = Effect.fnUntraced(function* (path: string) {
    const known = exported.get(path);
    if (known !== undefined) return known;
    const held = page.held.get(path);
    let found: Exports | null = null;
    if (path.endsWith(".json")) {
      found = { names: new Set(["default"]), more: false };
    } else if (page.publicModules.has(path)) {
      const bytes = yield* readShipped(pathService.join(browser, path));
      found = exportsOf(new TextDecoder().decode(bytes));
    } else if (held?.parsed.program !== undefined) {
      found = exportsOf(held.source, held.parsed.program);
    }
    exported.set(path, found);
    return found;
  });
  const checkNames = Effect.fnUntraced(function* (
    path: string,
    names: ReadonlyArray<string>,
    at: { readonly file: string; readonly specifier?: string },
  ) {
    if (names.length === 0) return;
    const has = yield* exportsAt(path);
    if (has === null) return;
    for (const name of names)
      if (!has.names.has(name) && (name === "default" || !has.more))
        faults.push(captureFinding("import-name", { ...at, name }));
  });

  const pending = [...page.scripts];
  for (const path of Object.values(page.aliases)) {
    if (!path.startsWith("/page/")) continue;
    pending.push({ script: path, use: "module" });
    yield* checkNames(path, ["default"], { file: path });
  }
  const reached = new Set<string>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { use, line = 1 } = next;
    let { script } = next;
    if (typeof script === "string") {
      const path = page.aliases[script] ?? script;
      const held = page.held.get(path);
      if (held === undefined || reached.has(`${use} ${path}`)) continue;
      reached.add(`${use} ${path}`);
      script = held;
    }
    const { file, source, parsed, imports } = script;
    // A file is read by whichever grammar allows it until something says how it runs.
    const { error } = parsed.use === use ? parsed : parseProgramResult(source, use);
    if (error !== undefined) {
      const { column, message } = error;
      faults.push(
        toStructuredFinding(
          jsSyntaxFinding(file, line + error.line - 1, column, message),
        ),
      );
      continue;
    }
    for (const { specifier, target, names, json } of imports) {
      if (names === null) continue;
      const path = target === null ? null : (page.aliases[target] ?? target);
      if (path === null || (/^\/widgets\//.test(path) && !page.layerPaths.has(path))) {
        faults.push(captureFinding("import-unserved", { file, specifier }));
        continue;
      }
      if (!path.endsWith(".json")) pending.push({ script: path, use: "module" });
      else if (!json) {
        faults.push(captureFinding("module-type", { file, specifier }));
        continue;
      } else {
        const error = jsonError(page.resources.get(path)?.data);
        if (error) faults.push(captureFinding("json-syntax", { file: path, error }));
      }
      yield* checkNames(path, names, { file, specifier });
    }
  }
  return faults;
});
