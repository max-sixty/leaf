/**
 * Page initialization, layer package selection/vendoring into `package-copies/`,
 * and protocol renewal.
 *
 * Validates selections before writing anything, refuses directories inside a
 * selected package or with stray symlinks, clears stale host grants/readings on
 * fresh creation, restarts any running server across re-initialization, and
 * re-activates valid saved source under the new layer.
 */
import {
  Effect,
  Equal,
  FileSystem,
  Path,
  type PlatformError,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { CLAIM, SERVING_LOCK } from "../agents/claims";
import type { HarnessReaders } from "../agents/harnesses";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { homeDir } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { activateCheckedEvent } from "../records/activation";
import { writeRefusal } from "../records/admission";
import { readEvents } from "../records/events";
import { clearRenderReading } from "../records/render-reading";
import { checkSource } from "../records/source-checks";
import { withPageTransaction } from "../records/transaction";
import { clearConnections } from "../serving/connections";
import { clearBindings } from "../source/file-bindings";
import {
  type PackageSnapshot,
  composePageFromSnapshots,
  layerRoots,
  readLayerPackages,
  readLayerPackagesRaw,
  readLayerRecord,
  readPackageFiles,
  userInstructions,
  writeLayerRecord,
} from "../source/layer";
import { composeLayerFiles } from "../source/layer-sheets";
import { kernelEventKinds } from "../source/registry";
import {
  type RevisionCache,
  manifestPath,
  revisionEvents,
} from "../source/revisions";
import {
  PACKAGES_DIR,
  canonicalPath,
  initialized,
  isAbsentError,
  isWithinDir,
  startLog,
  statIfExists,
  strayLink,
} from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { hideFromGit, withRestartingServer } from "./hosting";

const PACKAGE_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

interface LocalPackageCopy {
  readonly name: string;
  readonly root: string;
  readonly files: ReadonlyMap<string, Uint8Array>;
}

interface PageInitPlan {
  readonly packages: ReadonlyArray<string>;
  readonly copies: ReadonlyMap<string, LocalPackageCopy>;
  readonly changed: boolean;
  readonly dropped: ReadonlyArray<string>;
}

const readPackageAllBytes = Effect.fnUntraced(function* (
  pkgRoot: string,
): Effect.fn.Return<
  ReadonlyMap<string, Uint8Array>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const rels = yield* readPackageFiles(
    pkgRoot,
    ["theme.css", "shadow.css", "chrome.css", "registry.json", "icon.svg"],
    ["widgets", "vendor"],
  );
  const out = new Map<string, Uint8Array>();
  for (const rel of rels) {
    out.set(rel, yield* fs.readFile(pathService.join(pkgRoot, rel)));
  }
  return out;
});

const mapsBytesEqual = (
  a: ReadonlyMap<string, Uint8Array>,
  b: ReadonlyMap<string, Uint8Array>,
): boolean => {
  if (a.size !== b.size) return false;
  for (const [k, aBytes] of a) {
    const bBytes = b.get(k);
    if (bBytes === undefined || aBytes.byteLength !== bBytes.byteLength) {
      return false;
    }
    for (let i = 0; i < aBytes.byteLength; i++) {
      if (aBytes[i] !== bBytes[i]) return false;
    }
  }
  return true;
};

const refusePackageTarget = Effect.fnUntraced(function* (
  pageDir: string,
  roots: ReadonlyArray<string>,
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const canonicalTarget = yield* canonicalPath(pageDir);
  for (const root of roots) {
    const canonicalRoot = yield* canonicalPath(root);
    if (isWithinDir(canonicalTarget, canonicalRoot)) {
      return yield* new RefusedError({
        reason: `${pageDir} is inside package ${root}, not a page directory`,
      });
    }
  }
});

/**
 * Refuse a page whose event log holds unknown event kinds or names a revision
 * whose manifest file is missing.
 */
