/**
 * Candidate artifact capture, stored revision reading, and pure revision/version
 * indexing (`src/leaf/source/revision_artifact.py`, `src/leaf/base/files.py`).
 *
 * Extracted from `server/source/inspect.ts` so both page inspection and event
 * admission share one canonical artifact & revision reader.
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
import { fsyncDirectory, replaceFilesAtomic } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { type EventRecord, parseEvents } from "../records/events";
import {
  EVENTS_FILE,
  REVISION_NAME_RE,
  REVISIONS_DIR,
  canonicalPath,
  isAbsentError,
  isWithinDir,
  statIfExists,
} from "../storage/files";
import { type CssFinding, analyzeCss } from "./css";
import {
  type SourceDocument,
  annotationMode,
  canonicalJsonBytes,
  isPlainTextScriptAttrs,
  linksWithRel,
  parseSourceDocument,
  scriptKind,
  sha256Digest,
} from "./html";
import { LAYER_FILE, composePageFromSnapshots, readLayerPackages } from "./layer";
import type { LayerFileResource } from "./layer-sheets";
import { type SourceReading, createSourceReading } from "./reading";
import { isElementName } from "./registry";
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

export const PAGE_DECLARATIONS = "/page/registry.json";
export const PAGE_WIDGET_LOGICAL_RE = /^\/page\/widgets\/lf-[^/]*\.js$/;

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

export interface CapturedResource {
  readonly data: Uint8Array;
  readonly mime: string;
  readonly digest: string;
}

export interface RevisionArtifact {
  readonly html: Uint8Array;
  readonly resources: ReadonlyMap<string, CapturedResource>;
  readonly packages: ReadonlyArray<string>;
  readonly hasLayerPackages: boolean;
  readonly manifestBytes: Uint8Array;
  readonly digest: string;
}

export interface VersionDescriptor {
  readonly version: number;
  readonly revision: number;
  readonly url: string;
}

export interface LoadedRevision {
  readonly revision: number;
  readonly name: string;
  readonly activatedAt: string;
  readonly htmlRelPath: string;
  readonly executable: string;
  readonly artifact: RevisionArtifact;
  readonly reading: SourceReading;
}

// --- Pure log-based revision & version descriptors (`src/leaf/base/files.py`) ---

/** Map revision number -> the event that activated it, in log order. */
export const revisionEvents = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyMap<number, EventRecord> => {
  const byRev = new Map<number, EventRecord>();
  for (const event of events) {
    if (
      event.activation !== undefined &&
      REVISION_NAME_RE.test(event.activation) &&
      event.revision !== undefined &&
      Number.isInteger(event.revision)
    ) {
      byRev.set(event.revision, event);
    }
  }
  return byRev;
};

/** Every live revision number recorded in `events`, in activation order. */
export const listRevisions = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyArray<number> => [...revisionEvents(events).keys()];

/** The newest revision number recorded in `events`, or `null` when none exists. */
export const latestRevision = (events: ReadonlyArray<EventRecord>): number | null => {
  let latest: number | null = null;
  for (const rev of revisionEvents(events).keys()) {
    if (latest === null || rev > latest) latest = rev;
  }
  return latest;
};

/** Stamped version number -> revision number for every `version` event. */
export const versionRevisions = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyMap<number, number> => {
  const map = new Map<number, number>();
  for (const event of events) {
    if (event.kind === "version") {
      map.set(event.version, event.revision);
    }
  }
  return map;
};

/** The stamped version number for `revision`, or `null`. */
export const stampedVersion = (
  events: ReadonlyArray<EventRecord>,
  revision: number,
): number | null => {
  for (const event of events) {
    if (event.kind === "version" && event.revision === revision) {
      return event.version;
    }
  }
  return null;
};

/** Every stamped version, its revision, and its address, sorted by version. */
export const versionDescriptors = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyArray<VersionDescriptor> =>
  [...versionRevisions(events).entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([version, revision]) => ({
      version,
      revision,
      url: `/versions/v${version}.html`,
    }));

/**
 * Label each revision by its own stamp or the newest stamp on an earlier
 * revision (`files.revision_labels`).
 */
