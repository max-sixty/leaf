/**
 * Serving browser runtime, prepared kernel selection, frozen layer execution
 * identity, and candidate/sample artifact capture.
 *
 * Reads the serving Leaf's browser runtime, compiled kernel
 * (when current), bundled package assets, and render probes once at
 * `ServingRuntime.layer` construction so live plugin upgrades cannot break open
 * documents.
 */
import {
  Cache,
  Context,
  Effect,
  Equal,
  FileSystem,
  Hash,
  Layer,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import type { ChildProcessSpawner } from "effect/process";
import { compiledFolder } from "../platform/compiled";
import { RefusedError } from "../platform/refusals";
import { hashKernelInputsFromFs, readShipped } from "../platform/shipped-js";
import { servedNames } from "../platform/ts-names";
import {
  canonicalJsonBytes,
  parseSourceDocument,
  sha256Digest,
  type SourceDocument,
} from "../source/html";
import {
  composePageFromSnapshots,
  INSTRUCTIONS_DIR,
  isShippedPackage,
  LAYER_FILE,
  orLayerUnavailable,
  type PackageSnapshot,
  packagesBase,
  packageStamp,
  type PayloadProvenance,
  installProvenance,
  readLayerPackages,
  readPackageFiles,
} from "../source/layer";
import {
  checkLayer,
  collectImportedSheets,
  expandCssSheet,
  KERNEL_ASSET_FILES,
  type LayerFileResource,
  readPackageBytes,
} from "../source/layer-sheets";
import { type ComposedRegistry, MODULES } from "../source/registry";
import {
  artifactVocabularyInputs,
  cacheGetOrLast,
  type CapturedResource,
  keepSuccess,
  reloadDigest,
  type RevisionArtifact,
} from "../source/revisions";
import {
  decodeUtf8Strict,
  MEDIA_DIR,
  posixNormPath,
  resourceType,
  safeUnquote,
} from "../source/urls";
import {
  canonicalPath,
  isAbsentError,
  isWithinDir,
  pluginRoot,
  statIfExists,
} from "../storage/files";

const textEncoder = new TextEncoder();

const RUNTIME_ENTRY = "leaf.js";
const RUNTIME_DIRS = ["runtime", "vendor"] as const;
export const BROWSER_DIRS = ["runtime", "widgets", "vendor"] as const;
export const RENDER_PROBES_DIR = "probes";
export const LAYER_TOP_FILES = [
  "theme.css",
  "shadow.css",
  "chrome.css",
  "registry.json",
  "icon.svg",
] as const;

const KERNEL_BROWSER_FILES = [...KERNEL_ASSET_FILES, "registry.json"] as const;

const BROWSER_FACTS: ReadonlySet<string> = new Set([
  "$languages",
  "$layer",
  "$modules",
  "$reactions",
  "$states",
]);
const AGENT_WORDS: ReadonlySet<string> = new Set([
  "description",
  "example",
  "instructions",
]);
const NAMING_TYPES: ReadonlySet<string> = new Set([
  "text/html",
  "text/css",
  "image/svg+xml",
  "application/javascript",
]);
const NAME_RE = /[^\s"'`(),;=<>?#&\\]+/g;

export type ServingResource = LayerFileResource;

export interface ExecutingArtifact {
  readonly artifact: RevisionArtifact;
  readonly document: SourceDocument;
  readonly resources: ReadonlyMap<string, ServingResource>;
  /** Local package copies under `<pageDir>/package-copies/...` frozen for child samples. */
  readonly packageCopies: ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>;
  readonly identity: string;
  readonly layerIdentity: string;
  readonly layerDigest: string;
  readonly reloadDigest: string;
  readonly registry: ComposedRegistry;
  readonly browserRegistryBytes: Uint8Array;
  readonly widgetAliases: Readonly<Record<string, string>>;
  readonly marks: Readonly<Record<string, string>>;
  readonly pageDir: string;
}

export const filesIdentity = (files: ReadonlyMap<string, Uint8Array>): string => {
  const entries = [...files.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const hasher = new Bun.CryptoHasher("sha256");
  const lenBuf = new Uint8Array(8);
  const view = new DataView(lenBuf.buffer);
  for (const [name, data] of entries) {
    const encoded = textEncoder.encode(name);
    view.setUint32(0, encoded.byteLength, false);
    hasher.update(lenBuf.subarray(0, 4));
    hasher.update(encoded);
    view.setBigUint64(0, BigInt(data.byteLength), false);
    hasher.update(lenBuf);
    hasher.update(data);
  }
  return `sha256:${hasher.digest("hex")}`;
};

export const browserRegistry = (
  registry: ComposedRegistry,
): Record<string, unknown> => {
  const stripWords = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(stripWords);
    if (!Predicate.isObject(value)) return value;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (AGENT_WORDS.has(key) && typeof item === "string") continue;
      out[key] = stripWords(item);
    }
    return out;
  };
  const out: Record<string, unknown> = {};
  for (const [name, entry] of Object.entries(registry)) {
    if (name.startsWith("$")) {
      if (BROWSER_FACTS.has(name)) out[name] = entry;
    } else {
      out[name] = stripWords(entry);
    }
  }
  return out;
};

const computeMarks = (artifact: RevisionArtifact): Readonly<Record<string, string>> => {
  const held = new Map<string, string>();
  for (const [logicalPath, resource] of artifact.resources) {
    if (logicalPath.startsWith("/page/")) held.set(logicalPath, resource.digest);
  }
  const namedCache = new Map<string, ReadonlySet<string>>();
  const named = (logicalPath: string): ReadonlySet<string> => {
    const cached = namedCache.get(logicalPath);
    if (cached !== undefined) return cached;
    const resource = artifact.resources.get(logicalPath);
    if (resource === undefined || !NAMING_TYPES.has(resource.mime)) {
      const empty = new Set<string>();
      namedCache.set(logicalPath, empty);
      return empty;
    }
    const text = new TextDecoder("utf-8", { fatal: false }).decode(resource.data);
    const slash = logicalPath.lastIndexOf("/");
    const folder = slash > 0 ? logicalPath.slice(0, slash) : "/";
    const matches = new Set<string>();
    for (const match of text.matchAll(NAME_RE)) {
      const candidate = posixNormPath(`${folder}/${safeUnquote(match[0])}`);
      if (held.has(candidate)) matches.add(candidate);
    }
    namedCache.set(logicalPath, matches);
    return matches;
  };

  const marks: Record<string, string> = {};
  for (const logicalPath of held.keys()) {
    const mime = resourceType(logicalPath);
    if (mime === "application/javascript" || mime === "text/css") continue;
    const drawn: Array<string> = [logicalPath];
    const seen = new Set<string>([logicalPath]);
    if (mime === "text/html") {
      for (let i = 0; i < drawn.length; i++) {
        for (const ref of named(drawn[i]!)) {
          if (!seen.has(ref)) {
            seen.add(ref);
            drawn.push(ref);
          }
        }
      }
    }
    const payload: Record<string, string> = {};
    for (const at of drawn) payload[at] = held.get(at)!;
    marks[logicalPath] = sha256Digest(canonicalJsonBytes(payload)).slice(7, 19);
  }
  return marks;
};

const readServedTree = Effect.fn("servingRuntime.readServedTree")(function* (
  root: string,
  names: ReadonlyArray<string>,
  dirs: ReadonlyArray<string>,
  options?: {
    readonly shipped?: boolean;
    readonly skip?: ReadonlySet<string> | undefined;
  },
): Effect.fn.Return<
  ReadonlyMap<string, ServingResource>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const info = yield* statIfExists(root);
  if (info?.type !== "Directory") return new Map();

  const relFiles = yield* readPackageFiles(root, names, dirs, options);
  const included = relFiles.filter((rel) => !options?.skip?.has(`/${rel}`));
  const pairs = yield* Effect.forEach(
    included,
    Effect.fnUntraced(function* (rel: string) {
      const logical = `/${rel}`;
      if (rel.endsWith(".css")) {
        const expanded = yield* expandCssSheet(root, rel);
        return [
          logical,
          { data: textEncoder.encode(expanded), mime: "text/css" } as ServingResource,
        ] as const;
      }
      return [
        logical,
        {
          data: yield* readShipped(pathService.join(root, rel)),
          mime: resourceType(logical),
        } as ServingResource,
      ] as const;
    }),
    { concurrency: 16 },
  );
  return new Map(pairs);
});

