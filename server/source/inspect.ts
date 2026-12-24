/**
 * Pure-JS page inspection, candidate artifact capture, and stored revision
 * materialization (`src/leaf/serving/page_inspection.py`,
 * `src/leaf/source/revision_artifact.py`).
 *
 * Uses Effect's `FileSystem`, `Path`, `Schema`, and `FileLock` directly with
 * zero `node:*` imports. Never loads the serving browser runtime or compiled
 * kernel bundle — only the page's composed layer and captured files.
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import { FileLock } from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { parseEvents } from "../records/events";
import {
  EVENTS_FILE,
  canonicalPath,
  isAbsentError,
  isWithinDir,
  statIfExists,
} from "../storage/files";
import { type CssCounts, type CssFinding, analyzeCss } from "./css";
import {
  type SourceDocument,
  canonicalJsonBytes,
  linksWithRel,
  parseSourceDocument,
  scriptKind,
  sha256Digest,
} from "./html";
import {
  LAYER_FILE,
  composePageFromSnapshots,
  readLayerPackages,
  readPageCandidate,
} from "./layer";
import {
  type LayerFileResource,
  composeLayerFiles,
  readPublicModules,
} from "./layer-sheets";
import { type PageRegistryMap, countPageWords } from "./passages";
import {
  MEDIA_DIR,
  SERVED_MEDIA_RE,
  type SourceFinding,
  authoredImports,
  captureFinding,
  decodeUtf8Strict,
  dependencyReference,
  findingJson,
  formatFindingsMessage,
  posixExtname,
  resolveDependency,
  resourceType,
} from "./urls";

const PAGE_DECLARATIONS = "/page/registry.json";

const REVISIONS_DIR = "revisions";
const REVISION_NAME_RE = /^r([1-9][0-9]*)-[a-f0-9]{16}$/;
const PAGE_WIDGET_LOGICAL_RE = /^\/page\/widgets\/lf-[^/]*\.js$/;

const textEncoder = new TextEncoder();

const StoredManifestSchema = Schema.fromJsonString(
  Schema.Struct({
    html: Schema.String,
    layer: Schema.optionalKey(
      Schema.Struct({
        packages: Schema.optionalKey(Schema.Array(Schema.String)),
      }),
    ),
    resources: Schema.Record(Schema.String, Schema.String),
  }),
);

interface CapturedResource {
  readonly data: Uint8Array;
  readonly mime: string;
  readonly digest: string;
}

interface RevisionArtifact {
  readonly html: Uint8Array;
  readonly resources: ReadonlyMap<string, CapturedResource>;
  readonly packages: ReadonlyArray<string>;
  readonly digest: string;
}

const cssSyntaxRefusal = (err: CssFinding): SourceFinding => ({
  code: err.code,
  severity: err.severity,
  values: { ...err.values },
  text: `${err.text} (refused so that each revision draws every file it names, the same wherever it is shown)`,
});

const pageUnreadable = (reason: string, pageDir: string): RefusedError =>
  new RefusedError({
    reason: `Leaf can't read the page: ${reason}. \`leaf page events ${pageDir}\` still prints its log.`,
  });

const dedupFindings = (
  findings: ReadonlyArray<SourceFinding>,
): ReadonlyArray<SourceFinding> => {
  const seen = new Set<string>();
  const out: Array<SourceFinding> = [];
  for (const f of findings) {
    const key = `${f.code}\0${f.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
};

/**
 * Local dependencies of a captured `/page/` JS module or CSS stylesheet
 * (`revision_artifact.resource_dependencies`).
 */
const resourceDependencies = (
  logicalPath: string,
  data: Uint8Array,
  mime: string,
  publicModules: ReadonlySet<string>,
  refused?: Array<SourceFinding>,
): ReadonlyArray<string> => {
  const problems: Array<SourceFinding> = [];
  const edges: Array<string> = [];

  if (mime === "application/javascript" && logicalPath.startsWith("/page/")) {
    const result = authoredImports(data, logicalPath, publicModules);
    problems.push(...result.findings);
    edges.push(...result.imports);
  } else if (mime === "text/css" && logicalPath.startsWith("/page/")) {
    const decoded = decodeUtf8Strict(data);
    if (Result.isFailure(decoded)) {
      problems.push(captureFinding("css-not-utf8", logicalPath));
    } else {
      const analysis = analyzeCss(decoded.success, logicalPath, false);
      for (const err of analysis.syntaxErrors) {
        problems.push(cssSyntaxRefusal(err));
      }
      for (const specifier of analysis.references) {
        const resolved = resolveDependency(specifier, logicalPath, publicModules);
        if (Result.isFailure(resolved)) {
          problems.push(resolved.failure);
        } else if (resolved.success !== null) {
          edges.push(resolved.success);
        }
      }
    }
  }

  refused?.push(...problems);
  return [...new Set(edges)];
};