export const revisionLabels = (
  events: ReadonlyArray<EventRecord>,
  revisions: Iterable<number>,
): Readonly<Record<number, string>> => {
  const stamps: Array<readonly [number, number]> = [];
  for (const event of events) {
    if (event.kind === "version") {
      stamps.push([event.revision, event.version]);
    }
  }
  stamps.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const stamped = new Map<number, number>();
  const stampedRevisions: Array<number> = [];
  const newest: Array<number> = [];
  let runningMax = -Infinity;
  for (const [rev, ver] of stamps) {
    stamped.set(rev, ver);
    stampedRevisions.push(rev);
    runningMax = Math.max(runningMax, ver);
    newest.push(runningMax);
  }

  const labels: Record<number, string> = {};
  for (const rev of revisions) {
    const version = stamped.get(rev);
    if (version !== undefined) {
      labels[rev] = `v${version}`;
    } else {
      const earlier = stampedRevisions.findLastIndex((stampedRev) => stampedRev < rev);
      labels[rev] = earlier >= 0 ? `Draft after v${newest[earlier]!}` : "Draft";
    }
  }
  return labels;
};

// --- Artifact capture & stored revision materialization ---

const cssSyntaxRefusal = (err: CssFinding): SourceFinding => ({
  code: err.code,
  severity: err.severity,
  values: { ...err.values },
  text: `${err.text} (refused so that each revision draws every file it names, the same wherever it is shown)`,
});

export const pageUnreadable = (reason: string, pageDir: string): RefusedError =>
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

/**
 * List every non-hidden file under `<pageDir>/page/` without descending
 * symlinked directories (`revision_artifact.page_files`).
 */
const listPageFiles = Effect.fn("revisions.listPageFiles")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageRoot = pathService.join(pageDir, "page");
  const rootLink = yield* fs
    .lstat(pageRoot)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (rootLink === undefined || rootLink.type === "SymbolicLink") return [];
  const rootStat = yield* statIfExists(pageRoot);
  if (rootStat?.type !== "Directory") return [];

  const found: Array<string> = [];
  const walk = Effect.fnUntraced(function* (
    dirPath: string,
    relPrefix: string,
  ): Effect.fn.Return<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const entries = yield* fs
      .readDirectoryEntries(dirPath)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = pathService.join(dirPath, entry.name);
      const rel = relPrefix.length > 0 ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.type === "Directory") {
        yield* walk(fullPath, rel);
      } else if (entry.type === "SymbolicLink") {
        // Symlinks to directories are neither descended nor listed as files.
        const targetStat = yield* statIfExists(fullPath);
        if (targetStat?.type !== "Directory") {
          found.push(`/page/${rel}`);
        }
      } else {
        found.push(`/page/${rel}`);
      }
    }
  });
  yield* walk(pageRoot, "");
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

const captureLocalResource = Effect.fn("revisions.captureLocalResource")(function* (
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
export const captureCandidateArtifact = Effect.fn("revisions.captureCandidateArtifact")(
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
      hasLayerPackages: packages !== undefined,
      manifestBytes: manifest,
      digest: sha256Digest(manifest),
    };
  },
);

/**
 * Digest of inputs an open document cannot patch in place
 * (`revision_artifact.executable_identity`).
 */
export const executableIdentity = (
  document: SourceDocument,
  artifact: Pick<RevisionArtifact, "packages" | "hasLayerPackages" | "resources">,
): string => {
  const modules: Record<string, string> = {};
  for (const [logical, resource] of artifact.resources) {
    if (resourceType(logical) === "application/javascript") {
      modules[logical] = resource.digest;
    }
  }
  const allScripts = [
    ...document.inlineScripts.map((s) => ({
      attrs: s.attrs,
      parent: s.parent,
      patch_region: s.patchRegion,
      position: s.position,
      body: s.body,
    })),
    ...document.externalScripts.map((s) => ({
      attrs: s.attrs,
      parent: s.parent,
      patch_region: s.patchRegion,
      position: s.position,
      body: "",
    })),
  ].sort(
    (a, b) =>
      a.position.line - b.position.line || a.position.column - b.position.column,
  );
  const scripts = allScripts
    .filter((s) => !(isPlainTextScriptAttrs(s.attrs) && isElementName(s.parent ?? "")))
    .map((s) => ({
      attrs: s.attrs,
      patch_region: s.patch_region,
      body: sha256Digest(textEncoder.encode(s.body)),
    }));
  return sha256Digest(
    canonicalJsonBytes({
      packages: artifact.hasLayerPackages ? artifact.packages : null,
      annotations: annotationMode(document),
      page_declarations: artifact.resources.get(PAGE_DECLARATIONS)?.digest ?? null,
      modules,
      scripts,
    }),
  );
};

export const artifactName = (
  revision: number,
  artifact: Pick<RevisionArtifact, "digest">,
): string => `r${revision}-${artifact.digest.replace(/^sha256:/, "").slice(0, 16)}`;

/**
 * Durably write missing content-addressed files and the manifest for `name`
 * under `<pageDir>/revisions/` before its activation event lands in the log
 * (`revision_artifact.store_artifact`).
 */