const readProbes = Effect.fn("servingRuntime.readProbes")(function* (
  rootDir: string,
): Effect.fn.Return<
  ReadonlyMap<string, Uint8Array>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const probeRoot = pathService.join(rootDir, "server", "render", "render-probes");
  const entries = yield* fs.readDirectoryEntries(probeRoot);
  const probes = new Map<string, Uint8Array>();
  for (const name of servedNames(entries.map((entry) => entry.name))
    .filter((name) => name.endsWith(".js") && name !== "driver.js")
    .sort()) {
    probes.set(
      `/${RENDER_PROBES_DIR}/${name}`,
      yield* readShipped(pathService.join(probeRoot, name)),
    );
  }
  if (probes.size === 0) {
    return yield* new RefusedError({
      reason: `no render probes found in ${probeRoot}`,
    });
  }
  return probes;
});

const KernelBuildManifestSchema = Schema.fromJsonString(
  Schema.Struct({
    inputs: Schema.Record(Schema.String, Schema.String),
    replaces: Schema.Array(Schema.String),
  }),
);

const readKernelIfCurrent = Effect.fn("servingRuntime.readKernelIfCurrent")(function* (
  rootDir: string,
  assetsDir: string,
): Effect.fn.Return<
  {
    readonly kernel: ReadonlyMap<string, ServingResource> | undefined;
    readonly replaces: ReadonlySet<string>;
  },
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const inCopy = pathService.join(rootDir, "dist", "kernel");
  const inCache = pathService.join(
    compiledFolder(rootDir) ?? rootDir,
    "dist",
    "kernel",
  );
  // A sandbox may refuse to read the cache.
  const cached = yield* fs.exists(inCache).pipe(Effect.orElseSucceed(() => false));
  const kernelDir = cached ? inCache : inCopy;
  const text = yield* fs
    .readFileString(pathService.join(kernelDir, "kernel.json"))
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (text === undefined) return { kernel: undefined, replaces: new Set() };
  const decoded = Schema.decodeResult(KernelBuildManifestSchema)(text);
  if (Result.isFailure(decoded)) {
    return { kernel: undefined, replaces: new Set() };
  }
  const built = decoded.success;

  const currentInputs = yield* hashKernelInputsFromFs(assetsDir).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  if (currentInputs === undefined) return { kernel: undefined, replaces: new Set() };
  const builtKeys = Object.keys(built.inputs).sort();
  const currentKeys = Object.keys(currentInputs).sort();
  if (
    builtKeys.length !== currentKeys.length ||
    builtKeys.some(
      (key, idx) =>
        key !== currentKeys[idx] || built.inputs[key] !== currentInputs[key],
    )
  ) {
    return { kernel: undefined, replaces: new Set() };
  }

  const kernel = yield* readServedTree(kernelDir, [RUNTIME_ENTRY], ["runtime"]);
  return { kernel, replaces: new Set(built.replaces.map((rel) => `/${rel}`)) };
});

