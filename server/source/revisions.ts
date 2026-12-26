/**
 * Candidate artifact capture, stored revision reading, revision caching, and
 * pure revision/version indexing.
 */
import {
  Cache,
  Context,
  Data,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import type { ServedRevision } from "../../browser/types/contract";
import { fsyncDirectories, systemErrorMessage } from "../platform/fs-ops";
import {
  RefusedError,
  type StructuredFinding,
  formatFindingText,
  toStructuredFinding,
} from "../platform/refusals";
import { type EventRecord, parseEvents } from "../records/events";
import {
  EVENTS_FILE,
  REVISION_NAME_RE,
  REVISIONS_DIR,
  atomicReplaceFiles,
  canonicalPath,
  isAbsentError,
  isWithinDir,
  statIfExists,
  walkDirectoryFiles,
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
import {
  type ComposedPage,
  HTML_NAME_RE,
  LAYER_FILE,
  composePageFromSnapshots,
  orLayerUnavailable,
  packageStamp,
  readLayerPackages,
} from "./layer";
import { layerServedPaths, readPublicModules } from "./layer-sheets";
import { type SourceReading, createSourceReading } from "./reading";
import { isElementName } from "./registry";
import {
  CAPTURED_KEEPS,
  MEDIA_DIR,
  SERVED_MEDIA_RE,
  authoredImports,
  captureFinding,
  decodeUtf8Strict,
  dependencyReference,
  formatFindingsMessage,
  posixExtname,
  resolveDependency,
  resourceType,
} from "./urls";

const PAGE_DECLARATIONS = "/page/registry.json";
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

// --- Pure log-based revision & version descriptors ---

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

/** The newest revision, for work that a page without one refuses. */
export const requireRevision = Effect.fn("revisions.requireRevision")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
): Effect.fn.Return<number, RefusedError, Path.Path> {
  const revision = latestRevision(events);
  if (revision !== null) return revision;
  const pathService = yield* Path.Path;
  return yield* new RefusedError({
    reason: `no active revision; write ${pathService.join(pageDir, "index.html")} first`,
  });
});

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
 * revision.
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

const cssSyntaxRefusal = (err: CssFinding): StructuredFinding => ({
  code: err.code,
  severity: err.severity,
  refuses: true,
  values: { ...err.values },
  said: err.text,
  keeps: CAPTURED_KEEPS,
  text: formatFindingText(err.text, CAPTURED_KEEPS),
});

export const pageUnreadable = (
  reason: string,
  pageDir: string,
  options?: { readonly damaged?: boolean | undefined },
): RefusedError => {
  const repair = options?.damaged
    ? "The next hook after the repair hands over what the user said there."
    : "If an earlier Leaf wrote the page, make it again at the address the " +
      "user has, carrying over what they decided and what is still open. Its " +
      "new log holds no answers, so a question they answered asks them again, " +
      "whatever pick the page shows, until you retire it " +
      "(`references/authoring-questions.md`). Start no thread for one they " +
      `resolved. Move ${pageDir} to an unused name, which ends its server. Write ` +
      `the page at ${pageDir}, with the old ` +
      "`drafts@*.json` copied in. It holds words the user hasn't sent, so leave " +
      "them out of the page and your messages. Then " +
      `run \`leaf server start ${pageDir} --port PORT\`, with the port in the old ` +
      "`service@*.json`, and check that `leaf page state` lists under " +
      "`questions` only what is still open.";
  return new RefusedError({
    reason:
      `Leaf can't read the page: ${reason}. ` +
      `\`leaf page events ${pageDir}\` still prints its log. ${repair}`,
  });
};