export const storeArtifact = Effect.fn("revisions.storeArtifact")(function* (
  pageDir: string,
  name: string,
  artifact: RevisionArtifact,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const revDir = pathService.join(pageDir, REVISIONS_DIR);
  if ((yield* statIfExists(revDir)) === undefined) {
    yield* fs.makeDirectory(revDir, { recursive: true });
    yield* fsyncDirectory(revDir);
  }
  const held = new Map<string, Uint8Array>();
  held.set(
    storedPath(pathService, pageDir, sha256Digest(artifact.html), "index.html"),
    artifact.html,
  );
  for (const [logical, resource] of artifact.resources) {
    held.set(storedPath(pathService, pageDir, resource.digest, logical), resource.data);
  }
  const toWrite: Array<{
    readonly path: string;
    readonly data: Uint8Array;
    readonly preserveMode: boolean;
  }> = [];
  for (const [filePath, data] of held) {
    if ((yield* statIfExists(filePath)) === undefined) {
      toWrite.push({ path: filePath, data, preserveMode: false });
    }
  }
  const manifestHash = name.slice(name.indexOf("-") + 1);
  toWrite.push({
    path: pathService.join(revDir, `${manifestHash}.json`),
    data: artifact.manifestBytes,
    preserveMode: false,
  });
  yield* replaceFilesAtomic(toWrite);
});

/**
 * Read ONLY the manifest digest of `revision` without parsing its HTML or
 * loading its packages (fast unchanged-source check).
 */
export const readRevisionManifestDigest = Effect.fn(
  "revisions.readRevisionManifestDigest",
)(function* (
  pageDir: string,
  revision: number,
  events: ReadonlyArray<EventRecord>,
): Effect.fn.Return<
  string,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const revEvent = revisionEvents(events).get(revision);
  const activationName = revEvent?.activation;
  if (activationName === undefined) {
    return yield* new RefusedError({ reason: `unknown revision r${revision}` });
  }
  const manifestHash = activationName.slice(activationName.indexOf("-") + 1);
  const manifestFile = pathService.join(pageDir, REVISIONS_DIR, `${manifestHash}.json`);
  const manifestBytes = yield* readStoredBytes(pageDir, activationName, manifestFile);
  return sha256Digest(manifestBytes);
});

/** Browser-dropped CSS advice across all delivered sheets of `document` (`revision_artifact.document_drops`). */
export const documentDrops = (document: SourceDocument): Array<CssFinding> => {
  const drops: Array<CssFinding> = [];
  for (const sheet of document.deliveredSheets()) {
    const analysis = analyzeCss(sheet.css, sheet.sheet, sheet.declarations);
    if (analysis.syntaxErrors.length === 0) {
      drops.push(...analysis.drops);
    }
  }
  return drops;
};

/** Browser-dropped CSS advice across CSS files under `<pageDir>/page/` (`source._page_file_drops`). */
export const pageFileDrops = Effect.fn("revisions.pageFileDrops")(function* (
  pageDir: string,
): Effect.fn.Return<
  Array<CssFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const drops: Array<CssFinding> = [];
  for (const logical of yield* listPageFiles(pageDir)) {
    if (resourceType(logical) !== "text/css") continue;
    const raw = yield* fs
      .readFile(pathService.join(pageDir, logical.slice(1)))
      .pipe(Effect.orElseSucceed(() => undefined));
    if (raw === undefined) continue;
    const decoded = decodeUtf8Strict(raw);
    if (Result.isFailure(decoded)) continue;
    const analysis = analyzeCss(decoded.success, logical, false);
    if (analysis.syntaxErrors.length === 0) {
      drops.push(...analysis.drops);
    }
  }
  return drops;
});

/** Unserved or missing `/media/...` references (`revision_artifact.unanswered_media`). */
export const unansweredMedia = Effect.fn("revisions.unansweredMedia")(function* (
  refs: Iterable<string>,
  pageDir: string,
): Effect.fn.Return<
  Array<SourceFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const errors: Array<SourceFinding> = [];
  for (const ref of [...new Set(refs)].sort()) {
    const parsed = URL.parse(ref, "https://page.invalid");
    const pathname = parsed !== null ? parsed.pathname : ref;
    if (!SERVED_MEDIA_RE.test(pathname)) {
      errors.push(captureFinding("unserved-media", undefined, undefined, { ref }));
    } else {
      const info = yield* statIfExists(pathService.join(pageDir, pathname.slice(1)));
      if (info?.type !== "File") {
        errors.push(captureFinding("missing-media", undefined, undefined, { ref }));
      }
    }
  }
  return errors;
});