export const refuseUnreadable = Effect.fn("vendoring.refuseUnreadable")(
  function* (
    pageDir: string,
  ): Effect.fn.Return<
    void,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const pathService = yield* Path.Path;
    const events = yield* readEvents(pageDir);
    const knownKinds = new Set(Object.keys(kernelEventKinds()));
    const unknown = new Set<string>();
    for (const ev of events) {
      if (!knownKinds.has(ev.kind)) unknown.add(ev.kind);
    }
    if (unknown.size > 0) {
      return yield* new RefusedError({
        reason: `its log holds events of types this Leaf doesn't know: ${[...unknown].sort().join(", ")}`,
      });
    }

    const live = revisionEvents(events);
    const referencedRevs = new Set<number>();
    for (const ev of events) {
      if (typeof ev.revision === "number") referencedRevs.add(ev.revision);
    }
    for (const rev of [...referencedRevs].sort((a, b) => a - b)) {
      const revEvent = live.get(rev);
      if (revEvent?.activation === undefined) {
        return yield* new RefusedError({
          reason: `this Leaf finds no files for r${rev}, a revision its log names`,
        });
      }
      const mPath = manifestPath(pageDir, revEvent.activation, pathService);
      const info = yield* statIfExists(mPath);
      if (info?.type !== "File") {
        return yield* new RefusedError({
          reason: `this Leaf finds no files for r${rev}, a revision its log names`,
        });
      }
    }
  },
);

const planPage = Effect.fn("vendoring.planPage")(function* (
  pageDir: string,
  selectedInput: ReadonlyArray<string> | undefined,
  fresh: boolean,
): Effect.fn.Return<
  PageInitPlan,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const badLink = yield* strayLink(pageDir);
  if (badLink !== undefined) {
    return yield* new RefusedError({ reason: badLink });
  }

  let previousPackages: ReadonlyArray<string> | null = null;
  if (!fresh) {
    const layerRec = yield* readLayerRecord(pageDir).pipe(
      Effect.catchTag("RefusedError", (err) => {
        if ((err.findings ?? []).some((f) => f.code === "newer-layer")) {
          return Effect.fail(err);
        }
        return Effect.succeed(null);
      }),
    );
    previousPackages = layerRec?.packages ?? null;
  }
  const held = fresh ? [] : ((yield* readLayerPackagesRaw(pageDir)) ?? []);
  const named = selectedInput !== undefined;
  const selected = named ? selectedInput : held;

  const baseDir = named ? process.cwd() : pageDir;
  const roots = yield* layerRoots(selected, baseDir);
  yield* refusePackageTarget(pageDir, roots);

  const packages: ReadonlyArray<PackageSnapshot> = yield* readLayerPackages(
    { packages: selected },
    baseDir,
  );
  // Validate composition (registry + sheets) before committing anything.
  yield* composePageFromSnapshots({
    packages,
    packageNames: selected,
    pageRegistryPath: "page/registry.json",
    pageWidgets: [],
    layerPath: pathService.join(pageDir, "layer.json"),
  });
  yield* composeLayerFiles(packages);

  // Build local copies map for path-selected packages.
  const copiesBySelector = new Map<string, LocalPackageCopy>();
  const copiesByName = new Map<string, LocalPackageCopy>();
  if (named) {
    for (const sel of selected) {
      if (PACKAGE_NAME_RE.test(sel)) continue;
      const expanded = sel.startsWith("~/")
        ? pathService.join(homeDir(), sel.slice(2))
        : sel;
      const resolvedRoot = yield* canonicalPath(expanded);
      const dirName = pathService.basename(resolvedRoot);
      const collision = copiesByName.get(dirName);
      if (collision !== undefined && collision.root !== resolvedRoot) {
        return yield* new RefusedError({
          reason:
            `packages share the directory name ${JSON.stringify(dirName)}; ` +
            `a page keeps each package it selects by path under ${PACKAGES_DIR}/ by that name`,
        });
      }
      const files = yield* readPackageAllBytes(resolvedRoot);
      const copy: LocalPackageCopy = {
        name: dirName,
        root: resolvedRoot,
        files,
      };
      copiesBySelector.set(sel, copy);
      copiesByName.set(dirName, copy);
    }
  }

  const nextPackages = selected.map((sel) => {
    const copy = copiesBySelector.get(sel);
    return copy !== undefined ? `./${PACKAGES_DIR}/${copy.name}` : sel;
  });
  const dropped = held.filter((pkg) => !nextPackages.includes(pkg));

  let changed =
    previousPackages === null || !Equal.equals(nextPackages, previousPackages);
  if (!changed && copiesByName.size > 0) {
    for (const [name, copy] of copiesByName) {
      const existingDir = pathService.join(pageDir, PACKAGES_DIR, name);
      const existingBytes = yield* readPackageAllBytes(existingDir).pipe(
        Effect.orElseSucceed(() => new Map<string, Uint8Array>()),
      );
      if (!mapsBytesEqual(existingBytes, copy.files)) {
        changed = true;
        break;
      }
    }
  }

  return {
    packages: nextPackages,
    copies: copiesByName,
    changed,
    dropped,
  };
});

