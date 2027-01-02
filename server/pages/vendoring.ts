/**
 * Page initialization, layer package selection/vendoring into `package-copies/`,
 * and protocol renewal (`renewal.ts`).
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
  Option,
  Path,
  Result,
  type Duration,
  type PlatformError,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import {
  Claims,
  claimantMatches,
  readPageSession,
  writePageSession,
} from "../agents/claims";
import { Harnesses, type HarnessInstance } from "../agents/harnesses/index";
import { agentFindings } from "../agents/page-ops";
import { actingOn, noteFindings } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import {
  RefusedError,
  type StructuredFinding,
  toStructuredFinding,
  errorMessage,
} from "../platform/refusals";
import { activateCheckedSource } from "../records/activation";
import { readEvents } from "../records/events";
import { clearRenderReading } from "../records/render-reading";
import { checkSource } from "../records/source-checks";
import { withPageTransaction } from "../records/transaction";
import { clearConnections } from "../serving/connections";
import { PageServices } from "../serving/service-record";
import { clearBindings } from "../source/file-bindings";
import {
  isShippedPackage,
  layerRoots,
  readLayerPackages,
  readLayerPackagesRaw,
  readLayerRecord,
  userInstructions,
  writeLayerRecord,
} from "../source/layer";
import {
  type PackageBytes,
  checkLayer,
  readPackageBytes,
} from "../source/layer-sheets";
import {
  declarationWarnings,
  kernelEventKinds,
  parseRegistryDeclarations,
} from "../source/registry";
import {
  type RevisionCache,
  latestTitle,
  manifestPath,
  pageUnreadable,
  revisionEvents,
} from "../source/revisions";
import { DRAFTS_RECORD } from "../records/drafts-record";
import {
  DRAFTS_FILE,
  EVENTS_FILE,
  PACKAGES_DIR,
  canonicalPath,
  expandHome,
  initialized,
  isAbsentError,
  isWithinDir,
  refuseStrayLink,
  startLog,
  statIfExists,
} from "../storage/files";
import { hideFromGit, withRestartingServer } from "./hosting";
import { canRenew, refuseHeldByOther } from "./renewal";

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
  readonly advice: ReadonlyArray<StructuredFinding>;
}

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
 * Refuse a page whose event log holds unknown event kinds, names a revision
 * whose manifest file is missing, or carries an unreadable `drafts.json`.
 */
export const refuseUnreadable = Effect.fn("vendoring.refuseUnreadable")(function* (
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
    return yield* pageUnreadable(
      `its log holds events of types this Leaf doesn't know: ${[...unknown].sort().join(", ")}`,
      pageDir,
    );
  }

  const live = revisionEvents(events);
  const referencedRevs = new Set<number>();
  for (const ev of events) {
    if (typeof ev.revision === "number") referencedRevs.add(ev.revision);
  }
  for (const rev of [...referencedRevs].sort((a, b) => a - b)) {
    const revEvent = live.get(rev);
    if (revEvent?.activation === undefined) {
      return yield* pageUnreadable(
        `this Leaf finds no files for r${rev}, a revision its log names`,
        pageDir,
      );
    }
    const mPath = manifestPath(pageDir, revEvent.activation, pathService);
    const info = yield* statIfExists(mPath);
    if (info?.type !== "File") {
      return yield* pageUnreadable(
        `this Leaf finds no files for r${rev}, a revision its log names`,
        pageDir,
      );
    }
  }

  const draftsPath = pathService.join(pageDir, DRAFTS_FILE);
  yield* DRAFTS_RECORD.readStrict(draftsPath).pipe(
    Effect.catchTag("RecordCorruptError", () =>
      pageUnreadable(
        `this Leaf can't read its unsent drafts in ${draftsPath}`,
        pageDir,
        { unreadableDrafts: true },
      ),
    ),
  );
});

/** Gives a page whose layer another Leaf wrote the refusal `page init` would, if it would
 *  refuse the page too, as where another session holds it. */
