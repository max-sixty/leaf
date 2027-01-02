/**
 * Candidate artifact capture, stored revision reading, revision caching, and
 * pure revision/version indexing.
 */
import {
  Cache,
  Context,
  Duration,
  Effect,
  Equal,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Result,
  Schema,
} from "effect";
import { shellJoin } from "../platform/util";
import { isExecutableScript } from "../../browser/runtime/shared/script-kind";
import { fsyncDirectories, systemErrorMessage } from "../platform/fs-ops";
import {
  RefusedError,
  type SourceFinding,
  type StructuredFinding,
  formatFindingText,
  toStructuredFinding,
} from "../platform/refusals";
import { DRAFTS_RECORD } from "../records/drafts-record";
import { type EventRecord, parseEvents } from "../records/events";
import type { ServedRevision } from "../records/served-readings";
import {
  DRAFTS_FILE,
  EVENTS_FILE,
  REVISIONS_DIR,
  atomicReplaceFiles,
  canonicalPath,
  isAbsentError,
  isWithinDir,
  lstatIfExists,
  statIfExists,
  walkDirectoryFiles,
} from "../storage/files";
import { analyzeCss } from "./css";
import {
  type SourceDocument,
  annotationMode,
  canonicalJsonBytes,
  isPlainTextScriptAttrs,
  linksWithRel,
  parseSourceDocument,
  sha256Digest,
} from "./html";
import {
  type ComposedPage,
  LAYER_FILE,
  composePageFromSnapshots,
  orLayerUnavailable,
  orWithoutLost,
  packagesBase,
  packageStamp,
  readLayerPackages,
  servedModules,
} from "./layer";
import { layerServedPaths, readModuleJs, readPublicModules } from "./layer-sheets";
import { moduleFaults, type RunScript, scriptUse } from "./module-links";
import { type SourceReading, createSourceReading } from "./reading";
import { formatFindingsMessage, isElementName, widgetAliases } from "./registry";
import {
  CAPTURED_KEEPS,
  MEDIA_DIR,
  SERVED_MEDIA_RE,
  captureFinding,
  decodeUtf8Strict,
  dependencyReference,
  posixExtname,
  type ReadScript,
  readScript,
  resolveDependency,
  resourceReference,
  resourceType,
} from "./urls";
import { REVISION_NAME_RE, revisionDocument, versionDocument } from "./page-paths";

const PAGE_DECLARATIONS = "/page/registry.json";
const PAGE_WIDGET_LOGICAL_RE = /^\/page\/widgets\/lf-[^/]*\.js$/;

const textEncoder = new TextEncoder();

