/**
 * Serving browser runtime, prepared kernel selection, frozen layer execution
 * identity, and candidate/sample artifact capture
 *.
 *
 * Reads the serving Leaf's browser runtime, compiled kernel
 * (when current), bundled package assets, and render probes once at
 * `ServingRuntime.layer` construction so live plugin upgrades cannot break open
 * documents.
 */
import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Schema,
} from "effect";
import { RefusedError } from "../platform/refusals";
import {
  canonicalJsonBytes,
  parseSourceDocument,
  sha256Digest,
  type SourceDocument,
} from "../source/html";
import {
  composePageFromSnapshots,
  LAYER_FILE,
  type PackageSnapshot,
  readLayerPackages,
  readPackageFiles,
} from "../source/layer";
import {
  composeLayerFiles,
  expandCssSheet,
  KERNEL_ASSET_FILES,
  type LayerFileResource,
  PACKAGE_ASSET_FILES,
  readPublicModules,
} from "../source/layer-sheets";
import { type ComposedRegistry, MODULES } from "../source/registry";
import {
  captureCandidateArtifact,
  type CapturedResource,
  executableIdentity,
  PAGE_DECLARATIONS,
  PAGE_WIDGET_LOGICAL_RE,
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
import { sha256Hex } from "../storage/state-home";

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
const PACKAGE_BROWSER_FILES = [...PACKAGE_ASSET_FILES, "registry.json"] as const;

const BROWSER_FACTS: ReadonlySet<string> = new Set([
  "$decisions",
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
  readonly layerFiles: ReadonlyMap<string, LayerFileResource>;
  readonly resources: ReadonlyMap<string, ServingResource>;
  /** Local package copies under `<pageDir>/package-copies/...` frozen for child samples. */
  readonly packageCopies: ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>;
  readonly identity: string;
  readonly layerIdentity: string;
  readonly layerDigest: string;
  readonly executable: string;
  readonly registry: ComposedRegistry;
  readonly browserRegistryBytes: Uint8Array;
  readonly widgetAliases: Readonly<Record<string, string>>;
  readonly marks: Readonly<Record<string, string>>;
  readonly pageDir: string;
}

interface CapturedCandidate {
  readonly artifact: RevisionArtifact;
  readonly document: SourceDocument;
  readonly layerFiles: ReadonlyMap<string, LayerFileResource>;
  readonly packages: ReadonlyArray<PackageSnapshot>;
  readonly registry: ComposedRegistry;
}

export const escapeRegex = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const filesIdentity = (files: ReadonlyMap<string, Uint8Array>): string => {
  const entries = [...files.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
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

const browserRegistry = (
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

const computeMarks = (
  artifact: RevisionArtifact,
): Readonly<Record<string, string>> => {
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
): Effect.fn.Return<
  ReadonlyMap<string, ServingResource>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const info = yield* statIfExists(root);
  if (info?.type !== "Directory") return new Map();

  const canonicalRoot = yield* canonicalPath(root);
  const relFiles = yield* readPackageFiles(root, names, dirs);
  const resources = new Map<string, ServingResource>();
  for (const rel of relFiles) {
    const logical = `/${rel}`;
    if (rel.endsWith(".css")) {
      const expanded = yield* expandCssSheet(root, canonicalRoot, rel);
      resources.set(logical, {
        data: textEncoder.encode(expanded),
        mime: "text/css",
      });
    } else {
      resources.set(logical, {
        data: yield* fs.readFile(pathService.join(root, rel)),
        mime: resourceType(logical),
      });
    }
  }
  return resources;
});

const readPackageBrowserFiles = Effect.fn(
  "servingRuntime.readPackageBrowserFiles",
)(function* (
  pkgRoot: string,
  isKernel: boolean,
): Effect.fn.Return<
  ReadonlyMap<string, Uint8Array>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const rels = yield* readPackageFiles(
    pkgRoot,
    isKernel ? KERNEL_BROWSER_FILES : PACKAGE_BROWSER_FILES,
    isKernel ? ["widgets"] : ["widgets", "vendor"],
  );
  const out = new Map<string, Uint8Array>();
  for (const rel of rels) {
    out.set(rel, yield* fs.readFile(pathService.join(pkgRoot, rel)));
  }
  return out;
});

const readProbes = Effect.fn("servingRuntime.readProbes")(function* (
  rootDir: string,
): Effect.fn.Return<
  ReadonlyMap<string, Uint8Array>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const probeRoot = pathService.join(
    rootDir,
    "src",
    "leaf",
    "source",
    "render-probes",
  );
  const entries = yield* fs
   .readDirectoryEntries(probeRoot)
   .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
  const probes = new Map<string, Uint8Array>();
  for (const name of entries
   .filter((entry) => entry.name.endsWith(".js") && entry.name !== "driver.js")
   .map((entry) => entry.name)
   .sort()) {
    probes.set(
      `/${RENDER_PROBES_DIR}/${name}`,
      yield* fs.readFile(pathService.join(probeRoot, name)),
    );
  }
  return probes;
});

const KernelBuildManifestSchema = Schema.fromJsonString(
  Schema.Struct({
    inputs: Schema.Record(Schema.String, Schema.String),
    replaces: Schema.Array(Schema.String),
  }),
);

const readKernelIfCurrent = Effect.fn("servingRuntime.readKernelIfCurrent")(
  function* (
    rootDir: string,
    source: ReadonlyMap<string, ServingResource>,
    kernelWidgets: ReadonlyMap<string, Uint8Array>,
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
    const kernelDir = pathService.join(rootDir, "dist", "kernel");
    const text = yield* fs
     .readFileString(pathService.join(kernelDir, "kernel.json"))
     .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    if (text === undefined) return { kernel: undefined, replaces: new Set() };
    const decoded = Schema.decodeResult(KernelBuildManifestSchema)(text);
    if (Result.isFailure(decoded)) {
      return { kernel: undefined, replaces: new Set() };
    }
    const built = decoded.success;

    const currentInputs: Record<string, string> = {};
    for (const [logical, resource] of source) {
      const rel = logical.slice(1);
      if (rel.endsWith(".js") || rel in built.inputs) {
        currentInputs[rel] = sha256Hex(resource.data);
      }
    }
    for (const [rel, data] of kernelWidgets) {
      if (rel.endsWith(".js") || rel in built.inputs) {
        currentInputs[rel] = sha256Hex(data);
      }
    }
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
  },
);

const collectLocalPackageCopies = Effect.fn(
  "servingRuntime.collectLocalPackageCopies",
)(function* (
  packages: ReadonlyArray<PackageSnapshot>,
  canonicalPageDir: string,
): Effect.fn.Return<
  ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const copiesDir = pathService.join(canonicalPageDir, "package-copies");
  const out = new Map<string, ReadonlyMap<string, Uint8Array>>();
  for (let index = 0; index < packages.length; index++) {
    const pkg = packages[index]!;
    const canonicalPkg = yield* canonicalPath(pkg.root);
    if (!isWithinDir(canonicalPkg, copiesDir)) continue;
    const relDir = pathService
     .relative(canonicalPageDir, canonicalPkg)
     .replaceAll("\\", "/");
    const files = yield* readPackageBrowserFiles(pkg.root, index === 0);
    out.set(relDir, files);
  }
  return out;
});