export const refuseAsInit =
  (pageDir: string) =>
  <A, R>(reading: Effect.Effect<A, RefusedError | PlatformError.PlatformError, R>) =>
    reading.pipe(
      Effect.tapError((error) =>
        error._tag === "RefusedError" && error.findings?.[0]?.code === "older-protocol"
          ? refuseHeldByOther(pageDir).pipe(Effect.andThen(refuseUnreadable(pageDir)))
          : Effect.void,
      ),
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
  yield* refuseStrayLink(pageDir);

  const named = selectedInput !== undefined;
  let previousPackages: ReadonlyArray<string> | null = null;
  if (!fresh) {
    const layerRec = yield* readLayerRecord(pageDir).pipe(
      Effect.catchTag("RefusedError", (err) => {
        const codes = (err.findings ?? []).map((f) => f.code);
        // Naming the packages afresh replaces a record that can't be read.
        const replaces = named || codes.includes("older-protocol");
        return codes.includes("newer-protocol") || !replaces
          ? Effect.fail(err)
          : Effect.succeed(null);
      }),
    );
    previousPackages = layerRec?.packages ?? null;
  }
  const held = fresh ? [] : ((yield* readLayerPackagesRaw(pageDir)) ?? []);
  const selected = named ? selectedInput : held;

  const baseDir = named ? process.cwd() : pageDir;
  const roots = yield* layerRoots(selected, baseDir);
  yield* refusePackageTarget(pageDir, roots);

  // Each package Leaf doesn't ship is read once, so its page copy holds what was checked.
  const readByRoot = new Map<string, PackageBytes>();
  const packages = yield* Effect.forEach(
    yield* readLayerPackages({ packages: selected }, baseDir),
    Effect.fnUntraced(function* (pkg) {
      if (yield* isShippedPackage(pkg.root)) return pkg;
      const read = yield* readPackageBytes(pkg.root);
      readByRoot.set(pkg.root, read);
      return read;
    }),
  );
  const { registry } = yield* checkLayer(packages, [...readByRoot.values()]);
  const advice = packages.flatMap((pkg) => {
    const path = pathService.join(pkg.root, "registry.json");
    const declared = parseRegistryDeclarations(pkg.registryText ?? "{}", path);
    return Result.isSuccess(declared)
      ? declarationWarnings(declared.success, registry, path).map(toStructuredFinding)
      : [];
  });

  // Build local copies map for path-selected packages.
  const copiesBySelector = new Map<string, LocalPackageCopy>();
  const copiesByName = new Map<string, LocalPackageCopy>();
  if (named) {
    for (const sel of selected) {
      if (PACKAGE_NAME_RE.test(sel)) continue;
      const expanded = expandHome(sel, pathService);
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
      const { bytes: files } =
        readByRoot.get(pathService.resolve(expanded)) ??
        (yield* readPackageBytes(resolvedRoot));
      const copy: LocalPackageCopy = {
        name: dirName,
        root: resolvedRoot,
        files,
      };
      copiesBySelector.set(sel, copy);
      copiesByName.set(dirName, copy);
    }
  }

  const nextPackages = [
    ...new Set(
      selected.map((sel) => {
        const copy = copiesBySelector.get(sel);
        return copy !== undefined ? `./${PACKAGES_DIR}/${copy.name}` : sel;
      }),
    ),
  ];
  const dropped = held.filter((pkg) => !nextPackages.includes(pkg));

  let changed =
    previousPackages === null || !Equal.equals(nextPackages, previousPackages);
  if (!changed && copiesByName.size > 0) {
    for (const [name, copy] of copiesByName) {
      const existingDir = pathService.join(pageDir, PACKAGES_DIR, name);
      const existingBytes = yield* readPackageBytes(existingDir).pipe(
        Effect.map(({ bytes }) => bytes),
        Effect.orElseSucceed(() => new Map<string, Uint8Array>()),
      );
      if (!Equal.equals(existingBytes, copy.files)) {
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
    advice,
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

const initFreshUnlocked = Effect.fn("vendoring.initFresh")(function* (
  canonicalDir: string,
  plan: PageInitPlan,
): Effect.fn.Return<
  void,
  FileLockError | LockTimeoutError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | Claims
> {
  const claims = yield* Claims;
  yield* claims.remove(canonicalDir);
  yield* clearConnections(canonicalDir);
  yield* clearBindings(canonicalDir);
  yield* clearRenderReading(canonicalDir);
  yield* writePlanRecord(canonicalDir, plan);
  yield* startLog(canonicalDir);
});

const reinitUnlocked = Effect.fn("vendoring.reinit")(function* (
  pageDir: string,
  selected: ReadonlyArray<string> | undefined,
  harness: HarnessInstance | null,
): Effect.fn.Return<
  {
    readonly plan: PageInitPlan;
    readonly errors: ReadonlyArray<string>;
  },
  RefusedError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache | Claims
> {
  const claims = yield* Claims;
  const canonicalDir = yield* canonicalPath(pageDir);
  return yield* withPageTransaction(canonicalDir, {}, (tx) =>
    Effect.gen(function* () {
      yield* claims.refuseHeld(canonicalDir, harness);
      const plan = yield* planPage(canonicalDir, selected, false);
      if (!plan.changed) return { plan, errors: [] };
      yield* refuseUnreadable(canonicalDir);
      yield* writePlanRecord(canonicalDir, plan);
      const checked = yield* checkSource(canonicalDir, tx.events);
      if (checked.revision.active) {
        yield* activateCheckedSource(tx, checked);
      }
      return {
        plan,
        // A page not written yet has nothing to mend.
        errors: checked.errors.filter((e) => e.code !== "no-source").map((e) => e.text),
      };
    }),
  );
});

/** What `renewLayer` (`renewal.ts`) does to a page it may renew. */
export const renewPage = Effect.fn("vendoring.renewPage")(function* (
  pageDir: string,
  harness: HarnessInstance | null,
  options?: { readonly deadline?: Duration.Input | undefined },
) {
  const claims = yield* Claims;
  if (
    harness !== null &&
    claimantMatches((yield* claims.read(pageDir))?.claim, harness)
  ) {
    yield* claims.refusePastHooks(pageDir, harness);
  }
  yield* refuseUnreadable(pageDir);
  return yield* Effect.gen(function* () {
    yield* planPage(pageDir, undefined, false);
    if (!(yield* canRenew(pageDir, harness))) return null;
    const { errors } = yield* withRestartingServer(
      pageDir,
      reinitUnlocked(pageDir, undefined, harness),
      options,
    );
    return errors.length > 0 ? agentFindings.unreadyReinit(pageDir, errors) : null;
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed(agentFindings.renewalRefused(pageDir, errorMessage(error))),
    ),
  );
});

/**
 * Refuse `leaf page init` where `pageDir` holds a page that isn't `harness`'s session's,
 * since an agent that chose the directory for other work would write over the page and go
 * on under its threads and answers. A session says that it is continuing another's page by
 * claiming it. Leaf can't tell who runs a command outside a session, so there, and on a
 * developer preview, it refuses only a page that an open session holds.
 */
const refuseOthers = Effect.fn("vendoring.refuseOthers")(function* (
  pageDir: string,
  harness: HarnessInstance | null,
) {
  const claims = yield* Claims;
  const pageServices = yield* PageServices;
  if (harness === null || (yield* pageServices.isPreview(pageDir)))
    return yield* claims.refuseHeld(pageDir, harness);
  const owner = yield* readPageSession(pageDir);
  if (owner?.session === harness.session && owner.harness === harness.name) return;

  const pathService = yield* Path.Path;
  const title = yield* latestTitle(pageDir);
  const log = yield* statIfExists(pathService.join(pageDir, EVENTS_FILE));
  const worked = Option.getOrUndefined(log?.mtime ?? Option.none())?.toISOString();
  const held = yield* claims.read(pageDir);
  const standing =
    held === null
      ? (yield* pageServices.readService(pageDir)) === undefined
        ? "it was never served"
        : "it is closed"
      : (yield* claims.isActive(held)) && (yield* claims.sessionOpen(held))
        ? "that session has it open"
        : "that session ended without closing it";
  return yield* new RefusedError({
    reason:
      `${pageDir} already holds ${title === "" ? "a page" : `the page “${title}”`}` +
      (owner === undefined
        ? ", which no session has held"
        : `, from session ${owner.session} in ${owner.cwd}`) +
      `. It was last worked on at ${worked}, and ${standing}. For other work, make your ` +
      "page in another directory. To continue this page, with its threads and answers, " +
      `run \`leaf page claim ${pageDir}\` first`,
  });
});

export interface PageInitResult {
  readonly user_instructions?: string;
  readonly page: string;
  readonly packages?: ReadonlyArray<string>;
  readonly changed?: boolean;
  readonly findings?: ReadonlyArray<Record<string, unknown>>;
}

/**
 * Create a new Leaf page or rewrite an existing page's layer selection.
 */
export const cmdInit = Effect.fn("vendoring.cmdInit")(function* (
  pageDir: string,
  options?: {
    readonly selected?: ReadonlyArray<string> | undefined;
    readonly dryRun?: boolean | undefined;
  },
): Effect.fn.Return<
  PageInitResult,
  RefusedError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | Claims
  | Harnesses
  | PageServices
  | ChildProcessSpawner.ChildProcessSpawner
> {
  const fs = yield* FileSystem.FileSystem;
  const fileLock = yield* FileLock;
  const claims = yield* Claims;
  const harnesses = yield* Harnesses;
  const pathService = yield* Path.Path;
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
    // Bun gives the mode to every folder it makes, and those above the page aren't Leaf's.
    yield* fs.makeDirectory(pathService.dirname(pageDir), { recursive: true });
    yield* fs.makeDirectory(pageDir, { recursive: true, mode: 0o700 });
  }

  const canonicalDir = yield* canonicalPath(pageDir);
  yield* actingOn(canonicalDir);
  const harness = yield* harnesses.fromEnv;
  const finish = Effect.fnUntraced(function* (plan: PageInitPlan) {
    yield* hideFromGit(canonicalDir);
    yield* noteFindings(...plan.advice);
    return {
      ...(instructions !== null ? { user_instructions: instructions } : {}),
      page: canonicalDir,
      packages: plan.packages,
    };
  });

  if (!(yield* initialized(canonicalDir))) {
    if (dryRun) {
      return yield* new RefusedError({
        reason: `${canonicalDir} is not initialized`,
      });
    }
    const created = yield* Effect.gen(function* () {
      // Validate package selection before taking the directory lock so refused inits
      // leave no files in a newly created or uninitialized folder.
      const checked = yield* planPage(canonicalDir, selected, true);
      return yield* fileLock.withLock(
        canonicalDir,
        () =>
          Effect.gen(function* () {
            if (yield* initialized(canonicalDir)) return null;
            yield* initFreshUnlocked(canonicalDir, checked);
            if (harness !== null) {
              yield* writePageSession(canonicalDir, {
                session: harness.session,
                harness: harness.name,
                cwd: process.cwd(),
              });
            }
            return checked;
          }),
        { directory: true },
      );
    }).pipe(
      Effect.onError(() =>
        made
          ? fs.readDirectory(canonicalDir).pipe(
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
    if (created !== null) return yield* finish(created);
  }

  yield* refuseOthers(canonicalDir, harness);
  if (harness !== null) {
    const existingClaim = yield* claims.read(canonicalDir);
    if (claimantMatches(existingClaim?.claim, harness)) {
      yield* claims.refusePastHooks(canonicalDir, harness);
    }
  }

  if (dryRun) {
    const plan = yield* planPage(canonicalDir, selected, false);
    return {
      page: canonicalDir,
      changed: plan.changed,
    };
  }

  // Dry plan before stopping any running server.
  const prePlan = yield* planPage(canonicalDir, selected, false);
  if (!prePlan.changed) {
    return yield* finish(prePlan);
  }
  yield* refuseUnreadable(canonicalDir);

  const { plan, errors } = yield* withRestartingServer(
    canonicalDir,
    reinitUnlocked(canonicalDir, selected, harness),
  );

  if (plan.dropped.length > 0) {
    yield* noteFindings(agentFindings.droppedPackages(plan.dropped));
  }
  if (errors.length > 0) {
    yield* noteFindings(agentFindings.unreadyReinit(canonicalDir, errors));
  }
  return yield* finish(plan);
});