const listPageFiles = Effect.fn("inspect.listPageFiles")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageRoot = pathService.join(pageDir, "page");
  const rootStat = yield* statIfExists(pageRoot);
  if (rootStat?.type !== "Directory") return [];

  const matched = yield* fs.glob("**/*", { root: pageRoot });
  const found: Array<string> = [];
  for (const rel of matched) {
    // Drop directories and symlinked directories (fs.glob does not descend
    // symlinked directories, matching Python's `os.walk`).
    const info = yield* statIfExists(pathService.join(pageRoot, rel));
    if (info?.type === "Directory") continue;
    found.push(`/page/${rel}`);
  }
  return found.sort();
});

const canonicalTarget = Effect.fnUntraced(function* (
  targetPath: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  let current = targetPath;
  for (let depth = 0; depth < 40; depth++) {
    const real = yield* fs
      .realPath(current)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    if (real !== undefined) return real;
    const linkTarget = yield* fs
      .readLink(current)
      .pipe(Effect.catch(() => Effect.undefined));
    if (linkTarget === undefined) break;
    current = pathService.resolve(pathService.dirname(current), linkTarget);
  }
  return yield* canonicalPath(current);
});

const captureLocalResource = Effect.fn("inspect.captureLocalResource")(function* (
  pageDir: string,
  logicalPath: string,
): Effect.fn.Return<
  Result.Result<CapturedResource, ReadonlyArray<SourceFinding>>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const rel = logicalPath.replace(/^\/+/, "");
  const source = pathService.join(pageDir, rel);
  const rootName = logicalPath.startsWith("/page/") ? "page" : MEDIA_DIR;
  const root = pathService.join(pageDir, rootName);

  if (logicalPath.startsWith("/page/") || logicalPath.startsWith(`/${MEDIA_DIR}/`)) {
    const canonicalPage = yield* canonicalPath(pageDir);
    const canonicalRoot = yield* canonicalPath(root);
    const canonicalSource = yield* canonicalTarget(source);
    if (
      !isWithinDir(canonicalRoot, canonicalPage) ||
      !isWithinDir(canonicalSource, canonicalRoot)
    ) {
      return Result.fail([captureFinding("dependency-symlink", logicalPath)]);
    }
  }

  if (logicalPath.startsWith(`/${MEDIA_DIR}/`)) {
    if (!SERVED_MEDIA_RE.test(logicalPath)) {
      return Result.fail([
        captureFinding("unserved-media", undefined, undefined, { ref: logicalPath }),
      ]);
    }
    const mediaInfo = yield* statIfExists(source);
    if (mediaInfo?.type !== "File") {
      return Result.fail([
        captureFinding("missing-media", undefined, undefined, { ref: logicalPath }),
      ]);
    }
  }

  const readResult = yield* fs.readFile(source).pipe(
    Effect.map(Result.succeed),
    Effect.catch((err) =>
      Effect.succeed(
        Result.fail(
          err.reason._tag === "NotFound" ? "No such file or directory" : err.message,
        ),
      ),
    ),
  );
  if (Result.isFailure(readResult)) {
    return Result.fail([
      captureFinding("dependency-unreadable", logicalPath, undefined, {
        error: readResult.failure,
      }),
    ]);
  }

  return Result.succeed({
    data: readResult.success,
    mime: resourceType(logicalPath),
    digest: sha256Digest(readResult.success),
  });
});