const computeLayerIdentity = Effect.fn("servingRuntime.computeLayerIdentity")(
  function* (
    packages: ReadonlyArray<PackageSnapshot>,
    assetsDir: string,
    bundledPackagesDir: string,
  ): Effect.fn.Return<
    string,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const pathService = yield* Path.Path;
    const entries = new Map<string, Uint8Array>();
    for (let index = 0; index < packages.length; index++) {
      const pkg = packages[index]!;
      const canonicalPkg = yield* canonicalPath(pkg.root);
      const shipped =
        canonicalPkg === assetsDir ||
        pathService.dirname(canonicalPkg) === bundledPackagesDir;
      if (shipped) {
        entries.set(`${index}:${pkg.name}`, new Uint8Array(0));
      } else {
        const browserFiles = yield* readPackageBrowserFiles(
          pkg.root,
          index === 0,
        );
        entries.set(
          `${index}:${pkg.name}`,
          textEncoder.encode(filesIdentity(browserFiles)),
        );
      }
    }
    return filesIdentity(entries).slice(7, 23);
  },
);

export interface ServingRuntimeService {
  readonly identity: string;
  readonly source: ReadonlyMap<string, ServingResource>;
  readonly probes: ReadonlyMap<string, Uint8Array>;
  readonly publicModules: ReadonlySet<string>;
  readonly executing: (
    artifact: RevisionArtifact,
    pageDir: string,
    precomputed?: Omit<CapturedCandidate, "artifact">,
  ) => Effect.Effect<
    ExecutingArtifact,
    RefusedError | PlatformError.PlatformError
  >;
  readonly executingChild: (
    parent: ExecutingArtifact,
    childArtifact: RevisionArtifact,
    childDocument: SourceDocument,
  ) => ExecutingArtifact;
  readonly layerMetadata: (
    pageDir: string,
    packages: ReadonlyArray<string>,
  ) => Effect.Effect<
    { readonly packages: ReadonlyArray<string>; readonly identity: string },
    RefusedError | PlatformError.PlatformError
  >;
}

