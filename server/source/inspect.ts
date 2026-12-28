/**
 * Pure-JS page inspection (`leaf page inspect`).
 *
 * Delegates candidate artifact capture and stored revision reading to
 * `server/source/revisions.ts`, computing static CSS, JavaScript, page-widget,
 * and word-count inventories without loading the serving browser runtime.
 */
import { Effect, FileSystem, Path, Result } from "effect";
import { FileLock } from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { isAbsentError } from "../storage/files";
import { type CssCounts, type CssFinding, analyzeCss } from "./css";
import {
  type SourceDocument,
  linksWithRel,
  parseSourceDocument,
  scriptKind,
} from "./html";
import { orLayerUnavailable, readLayerPackages, readPageCandidate } from "./layer";
import {
  type LayerFileResource,
  composeLayerFiles,
  readPublicModules,
} from "./layer-sheets";
import { type PageRegistryMap, countPageWords } from "./passages";
import type { ComposedRegistry } from "./registry";
import {
  type RevisionArtifact,
  captureCandidateArtifact,
  loadRevision,
} from "./revisions";
import { decodeUtf8Strict, resolveDependency } from "./urls";

const textEncoder = new TextEncoder();

/** Pure static source inventory for one revision or candidate artifact. */
const inspectArtifact = (
  {
    artifact,
    document,
    registry,
  }: {
    readonly artifact: RevisionArtifact;
    readonly document: SourceDocument;
    readonly registry: ComposedRegistry;
  },
  layerFiles: ReadonlyMap<string, LayerFileResource>,
  publicModules: ReadonlySet<string>,
  revision: number | null,
) => {
  const sources: Array<
    CssCounts & {
      readonly path: string;
      readonly line: number;
      readonly kind: "style" | "inline" | "stylesheet";
      readonly owner: "page" | "layer";
      readonly documents: ReadonlyArray<string> | Set<string>;
      readonly syntax_errors: ReadonlyArray<CssFinding>;
    }
  > = [];
  const scripts: Array<{
    readonly path: string;
    readonly line: number;
    readonly kind: "script" | "file";
    readonly owner: "page" | "layer";
    readonly documents?: ReadonlyArray<string>;
    readonly bytes: number;
  }> = [];
  const pending: Array<readonly [string | null, string]> = [];

  const addSource = (
    css: string,
    path: string,
    line: number,
    kind: "style" | "inline" | "stylesheet",
    owner: "page" | "layer",
    documents: ReadonlyArray<string> | Set<string>,
  ) => {
    const analysis = analyzeCss(css, `${path}:${line}`, kind === "inline");
    sources.push({
      path,
      line,
      kind,
      owner,
      documents,
      ...analysis.counts,
      syntax_errors: analysis.drops,
    });
    return analysis;
  };

  const documents: Array<readonly [string, SourceDocument]> = [
    ["index.html", document],
  ];
  for (let i = 0; i < documents.length; i++) {
    const [name, authored] = documents[i]!;
    for (const sample of authored.samples) {
      documents.push([`${name}#${sample.attrs.id ?? ""}`, sample.document]);
    }
    for (const script of authored.inlineScripts) {
      const kind = scriptKind(script.attrs);
      if (kind !== "module" && kind !== "classic") continue;
      scripts.push({
        path: "index.html",
        line: script.line,
        kind: "script",
        owner: "page",
        documents: [name],
        bytes: textEncoder.encode(script.body).byteLength,
      });
    }
    for (const sheet of authored.styleBlocks) {
      const analysis = addSource(sheet.css, "index.html", sheet.line, "style", "page", [
        name,
      ]);
      for (const specifier of analysis.references) {
        const resolved = resolveDependency(specifier, "/index.html", publicModules);
        if (Result.isSuccess(resolved)) pending.push([resolved.success, name]);
      }
    }
    for (const inline of authored.inlineStyles) {
      const analysis = addSource(
        inline.style,
        "index.html",
        inline.line,
        "inline",
        "page",
        [name],
      );
      for (const specifier of analysis.references) {
        const resolved = resolveDependency(specifier, "/index.html", publicModules);
        if (Result.isSuccess(resolved)) pending.push([resolved.success, name]);
      }
    }
    for (const link of linksWithRel(authored.links, "stylesheet")) {
      const resolved = resolveDependency(
        link.attrs.href ?? "",
        "/index.html",
        publicModules,
      );
      if (Result.isSuccess(resolved)) pending.push([resolved.success, name]);
    }
  }

  const pageWidgets: Array<{ readonly tag: string; readonly path: string }> = [];
  for (const [tag, modPath] of Object.entries(registry.$modules)) {
    if (modPath.startsWith("page/")) {
      pageWidgets.push({ tag, path: modPath });
    }
  }

  const allPaths = [
    ...new Set([...layerFiles.keys(), ...artifact.resources.keys()]),
  ].sort();

  const sheets = new Map<
    string,
    { readonly readers: Set<string>; readonly deps: ReadonlyArray<string> }
  >();
  for (const logicalPath of allPaths) {
    const resource = artifact.resources.get(logicalPath) ?? layerFiles.get(logicalPath);
    if (resource === undefined) continue;
    const owner: "page" | "layer" = logicalPath.startsWith("/page/") ? "page" : "layer";
    const relPath = logicalPath.replace(/^\/+/, "");
    if (resource.mime === "application/javascript") {
      scripts.push({
        path: relPath,
        line: 1,
        kind: "file",
        owner,
        bytes: resource.data.byteLength,
      });
    }
    if (resource.mime !== "text/css") continue;
    const decodedCss = decodeUtf8Strict(resource.data);
    if (Result.isFailure(decodedCss)) continue;
    const readers = new Set<string>();
    const analysis = addSource(
      decodedCss.success,
      relPath,
      1,
      "stylesheet",
      owner,
      readers,
    );
    const deps: Array<string> = [];
    if (owner === "page") {
      for (const specifier of analysis.references) {
        const resolved = resolveDependency(specifier, logicalPath, publicModules);
        if (Result.isSuccess(resolved) && resolved.success !== null) {
          deps.push(resolved.success);
        }
      }
    }
    sheets.set(logicalPath, { readers, deps: [...new Set(deps)] });
  }

  while (pending.length > 0) {
    const [target, docName] = pending.pop()!;
    if (target === null) continue;
    const entry = sheets.get(target);
    if (entry === undefined || entry.readers.has(docName)) continue;
    entry.readers.add(docName);
    for (const dep of entry.deps) {
      pending.push([dep, docName]);
    }
  }

  const finalizedSources = sources.map((source) => ({
    ...source,
    documents: [...source.documents].sort(),
  }));

  const cssTotal = (owner: "page" | "layer"): CssCounts => {
    let bytes = 0;
    let rules = 0;
    let declarations = 0;
    let inline_styles = 0;
    let important = 0;
    for (const s of finalizedSources) {
      if (s.owner !== owner) continue;
      bytes += s.bytes;
      rules += s.rules;
      declarations += s.declarations;
      inline_styles += s.inline_styles;
      important += s.important;
    }
    return { bytes, rules, declarations, inline_styles, important };
  };

  const scriptTotal = (owner: "page" | "layer") => {
    let bytes = 0;
    let inline_scripts = 0;
    let files = 0;
    for (const s of scripts) {
      if (s.owner !== owner) continue;
      bytes += s.bytes;
      if (s.kind === "script") inline_scripts++;
      else files++;
    }
    return { bytes, inline_scripts, files };
  };

  const hasSyntaxErrors = finalizedSources.some((s) => s.syntax_errors.length > 0);
  return {
    basis: {
      revision,
      source_digest: document.digest,
      artifact_digest: artifact.digest,
    },
    css: {
      page: cssTotal("page"),
      layer: cssTotal("layer"),
      sources: finalizedSources,
      coverage: [
        "Static authored CSS and captured stylesheet files; each file counts once.",
        "JavaScript-generated styles and remote stylesheets are not counted.",
        "Layer totals describe the selected layer's stylesheet files, not bytes loaded by this view.",
        ...(hasSyntaxErrors
          ? [
              "CSS syntax errors are listed with their sources; counts include only parsed rules and declarations.",
            ]
          : []),
      ],
    },
    page_widgets: pageWidgets,
    javascript: {
      page: scriptTotal("page"),
      layer: scriptTotal("layer"),
      sources: scripts,
      coverage: [
        "Executable inline scripts and captured JavaScript files; each file counts once.",
        "These are source bytes, not transferred or executed bytes. The serving runtime and remote modules are not counted.",
        "JavaScript is not searched for strings that may become CSS.",
      ],
    },
    words: countPageWords(document.html, registry as PageRegistryMap),
  };
};