const collectLocalPackageCopies = Effect.fn("servingRuntime.collectLocalPackageCopies")(
  function* (
    packages: ReadonlyArray<PackageSnapshot>,
    canonicalPageDir: string | null,
  ): Effect.fn.Return<
    ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const pathService = yield* Path.Path;
    const out = new Map<string, ReadonlyMap<string, Uint8Array>>();
    if (canonicalPageDir === null) return out;
    const copiesDir = pathService.join(canonicalPageDir, "package-copies");
    for (const pkg of packages) {
      const canonicalPkg = yield* canonicalPath(pkg.root);
      if (!isWithinDir(canonicalPkg, copiesDir)) continue;
      const relDir = pathService
        .relative(canonicalPageDir, canonicalPkg)
        .replaceAll("\\", "/");
      const { bytes } = yield* readPackageBytes(pkg.root);
      out.set(relDir, bytes);
    }
    return out;
  },
);

/** What a page's browser receives of the package at `root`: every file but its instructions. */
const readBrowserFiles = (root: string, options?: { readonly shipped?: boolean }) =>
  Effect.map(
    readPackageBytes(root, options),
    ({ bytes }) =>
      new Map([...bytes].filter(([rel]) => !rel.startsWith(`${INSTRUCTIONS_DIR}/`))),
  );