export class ServingRuntime extends Context.Service<
  ServingRuntime,
  ServingRuntimeService
>()("leaf/server/serving/ServingRuntime") {
  static readonly layer: Layer.Layer<
    ServingRuntime,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > = Layer.effect(
    ServingRuntime,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const rootDir = yield* pluginRoot();
      const assetsDir = yield* canonicalPath(
        pathService.join(rootDir, "browser"),
      );
      const bundledPackagesDir = yield* canonicalPath(
        pathService.join(rootDir, "packages"),
      );

      const source = yield* readServedTree(
        assetsDir,
        [RUNTIME_ENTRY],
        RUNTIME_DIRS,
      );
      const probes = yield* readProbes(rootDir);
      const publicModules = yield* readPublicModules();

      const kernelBrowserFiles = yield* readPackageBrowserFiles(assetsDir, true);
      const kernelWidgets = new Map<string, Uint8Array>();
      for (const [rel, data] of kernelBrowserFiles) {
        if (rel.startsWith("widgets/")) kernelWidgets.set(rel, data);
      }
      const { kernel, replaces } = yield* readKernelIfCurrent(
        rootDir,
        source,
        kernelWidgets,
      );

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
      for (const pkgName of pkgEntries
       .filter((entry) => entry.type === "Directory")
       .map((entry) => entry.name)
       .sort()) {
        const pkgFiles = yield* readPackageBrowserFiles(
          pathService.join(bundledPackagesDir, pkgName),
          false,
        );
        for (const [rel, data] of pkgFiles) {
          identityInputs.set(`layer:/${pkgName}/${rel}`, data);
        }
      }
      const runtimeIdentity = filesIdentity(identityInputs).slice(7, 23);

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

      const provideFs = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );

      const executing = Effect.fn("ServingRuntime.executing")(function* (
        artifact: RevisionArtifact,
        pageDir: string,
        precomputed?: Omit<CapturedCandidate, "artifact">,
      ): Effect.fn.Return<
        ExecutingArtifact,
        RefusedError | PlatformError.PlatformError
      > {
        return yield* provideFs(
          Effect.gen(function* () {
            const canonicalDir = yield* canonicalPath(pageDir);
            const packages =
              precomputed?.packages ??
              (yield* readLayerPackages(
                { packages: artifact.packages },
                canonicalDir,
              ));
            const layerFiles =
              precomputed?.layerFiles ?? (yield* composeLayerFiles(packages));

            let baseRegistry = precomputed?.registry;
            if (baseRegistry === undefined) {
              const rawPageRegBytes =
                artifact.resources.get(PAGE_DECLARATIONS)?.data;
              let rawPageRegistry: string | undefined;
              if (rawPageRegBytes !== undefined) {
                const decoded = decodeUtf8Strict(rawPageRegBytes);
                if (Result.isFailure(decoded)) {
                  return yield* new RefusedError({
                    reason: `page/registry.json is not UTF-8: ${decoded.failure}`,
                  });
                }
                rawPageRegistry = decoded.success;
              }
              const pageWidgets = [...artifact.resources.keys()]
               .filter((logical) => PAGE_WIDGET_LOGICAL_RE.test(logical))
               .map((logical) => logical.slice(1))
               .sort();
              const composed = yield* composePageFromSnapshots({
                packages,
                packageNames: artifact.packages,
                rawPageRegistry,
                pageRegistryPath: "page/registry.json",
                pageWidgets,
                layerPath: pathService.join(canonicalDir, LAYER_FILE),
              });
              baseRegistry = composed.registry;
            }

            const layerId = yield* computeLayerIdentity(
              packages,
              assetsDir,
              bundledPackagesDir,
            );
            const registry: ComposedRegistry = {
             ...baseRegistry,
              $layer: { packages: [...artifact.packages], identity: layerId },
            };
            const browserRegistryBytes = textEncoder.encode(
              JSON.stringify(browserRegistry(registry)),
            );
            const layerBytes = new Map<string, Uint8Array>();
            for (const [logical, res] of layerFiles) {
              layerBytes.set(logical, res.data);
            }
            const layerDigest = filesIdentity(layerBytes);

            const document =
              precomputed?.document ??
              parseSourceDocument(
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

            const packageCopies = yield* collectLocalPackageCopies(
              packages,
              canonicalDir,
            );

            return {
              artifact,
              document,
              layerFiles,
              resources: selectResources(
                layerFiles,
                browserRegistryBytes,
                artifact.resources,
              ),
              packageCopies,
              identity: computeExecIdentity(
                layerDigest,
                browserRegistryBytes,
                artifact,
              ),
              layerIdentity: layerId,
              layerDigest,
              executable: executableIdentity(document, artifact),
              registry,
              browserRegistryBytes,
              widgetAliases,
              marks: computeMarks(artifact),
              pageDir: canonicalDir,
            };
          }),
        );
      });

      const executingChild = (
        parent: ExecutingArtifact,
        childArtifact: RevisionArtifact,
        childDocument: SourceDocument,
      ): ExecutingArtifact => ({
        artifact: childArtifact,
        document: childDocument,
        layerFiles: parent.layerFiles,
        resources: selectResources(
          parent.layerFiles,
          parent.browserRegistryBytes,
          childArtifact.resources,
        ),
        packageCopies: parent.packageCopies,
        identity: computeExecIdentity(
          parent.layerDigest,
          parent.browserRegistryBytes,
          childArtifact,
        ),
        layerIdentity: parent.layerIdentity,
        layerDigest: parent.layerDigest,
        executable: executableIdentity(childDocument, childArtifact),
        registry: parent.registry,
        browserRegistryBytes: parent.browserRegistryBytes,
        widgetAliases: parent.widgetAliases,
        marks: computeMarks(childArtifact),
        pageDir: parent.pageDir,
      });

      const layerMetadata: ServingRuntimeService["layerMetadata"] = Effect.fn(
        "ServingRuntime.layerMetadata",
      )(function* (pageDir, packageNames) {
        return yield* provideFs(
          Effect.gen(function* () {
            const canonicalDir = yield* canonicalPath(pageDir);
            const packages = yield* readLayerPackages(
              { packages: packageNames },
              canonicalDir,
            );
            const id = yield* computeLayerIdentity(
              packages,
              assetsDir,
              bundledPackagesDir,
            );
            return { packages: [...packageNames], identity: id };
          }),
        );
      });

      return ServingRuntime.of({
        identity: runtimeIdentity,
        source,
        probes,
        publicModules,
        executing,
        executingChild,
        layerMetadata,
      });
    }),
  );
}

/**
 * Validate and capture an in-memory child sample against its parent's frozen
 * `/page/` files and layer, reading any uncaptured `/media/` attachments from
 * `pageDir`.
 */
export const captureSampleCandidate = (
  parent: ExecutingArtifact,
  childDocument: SourceDocument,
  publicModules: ReadonlySet<string>,
): Effect.Effect<
  RevisionArtifact,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> =>
  captureCandidateArtifact(
    parent.pageDir,
    childDocument,
    parent.registry,
    parent.layerFiles,
    publicModules,
    parent.artifact.resources,
  );