const writePlanRecord = Effect.fn("vendoring.writePlanRecord")(function* (
  pageDir: string,
  plan: PageInitPlan,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const heldDir = pathService.join(pageDir, PACKAGES_DIR);

  for (const [name, copy] of plan.copies) {
    const target = pathService.join(heldDir, name);
    const canonicalTarget = yield* canonicalPath(target).pipe(
      Effect.catchIf(isAbsentError, () => Effect.succeed(target)),
    );
    if (copy.root === canonicalTarget) continue;

    const staged = pathService.join(heldDir, `${name}.staged`);
    yield* fs.remove(staged, { recursive: true, force: true }).pipe(Effect.ignore);
    yield* fs.makeDirectory(staged, { recursive: true });
    for (const [rel, bytes] of copy.files) {
      const dest = pathService.join(staged, rel);
      yield* fs.makeDirectory(pathService.dirname(dest), { recursive: true });
      yield* fs.writeFile(dest, bytes);
    }
    yield* fs.remove(target, { recursive: true, force: true }).pipe(Effect.ignore);
    yield* fs.rename(staged, target);
  }

  yield* writeLayerRecord(pageDir, { packages: plan.packages });
});

const initOrReinitUnlocked = Effect.fn("vendoring.initOrReinit")(function* (
  pageDir: string,
  selected: ReadonlyArray<string> | undefined,
): Effect.fn.Return<
  {
    readonly plan: PageInitPlan;
    readonly errors: ReadonlyArray<string>;
  },
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache | StateHome
> {
  const home = yield* StateHome;
  const canonicalDir = yield* canonicalPath(pageDir);

  if (!(yield* initialized(canonicalDir))) {
    const plan = yield* planPage(canonicalDir, selected, true);
    yield* CLAIM.remove(home.claimPath(canonicalDir)).pipe(Effect.ignore);
    yield* clearConnections(canonicalDir).pipe(Effect.ignore);
    yield* clearBindings(canonicalDir).pipe(Effect.ignore);
    yield* clearRenderReading(canonicalDir).pipe(Effect.ignore);
    yield* writePlanRecord(canonicalDir, plan);
    yield* startLog(canonicalDir);
    return { plan, errors: [] };
  }

  return yield* withPageTransaction(canonicalDir, {}, (tx) =>
    Effect.gen(function* () {
      const plan = yield* planPage(canonicalDir, selected, false);
      if (!plan.changed) return { plan, errors: [] };
      yield* refuseUnreadable(canonicalDir);
      yield* writePlanRecord(canonicalDir, plan);
      const checked = yield* checkSource(canonicalDir, tx.events);
      if (checked.revision.active) {
        yield* activateCheckedEvent(tx, checked, {
          kind: "activation",
          author: "page",
        }).pipe(
          Effect.catchTags({
            EventRefusedError: () => Effect.void,
            DuplicateEventIdError: () => Effect.void,
          }),
        );
      }
      return {
        plan,
        errors: checked.errors.map((e) => e.text),
      };
    }),
  );
});

export interface PageInitResult {
  readonly user_instructions?: string;
  readonly page: string;
  readonly packages?: ReadonlyArray<string>;
  readonly changed?: boolean;
  readonly dropped?: ReadonlyArray<string>;
  readonly errors?: ReadonlyArray<string>;
}

/**
 * Create a new Leaf page or rewrite an existing page's layer selection
 *.
 */