const computeLayerIdentity = Effect.fn("servingRuntime.computeLayerIdentity")(
  function* (
    packages: ReadonlyArray<PackageSnapshot>,
  ): Effect.fn.Return<
    string,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const entries = new Map<string, Uint8Array>();
    for (const [index, pkg] of packages.entries()) {
      if (yield* isShippedPackage(pkg.root)) {
        entries.set(`${index}:${pkg.name}`, new Uint8Array(0));
      } else {
        const bytes = yield* readBrowserFiles(pkg.root);
        entries.set(`${index}:${pkg.name}`, textEncoder.encode(filesIdentity(bytes)));
      }
    }
    return filesIdentity(entries).slice(7, 23);
  },
);

interface LayerKey {
  readonly pageDir: string | null;
  readonly pkgStamp: string;
  readonly packages: ReadonlyArray<string>;
}

class ExecCacheKey implements Equal.Equal {
  readonly canonicalDir: string;
  readonly digest: string;
  readonly pkgStamp: string;
  readonly artifact: RevisionArtifact;

  constructor(
    canonicalDir: string,
    digest: string,
    pkgStamp: string,
    artifact: RevisionArtifact,
  ) {
    this.canonicalDir = canonicalDir;
    this.digest = digest;
    this.pkgStamp = pkgStamp;
    this.artifact = artifact;
  }

  [Equal.symbol](that: Equal.Equal): boolean {
    return (
      that instanceof ExecCacheKey &&
      this.canonicalDir === that.canonicalDir &&
      this.digest === that.digest &&
      this.pkgStamp === that.pkgStamp
    );
  }

  [Hash.symbol](): number {
    return Hash.structureKeys(this, ["canonicalDir", "digest", "pkgStamp"]);
  }
}

export interface ServingRuntimeService {
  readonly identity: string;
  /** Where this copy of Leaf came from, read once: a checkout asks Git three times. */
  readonly producer: Effect.Effect<PayloadProvenance>;
  readonly source: ReadonlyMap<string, ServingResource>;
  readonly probes: ReadonlyMap<string, Uint8Array>;
  readonly executing: (
    artifact: RevisionArtifact,
    pageDir: string,
  ) => Effect.Effect<ExecutingArtifact, RefusedError | PlatformError.PlatformError>;
  readonly executingByIdentity: (
    pageDir: string,
    identity: string,
  ) => Effect.Effect<ExecutingArtifact | undefined>;
  readonly layerMetadata: (
    pageDir: string,
    packages: ReadonlyArray<string>,
  ) => Effect.Effect<
    { readonly packages: ReadonlyArray<string>; readonly identity: string },
    RefusedError | PlatformError.PlatformError
  >;
}

