/**
 * Flat page-claim authority (`Claims` service).
 *
 * Claims live flat at `claims/<page-key>@68.json`, and each session keeps a symlink
 * to every page it holds at `claims/<session-key>/<page-key>@68.json`, by which any
 * Leaf on the machine finds the session's pages (`src/leaf/session-lifetime.md`,
 * "When a record's shape moved"). `PageClaim` is immutable after publication,
 * `ResolvedClaim` pairs `{ claim, session }`, and `claims.lock` is taken only by
 * `publish`, `remove`, and gone-claim retirement inside `list` (strictly after
 * `sessions/<key>.delivery.lock`, never on reads or wakes).
 */
import {
  Context,
  DateTime,
  Effect,
  Equal,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { sandboxRemedy } from "../platform/sandbox";
import { randomHex, shellQuote } from "../platform/util";
import { RefusedError } from "../platform/refusals";
import { PageServices } from "../serving/service-record";
import { canonicalPath, initialized, isAbsentError, launcher } from "../storage/files";
import { pageStands, type RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import { PAGE_CLAIM, type PageClaim, type ResolvedClaim } from "./schemas";
import { isSessionLive, readClaims, Sessions } from "./sessions";

type ClaimsError =
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

interface DamagedClaim {
  readonly page: string;
  readonly record: string;
}

/** Whether `claim` names `harness` (independent of liveness). */
export const claimantMatches = (
  claim: PageClaim | null | undefined,
  harness: Pick<HarnessInstance, "name" | "session"> | null | undefined,
): boolean => {
  if (harness === null || harness === undefined) {
    return claim === null || claim === undefined;
  }
  return (
    claim !== null &&
    claim !== undefined &&
    claim.harness === harness.name &&
    claim.id === harness.session
  );
};

export interface ClaimsService {
  readonly prepare: (
    harness: HarnessInstance,
    pageDir: string,
    cwd: string,
  ) => Effect.Effect<PageClaim, RefusedError | ClaimsError>;
  readonly publish: (
    pageDir: string,
    claim: PageClaim,
  ) => Effect.Effect<PageClaim, RefusedError | ClaimsError>;
  readonly remove: (pageDir: string) => Effect.Effect<void, ClaimsError>;
  readonly read: (
    pageDir: string,
  ) => Effect.Effect<
    ResolvedClaim | null,
    RecordCorruptError | PlatformError.PlatformError
  >;
  /**
   * Every claim on a page still here, or those that name `sessionId`, including one its
   * session no longer holds by. A claim that can't be read is left out; `damaged`
   * names it.
   */
  readonly list: (
    sessionId?: string,
  ) => Effect.Effect<ReadonlyArray<ResolvedClaim>, ClaimsError>;
  /** The claims by `sessionId` that can't be read, each with the file that holds it. */
  readonly damaged: (
    sessionId: string,
  ) => Effect.Effect<ReadonlyArray<DamagedClaim>, ClaimsError>;
  /** The claims by which `sessionId` holds its pages now, in the order of their paths. */
  readonly held: (
    sessionId: string,
  ) => Effect.Effect<ReadonlyArray<ResolvedClaim>, ClaimsError>;
  readonly isActive: (
    resolved: ResolvedClaim | null | undefined,
  ) => Effect.Effect<boolean>;
  readonly namesSession: (
    claim: PageClaim | null | undefined,
    sessionId: string,
  ) => Effect.Effect<boolean, RecordCorruptError | PlatformError.PlatformError>;
  readonly holder: (
    pageDir: string,
  ) => Effect.Effect<
    ResolvedClaim | null,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly mayReceive: (
    pageDir: string,
    sessionId?: string | null,
  ) => Effect.Effect<boolean, RecordCorruptError | PlatformError.PlatformError>;
  readonly refuseHeld: (
    pageDir: string,
    harness: Pick<HarnessInstance, "name" | "session"> | null,
  ) => Effect.Effect<
    void,
    RefusedError | RecordCorruptError | PlatformError.PlatformError
  >;
  readonly refusePastHooks: (
    pageDir: string,
    harness: Pick<HarnessInstance, "session">,
  ) => Effect.Effect<
    void,
    RefusedError | RecordCorruptError | PlatformError.PlatformError
  >;
}

export class Claims extends Context.Service<Claims, ClaimsService>()(
  "leaf/server/agents/Claims",
) {
  static readonly layer: Layer.Layer<
    Claims,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | StateHome
    | Sessions
    | Harnesses
    | PageServices
  > = Layer.effect(
    Claims,
    Effect.gen(function* () {
      const ctx = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
      const withFsPath = Effect.provideContext(ctx);
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const pageServices = yield* PageServices;

      const resolveCanonical = (pageDir: string) => withFsPath(canonicalPath(pageDir));

      const locatorPath = (sessionId: string, payloadPath: string): string =>
        pathService.join(
          home.sessionClaims(sessionId),
          pathService.basename(PAGE_CLAIM.file(payloadPath, pathService)),
        );

      const dropLocator = Effect.fnUntraced(function* (
        sessionId: string,
        payloadPath: string,
      ): Effect.fn.Return<void, PlatformError.PlatformError> {
        yield* fs.remove(locatorPath(sessionId, payloadPath), { force: true });
        const directory = home.sessionClaims(sessionId);
        const left = yield* fs
          .readDirectory(directory)
          .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
        if (left?.length === 0) yield* fs.remove(directory, { recursive: true });
      });

      const retireClaim = Effect.fnUntraced(function* (
        payloadPath: string,
        stored: PageClaim,
      ): Effect.fn.Return<boolean, ClaimsError> {
        return yield* fileLock.withLock(home.claimsLockPath, () =>
          Effect.gen(function* () {
            const current = yield* withFsPath(PAGE_CLAIM.read(payloadPath));
            if (current !== undefined && Equal.equals(current, stored)) {
              yield* withFsPath(PAGE_CLAIM.remove(payloadPath));
              yield* dropLocator(stored.id, payloadPath);
              return true;
            }
            return false;
          }),
        );
      });

      const refusePastHooks = Effect.fn("Claims.refusePastHooks")(function* (
        pageDir: string,
        harness: Pick<HarnessInstance, "session">,
      ): Effect.fn.Return<
        void,
        RefusedError | RecordCorruptError | PlatformError.PlatformError
      > {
        if (yield* pageServices.isPreview(pageDir)) return;
        const behindRoot = yield* sessions.hooksBehind(harness.session);
        if (behindRoot === undefined) return;
        const own = shellQuote(pathService.join(behindRoot, "bin", "leaf"));
        const currentLauncher = shellQuote(yield* withFsPath(launcher()));
        return yield* new RefusedError({
          reason:
            "this session's hooks run an older Leaf, which can't read pages at this " +
            `Leaf's page protocol, so what the user writes on ${pageDir} would never ` +
            `reach you. Run \`${own}\`, the Leaf your hooks run, on every page this session ` +
            "holds or takes. It can't open a page this newer Leaf made; recreate such a " +
            `page with \`${own} page init <new directory>\`. To try this newer Leaf, run ` +
            `\`${currentLauncher} server start <page> --lifetime persistent\` on a page this session ` +
            "doesn't hold, which serves the page without taking it",
        });
      });

      const prepare = Effect.fn("Claims.prepare")(function* (
        harness: HarnessInstance,
        pageDir: string,
        cwd: string,
      ): Effect.fn.Return<PageClaim, RefusedError | ClaimsError> {
        const canonical = yield* resolveCanonical(pageDir);
        yield* refusePastHooks(canonical, harness);
        const owner = yield* harnesses.owner(harness);
        const session = yield* sessions.ensure(harness.session, owner);
        const ts = yield* DateTime.now;
        return {
          page: canonical,
          ts,
          id: harness.session,
          generation: session.generation,
          acquisition: randomHex(16),
          harness: harness.name,
          agent: harness.agent,
          cwd,
        };
      });

      const isActive = Effect.fn("Claims.isActive")(function* (
        resolved: ResolvedClaim | null | undefined,
      ): Effect.fn.Return<boolean> {
        if (resolved === null || resolved === undefined) return false;
        const { claim, session } = resolved;
        if (!isSessionLive(session) || session.generation !== claim.generation) {
          return false;
        }
        return yield* harnesses.ownerLives(session.owner, session, claim.id);
      });

      const publish = Effect.fn("Claims.publish")(function* (
        pageDir: string,
        claim: PageClaim,
      ): Effect.fn.Return<PageClaim, RefusedError | ClaimsError> {
        const canonical = yield* resolveCanonical(pageDir);
        const payloadPath = home.claimPath(canonical);
        const commit = fileLock.withLock(home.claimsLockPath, () =>
          Effect.gen(function* () {
            const previous = yield* withFsPath(PAGE_CLAIM.read(payloadPath));
            const toWrite: PageClaim =
              previous !== undefined && previous.id === claim.id
                ? { ...claim, page: canonical, ts: previous.ts }
                : { ...claim, page: canonical };
            yield* fs.makeDirectory(home.sessionClaims(claim.id), { recursive: true });
            yield* fs.symlink(canonical, locatorPath(claim.id, payloadPath)).pipe(
              Effect.catchIf(
                (err) => err.reason._tag === "AlreadyExists",
                () => Effect.void,
              ),
            );
            yield* withFsPath(PAGE_CLAIM.write(payloadPath, toWrite));
            if (previous !== undefined && previous.id !== claim.id) {
              yield* dropLocator(previous.id, payloadPath);
            }
            return toWrite;
          }),
        );
        return yield* fileLock.withLock(home.sessionLockPath(claim.id), () =>
          Effect.gen(function* () {
            const session = yield* sessions.readLifecycle(claim.id);
            if (yield* isActive({ claim, session })) return yield* commit;
            const pid =
              isSessionLive(session) && session.owner.kind === "pid"
                ? session.owner.pid
                : undefined;
            const remedy =
              pid === undefined ? undefined : yield* withFsPath(sandboxRemedy);
            return yield* new RefusedError({
              reason:
                remedy === undefined
                  ? "the prepared acquisition no longer has a live session"
                  : `the session's process (${pid}) is not visible here: ${remedy}`,
            });
          }),
        );
      });

      const remove = Effect.fn("Claims.remove")(function* (
        pageDir: string,
      ): Effect.fn.Return<void, ClaimsError> {
        const canonical = yield* resolveCanonical(pageDir);
        const payloadPath = home.claimPath(canonical);
        yield* fileLock.withLock(home.claimsLockPath, () =>
          Effect.gen(function* () {
            const stored = yield* withFsPath(PAGE_CLAIM.read(payloadPath));
            yield* withFsPath(PAGE_CLAIM.remove(payloadPath));
            if (stored !== undefined) yield* dropLocator(stored.id, payloadPath);
          }),
        );
      });

      const read = Effect.fn("Claims.read")(function* (
        pageDir: string,
      ): Effect.fn.Return<
        ResolvedClaim | null,
        RecordCorruptError | PlatformError.PlatformError
      > {
        const canonical = yield* resolveCanonical(pageDir);
        const claim = yield* withFsPath(PAGE_CLAIM.read(home.claimPath(canonical)));
        if (claim === undefined) return null;
        const session = yield* sessions.readLifecycle(claim.id);
        return { claim, session };
      });

      const list = Effect.fn("Claims.list")(function* (
        sessionId?: string,
      ): Effect.fn.Return<ReadonlyArray<ResolvedClaim>, ClaimsError> {
        const resolved: Array<ResolvedClaim> = [];
        const lifecycles = new Map<string, ResolvedClaim["session"]>();
        for (const { claim, payloadPath } of yield* withFsPath(
          readClaims(home, sessionId),
        )) {
          if (claim === undefined) continue;
          if (!(yield* withFsPath(pageStands(claim.page)))) {
            yield* retireClaim(payloadPath, claim);
            continue;
          }
          const canonical = yield* resolveCanonical(claim.page);
          if (home.claimPath(canonical) !== payloadPath) continue;

          let session = lifecycles.get(claim.id);
          if (session === undefined) {
            session = yield* sessions
              .readLifecycle(claim.id)
              .pipe(Effect.orElseSucceed(() => null));
            lifecycles.set(claim.id, session);
          }
          resolved.push({ claim, session });
        }
        return resolved;
      });

      const damaged = Effect.fn("Claims.damaged")(function* (
        sessionId: string,
      ): Effect.fn.Return<ReadonlyArray<DamagedClaim>, ClaimsError> {
        const found: Array<DamagedClaim> = [];
        for (const { claim, payloadPath } of yield* withFsPath(
          readClaims(home, sessionId),
        )) {
          if (claim !== undefined) continue;
          const page = yield* fs.readLink(locatorPath(sessionId, payloadPath));
          if (!(yield* withFsPath(pageStands(page)))) continue;
          found.push({
            page,
            record: PAGE_CLAIM.file(payloadPath, pathService),
          });
        }
        return found;
      });

      const held = Effect.fn("Claims.held")(function* (
        sessionId: string,
      ): Effect.fn.Return<ReadonlyArray<ResolvedClaim>, ClaimsError> {
        const active = yield* Effect.filter(yield* list(sessionId), (resolved) =>
          isActive(resolved).pipe(
            Effect.flatMap((live) =>
              live
                ? withFsPath(initialized(resolved.claim.page))
                : Effect.succeed(false),
            ),
          ),
        );
        return active.sort((a, b) => (a.claim.page < b.claim.page ? -1 : 1));
      });

      const namesSession = Effect.fn("Claims.namesSession")(function* (
        claim: PageClaim | null | undefined,
        sessionId: string,
      ): Effect.fn.Return<boolean, RecordCorruptError | PlatformError.PlatformError> {
        if (claim === null || claim === undefined || claim.id !== sessionId) {
          return false;
        }
        return isSessionLive(yield* sessions.readLifecycle(sessionId));
      });

      const holder = Effect.fn("Claims.holder")(function* (
        pageDir: string,
      ): Effect.fn.Return<
        ResolvedClaim | null,
        RecordCorruptError | PlatformError.PlatformError
      > {
        const resolved = yield* read(pageDir);
        return resolved !== null && (yield* isActive(resolved)) ? resolved : null;
      });

      const mayReceive = Effect.fn("Claims.mayReceive")(function* (
        pageDir: string,
        sessionId: string | null = null,
      ): Effect.fn.Return<boolean, RecordCorruptError | PlatformError.PlatformError> {
        if (sessionId === null || sessionId.length === 0) {
          return (yield* holder(pageDir)) === null;
        }
        const resolved = yield* read(pageDir);
        return yield* namesSession(resolved?.claim ?? null, sessionId);
      });

      const refuseHeld = Effect.fn("Claims.refuseHeld")(function* (
        pageDir: string,
        harness: Pick<HarnessInstance, "name" | "session"> | null,
      ): Effect.fn.Return<
        void,
        RefusedError | RecordCorruptError | PlatformError.PlatformError
      > {
        const current = yield* holder(pageDir);
        if (current === null || claimantMatches(current.claim, harness)) return;
        return yield* new RefusedError({
          reason:
            `${pageDir} is held by session ${current.claim.id}, and only that session serves it or changes ` +
            "its layer. Work on the page through that session, or take it over first by " +
            `running \`leaf page claim ${pageDir}\` in an agent session`,
        });
      });

      return Claims.of({
        prepare,
        publish,
        remove,
        read,
        list,
        damaged,
        held,
        isActive,
        namesSession,
        holder,
        mayReceive,
        refuseHeld,
        refusePastHooks,
      });
    }),
  );
}