const dedupFindings = (
  findings: ReadonlyArray<StructuredFinding>,
): ReadonlyArray<StructuredFinding> => {
  const seen = new Set<string>();
  const out: Array<StructuredFinding> = [];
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
  refused?: Array<StructuredFinding>,
): ReadonlyArray<string> => {
  const problems: Array<StructuredFinding> = [];
  const edges: Array<string> = [];

  if (mime === "application/javascript" && logicalPath.startsWith("/page/")) {
    const result = authoredImports(data, logicalPath, publicModules);
    problems.push(...result.findings);
    edges.push(...result.imports);
  } else if (mime === "text/css" && logicalPath.startsWith("/page/")) {
    const decoded = decodeUtf8Strict(data);
    if (Result.isFailure(decoded)) {
      problems.push(captureFinding("css-not-utf8", { file: logicalPath }));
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

const listPageFiles = Effect.fn("revisions.listPageFiles")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const entries = yield* walkDirectoryFiles(pathService.join(pageDir, "page"));
  return entries.map((e) => `/page/${e.relPath}`);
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

export const captureLocalResource = Effect.fn("revisions.captureLocalResource")(
  function* (
    pageDir: string,
    logicalPath: string,
  ): Effect.fn.Return<
    Result.Result<CapturedResource, ReadonlyArray<StructuredFinding>>,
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
        return Result.fail([
          captureFinding("dependency-symlink", { file: logicalPath }),
        ]);
      }
    }

    if (logicalPath.startsWith(`/${MEDIA_DIR}/`)) {
      if (!SERVED_MEDIA_RE.test(logicalPath)) {
        return Result.fail([captureFinding("unserved-media", { ref: logicalPath })]);
      }
      const mediaInfo = yield* statIfExists(source);
      if (mediaInfo?.type !== "File") {
        return Result.fail([captureFinding("missing-media", { ref: logicalPath })]);
      }
    }

    const readResult = yield* fs.readFile(source).pipe(
      Effect.map(Result.succeed),
      Effect.catch((err) => Effect.succeed(Result.fail(systemErrorMessage(err)))),
    );
    if (Result.isFailure(readResult)) {
      return Result.fail([
        captureFinding("dependency-unreadable", {
          file: logicalPath,
          error: readResult.failure,
        }),
      ]);
    }

    return Result.succeed({
      data: readResult.success,
      mime: resourceType(logicalPath),
      digest: sha256Digest(readResult.success),
    });
  },
);

const scriptModules = (
  document: SourceDocument,
  publicModules: ReadonlySet<string>,
  refused: Array<StructuredFinding>,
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

const walkCandidateGraph = Effect.fn("revisions.walkCandidateGraph")(function* (
  pageDir: string,
  document: SourceDocument,
  { packages: selected, registry }: Pick<ComposedPage, "packages" | "registry">,
): Effect.fn.Return<
  {
    readonly resources: Map<string, CapturedResource>;
    readonly visited: Set<string>;
    readonly refused: Array<StructuredFinding>;
  },
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const [layerPaths, publicModules] = yield* Effect.all(
    [layerServedPaths(selected), readPublicModules()],
    { concurrency: "unbounded" },
  );
  const resources = new Map<string, CapturedResource>();
  const visited = new Set<string>();
  const refused: Array<StructuredFinding> = [];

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
        refused.push(captureFinding("stylesheet-type", { file: resolved.success }));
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
        layerPaths.has(target)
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

  return { resources, visited, refused };
});

/**
 * Discover every `/media/<name>` filename reached by `captureCandidateArtifact`'s
 * resource walk across `documents` (including samples, delivered CSS, `page/` files,
 * and `page/` `$modules`), so fixture preparation imports the exact set capture needs.
 */
export const discoverCandidateMedia = Effect.fn("revisions.discoverCandidateMedia")(
  function* (
    pageDir: string,
    documents: ReadonlyArray<SourceDocument>,
    composed: Pick<ComposedPage, "packages" | "registry">,
  ): Effect.fn.Return<
    ReadonlyArray<string>,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const mediaPrefix = `/${MEDIA_DIR}/`;
    const found = new Set<string>();
    for (const document of documents) {
      const { visited } = yield* walkCandidateGraph(pageDir, document, composed);
      for (const resourcePath of visited) {
        if (resourcePath.startsWith(mediaPrefix)) {
          found.add(resourcePath.slice(mediaPrefix.length));
        }
      }
    }
    return [...found].sort();
  },
);

/**
 * Capture a candidate page's complete local resource graph without executing
 * authored code.
 */
