/**
 * Flat page-claim authority (`Claims` service) (`src/leaf/base/claims.py`,
 * `src/leaf/base/service.py`).
 *
 * Claims live flat at `claims/<page-key>@1.json` with NO symlink-locator shadow
 * directories and NO mutable `wake` field. `PageClaim` is immutable after
 * publication, `ResolvedClaim` pairs `{ claim, session }` explicitly without
 * dict spreading, and `claims.lock` is taken only by `publish`, `remove`, and
 * `retireGone` (strictly after `sessions/<key>.lock`, never on reads or wakes).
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
import { randomHex, shellQuote } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { PageServices } from "../serving/service-record";
import { canonicalPath, launcher } from "../storage/files";
import { pageStands, type RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import { PAGE_CLAIM, type PageClaim, type ResolvedClaim } from "./schemas";
import { isSessionLive, Sessions } from "./sessions";

type PageHolder =
  | { readonly _tag: "claim"; readonly resolved: ResolvedClaim }
  | { readonly _tag: "other-version"; readonly description: string };

type ClaimsError =
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

/** Whether two claim readings represent the exact same acquisition (`service.same_claim`). */
export const sameClaim = (
  left: PageClaim | null | undefined,
  right: PageClaim | null | undefined,
): boolean => {
  if (left === null || left === undefined || right === null || right === undefined) {
    return (left ?? null) === (right ?? null);
  }
  return left.acquisition === right.acquisition;
};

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
  ) => Effect.Effect<PageClaim, ClaimsError>;
  readonly remove: (
    pageDir: string,
  ) => Effect.Effect<
    void,
    PlatformError.PlatformError | FileLockError | LockTimeoutError
  >;
  readonly read: (
    pageDir: string,
  ) => Effect.Effect<
    ResolvedClaim | null,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly list: (
    sessionId?: string,
  ) => Effect.Effect<ReadonlyArray<ResolvedClaim>, ClaimsError>;
  readonly forSession: (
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
    sessionId?: string | null,
  ) => Effect.Effect<
    PageHolder | null,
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
  readonly retireGone: Effect.Effect<number, ClaimsError>;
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
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const pageServices = yield* PageServices;

      const withFsPath = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );

      const resolveCanonical = (pageDir: string) => withFsPath(canonicalPath(pageDir));

      const retireClaim = Effect.fnUntraced(function* (
        payloadPath: string,
        stored: PageClaim,
      ): Effect.fn.Return<boolean, ClaimsError> {
        return yield* fileLock.withLock(home.claimsLockPath, () =>
          Effect.gen(function* () {
            const current = yield* withFsPath(PAGE_CLAIM.read(payloadPath));
            if (current !== undefined && Equal.equals(current, stored)) {
              yield* withFsPath(PAGE_CLAIM.remove(payloadPath));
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
        const ts = DateTime.formatIso(yield* DateTime.now);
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

      const publish = Effect.fn("Claims.publish")(function* (
        pageDir: string,
        claim: PageClaim,
      ): Effect.fn.Return<PageClaim, ClaimsError> {
        const canonical = yield* resolveCanonical(pageDir);
        const payloadPath = home.claimPath(canonical);
        return yield* fileLock.withLock(home.claimsLockPath, () =>
          Effect.gen(function* () {
            const previous = yield* withFsPath(PAGE_CLAIM.read(payloadPath));
            const toWrite: PageClaim =
              previous !== undefined && previous.id === claim.id
                ? { ...claim, page: canonical, ts: previous.ts }
                : { ...claim, page: canonical };
            yield* withFsPath(PAGE_CLAIM.write(payloadPath, toWrite));
            for (const other of yield* withFsPath(PAGE_CLAIM.others(payloadPath))) {
              yield* fs.remove(other, { force: true });
            }
            return toWrite;
          }),
        );
      });

      const remove = Effect.fn("Claims.remove")(function* (
        pageDir: string,
      ): Effect.fn.Return<
        void,
        PlatformError.PlatformError | FileLockError | LockTimeoutError
      > {
        const canonical = yield* resolveCanonical(pageDir);
        const payloadPath = home.claimPath(canonical);
        yield* fileLock.withLock(home.claimsLockPath, () =>
          withFsPath(PAGE_CLAIM.removeAll(payloadPath)),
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
        const paths = yield* withFsPath(PAGE_CLAIM.glob(home.claimsHome)).pipe(
          Effect.catchIf(
            (err) => err.reason._tag === "PermissionDenied",
            () => Effect.succeed([] as ReadonlyArray<string>),
          ),
        );
        const resolved: Array<ResolvedClaim> = [];
        const lifecycleCache = new Map<string, ResolvedClaim["session"]>();

        for (const payloadPath of paths) {
          const stored = yield* withFsPath(PAGE_CLAIM.read(payloadPath));
          if (stored === undefined) continue;
          if (sessionId !== undefined && stored.id !== sessionId) continue;
          const stands = yield* pageStands(stored.page).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
          );
          if (!stands) {
            yield* retireClaim(payloadPath, stored);
            continue;
          }
          const canonical = yield* resolveCanonical(stored.page);
          if (home.claimPath(canonical) !== payloadPath) continue;

          let session = lifecycleCache.get(stored.id);
          if (session === undefined && !lifecycleCache.has(stored.id)) {
            session = yield* sessions.readLifecycle(stored.id);
            lifecycleCache.set(stored.id, session);
          }
          resolved.push({ claim: stored, session: session ?? null });
        }
        return resolved;
      });

      const forSession = (sessionId: string) => list(sessionId);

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
        sessionId: string | null = null,
      ): Effect.fn.Return<
        PageHolder | null,
        RecordCorruptError | PlatformError.PlatformError
      > {
        const canonical = yield* resolveCanonical(pageDir);
        const payloadPath = home.claimPath(canonical);
        const claim = yield* withFsPath(PAGE_CLAIM.read(payloadPath));

        if (claim !== undefined) {
          const session = yield* sessions.readLifecycle(claim.id);
          const resolved: ResolvedClaim = { claim, session };
          if (yield* isActive(resolved)) {
            return { _tag: "claim", resolved };
          }
          if (
            claim.id !== sessionId &&
            (session === null ||
              (session.generation !== claim.generation && session.endedAt === null)) &&
            (yield* sessions.hasOtherLifecycleShape(claim.id))
          ) {
            return {
              _tag: "other-version",
              description: `session ${claim.id}, whose lifecycle another Leaf version keeps`,
            };
          }
        }

        const others = yield* withFsPath(PAGE_CLAIM.others(payloadPath));
        if (others.length > 0) {
          return {
            _tag: "other-version",
            description: `a session of another Leaf version, by the claim ${others[0]}`,
          };
        }
        return null;
      });

      const mayReceive = Effect.fn("Claims.mayReceive")(function* (
        pageDir: string,
        sessionId: string | null = null,
      ): Effect.fn.Return<boolean, RecordCorruptError | PlatformError.PlatformError> {
        if (sessionId === null || sessionId.length === 0) {
          return (yield* holder(pageDir, null)) === null;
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
        const current = yield* holder(pageDir, harness?.session ?? null);
        if (current === null) return;
        let heldBy: string | undefined;
        if (current._tag === "claim") {
          if (!claimantMatches(current.resolved.claim, harness)) {
            heldBy = `session ${current.resolved.claim.id}`;
          }
        } else {
          heldBy = current.description;
        }
        if (heldBy === undefined) return;
        return yield* new RefusedError({
          reason:
            `${pageDir} is held by ${heldBy}, and only that session serves it or changes ` +
            "its layer. Work on the page through that session, or take it over first by " +
            `running \`leaf page claim ${pageDir}\` in an agent session`,
        });
      });

      const retireGone: Effect.Effect<number, ClaimsError> = Effect.gen(function* () {
        const paths = yield* withFsPath(PAGE_CLAIM.glob(home.claimsHome)).pipe(
          Effect.catchIf(
            (err) => err.reason._tag === "PermissionDenied",
            () => Effect.succeed([] as ReadonlyArray<string>),
          ),
        );
        let retired = 0;
        for (const payloadPath of paths) {
          const stored = yield* withFsPath(PAGE_CLAIM.read(payloadPath));
          if (stored === undefined) continue;
          const stands = yield* pageStands(stored.page).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
          );
          if (!stands && (yield* retireClaim(payloadPath, stored))) {
            retired++;
          }
        }
        return retired;
      }).pipe(Effect.withSpan("Claims.retireGone"));

      return Claims.of({
        prepare,
        publish,
        remove,
        read,
        list,
        forSession,
        isActive,
        namesSession,
        holder,
        mayReceive,
        refuseHeld,
        refusePastHooks,
        retireGone,
      });
    }),
  );
}