const scriptModules = (
  document: SourceDocument,
  publicModules: ReadonlySet<string>,
  refused: Array<SourceFinding>,
): Array<string> => {
  const named: Array<string> = [];
  for (const script of document.inlineScripts) {
    const kind = scriptKind(script.attrs);
    if (kind === "module" || kind === "classic") {
      const result = authoredImports(
        textEncoder.encode(script.body),
        "/index.html",
        publicModules,
      );
      refused.push(...result.findings);
      named.push(...result.imports);
    }
  }
  for (const script of document.externalScripts) {
    const kind = scriptKind(script.attrs);
    if (kind === "module" || kind === "classic") {
      const resolved = resolveDependency(
        script.attrs.src ?? "",
        "/index.html",
        publicModules,
        { module: true },
      );
      if (Result.isFailure(resolved)) {
        refused.push(resolved.failure);
      } else if (resolved.success !== null) {
        named.push(resolved.success);
      }
    }
  }
  return named;
};

/**
 * Capture a candidate page's complete local resource graph without executing
 * authored code (`revision_artifact.capture_artifact`).
 */
const captureCandidateArtifact = Effect.fn("inspect.captureCandidateArtifact")(
  function* (
    pageDir: string,
    document: SourceDocument,
    registry: Record<string, unknown>,
    layerFiles: ReadonlyMap<string, LayerFileResource>,
    publicModules: ReadonlySet<string>,
  ): Effect.fn.Return<
    RevisionArtifact,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const resources = new Map<string, CapturedResource>();
    const visited = new Set<string>();
    const refused: Array<SourceFinding> = [];

    const captureGraph = Effect.fnUntraced(function* (startPath: string) {
      const pending: Array<string> = [startPath];
      while (pending.length > 0) {
        const current = pending.pop()!;
        if (
          visited.has(current) ||
          publicModules.has(current) ||
          current.startsWith("/widgets/")
        ) {
          continue;
        }
        visited.add(current);
        const captured = yield* captureLocalResource(pageDir, current);
        if (Result.isFailure(captured)) {
          refused.push(...captured.failure);
          continue;
        }
        resources.set(current, captured.success);
        const edges = resourceDependencies(
          current,
          captured.success.data,
          captured.success.mime,
          publicModules,
          refused,
        );
        for (let i = edges.length - 1; i >= 0; i--) {
          pending.push(edges[i]!);
        }
      }
    });

    // Capture declared page widget modules first.
    const modules = registry.$modules;
    if (Predicate.isObject(modules)) {
      for (const modPath of Object.values(modules)) {
        if (typeof modPath === "string" && modPath.startsWith("page/")) {
          yield* captureGraph(`/${modPath}`);
        }
      }
    }

    const entries: Array<string> = [];
    const documents: Array<SourceDocument> = [document];
    for (let i = 0; i < documents.length; i++) {
      const authored = documents[i]!;
      for (const sample of authored.samples) {
        documents.push(sample.document);
      }
      entries.push(...scriptModules(authored, publicModules, refused));
      for (const link of linksWithRel(authored.links, "stylesheet")) {
        const resolved = resolveDependency(
          link.attrs.href ?? "",
          "/index.html",
          publicModules,
        );
        if (Result.isFailure(resolved)) {
          refused.push(resolved.failure);
        } else if (
          resolved.success !== null &&
          posixExtname(resolved.success) !== ".css"
        ) {
          refused.push(captureFinding("stylesheet-type", resolved.success));
        }
      }
      for (const specifier of authored.resourceRefs) {
        const ref = dependencyReference(specifier, "/index.html");
        if (Result.isFailure(ref)) {
          refused.push(ref.failure);
          continue;
        }
        const target = ref.success;
        if (target === null || resources.has(target)) continue;
        if (
          !target.startsWith("/page/") &&
          !target.startsWith(`/${MEDIA_DIR}/`) &&
          layerFiles.has(target)
        ) {
          continue;
        }
        const resolved = resolveDependency(specifier, "/index.html", publicModules);
        if (Result.isFailure(resolved)) {
          refused.push(resolved.failure);
        } else if (resolved.success !== null) {
          entries.push(resolved.success);
        }
      }
    }

    for (const sheet of document.deliveredSheets()) {
      const analysis = analyzeCss(sheet.css, sheet.sheet, sheet.declarations);
      for (const err of analysis.syntaxErrors) {
        refused.push(cssSyntaxRefusal(err));
      }
      for (const specifier of analysis.references) {
        const resolved = resolveDependency(specifier, "/index.html", publicModules);
        if (Result.isFailure(resolved)) {
          refused.push(resolved.failure);
        } else if (resolved.success !== null) {
          entries.push(resolved.success);
        }
      }
    }

    for (const entry of entries) {
      yield* captureGraph(entry);
    }
    for (const pageFile of yield* listPageFiles(pageDir)) {
      yield* captureGraph(pageFile);
    }

    if (refused.length > 0) {
      const unique = dedupFindings(refused);
      return yield* new RefusedError({
        reason: formatFindingsMessage(unique),
        findings: unique.map(findingJson),
      });
    }

    const packages =
      Predicate.isObject(registry.$layer) &&
      Array.isArray((registry.$layer as { readonly packages?: unknown }).packages)
        ? (registry.$layer as { readonly packages: ReadonlyArray<string> }).packages
        : undefined;
    const manifestResources: Record<string, string> = {};
    for (const [path, resource] of resources) {
      manifestResources[path] = resource.digest;
    }
    const manifest = canonicalJsonBytes({
      html: document.digest,
      layer: packages !== undefined ? { packages } : {},
      resources: manifestResources,
    });

    return {
      html: document.data,
      resources,
      packages: packages ?? [],
      digest: sha256Digest(manifest),
    };
  },
);