export const captureCandidateArtifact = Effect.fn("revisions.captureCandidateArtifact")(
  function* (
    pageDir: string,
    document: SourceDocument,
    composed: Pick<ComposedPage, "packages" | "registry">,
  ): Effect.fn.Return<
    RevisionArtifact,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const { resources, refused } = yield* walkCandidateGraph(
      pageDir,
      document,
      composed,
    );
    const { registry } = composed;

    if (refused.length > 0) {
      const unique = dedupFindings(refused);
      return yield* new RefusedError({
        reason: formatFindingsMessage(unique),
        findings: unique,
      });
    }

    const packages = registry.$layer.packages;
    const manifestResources: Record<string, string> = {};
    for (const [path, resource] of resources) {
      manifestResources[path] = resource.digest;
    }
    const manifest = canonicalJsonBytes({
      html: document.digest,
      layer: { packages },
      resources: manifestResources,
    });

    return {
      html: document.data,
      resources,
      packages,
      hasLayerPackages: true,
      manifestBytes: manifest,
      digest: sha256Digest(manifest),
    };
  },
);

// What an element or a stylesheet draws from a file, so its new bytes reach an open page
// by its address. Only a script reads any other type.
const DRAWN_TYPES = [
  "text/html",
  "text/css",
  "image/",
  "audio/",
  "video/",
  "font/",
  "application/pdf",
];

/**
 * Digest of inputs an open document cannot patch in place: among them, on a page with a
 * script, each file the script may read, such as JSON or CSV, since nothing tells it to
 * read the file again.
 */