const StoredManifestSchema = Schema.fromJsonString(
  Schema.Struct({
    html: Schema.String,
    layer: Schema.Struct({ packages: Schema.Array(Schema.String) }),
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
  readonly manifestBytes: Uint8Array;
  readonly digest: string;
}

/** A capture of the saved source, with each thing in its scripts that no browser could
 *  load (`module-links.ts`). */
export interface CandidateArtifact extends RevisionArtifact {
  readonly faults: ReadonlyArray<StructuredFinding>;
}

export interface VersionDescriptor {
  readonly version: number;
  readonly revision: number;
  readonly url: string;
  readonly ts: string;
}

export interface LoadedRevision {
  readonly revision: number;
  readonly name: string;
  readonly activatedAt: string;
  readonly htmlRelPath: string;
  readonly reloadDigest: string;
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
): Effect.fn.Return<number, RefusedError> {
  const revision = latestRevision(events);
  if (revision !== null) return revision;
  return yield* new RefusedError({
    reason:
      `${pageDir} has no live revision yet: its index.html is missing or has an error, ` +
      `which \`${shellJoin("leaf", "page", "state", pageDir)}\` prints as \`source.error\``,
  });
});

const versionEvents = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyMap<number, Extract<EventRecord, { readonly kind: "version" }>> => {
  const byVersion = new Map<
    number,
    Extract<EventRecord, { readonly kind: "version" }>
  >();
  for (const event of events) {
    if (event.kind === "version") {
      byVersion.set(event.version, event);
    }
  }
  return byVersion;
};

/** Stamped version number -> revision number for every `version` event. */
export const versionRevisions = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyMap<number, number> => {
  const map = new Map<number, number>();
  for (const [version, event] of versionEvents(events)) {
    map.set(version, event.revision);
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

/** Every stamped version, its revision, address, and stamp time, sorted by version. */
export const versionDescriptors = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyArray<VersionDescriptor> =>
  [...versionEvents(events).values()]
    .sort((a, b) => a.version - b.version)
    .map((event) => ({
      version: event.version,
      revision: event.revision,
      url: `/${versionDocument(event.version)}`,
      ts: event.ts,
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
      labels[rev] = earlier >= 0 ? `Edited since v${newest[earlier]!}` : "Unnumbered";
    }
  }
  return labels;
};

// --- Artifact capture & stored revision materialization ---

const captureRefusal = (err: SourceFinding): StructuredFinding => {
  const structured = toStructuredFinding(err);
  return {
    ...structured,
    refuses: true,
    keeps: CAPTURED_KEEPS,
    text: formatFindingText(structured.said, CAPTURED_KEEPS),
  };
};

const hasUnreadableDrafts = Effect.fnUntraced(function* (
  pageDir: string,
): Effect.fn.Return<boolean, never, FileSystem.FileSystem | Path.Path> {
  const pathService = yield* Path.Path;
  return yield* DRAFTS_RECORD.readStrict(pathService.join(pageDir, DRAFTS_FILE)).pipe(
    Effect.as(false),
    Effect.orElseSucceed(() => true),
  );
});

export const pageUnreadable = Effect.fn("revisions.pageUnreadable")(function* (
  reason: string,
  pageDir: string,
  options?: {
    readonly damaged?: boolean | undefined;
    readonly unreadableDrafts?: boolean | undefined;
  },
): Effect.fn.Return<never, RefusedError, FileSystem.FileSystem | Path.Path> {
  let repair: string;
  if (options?.damaged) {
    repair = "The next hook after the repair hands over what the user said there.";
  } else {
    const unreadableDrafts =
      options?.unreadableDrafts ?? (yield* hasUnreadableDrafts(pageDir));
    const draftsStep = unreadableDrafts
      ? "leaving the old `drafts.json` in the moved directory rather than copying it in. " +
        "It holds words the user hasn't sent, so tell them where it is rather than " +
        "reading it or putting those words in the page or your messages. Then "
      : "with the old `drafts.json` copied in. It holds words the user hasn't sent, so " +
        "leave them out of the page and your messages. Then ";
    repair =
      "If an earlier Leaf wrote the page, make it again at the address the " +
      "user has, carrying over what they decided and what is still open. Its " +
      "new log holds no answers, so a question they answered asks them again, " +
      "whatever pick the page shows, until you retire it " +
      "(`references/authoring-questions.md`). Start no thread for one they " +
      `resolved. Move ${pageDir} to an unused name, which ends its server. Run ` +
      `\`${shellJoin("leaf", "page", "init", pageDir)}\` and write the page there, ` +
      draftsStep +
      `run \`${shellJoin("leaf", "server", "start", pageDir, "--port", "PORT")}\`, with the port in the old ` +
      "`service.json`, and check that `leaf page state` lists under " +
      "`questions` only what is still open.";
  }
  return yield* new RefusedError({
    reason:
      `Leaf can't read the page: ${reason}. ` +
      `\`${shellJoin("leaf", "page", "events", pageDir)}\` still prints its log. ${repair}`,
  });
});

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

const importTargets = ({ imports }: ReadScript): ReadonlyArray<string> =>
  imports.flatMap(({ target }) => target ?? []);

const resourceDependencies = (
  logicalPath: string,
  data: Uint8Array,
  mime: string,
  publicModules: ReadonlySet<string>,
  refused: Array<StructuredFinding>,
  scripts: Map<string, ReadScript>,
): ReadonlyArray<string> => {
  const problems: Array<StructuredFinding> = [];
  const edges: Array<string> = [];

  if (mime === "application/javascript" && logicalPath.startsWith("/page/")) {
    const { script, findings } = readScript(data, logicalPath, publicModules);
    problems.push(...findings);
    if (script !== null) {
      edges.push(...importTargets(script));
      scripts.set(logicalPath, script);
    }
  } else if (mime === "text/css" && logicalPath.startsWith("/page/")) {
    const decoded = decodeUtf8Strict(data);
    if (Result.isFailure(decoded)) {
      problems.push(captureFinding("css-not-utf8", { file: logicalPath }));
    } else {
      const analysis = analyzeCss(decoded.success, logicalPath, false);
      for (const err of analysis.syntaxErrors) {
        problems.push(captureRefusal(err));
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

  refused.push(...problems);
  return [...new Set(edges)];
};

const listPageFiles = Effect.fn("revisions.listPageFiles")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const entries = yield* walkDirectoryFiles(pathService.join(pageDir, "page"));
  const widgetFiles: Array<string> = [];
  const otherFiles: Array<string> = [];
  for (const entry of entries) {
    if (entry.relPath.startsWith("widgets/")) {
      widgetFiles.push(entry.relPath);
    } else {
      otherFiles.push(`/page/${entry.relPath}`);
    }
  }
  const widgets = yield* servedModules(pathService.join(pageDir, "page"), widgetFiles);
  return [...otherFiles, ...[...widgets.keys()].map((rel) => `/page/${rel}`)];
});

/** The page's own file that `pathname` names, which it serves with or without `page/`. */
export const pageFilePath = (pathname: string): string =>
  pathname.startsWith("/page/") ? pathname : `/page${pathname}`;

const isPageFile = Effect.fnUntraced(function* (pageDir: string, pathname: string) {
  const pathService = yield* Path.Path;
  return (
    (yield* statIfExists(pathService.join(pageDir, pageFilePath(pathname))))?.type ===
    "File"
  );
});

const mediaFileError = Effect.fnUntraced(function* (
  pageDir: string,
  pathname: string,
  ref = pathname,
): Effect.fn.Return<
  StructuredFinding | null,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (!SERVED_MEDIA_RE.test(pathname)) {
    return captureFinding("unserved-media", { ref });
  }
  const pathService = yield* Path.Path;
  const info = yield* statIfExists(pathService.join(pageDir, pathname.slice(1)));
  return info?.type === "File" ? null : captureFinding("missing-media", { ref });
});

const analyzeDeliveredSheets = (
  document: SourceDocument,
  publicModules: ReadonlySet<string>,
  refused: Array<StructuredFinding>,
): Array<string> => {
  const resolvedRefs: Array<string> = [];
  for (const sheet of document.deliveredSheets()) {
    const analysis = analyzeCss(sheet.css, sheet.sheet, sheet.declarations);
    for (const err of analysis.syntaxErrors) {
      refused.push(captureRefusal(err));
    }
    for (const specifier of analysis.references) {
      const resolved = resolveDependency(specifier, "/index.html", publicModules);
      if (Result.isFailure(resolved)) {
        refused.push(resolved.failure);
      } else if (resolved.success !== null) {
        resolvedRefs.push(resolved.success);
      }
    }
  }
  return resolvedRefs;
};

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
    const strips =
      /^\/page\/widgets\/.*\.js$/.test(logicalPath) &&
      !logicalPath.endsWith(".d.js") &&
      (yield* lstatIfExists(source)) === undefined;
    const diskSource = strips ? `${source.slice(0, -3)}.ts` : source;
    const rootName = logicalPath.startsWith("/page/") ? "page" : MEDIA_DIR;
    const root = pathService.join(pageDir, rootName);

    if (logicalPath.startsWith("/page/") || logicalPath.startsWith(`/${MEDIA_DIR}/`)) {
      const canonicalPage = yield* canonicalPath(pageDir);
      const canonicalRoot = yield* canonicalPath(root);
      const canonicalSource = yield* canonicalPath(diskSource);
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
      const mediaErr = yield* mediaFileError(pageDir, logicalPath);
      if (mediaErr !== null) return Result.fail([mediaErr]);
    }

    const readResult = yield* Effect.result(
      strips ? readModuleJs(diskSource) : fs.readFile(source),
    );
    if (Result.isFailure(readResult)) {
      const err = readResult.failure;
      return Result.fail(
        err._tag === "RefusedError"
          ? err.findings!.map(captureRefusal)
          : [
              captureFinding("dependency-unreadable", {
                file: logicalPath,
                error: systemErrorMessage(err),
              }),
            ],
      );
    }

    return Result.succeed({
      data: readResult.success,
      mime: resourceType(logicalPath),
      digest: sha256Digest(readResult.success),
    });
  },
);

/** The scripts a document runs. */
const runScripts = (
  document: SourceDocument,
  publicModules: ReadonlySet<string>,
  refused: Array<StructuredFinding>,
): Array<RunScript> => {
  const run: Array<RunScript> = [];
  for (const { attrs, body, line } of document.inlineScripts) {
    const use = scriptUse(attrs);
    if (use === null) continue;
    const bytes = textEncoder.encode(body);
    const { script, findings } = readScript(bytes, "/index.html", publicModules, use);
    refused.push(...findings);
    if (script !== null) run.push({ script, use, line });
  }
  for (const { attrs } of document.externalScripts) {
    const use = scriptUse(attrs);
    if (use === null) continue;
    const resolved = resolveDependency(attrs.src ?? "", "/index.html", publicModules, {
      module: true,
    });
    if (Result.isFailure(resolved)) refused.push(resolved.failure);
    else if (resolved.success !== null) run.push({ script: resolved.success, use });
  }
  return run;
};

/**
 * Capture a candidate page's complete local resource graph without executing
 * authored code.
 */
export const captureCandidateArtifact = Effect.fn("revisions.captureCandidateArtifact")(
  function* (
    pageDir: string,
    document: SourceDocument,
    { packages: selected, registry }: Pick<ComposedPage, "packages" | "registry">,
  ): Effect.fn.Return<
    CandidateArtifact,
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
    const held = new Map<string, ReadScript>();
    const scripts: Array<RunScript> = [];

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
          held,
        );
        for (let i = edges.length - 1; i >= 0; i--) {
          pending.push(edges[i]!);
        }
      }
    });

    const aliases = widgetAliases(registry);
    for (const module of Object.values(aliases)) {
      if (module.startsWith("/page/")) yield* captureGraph(module);
    }

    const entries: Array<string> = [];
    const documents: Array<SourceDocument> = [document];
    for (let i = 0; i < documents.length; i++) {
      const authored = documents[i]!;
      for (const sample of authored.samples) {
        documents.push(sample.document);
      }
      scripts.push(...runScripts(authored, publicModules, refused));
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

    entries.push(...analyzeDeliveredSheets(document, publicModules, refused));

    for (const { script } of scripts) {
      if (typeof script === "string") entries.push(script);
      else entries.push(...importTargets(script));
    }
    for (const entry of entries) {
      yield* captureGraph(entry);
    }
    for (const pageFile of yield* listPageFiles(pageDir)) {
      yield* captureGraph(pageFile);
    }
    const faults = yield* moduleFaults({
      scripts,
      aliases,
      held,
      resources,
      publicModules,
      layerPaths,
    });

    const unique = dedupFindings([...refused, ...faults]);
    if (refused.length > 0) {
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
      manifestBytes: manifest,
      digest: sha256Digest(manifest),
      faults: unique,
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
export const reloadDigest = (
  document: SourceDocument,
  artifact: Pick<RevisionArtifact, "packages" | "resources">,
): string => {
  const scripted = [...document.inlineScripts, ...document.externalScripts].some(
    ({ attrs }) => isExecutableScript(attrs),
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
      packages: artifact.packages,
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
  toWrite.push({
    path: manifestPath(pageDir, name, pathService),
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
  const manifestFile = manifestPath(pageDir, activationName, pathService);
  const manifestBytes = yield* readStoredBytes(pageDir, activationName, manifestFile);
  return sha256Digest(manifestBytes);
});

/** Each reference that the page would answer with nothing: a file outside it, or one its
 *  media lacks. One to another server is that server's to answer. */
export const unansweredMedia = Effect.fn("revisions.unansweredMedia")(function* (
  refs: Iterable<string>,
  pageDir: string,
): Effect.fn.Return<
  Array<StructuredFinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const errors: Array<StructuredFinding> = [];
  for (const ref of [...new Set(refs)].sort()) {
    const local = resourceReference(ref, "/index.html");
    const pathname = Result.isSuccess(local) ? local.success : ref;
    if (pathname === null || (yield* isPageFile(pageDir, pathname))) continue;
    const err = yield* mediaFileError(pageDir, pathname, ref);
    if (err !== null) errors.push(err);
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
  const refs = new Set<string>(document.resourceRefs);
  for (const target of analyzeDeliveredSheets(document, publicModules, refused)) {
    if (target.startsWith(`/${MEDIA_DIR}/`)) refs.add(target);
  }
  refused.push(...(yield* unansweredMedia(refs, pageDir)));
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
  const manifestFile = manifestPath(pageDir, activationName, pathService);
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

/** What one revision's document and its words' vocabulary are read from, for a reader of
 *  many revisions (`page-history.ts`): `document` and `packages` name their contents, so
 *  a reader that holds the same name already has the same reading. */
export const storedDocument = Effect.fn("revisions.storedDocument")(function* (
  pageDir: string,
  activation: string,
) {
  const pathService = yield* Path.Path;
  const cache = yield* RevisionCache;
  const { manifestRecord } = yield* readStoredManifest(pageDir, activation);
  const { html, layer, resources } = manifestRecord;
  return {
    document: html,
    packages: JSON.stringify([
      layer.packages,
      resources[PAGE_DECLARATIONS],
      Object.keys(resources).filter((path) => PAGE_WIDGET_LOGICAL_RE.test(path)),
    ]),
    readHtml: Effect.map(
      readStoredBytes(
        pageDir,
        activation,
        storedPath(pathService, pageDir, html, "index.html"),
      ),
      (bytes) => new TextDecoder().decode(bytes),
    ),
    readRegistry: readRevisionArtifactByActivation(pageDir, activation).pipe(
      Effect.flatMap((artifact) => cache.vocabulary(artifact, pageDir)),
      Effect.map(({ registry }) => registry),
    ),
  };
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
    packages: manifestRecord.layer.packages,
    manifestBytes,
    digest: sha256Digest(manifestBytes),
  };
});

const PAGE_DOCUMENTS_KEPT = 16;
const pageDocuments = new Map<string, SourceDocument>();

/** A page's HTML parsed once for its check, its stored revision and its delivery. */
export const pageDocument = (html: string): SourceDocument => {
  const kept = pageDocuments.get(html);
  if (kept !== undefined) return kept;
  const document = parseSourceDocument(html);
  pageDocuments.set(html, document);
  if (pageDocuments.size > PAGE_DOCUMENTS_KEPT) {
    pageDocuments.delete(pageDocuments.keys().next().value!);
  }
  return document;
};

/** Build one revision's public `ServedRevision` descriptor. */
export const revisionDescriptor = (
  loaded: LoadedRevision,
  events: ReadonlyArray<EventRecord>,
): ServedRevision => ({
  revision: loaded.revision,
  version: stampedVersion(events, loaded.revision),
  url: `/${revisionDocument(loaded.name)}`,
  label: revisionLabels(events, [loaded.revision])[loaded.revision]!,
  reload_digest: loaded.reloadDigest,
  activated_at: loaded.activatedAt,
});

/** Build a `LoadedRevision` from an already-parsed `SourceReading` and `RevisionArtifact`. */
export const buildLoadedRevision = (
  params: Omit<LoadedRevision, "htmlRelPath" | "reloadDigest">,
): LoadedRevision => ({
  ...params,
  htmlRelPath: `${REVISIONS_DIR}/${params.reading.document.digest.slice("sha256:".length)}.html`,
  reloadDigest: reloadDigest(params.reading.document, params.artifact),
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
    const document = pageDocument(htmlDecoded.success);
    return buildLoadedRevision({
      revision,
      name: activationName,
      activatedAt,
      artifact,
      reading: createSourceReading(document, composed.registry),
    });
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
  RefusedError,
  FileSystem.FileSystem | Path.Path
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

interface VocabularyKey {
  /** Where a package chosen by path is found, or null where each is chosen by name. */
  readonly pageDir: string | null;
  readonly pkgStamp: string;
  readonly packages: ReadonlyArray<string>;
  readonly declarations: string | undefined;
  readonly widgets: ReadonlyArray<string>;
}

const composeVocabulary = Effect.fn("revisions.composeVocabulary")(function* (
  key: VocabularyKey,
) {
  return yield* composePageFromSnapshots({
    packages: yield* readLayerPackages({ packages: key.packages }, key.pageDir ?? ""),
    packageNames: key.packages,
    rawPageRegistry: key.declarations,
    pageRegistryPath: "page/registry.json",
    pageWidgets: key.widgets,
    layerPath: LAYER_FILE,
  }).pipe(orLayerUnavailable);
});

interface RevisionCacheKey {
  readonly pageDir: string;
  readonly revision: number;
  readonly activationName: string;
  readonly activatedAt: string;
  readonly pkgStamp: string;
}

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

/** Keep successful cache entries indefinitely and drop failures immediately. */
export const keepSuccess = <A, E>(exit: Exit.Exit<A, E>): Duration.Duration =>
  Exit.isFailure(exit) ? Duration.zero : Duration.infinity;

/**
 * Look up `key` in `cache` (built with `keepSuccess` so failures aren't
 * retained). On `RefusedError` (e.g. a package removed under a running server),
 * return the last cached entry matching `sameTarget(cachedKey, key)` so open
 * tabs stay readable and writable while valid package replacements still
 * refresh immediately.
 */
export const cacheGetOrLast = <K, A, E, R>(
  cache: Cache.Cache<K, A, E, R>,
  key: K,
  sameTarget: (cachedKey: K, requestedKey: K) => boolean,
): Effect.Effect<A, E, R> =>
  Cache.get(cache, key).pipe(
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
      const manifestPackages = yield* Cache.makeWith(
        ([pageDir, activationName]: readonly [
          pageDir: string,
          activationName: string,
        ]) =>
          Effect.map(
            readStoredManifest(pageDir, activationName),
            ({ manifestRecord }) => manifestRecord.layer.packages,
          ),
        {
          capacity: 256,
          requireServicesAt: "lookup",
          timeToLive: keepSuccess,
        },
      );
      const vocabularies = yield* Cache.makeWith(composeVocabulary, {
        capacity: 16,
        requireServicesAt: "lookup",
        timeToLive: keepSuccess,
      });

      const vocabulary: RevisionCacheService["vocabulary"] = Effect.fn(
        "RevisionCache.vocabulary",
      )(function* (artifact, pageDir) {
        const { declarations, widgets } = yield* artifactVocabularyInputs(
          artifact,
          pageDir,
        );
        return yield* orWithoutLost(
          artifact.packages,
          pageDir,
          Effect.fnUntraced(function* (packages) {
            const key: VocabularyKey = {
              pageDir: packagesBase(packages, pageDir),
              pkgStamp: yield* packageStamp(packages, pageDir),
              packages,
              declarations,
              widgets,
            };
            return yield* cacheGetOrLast(
              vocabularies,
              key,
              (a, b) =>
                a.pageDir === b.pageDir &&
                a.declarations === b.declarations &&
                Equal.equals(a.packages, b.packages) &&
                Equal.equals(a.widgets, b.widgets),
            );
          }),
        );
      });

      const cache = yield* Cache.makeWith(
        (key: RevisionCacheKey) =>
          loadRevisionByActivation(
            key.pageDir,
            key.revision,
            key.activationName,
            key.activatedAt,
            vocabulary,
          ),
        {
          capacity: 64,
          requireServicesAt: "lookup",
          timeToLive: keepSuccess,
        },
      );

      const load: RevisionCacheService["load"] = Effect.fn("RevisionCache.load")(
        function* (pageDir, revision, events) {
          const resolvedPageDir = yield* canonicalPath(pageDir);
          const revEvent = revisionEvents(events).get(revision);
          if (revEvent === undefined || revEvent.activation === undefined) {
            return yield* new RefusedError({ reason: `unknown revision r${revision}` });
          }
          const pkgs = yield* Cache.get(manifestPackages, [
            resolvedPageDir,
            revEvent.activation,
          ]);
          const pkgStamp = yield* packageStamp(pkgs, resolvedPageDir);
          const key: RevisionCacheKey = {
            pageDir: resolvedPageDir,
            revision,
            activationName: revEvent.activation,
            activatedAt: revEvent.ts ?? "",
            pkgStamp,
          };
          return yield* Cache.get(cache, key);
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