const readRuntimeSnapshot = Effect.fn("servingRuntime.readRuntimeSnapshot")(function* (
  explicitRootDir?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const rootDir = explicitRootDir ?? (yield* pluginRoot());
  const assetsDir = yield* canonicalPath(pathService.join(rootDir, "browser"));
  const bundledPackagesDir = yield* canonicalPath(
    pathService.join(rootDir, "packages"),
  );

  // Check compiled kernel freshness from raw source hashes first so installed
  // copies skip reading and stripping replaced kernel `.ts` modules.
  const { kernel, replaces } = yield* readKernelIfCurrent(rootDir, assetsDir);
  const source = yield* readServedTree(assetsDir, [RUNTIME_ENTRY], RUNTIME_DIRS, {
    shipped: true,
    skip: kernel !== undefined ? replaces : undefined,
  });
  const kernelFileList = yield* readPackageFiles(
    assetsDir,
    KERNEL_BROWSER_FILES,
    ["widgets"],
    { shipped: true },
  );
  const kernelBrowserFiles = new Map<string, Uint8Array>(
    yield* Effect.forEach(
      kernelFileList,
      (rel) =>
        Effect.map(
          readShipped(pathService.join(assetsDir, rel)),
          (data) => [rel, data] as const,
        ),
      { concurrency: 16 },
    ),
  );
  yield* collectImportedSheets(assetsDir, kernelBrowserFiles);

  const identityInputs = new Map<string, Uint8Array>();
  for (const [logical, resource] of source) {
    identityInputs.set(logical, resource.data);
  }
  if (kernel !== undefined) {
    for (const [logical, resource] of kernel) {
      identityInputs.set(`kernel:${logical}`, resource.data);
    }
  }
  const kernelName = pathService.basename(assetsDir);
  for (const [rel, data] of kernelBrowserFiles) {
    identityInputs.set(`layer:/${kernelName}/${rel}`, data);
  }
  const pkgEntries = yield* fs
    .readDirectoryEntries(bundledPackagesDir)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
  const pkgNames = pkgEntries
    .filter((entry) => entry.type === "Directory")
    .map((entry) => entry.name)
    .sort();
  const bundledFiles = yield* Effect.forEach(
    pkgNames,
    (pkgName) =>
      // A misshapen package stops only the pages that select it.
      readBrowserFiles(pathService.join(bundledPackagesDir, pkgName), {
        shipped: true,
      }).pipe(
        Effect.catchTag("RefusedError", () =>
          Effect.succeed(new Map<string, Uint8Array>()),
        ),
        Effect.map((bytes) => [pkgName, bytes] as const),
      ),
    { concurrency: 16 },
  );
  for (const [pkgName, bytes] of bundledFiles) {
    for (const [rel, data] of bytes) {
      identityInputs.set(`layer:/${pkgName}/${rel}`, data);
    }
  }
  const identity = filesIdentity(identityInputs).slice(7, 23);
  return { rootDir, source, kernel, replaces, identity };
});

export interface RuntimeSnapshot {
  readonly source: ReadonlyMap<string, ServingResource>;
  readonly kernel: ReadonlyMap<string, ServingResource> | undefined;
  readonly replaces: ReadonlySet<string>;
  readonly identity: string;
  readonly probes: ReadonlyMap<string, Uint8Array>;
  readonly producer: Effect.Effect<PayloadProvenance>;
}

/** Current serving runtime identity read fresh from disk (browser + bundled packages). */
export const readServingIdentity: Effect.Effect<
  string,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> = Effect.map(readRuntimeSnapshot(), ({ identity }) => identity);

export class ServingRuntime extends Context.Service<
  ServingRuntime,
  ServingRuntimeService