export const executableIdentity = (
  document: SourceDocument,
  artifact: Pick<RevisionArtifact, "packages" | "hasLayerPackages" | "resources">,
): string => {
  const scripted = [...document.inlineScripts, ...document.externalScripts].some(
    ({ attrs }) => ["module", "classic"].includes(scriptKind(attrs)),
  );
  const modules: Record<string, string> = {};
  for (const [logical, resource] of artifact.resources) {
    const type = resourceType(logical);
    const data =
      logical.startsWith("/page/") &&
      !DRAWN_TYPES.some((drawn) => type.startsWith(drawn));
    if (type === "application/javascript" || (scripted && data)) {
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

/** Physical path to the stored revision manifest JSON for `activationName`. */
export const manifestPath = (
  pageDir: string,
  activationName: string,
  pathService: Path.Path,
): string => {
  const manifestHash = activationName.slice(activationName.indexOf("-") + 1);
  return pathService.join(pageDir, REVISIONS_DIR, `${manifestHash}.json`);
};

/**
 * Latest modification timestamp (in epoch nanoseconds) across the page's authored
 * source inputs (`index.html`, `layer.json`, and regular files under `page/`),
 * computed asynchronously via Effect `FileSystem`.
 */
export const revisionWritten = Effect.fn("revisions.revisionWritten")(function* (
  pageDir: string,
): Effect.fn.Return<
  bigint,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  let latest = 0n;
  const notePath = Effect.fnUntraced(function* (target: string) {
    const info = yield* statIfExists(target).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    if (info !== undefined && Option.isSome(info.mtime)) {
      const ns = BigInt(info.mtime.value.getTime()) * 1_000_000n;
      if (ns > latest) latest = ns;
    }
  });
  yield* notePath(pathService.join(pageDir, "index.html"));
  yield* notePath(pathService.join(pageDir, LAYER_FILE));
  const pageFiles = yield* walkDirectoryFiles(pathService.join(pageDir, "page"), {
    includeDotfiles: false,
  }).pipe(Effect.orElseSucceed(() => [] as const));
  for (const entry of pageFiles) {
    yield* notePath(entry.fullPath);
  }
  return latest;
});

/**
 * Durably write missing content-addressed files and the manifest for `name`
 * under `<pageDir>/revisions/` before its activation event lands in the log.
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
    yield* fsyncDirectories([pageDir, revDir]);
  }
  const held = new Map<string, Uint8Array>();
  held.set(
    storedPath(pathService, pageDir, sha256Digest(artifact.html), "index.html"),
    artifact.html,
  );
  for (const [logical, resource] of artifact.resources) {
    held.set(storedPath(pathService, pageDir, resource.digest, logical), resource.data);
  }
  const toWrite: Array<{ readonly path: string; readonly data: Uint8Array }> = [];
  for (const [filePath, data] of held) {
    if ((yield* statIfExists(filePath)) === undefined) {
      toWrite.push({ path: filePath, data });
    }
  }
  const manifestHash = name.slice(name.indexOf("-") + 1);
  toWrite.push({
    path: pathService.join(revDir, `${manifestHash}.json`),
    data: artifact.manifestBytes,
  });
  yield* atomicReplaceFiles(toWrite);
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

/** Unserved or missing `/media/...` references. */
export const unansweredMedia = Effect.fn("revisions.unansweredMedia")(function* (
  refs: Iterable<string>,
  pageDir: string,
): Effect.fn.Return<
  Array<StructuredFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const errors: Array<StructuredFinding> = [];
  for (const ref of [...new Set(refs)].sort()) {
    const parsed = URL.parse(ref, "https://page.invalid");
    const pathname = parsed !== null ? parsed.pathname : ref;
    if (!SERVED_MEDIA_RE.test(pathname)) {
      errors.push(captureFinding("unserved-media", { ref }));
    } else {
      const info = yield* statIfExists(pathService.join(pageDir, pathname.slice(1)));
      if (info?.type !== "File") {
        errors.push(captureFinding("missing-media", { ref }));
      }
    }
  }
  return errors;
});

/** CSS syntax + unanswered media errors for uncaptured message markup. */
export const uncapturedErrors = Effect.fn("revisions.uncapturedErrors")(function* (
  document: SourceDocument,
  pageDir: string,
  publicModules: ReadonlySet<string>,
): Effect.fn.Return<
  Array<StructuredFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const refused: Array<StructuredFinding> = [];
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

/**
 * `css-dropped` advice across `sheets`, excluding any sheet refused for a syntax
 * error whose later rules the parser misreads.
 */
export const sheetDrops = (
  sheets: Iterable<{
    readonly css: string;
    readonly sheet: string;
    readonly declarations: boolean;
  }>,
): Array<StructuredFinding> => {
  const found: Array<StructuredFinding> = [];
  for (const { css, sheet, declarations } of sheets) {
    const { syntaxErrors, drops } = analyzeCss(css, sheet, declarations);
    if (syntaxErrors.length === 0) found.push(...drops.map(toStructuredFinding));
  }
  return found;
};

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

const readStoredManifest = Effect.fnUntraced(function* (
  pageDir: string,
  activationName: string,
): Effect.fn.Return<
  {
    readonly manifestRecord: typeof StoredManifestSchema.Type;
    readonly manifestBytes: Uint8Array;
  },
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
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
  return { manifestRecord: decodedManifest.success, manifestBytes };
});

/** The HTML of the revision `events` activated last, or null where they activated none.
 *  Reads neither the files the revision captured nor its packages. */
export const readLatestHtml = Effect.fn("revisions.readLatestHtml")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
) {
  const pathService = yield* Path.Path;
  const revision = latestRevision(events);
  if (revision === null) return null;
  const activation = revisionEvents(events).get(revision)!.activation!;
  const { manifestRecord } = yield* readStoredManifest(pageDir, activation);
  const file = storedPath(pathService, pageDir, manifestRecord.html, "index.html");
  return new TextDecoder().decode(yield* readStoredBytes(pageDir, activation, file));
});

const readRevisionArtifactByActivation = Effect.fnUntraced(function* (
  pageDir: string,
  activationName: string,
): Effect.fn.Return<
  RevisionArtifact,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const { manifestRecord, manifestBytes } = yield* readStoredManifest(
    pageDir,
    activationName,
  );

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
    hasLayerPackages: manifestRecord.layer?.packages !== undefined,
    manifestBytes,
    digest: sha256Digest(manifestBytes),
  };
});

/** Build one revision's public `ServedRevision` descriptor. */
export const revisionDescriptor = (
  loaded: LoadedRevision,
  events: ReadonlyArray<EventRecord>,
): ServedRevision => ({
  revision: loaded.revision,
  version: stampedVersion(events, loaded.revision),
  url: `/revisions/${loaded.name}.html`,
  label: revisionLabels(events, [loaded.revision])[loaded.revision]!,
  executable: loaded.executable,
  activated_at: loaded.activatedAt,
});

