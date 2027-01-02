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
import { type StructuredFinding, toStructuredFinding } from "../platform/refusals";
import { readShipped } from "../platform/shipped-js";
import { pluginRoot } from "../storage/files";
import { jsSyntaxFinding } from "./js-lint";
import { type AstNode, isAstNode, type ParseProgramResult } from "./scripts";
import { captureFinding, resourceReference } from "./urls";

/** A script as `parseProgramResult` read it, and the line of `file` it starts on. */
export interface ReadScript {
  readonly file: string;
  readonly line: number;
  readonly source: string;
  readonly parsed: ParseProgramResult;
}

const nameOf = (node: unknown): string =>
  isAstNode(node) ? String(node["name"] ?? node["value"]) : "";

/** Each static import or re-export of `program`, with the names it takes. */
const staticImports = (program: AstNode) =>
  (program["body"] as ReadonlyArray<AstNode>).flatMap((node) => {
    const source = node["source"];
    if (!isAstNode(source) || !/^(Import|Export)/.test(node.type)) return [];
    const specifiers = (node["specifiers"] ?? []) as ReadonlyArray<AstNode>;
    return {
      specifier: String(source["value"]),
      names: specifiers.flatMap(({ type, imported, local }) =>
        type === "ImportDefaultSpecifier"
          ? ["default"]
          : type === "ImportSpecifier"
            ? [nameOf(imported)]
            : type === "ExportSpecifier"
              ? [nameOf(local)]
              : [],
      ),
    };
  });

/** The names a module exports, or null where its file doesn't settle them: an `export *`
 *  adds names of another's, or Bun can't read what acorn could. */
const exportsOf = (source: string, program?: AstNode): ReadonlySet<string> | null => {
  const open = (program?.["body"] as ReadonlyArray<AstNode> | undefined)?.some(
    (node) => node.type === "ExportAllDeclaration" && node["exported"] === null,
  );
  if (open) return null;
  return Result.getOrNull(
    Result.try(
      () => new Set(new Bun.Transpiler({ loader: "js" }).scan(source).exports),
    ),
  );
};

export const moduleFaults = Effect.fn("moduleLinks.moduleFaults")(function* (page: {
  /** The page's inline scripts. */
  readonly inline: ReadonlyArray<ReadScript>;
  /** The paths of the page's own scripts that its markup names. */
  readonly scripts: ReadonlyArray<string>;
  /** The paths of the page's own widget modules, each of which has to export a default. */
  readonly widgets: ReadonlyArray<string>;
  /** Each script the page holds under `page/`, by its path. */
  readonly held: ReadonlyMap<string, ReadScript>;
  readonly publicModules: ReadonlySet<string>;
  /** Whether the page serves a module under `/widgets/`. */
  readonly servesWidget: (path: string) => boolean;
}): Effect.fn.Return<
  ReadonlyArray<StructuredFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const browser = pathService.join(yield* pluginRoot(), "browser");
  const faults: Array<StructuredFinding> = [];
  const exported = new Map<string, ReadonlySet<string> | null>();

  const exportsAt = Effect.fnUntraced(function* (path: string) {
    const known = exported.get(path);
    if (known !== undefined) return known;
    const held = page.held.get(path);
    let names: ReadonlySet<string> | null = null;
    if (page.publicModules.has(path)) {
      const bytes = yield* readShipped(pathService.join(browser, path));
      names = exportsOf(new TextDecoder().decode(bytes));
    } else if (held?.parsed.program !== undefined) {
      names = exportsOf(held.source, held.parsed.program);
    }
    exported.set(path, names);
    return names;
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
      if (!has.has(name)) faults.push(captureFinding("import-name", { ...at, name }));
  });

  const pending = [...page.inline];
  const reached = new Set<string>();
  const reach = (path: string) => {
    const script = page.held.get(path);
    if (script === undefined || reached.has(path)) return;
    reached.add(path);
    pending.push(script);
  };
  page.scripts.forEach(reach);
  for (const path of page.widgets) {
    reach(path);
    yield* checkNames(path, ["default"], { file: path });
  }
  for (let script = pending.pop(); script !== undefined; script = pending.pop()) {
    const { file, line, parsed } = script;
    if (parsed.error !== undefined) {
      const { error } = parsed;
      faults.push(
        toStructuredFinding(
          jsSyntaxFinding(file, line + error.line - 1, error.column, error.message),
        ),
      );
      continue;
    }
    for (const { specifier, names } of staticImports(parsed.program)) {
      if (!/^(?:\.{0,2}\/|https?:|data:)/i.test(specifier)) {
        faults.push(captureFinding("import-unserved", { file, specifier }));
        continue;
      }
      const target = Result.getOrNull(
        resourceReference(specifier, file, { module: true }),
      );
      // An address the capture refuses, or another server's to answer.
      if (target === null) continue;
      if (target.startsWith("/widgets/") && !page.servesWidget(target)) {
        faults.push(captureFinding("import-unserved", { file, specifier }));
        continue;
      }
      reach(target);
      yield* checkNames(target, names, { file, specifier });
    }
  }
  return faults;
});