const storedPath = (
  pathService: Path.Path,
  pageDir: string,
  digest: string,
  logicalPath: string,
): string => {
  const hex = digest.startsWith("sha256:") ? digest.slice(7) : digest;
  const suffix = posixExtname(logicalPath).toLowerCase();
  return pathService.join(pageDir, REVISIONS_DIR, `${hex}${suffix}`);
};

const readStoredBytes = Effect.fnUntraced(function* (
  pageDir: string,
  activationName: string,
  filePath: string,
): Effect.fn.Return<
  Uint8Array,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const revisionsRoot = yield* canonicalPath(pathService.join(pageDir, REVISIONS_DIR));
  const resolved = yield* canonicalPath(filePath);
  if (!isWithinDir(resolved, revisionsRoot)) {
    return yield* pageUnreadable(
      `${activationName}, a revision its log names, holds ${filePath}, which leads out of its \`${REVISIONS_DIR}/\``,
      pageDir,
    );
  }
  const bytes = yield* fs
    .readFile(filePath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (bytes === undefined) {
    return yield* pageUnreadable(
      `it lacks the files of ${activationName}, a revision its log names`,
      pageDir,
    );
  }
  return bytes;
});

/**
 * Read a stored immutable revision artifact by number from `events.jsonl` and
 * `revisions/` (`revision_artifact.read_artifact`).
 */
const readRevisionArtifact = Effect.fn("inspect.readRevisionArtifact")(function* (
  pageDir: string,
  revision: number,
): Effect.fn.Return<
  RevisionArtifact,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const logBytes = yield* fs
    .readFile(pathService.join(pageDir, EVENTS_FILE))
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed(new Uint8Array(0))));
  const events = parseEvents(logBytes);

  let activationName: string | undefined;
  for (const event of events) {
    if (
      typeof event.activation === "string" &&
      REVISION_NAME_RE.test(event.activation) &&
      event.revision === revision
    ) {
      activationName = event.activation;
    }
  }
  if (activationName === undefined) {
    return yield* new RefusedError({ reason: `unknown revision r${revision}` });
  }

  const manifestHash = activationName.slice(activationName.indexOf("-") + 1);
  const manifestFile = pathService.join(pageDir, REVISIONS_DIR, `${manifestHash}.json`);
  const manifestBytes = yield* readStoredBytes(pageDir, activationName, manifestFile);

  const manifestText = decodeUtf8Strict(manifestBytes);
  if (Result.isFailure(manifestText)) {
    return yield* pageUnreadable(
      `${manifestFile} is not UTF-8: ${manifestText.failure}`,
      pageDir,
    );
  }
  const decodedManifest = Schema.decodeResult(StoredManifestSchema)(
    manifestText.success,
  );
  if (Result.isFailure(decodedManifest)) {
    return yield* pageUnreadable(
      `${manifestFile} has an unexpected revision manifest shape: ${decodedManifest.failure.message}`,
      pageDir,
    );
  }
  const manifestRecord = decodedManifest.success;

  const resources = new Map<string, CapturedResource>();
  for (const [logical, digest] of Object.entries(manifestRecord.resources)) {
    if (
      (!logical.startsWith("/page/") && !logical.startsWith(`/${MEDIA_DIR}/`)) ||
      logical.split("/").includes("..")
    ) {
      return yield* pageUnreadable(
        `${activationName} names a file at ${logical}, outside the page`,
        pageDir,
      );
    }
    const file = storedPath(pathService, pageDir, digest, logical);
    const data = yield* readStoredBytes(pageDir, activationName, file);
    resources.set(logical, {
      data,
      mime: resourceType(logical),
      digest,
    });
  }

  const htmlFile = storedPath(pathService, pageDir, manifestRecord.html, "index.html");
  const html = yield* readStoredBytes(pageDir, activationName, htmlFile);

  return {
    html,
    resources,
    packages: manifestRecord.layer?.packages ?? [],
    digest: sha256Digest(manifestBytes),
  };
});