const loadRevisionByActivation = Effect.fn("revisions.loadRevisionByActivation")(
  function* (
    pageDir: string,
    revision: number,
    activationName: string,
    activatedAt: string,
    vocabulary: RevisionCacheService["vocabulary"],
  ): Effect.fn.Return<
    LoadedRevision,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const artifact = yield* readRevisionArtifactByActivation(pageDir, activationName);
    const composed = yield* vocabulary(artifact, pageDir);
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
      name: activationName,
      activatedAt,
      htmlRelPath: `${REVISIONS_DIR}/${htmlHex}.html`,
      executable: executableIdentity(document, artifact),
      artifact,
      reading: createSourceReading(document, composed.registry),
    };
  },
);

/** Decode an artifact's captured `page/registry.json` and sorted `page/widgets/*.js` paths. */
export const artifactVocabularyInputs = (
  artifact: RevisionArtifact,
  pageDir: string,
): Effect.Effect<
  {
    readonly declarations: string | undefined;
    readonly widgets: ReadonlyArray<string>;
  },
  RefusedError
> =>
  Effect.gen(function* () {
    const declared = artifact.resources.get(PAGE_DECLARATIONS)?.data;
    const declarations =
      declared === undefined ? Result.succeed(undefined) : decodeUtf8Strict(declared);
    if (Result.isFailure(declarations)) {
      return yield* pageUnreadable(
        `page/registry.json is not UTF-8: ${declarations.failure}`,
        pageDir,
      );
    }
    return {
      declarations: declarations.success,
      widgets: [...artifact.resources.keys()]
        .filter((p) => PAGE_WIDGET_LOGICAL_RE.test(p))
        .map((p) => p.slice(1))
        .sort(),
    };
  });

class VocabularyKey extends Data.Class<{
  /** Where a package chosen by path is found, or null where each is chosen by name. */
  readonly pageDir: string | null;
  readonly pkgStamp: string;
  readonly packages: string;
  readonly declarations: string | undefined;
  readonly widgets: string;
}> {}

const composeVocabulary = Effect.fn("revisions.composeVocabulary")(function* (
  key: VocabularyKey,
) {
  const packageNames = JSON.parse(key.packages) as ReadonlyArray<string>;
  return yield* composePageFromSnapshots({
    packages: yield* readLayerPackages({ packages: packageNames }, key.pageDir ?? ""),
    packageNames,
    rawPageRegistry: key.declarations,
    pageRegistryPath: "page/registry.json",
    pageWidgets: JSON.parse(key.widgets) as ReadonlyArray<string>,
    layerPath: LAYER_FILE,
  }).pipe(orLayerUnavailable);
});

class RevisionCacheKey extends Data.Class<{
  readonly pageDir: string;
  readonly revision: number;
  readonly activationName: string;
  readonly activatedAt: string;
  readonly pkgStamp: string;
}> {}

export interface RevisionCacheService {
  readonly load: (
    pageDir: string,
    revision: number,
    events: ReadonlyArray<EventRecord>,
  ) => Effect.Effect<
    LoadedRevision,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  >;
  /** The vocabulary `artifact` is read in, which revisions of the same packages and page
   *  declarations share. */
  readonly vocabulary: (
    artifact: RevisionArtifact,
    pageDir: string,
  ) => Effect.Effect<
    ComposedPage,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  >;
}

/**
 * Look up `key` in `cache`, invalidating failed entries. On `RefusedError`
 * (e.g. a package removed under a running server), return the last cached entry
 * matching `sameTarget(cachedKey, key)` so open tabs stay readable and writable
 * while valid package replacements still refresh immediately.
 */
export const cacheGetOrLast = <K, A, E, R>(
  cache: Cache.Cache<K, A, E, R>,
  key: K,
  sameTarget: (cachedKey: K, requestedKey: K) => boolean,
): Effect.Effect<A, E, R> =>
  Cache.get(cache, key).pipe(
    Effect.tapError(() => Cache.invalidate(cache, key)),
    Effect.catchIf(
      (err): err is Extract<E, RefusedError> => err instanceof RefusedError,
      (err) =>
        Cache.entries(cache).pipe(
          Effect.flatMap((entries) => {
            let match: A | undefined;
            for (const [cachedKey, value] of entries) {
              if (sameTarget(cachedKey, key)) match = value;
            }
            return match !== undefined ? Effect.succeed(match) : Effect.fail(err);
          }),
        ),
    ),
  );