>()("leaf/server/serving/ServingRuntime") {
  static readonly layer: Layer.Layer<
    ServingRuntime,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  > = Layer.effect(ServingRuntime, ServingRuntime.make());

  /**
   * Read the immutable shipped browser runtime, compiled kernel (when current),
   * bundled package identity, and render probes from `explicitRootDir`
   * (`pluginRoot()` by default).
   */
  static readSnapshot(explicitRootDir?: string) {
    return Effect.gen(function* () {
      const { rootDir, ...rest } = yield* readRuntimeSnapshot(explicitRootDir);
      const probes = yield* readProbes(rootDir);
      const provenanceCtx = yield* Effect.context<
        FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
      >();
      const producer = yield* Effect.cached(
        Effect.provideContext(installProvenance({ root: rootDir }), provenanceCtx).pipe(
          Effect.orElseSucceed(() => ({})),
        ),
      );
      return { ...rest, probes, producer } satisfies RuntimeSnapshot;
    });
  }

  /**
   * Build a `ServingRuntime` over a previously captured `RuntimeSnapshot`,
   * binding fresh per-instance layer/execution caches to the caller's
   * `FileSystem`, `Path`, and `ConfigProvider`.
   */
  static fromSnapshot(snapshot: RuntimeSnapshot) {
    return Effect.gen(function* () {
      const { source, kernel, replaces, identity: runtimeIdentity, probes } = snapshot;

      const probeResources = new Map<string, ServingResource>();
      for (const [logical, data] of probes) {
        probeResources.set(logical, { data, mime: resourceType(logical) });
      }
      const sourceVariant = new Map<string, ServingResource>([
        ...source,
        ...probeResources,
      ]);
      const kernelVariant =
        kernel !== undefined
          ? new Map<string, ServingResource>([
              ...[...source].filter(([logical]) => !replaces.has(logical)),
              ...kernel,
              ...probeResources,
            ])
          : undefined;

      const selectResources = (
        layerFiles: ReadonlyMap<string, ServingResource>,
        browserRegistryBytes: Uint8Array,
        captured: ReadonlyMap<string, CapturedResource>,
      ): ReadonlyMap<string, ServingResource> => {
        const replaced = new Set<string>();
        for (const logical of layerFiles.keys()) {
          if (logical.startsWith("/vendor/") && sourceVariant.has(logical)) {
            replaced.add(logical);
          }
        }
        const canUseKernel =
          kernelVariant !== undefined &&
          ![...replaced].some((logical) => replaces.has(logical));
        const base = canUseKernel ? kernelVariant : sourceVariant;

        const merged = new Map<string, ServingResource>(base);
        for (const [logical, resource] of layerFiles) {
          if (!merged.has(logical) || replaced.has(logical)) {
            merged.set(logical, resource);
          }
        }
        merged.set("/registry.json", {
          data: browserRegistryBytes,
          mime: "application/json",
        });
        for (const [logical, resource] of captured) {
          if (!base.has(logical)) {
            merged.set(logical, { data: resource.data, mime: resource.mime });
          }
        }
        return merged;
      };

      const computeExecIdentity = (
        layerDigest: string,
        browserRegistryBytes: Uint8Array,
        artifact: RevisionArtifact,
      ): string => {
        const execInputs = new Map<string, Uint8Array>([
          ["runtime", textEncoder.encode(runtimeIdentity)],
          ["layer", textEncoder.encode(layerDigest)],
          ["/registry.json", browserRegistryBytes],
        ]);
        for (const [logical, data] of probes) {
          execInputs.set(`probe:${logical}`, data);
        }
        for (const [logical, resource] of artifact.resources) {
          if (!logical.startsWith(`/${MEDIA_DIR}/`)) {
            execInputs.set(`capture:${logical}`, textEncoder.encode(resource.digest));
          }
        }
        return filesIdentity(execInputs).slice(7, 23);
      };

      const fsCtx = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
      const provideFs = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> => Effect.provideContext(eff, fsCtx);

      const layers = yield* Cache.makeWith(
        (key: LayerKey) =>
          provideFs(
            Effect.gen(function* () {
              const packages = yield* readLayerPackages(
                { packages: key.packages },
                key.pageDir ?? "",
              );
              const { files } = yield* checkLayer(packages, []).pipe(
                orLayerUnavailable,
              );
              return {
                packages,
                files,
                digest: filesIdentity(
                  new Map([...files].map(([logical, { data }]) => [logical, data])),
                ),
                identity: yield* computeLayerIdentity(packages),
                packageCopies: yield* collectLocalPackageCopies(packages, key.pageDir),
              };
            }),
          ),
        { capacity: 16, timeToLive: keepSuccess },
      );

      const heldLayer = Effect.fnUntraced(function* (
        packages: ReadonlyArray<string>,
        pageDir: string,
        pkgStamp: string,
      ) {
        const key: LayerKey = {
          pageDir: packagesBase(packages, pageDir),
          pkgStamp,
          packages: [...packages],
        };
        return yield* cacheGetOrLast(
          layers,
          key,
          (a, b) => a.pageDir === b.pageDir && Equal.equals(a.packages, b.packages),
        );
      });

      const computeExecuting = Effect.fnUntraced(function* (
        artifact: RevisionArtifact,
        canonicalDir: string,
        pkgStamp: string,
      ): Effect.fn.Return<
        ExecutingArtifact,
        RefusedError | PlatformError.PlatformError
      > {
        return yield* provideFs(
          Effect.gen(function* () {
            const layer = yield* heldLayer(artifact.packages, canonicalDir, pkgStamp);
            const { declarations, widgets } = yield* artifactVocabularyInputs(
              artifact,
              canonicalDir,
            );
            const { registry: baseRegistry } = yield* composePageFromSnapshots({
              packages: layer.packages,
              packageNames: artifact.packages,
              rawPageRegistry: declarations,
              pageRegistryPath: "page/registry.json",
              pageWidgets: widgets,
              layerPath: LAYER_FILE,
            });

            const registry: ComposedRegistry = {
              ...baseRegistry,
              $layer: { packages: [...artifact.packages], identity: layer.identity },
            };
            const browserRegistryBytes = textEncoder.encode(
              JSON.stringify(browserRegistry(registry)),
            );
            const document = parseSourceDocument(
              Result.getOrElse(decodeUtf8Strict(artifact.html), () => ""),
            );

            const widgetAliases: Record<string, string> = {};
            const modules = registry[MODULES];
            if (Predicate.isObject(modules)) {
              for (const [tag, modPath] of Object.entries(modules)) {
                if (typeof modPath === "string") {
                  widgetAliases[`/widgets/${tag}.js`] = `/${modPath}`;
                }
              }
            }

            return {
              artifact,
              document,
              resources: selectResources(
                layer.files,
                browserRegistryBytes,
                artifact.resources,
              ),
              packageCopies: layer.packageCopies,
              identity: computeExecIdentity(
                layer.digest,
                browserRegistryBytes,
                artifact,
              ),
              layerIdentity: layer.identity,
              layerDigest: layer.digest,
              reloadDigest: reloadDigest(document, artifact),
              registry,
              browserRegistryBytes,
              widgetAliases,
              marks: computeMarks(artifact),
              pageDir: canonicalDir,
            };
          }),
        );
      });

      // Bounded execution cache shared across every page source, snapshot
      // capture, live shell, and prewarm on this serving runtime.
      const execCache = yield* Cache.makeWith(
        (key: ExecCacheKey) =>
          computeExecuting(key.artifact, key.canonicalDir, key.pkgStamp),
        { capacity: 64, timeToLive: keepSuccess },
      );

      const executing = Effect.fn("ServingRuntime.executing")(function* (
        artifact: RevisionArtifact,
        pageDir: string,
      ): Effect.fn.Return<
        ExecutingArtifact,
        RefusedError | PlatformError.PlatformError
      > {
        const canonicalDir = yield* provideFs(canonicalPath(pageDir));
        const pkgStamp = yield* provideFs(
          packageStamp(artifact.packages, canonicalDir),
        );
        const key = new ExecCacheKey(canonicalDir, artifact.digest, pkgStamp, artifact);
        return yield* cacheGetOrLast(
          execCache,
          key,
          (a, b) => a.canonicalDir === b.canonicalDir && a.digest === b.digest,
        );
      });

      const executingByIdentity: ServingRuntimeService["executingByIdentity"] = (
        pageDir,
        identity,
      ) =>
        Cache.values(execCache).pipe(
          Effect.map((cached) => {
            for (const artifact of cached) {
              if (artifact.pageDir === pageDir && artifact.identity === identity) {
                return artifact;
              }
            }
            return undefined;
          }),
        );

      const layerMetadata: ServingRuntimeService["layerMetadata"] = Effect.fn(
        "ServingRuntime.layerMetadata",
      )(function* (pageDir, packageNames) {
        return yield* provideFs(
          Effect.gen(function* () {
            const canonicalDir = yield* canonicalPath(pageDir);
            const pkgStamp = yield* packageStamp(packageNames, canonicalDir);
            const { identity } = yield* heldLayer(packageNames, canonicalDir, pkgStamp);
            return { packages: [...packageNames], identity };
          }),
        );
      });

      return {
        identity: runtimeIdentity,
        producer: snapshot.producer,
        source,
        probes,
        resources: selectResources,
        executing,
        executingByIdentity,
        layerMetadata,
      };
    });
  }

  /**
   * Read `browser/`, `packages/`, and `server/render/render-probes/` from
   * `explicitRootDir` (`pluginRoot()` by default), and `dist/kernel/` from there or from
   * what that copy compiled (`platform/compiled.ts`). `resources` is for the
   * distribution checks and no part of the service.
   */
  static make(explicitRootDir?: string) {
    return Effect.flatMap(ServingRuntime.readSnapshot(explicitRootDir), (snapshot) =>
      ServingRuntime.fromSnapshot(snapshot),
    );
  }
}