/**
 * Pure static source inventory for one revision or candidate artifact
 * (`src/leaf/serving/page_inspection.py:inspect_artifact`).
 */
const inspectArtifact = (
  artifact: RevisionArtifact,
  layerFiles: ReadonlyMap<string, LayerFileResource>,
  registry: Record<string, unknown>,
  publicModules: ReadonlySet<string>,
  revision: number | null,
) => {
  const htmlDecoded = decodeUtf8Strict(artifact.html);
  const htmlText = Result.isSuccess(htmlDecoded) ? htmlDecoded.success : "";
  const document = parseSourceDocument(htmlText);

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
    readonly documents?: ReadonlyArray<string> | undefined;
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
  const modules = registry.$modules;
  if (Predicate.isObject(modules)) {
    for (const [tag, modPath] of Object.entries(modules)) {
      if (typeof modPath === "string" && modPath.startsWith("page/")) {
        pageWidgets.push({ tag, path: modPath });
      }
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
    words: countPageWords(htmlText, registry as PageRegistryMap),
  };
};

/**
 * Inspect saved page source, or an explicitly named captured revision, under
 * the page directory lock (`src/leaf/serving/page_inspection.py:cmd_inspect`).
 */
export const inspectPage = Effect.fn("inspect.inspectPage")(function* (
  pageDir: string,
  revision?: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const lock = yield* FileLock;

  return yield* lock
    .withLock(
      pageDir,
      () =>
        Effect.gen(function* () {
          const publicModules = yield* readPublicModules();

          if (revision !== undefined) {
            const artifact = yield* readRevisionArtifact(pageDir, revision);
            const packages = yield* readLayerPackages(
              { packages: artifact.packages },
              pageDir,
            );
            const rawPageRegistryBytes =
              artifact.resources.get(PAGE_DECLARATIONS)?.data;
            let rawPageRegistry: string | undefined;
            if (rawPageRegistryBytes !== undefined) {
              const decoded = decodeUtf8Strict(rawPageRegistryBytes);
              if (Result.isFailure(decoded)) {
                return yield* pageUnreadable(
                  `page/registry.json is not UTF-8: ${decoded.failure}`,
                  pageDir,
                );
              }
              rawPageRegistry = decoded.success;
            }
            const pageWidgets = [...artifact.resources.keys()]
              .filter((p) => PAGE_WIDGET_LOGICAL_RE.test(p))
              .map((p) => p.slice(1));
            const composed = yield* composePageFromSnapshots({
              packages,
              packageNames: artifact.packages,
              rawPageRegistry,
              pageRegistryPath: "page/registry.json",
              pageWidgets,
              layerPath: pathService.join(pageDir, LAYER_FILE),
            });
            const layerFiles = yield* composeLayerFiles(packages);
            return inspectArtifact(
              artifact,
              layerFiles,
              composed.registry,
              publicModules,
              revision,
            );
          }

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
              reason: "page has no layer; run `leaf page init` first",
            });
          }

          const layerFiles = yield* composeLayerFiles(candidate.packages);
          const document = parseSourceDocument(decodedHtml.success);
          const artifact = yield* captureCandidateArtifact(
            pageDir,
            document,
            candidate.registry,
            layerFiles,
            publicModules,
          );
          return inspectArtifact(
            artifact,
            layerFiles,
            candidate.registry,
            publicModules,
            null,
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