/** CSS syntax + unanswered media errors for uncaptured message markup (`revision_artifact.uncaptured_errors`). */
export const uncapturedErrors = Effect.fn("revisions.uncapturedErrors")(function* (
  document: SourceDocument,
  pageDir: string,
  publicModules: ReadonlySet<string>,
): Effect.fn.Return<
  Array<SourceFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const refused: Array<SourceFinding> = [];
  const media = new Set<string>(document.authoring.mediaRefs);
  for (const sheet of document.deliveredSheets()) {
    const analysis = analyzeCss(sheet.css, sheet.sheet, sheet.declarations);
    for (const err of analysis.syntaxErrors) {
      refused.push(cssSyntaxRefusal(err));
    }
    for (const specifier of analysis.references) {
      const resolved = resolveDependency(specifier, "/index.html", publicModules);
      if (Result.isFailure(resolved)) {
        refused.push(resolved.failure);
      } else if (
        resolved.success !== null &&
        resolved.success.startsWith(`/${MEDIA_DIR}/`)
      ) {
        media.add(resolved.success);
      }
    }
  }
  refused.push(...(yield* unansweredMedia(media, pageDir)));
  return refused;
});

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
 * Read a stored immutable revision artifact by number from `events` (or
 * `events.jsonl` when omitted) and `revisions/` (`revision_artifact.read_artifact`).
 */
export const readRevisionArtifact = Effect.fn("revisions.readRevisionArtifact")(
  function* (
    pageDir: string,
    revision: number,
    preloadedEvents?: ReadonlyArray<EventRecord>,
  ): Effect.fn.Return<
    RevisionArtifact,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const events =
      preloadedEvents ??
      parseEvents(
        yield* fs
          .readFile(pathService.join(pageDir, EVENTS_FILE))
          .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed(new Uint8Array(0)))),
      );

    const revEvent = revisionEvents(events).get(revision);
    const activationName = revEvent?.activation;
    if (activationName === undefined) {
      return yield* new RefusedError({ reason: `unknown revision r${revision}` });
    }

    const manifestHash = activationName.slice(activationName.indexOf("-") + 1);
    const manifestFile = pathService.join(
      pageDir,
      REVISIONS_DIR,
      `${manifestHash}.json`,
    );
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

    const htmlFile = storedPath(
      pathService,
      pageDir,
      manifestRecord.html,
      "index.html",
    );
    const html = yield* readStoredBytes(pageDir, activationName, htmlFile);

    return {
      html,
      resources,
      packages: manifestRecord.layer?.packages ?? [],
      hasLayerPackages: manifestRecord.layer?.packages !== undefined,
      manifestBytes,
      digest: sha256Digest(manifestBytes),
    };
  },
);

/**
 * Load one stored revision together with its parsed `SourceDocument`, composed
 * captured vocabulary, and `SourceReading`.
 */
export const loadRevision = Effect.fn("revisions.loadRevision")(function* (
  pageDir: string,
  revision: number,
  preloadedEvents?: ReadonlyArray<EventRecord>,
): Effect.fn.Return<
  LoadedRevision,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const events =
    preloadedEvents ??
    parseEvents(
      yield* fs
        .readFile(pathService.join(pageDir, EVENTS_FILE))
        .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed(new Uint8Array(0)))),
    );
  const revEvent = revisionEvents(events).get(revision);
  if (revEvent === undefined || revEvent.activation === undefined) {
    return yield* new RefusedError({ reason: `unknown revision r${revision}` });
  }
  const artifact = yield* readRevisionArtifact(pageDir, revision, events);
  const packages = yield* readLayerPackages({ packages: artifact.packages }, pageDir);
  const rawPageRegistryBytes = artifact.resources.get(PAGE_DECLARATIONS)?.data;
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
  const htmlDecoded = decodeUtf8Strict(artifact.html);
  if (Result.isFailure(htmlDecoded)) {
    return yield* pageUnreadable(
      `revision r${revision} HTML is not UTF-8: ${htmlDecoded.failure}`,
      pageDir,
    );
  }
  const document = parseSourceDocument(htmlDecoded.success);
  const htmlHex = sha256Digest(artifact.html).replace(/^sha256:/, "");
  return {
    revision,
    name: revEvent.activation,
    activatedAt: revEvent.ts ?? "",
    htmlRelPath: `${REVISIONS_DIR}/${htmlHex}.html`,
    executable: executableIdentity(document, artifact),
    artifact,
    reading: createSourceReading(document, composed.registry),
  };
});