export const cmdInit = Effect.fn("vendoring.cmdInit")(function* (
  pageDir: string,
  options?: {
    readonly selected?: ReadonlyArray<string> | undefined;
    readonly dryRun?: boolean | undefined;
  },
): Effect.fn.Return<
  PageInitResult,
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | StateHome
  | HarnessReaders
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const instructions = yield* userInstructions();
  const dryRun = options?.dryRun === true;
  const selected = options?.selected;

  const stat = yield* statIfExists(pageDir);
  const made = stat === undefined;
  if (dryRun && made) {
    return yield* new RefusedError({
      reason: `${pageDir} does not exist; initialize it before planning a change`,
    });
  }
  if (made) {
    const roots = yield* layerRoots(selected ?? []);
    yield* refusePackageTarget(pageDir, roots);
    yield* fs.makeDirectory(pageDir, { recursive: true, mode: 0o700 });
  }

  const canonicalDir = yield* canonicalPath(pageDir);

  if (!(yield* initialized(canonicalDir))) {
    if (dryRun) {
      return yield* new RefusedError({
        reason: `${canonicalDir} is not initialized`,
      });
    }
    const { plan } = yield* fileLock
     .withLock(
        canonicalDir,
        () => initOrReinitUnlocked(canonicalDir, selected),
        { directory: true },
      )
     .pipe(
        Effect.onError(() =>
          made
            ? fs
               .readDirectory(canonicalDir)
               .pipe(
                  Effect.flatMap((entries) =>
                    entries.length === 0
                      ? fs.remove(canonicalDir, { recursive: true })
                      : Effect.void,
                  ),
                  Effect.ignore,
                )
            : Effect.void,
        ),
      );
    yield* hideFromGit(canonicalDir);
    return {
     ...(instructions !== null ? { user_instructions: instructions } : {}),
      page: canonicalDir,
      packages: plan.packages,
    };
  }

  if (dryRun) {
    const plan = yield* fileLock.withLock(
      canonicalDir,
      () => planPage(canonicalDir, selected, false),
      { directory: true },
    );
    return {
      page: canonicalDir,
      changed: plan.changed,
    };
  }

  // Dry plan before stopping any running server.
  const prePlan = yield* fileLock.withLock(
    canonicalDir,
    () => planPage(canonicalDir, selected, false),
    { directory: true },
  );
  if (!prePlan.changed) {
    yield* hideFromGit(canonicalDir);
    return {
     ...(instructions !== null ? { user_instructions: instructions } : {}),
      page: canonicalDir,
      packages: prePlan.packages,
    };
  }
  yield* refuseUnreadable(canonicalDir);

  const servingLockPath = pathService.join(canonicalDir, SERVING_LOCK);
  const { plan, errors } = yield* fileLock.withLock(servingLockPath, (lock) =>
    withRestartingServer(
      canonicalDir,
      lock.fd,
      fileLock.withLock(
        canonicalDir,
        () => initOrReinitUnlocked(canonicalDir, selected),
        { directory: true },
      ),
    ),
  );

  yield* hideFromGit(canonicalDir);
  return {
   ...(instructions !== null ? { user_instructions: instructions } : {}),
    page: canonicalDir,
    packages: plan.packages,
   ...(plan.dropped.length > 0 ? { dropped: plan.dropped } : {}),
   ...(errors.length > 0 ? { errors } : {}),
  };
});

/**
 * Upgrade a page at an older `layer.json` protocol to this Leaf's protocol
 *. Returns any remaining check errors, or `null` if
 * no renewal was needed or renewal succeeded cleanly.
 */
export const renewLayer = Effect.fn("vendoring.renewLayer")(function* (
  pageDir: string,
): Effect.fn.Return<
  ReadonlyArray<string> | null,
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | StateHome
  | HarnessReaders
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const canonicalDir = yield* canonicalPath(pageDir);
  const refusal = yield* writeRefusal(canonicalDir);
  if (refusal === null || refusal.code !== "foreign-layer") return null;
  const result = yield* cmdInit(canonicalDir);
  return result.errors !== undefined && result.errors.length > 0
    ? result.errors
    : null;
});

/**
 * Initialize a throwaway page selecting a local copy of one package directory
 *.
 */
export const startThrowawayPage = Effect.fn("vendoring.startThrowawayPage")(
  function* (
    pageDir: string,
    packageRoot: string,
  ): Effect.fn.Return<
    void,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const pathService = yield* Path.Path;
    const canonicalPkg = yield* canonicalPath(packageRoot);
    const defaultRoots = yield* layerRoots([]);
    let isMandatory = false;
    for (const root of defaultRoots) {
      if ((yield* canonicalPath(root)) === canonicalPkg) {
        isMandatory = true;
        break;
      }
    }
    const name = pathService.basename(canonicalPkg);
    const copies = new Map<string, LocalPackageCopy>();
    if (!isMandatory) {
      copies.set(name, {
        name,
        root: canonicalPkg,
        files: yield* readPackageAllBytes(canonicalPkg),
      });
    }
    const packages = isMandatory ? [] : [`./${PACKAGES_DIR}/${name}`];
    yield* writePlanRecord(pageDir, {
      packages,
      copies,
      changed: true,
      dropped: [],
    });
    yield* startLog(pageDir);
  },
);