/**
 * Scoped Effect `Cache` for parsed revisions and their composed vocabularies,
 * keyed structurally by `(pageDir, revision, activationName, activatedAt,
 * pkgStamp)` so any package file edit invalidates the cached composed registry
 * with zero mutable lookup side maps.
 *
 * @effect-expect-leaking FileSystem | Path
 */
export class RevisionCache extends Context.Service<
  RevisionCache,
  RevisionCacheService
>()("leaf/RevisionCache") {
  static readonly layer: Layer.Layer<RevisionCache> = Layer.effect(
    RevisionCache,
    Effect.gen(function* () {
      // Content-addressed `activationName` maps immutably to its `layer.packages`.
      const manifestPackages = new Map<string, ReadonlyArray<string>>();
      const vocabularies = yield* Cache.make({
        capacity: 16,
        requireServicesAt: "lookup",
        lookup: composeVocabulary,
      });

      const vocabulary: RevisionCacheService["vocabulary"] = Effect.fn(
        "RevisionCache.vocabulary",
      )(function* (artifact, pageDir) {
        const { declarations, widgets } = yield* artifactVocabularyInputs(
          artifact,
          pageDir,
        );
        const key = new VocabularyKey({
          pageDir: artifact.packages.every((name) => HTML_NAME_RE.test(name))
            ? null
            : pageDir,
          pkgStamp: yield* packageStamp(artifact.packages, pageDir),
          packages: JSON.stringify(artifact.packages),
          declarations,
          widgets: JSON.stringify(widgets),
        });
        return yield* cacheGetOrLast(
          vocabularies,
          key,
          (a, b) =>
            a.pageDir === b.pageDir &&
            a.packages === b.packages &&
            a.declarations === b.declarations &&
            a.widgets === b.widgets,
        );
      });

      const cache = yield* Cache.make({
        capacity: 64,
        requireServicesAt: "lookup",
        lookup: (key: RevisionCacheKey) =>
          loadRevisionByActivation(
            key.pageDir,
            key.revision,
            key.activationName,
            key.activatedAt,
            vocabulary,
          ),
      });

      const load: RevisionCacheService["load"] = Effect.fn("RevisionCache.load")(
        function* (pageDir, revision, events) {
          const resolvedPageDir = yield* canonicalPath(pageDir);
          const revEvent = revisionEvents(events).get(revision);
          if (revEvent === undefined || revEvent.activation === undefined) {
            return yield* new RefusedError({ reason: `unknown revision r${revision}` });
          }
          const manifestKey = `${resolvedPageDir}\0${revEvent.activation}`;
          let pkgs = manifestPackages.get(manifestKey);
          if (pkgs === undefined) {
            const { manifestRecord } = yield* readStoredManifest(
              resolvedPageDir,
              revEvent.activation,
            );
            pkgs = manifestRecord.layer?.packages ?? [];
            manifestPackages.set(manifestKey, pkgs);
          }
          const pkgStamp = yield* packageStamp(pkgs, resolvedPageDir);
          const key = new RevisionCacheKey({
            pageDir: resolvedPageDir,
            revision,
            activationName: revEvent.activation,
            activatedAt: revEvent.ts ?? "",
            pkgStamp,
          });
          return yield* Cache.get(cache, key).pipe(
            Effect.tapError(() => Cache.invalidate(cache, key)),
          );
        },
      );

      return { load, vocabulary };
    }),
  );
}

/**
 * Load one stored revision together with its parsed `SourceDocument`, composed
 * captured vocabulary, and `SourceReading` through `RevisionCache`.
 */
export const loadRevision = Effect.fn("revisions.loadRevision")(function* (
  pageDir: string,
  revision: number,
  preloadedEvents?: ReadonlyArray<EventRecord>,
): Effect.fn.Return<
  LoadedRevision,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const cache = yield* RevisionCache;
  const events =
    preloadedEvents ??
    parseEvents(
      yield* fs
        .readFile(pathService.join(pageDir, EVENTS_FILE))
        .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed(new Uint8Array(0)))),
    );
  return yield* cache.load(pageDir, revision, events);
});