/**
 * Inspect saved page source, or an explicitly named captured revision, under
 * the page directory lock.
 */
export const inspectPage = Effect.fn("inspect.inspectPage")(function* (
  pageDir: string,
  revision?: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const lock = yield* FileLock;

  const readSaved = Effect.gen(function* () {
    const indexPath = pathService.join(pageDir, "index.html");
    const htmlBytes = yield* fs
      .readFile(indexPath)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    if (htmlBytes === undefined) {
      return yield* new RefusedError({
        reason: `no ${indexPath}; write index.html first`,
      });
    }
    const decodedHtml = decodeUtf8Strict(htmlBytes);
    if (Result.isFailure(decodedHtml)) {
      return yield* new RefusedError({
        reason: `${indexPath} is not UTF-8: ${decodedHtml.failure}`,
      });
    }
    const candidate = yield* readPageCandidate(pageDir);
    if (candidate === null) {
      return yield* new RefusedError({
        reason: `${pageDir} has no layer.json; run \`leaf page init ${pageDir}\` first`,
      });
    }
    const document = parseSourceDocument(decodedHtml.success);
    const artifact = yield* captureCandidateArtifact(pageDir, document, candidate);
    return { artifact, document, ...candidate };
  });
  const readCaptured = (named: number) =>
    Effect.gen(function* () {
      const { artifact, reading } = yield* loadRevision(pageDir, named);
      const packages = yield* readLayerPackages(artifact, pageDir);
      return { artifact, packages, ...reading };
    });

  return yield* lock
    .withLock(
      pageDir,
      () =>
        Effect.gen(function* () {
          const source =
            revision === undefined ? yield* readSaved : yield* readCaptured(revision);
          return inspectArtifact(
            source,
            yield* composeLayerFiles(source.packages).pipe(orLayerUnavailable),
            yield* readPublicModules(),
            revision ?? null,
          );
        }),
      { directory: true },
    )
    .pipe(
      Effect.catchTags({
        FileLockError: (err) => Effect.fail(new RefusedError({ reason: err.message })),
        LockTimeoutError: (err) =>
          Effect.fail(new RefusedError({ reason: err.message })),
      }),
    );
});
