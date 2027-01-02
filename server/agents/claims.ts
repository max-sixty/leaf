/**
 * Flat page-claim authority (`Claims` service).
 *
 * Claims live flat at `claims/<page-key>.json`, and each session keeps a symlink
 * to every page it holds at `claims/<session-key>/<page-key>.json`, by which any
 * Leaf on the machine finds the session's pages. `PageClaim` is immutable after publication
 * and written atomically; `ResolvedClaim` pairs `{ claim, session }`, and empty
 * `claims/<session-key>/` directories are removed when the session retires.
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
import { sandboxRemedy } from "../platform/sandbox";
import { providing, randomHex, shellQuote } from "../platform/util";
import { RefusedError } from "../platform/refusals";
import { PageServices } from "../serving/service-record";
import {
  SESSION_FILE,
  canonicalPath,
  initialized,
  isPermissionDenied,
  launcher,
} from "../storage/files";
import { type LockedRecordError, pageExists } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import {
  PAGE_CLAIM,
  PAGE_SESSION,
  type PageClaim,
  type PageSession,
  type ResolvedClaim,
  terminalPid,
} from "./schemas";
import { isSessionLive, readClaims, Sessions } from "./sessions";

const pageSessionPath = (pageDir: string) =>
  Path.Path.useSync((pathService) => pathService.join(pageDir, SESSION_FILE));

/** Whose page `pageDir` is (`PAGE_SESSION`), or `undefined` where no session has had it. */
export const readPageSession = Effect.fn("claims.readPageSession")(function* (
  pageDir: string,
) {
  return yield* PAGE_SESSION.read(yield* pageSessionPath(pageDir));
});

export const writePageSession = Effect.fn("claims.writePageSession")(function* (
  pageDir: string,
  next: PageSession,
) {
  const file = yield* pageSessionPath(pageDir);
  if (!Equal.equals(yield* PAGE_SESSION.read(file), next))
    yield* PAGE_SESSION.write(file, next);
});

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
  ) => Effect.Effect<PageClaim, RefusedError | LockedRecordError>;
  readonly publish: (
    pageDir: string,
    claim: PageClaim,
  ) => Effect.Effect<PageClaim, RefusedError | LockedRecordError>;
  readonly remove: (pageDir: string) => Effect.Effect<void, LockedRecordError>;
  readonly read: (
    pageDir: string,
  ) => Effect.Effect<ResolvedClaim | null, PlatformError.PlatformError>;
  /**
   * Every claim on a page still here, or those that name `sessionId`, including one its
   * session no longer holds by. Drops the claim on a page that is gone, and queues a line
   * telling the session that held it.
   */
  readonly list: (
    sessionId?: string,
  ) => Effect.Effect<ReadonlyArray<ResolvedClaim>, LockedRecordError>;
  /** The claims by which `sessionId` holds its pages now, in the order of their paths. */
  readonly held: (
    sessionId: string,
  ) => Effect.Effect<ReadonlyArray<ResolvedClaim>, LockedRecordError>;
  readonly isActive: (
    resolved: ResolvedClaim | null | undefined,
  ) => Effect.Effect<boolean>;
  /** Whether a process has the claiming session open now. A harness this Leaf doesn't know
   *  reads as open. */
  readonly sessionOpen: (resolved: ResolvedClaim) => Effect.Effect<boolean>;
  readonly namesSession: (
    claim: PageClaim | null | undefined,
    sessionId: string,
  ) => Effect.Effect<boolean, PlatformError.PlatformError>;
  readonly holder: (
    pageDir: string,
  ) => Effect.Effect<ResolvedClaim | null, PlatformError.PlatformError>;
  readonly mayReceive: (
    pageDir: string,
    sessionId?: string | null,
  ) => Effect.Effect<boolean, PlatformError.PlatformError>;
  readonly refuseHeld: (
    pageDir: string,
    harness: Pick<HarnessInstance, "name" | "session"> | null,
  ) => Effect.Effect<void, RefusedError | PlatformError.PlatformError>;
  readonly refusePastHooks: (
    pageDir: string,
    harness: Pick<HarnessInstance, "session">,
  ) => Effect.Effect<void, RefusedError | PlatformError.PlatformError>;
}

export class Claims extends Context.Service<Claims, ClaimsService>()(
  "leaf/server/agents/Claims",
) {
  static readonly layer: Layer.Layer<
    Claims,
    never,
    FileSystem.FileSystem | Path.Path | StateHome | Sessions | Harnesses | PageServices
  > = Layer.effect(
    Claims,
    Effect.gen(function* () {
      const withFsPath = yield* providing(FileSystem.FileSystem, Path.Path);
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const pageServices = yield* PageServices;

      const locatorPath = (sessionId: string, payloadPath: string): string =>
        pathService.join(
          home.sessionClaims(sessionId),
          pathService.basename(payloadPath),
        );

      const dropLocator = (
        sessionId: string,
        payloadPath: string,
      ): Effect.Effect<void, PlatformError.PlatformError> =>
        fs.remove(locatorPath(sessionId, payloadPath), { force: true });

      const retireClaim = Effect.fnUntraced(function* (
        payloadPath: string,
        stored: PageClaim,
      ) {
        const current = yield* PAGE_CLAIM.read(payloadPath);
        if (current !== undefined && Equal.equals(current, stored)) {
          yield* PAGE_CLAIM.remove(payloadPath);
          yield* dropLocator(stored.id, payloadPath);
          return true;
        }
        return false;
      }, withFsPath);

      const refusePastHooks: ClaimsService["refusePastHooks"] = Effect.fn(
        "Claims.refusePastHooks",
      )(function* (pageDir, harness) {
        if (yield* pageServices.isPreview(pageDir)) return;
        const behindRoot = yield* sessions.hooksBehind(harness.session);
        if (behindRoot === undefined) return;
        const own = shellQuote(pathService.join(behindRoot, "bin", "leaf"));
        const currentLauncher = shellQuote(yield* launcher());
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
      }, withFsPath);

      const prepare: ClaimsService["prepare"] = Effect.fn("Claims.prepare")(function* (
        harness,
        pageDir,
        cwd,
      ) {
        const canonical = yield* canonicalPath(pageDir);
        yield* refusePastHooks(canonical, harness);
        const owner = yield* harnesses.owner(harness);
        const session = yield* sessions.ensure(harness.session, owner);
        if (harnesses.specFor(harness.name).deliveryAck === "none") {
          yield* harnesses.reconcileTurn(harness, {}, session);
        }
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
      }, withFsPath);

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

      const sessionOpen: ClaimsService["sessionOpen"] = ({ claim, session }) => {
        const holder = harnesses.fromClaim(claim, session);
        return holder === null ? Effect.succeed(true) : harnesses.sessionOpen(holder);
      };

      const publish: ClaimsService["publish"] = Effect.fn("Claims.publish")(function* (
        pageDir,
        claim,
      ) {
        const canonical = yield* canonicalPath(pageDir);
        const session = yield* sessions.readLifecycle(claim.id);
        if (!(yield* isActive({ claim, session }))) {
          const pid = isSessionLive(session) ? terminalPid(session.owner) : undefined;
          const remedy = pid === undefined ? undefined : yield* sandboxRemedy;
          return yield* new RefusedError({
            reason:
              remedy === undefined
                ? `this session has ended${pid === undefined ? "" : `, since its process (${pid}) isn't running`}, so it can't hold ${canonical}`
                : `the session's process (${pid}) is not visible here: ${remedy}`,
          });
        }
        const payloadPath = home.claimPath(canonical);
        const previous = yield* PAGE_CLAIM.read(payloadPath);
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
        yield* PAGE_CLAIM.write(payloadPath, toWrite);
        yield* writePageSession(canonical, {
          session: claim.id,
          harness: claim.harness,
          cwd: claim.cwd,
        });
        if (previous !== undefined && previous.id !== claim.id) {
          yield* dropLocator(previous.id, payloadPath);
        }
        return toWrite;
      }, withFsPath);

      const remove: ClaimsService["remove"] = Effect.fn("Claims.remove")(function* (
        pageDir,
      ) {
        const canonical = yield* canonicalPath(pageDir);
        const payloadPath = home.claimPath(canonical);
        const stored = yield* PAGE_CLAIM.read(payloadPath);
        yield* PAGE_CLAIM.remove(payloadPath);
        if (stored !== undefined) yield* dropLocator(stored.id, payloadPath);
      }, withFsPath);

      const read: ClaimsService["read"] = Effect.fn("Claims.read")(function* (pageDir) {
        const canonical = yield* canonicalPath(pageDir);
        const claim = yield* PAGE_CLAIM.read(home.claimPath(canonical));
        if (claim === undefined) return null;
        const session = yield* sessions.readLifecycle(claim.id);
        return { claim, session };
      }, withFsPath);

      const list: ClaimsService["list"] = Effect.fn("Claims.list")(function* (
        sessionId,
      ) {
        const resolved: Array<ResolvedClaim> = [];
        const lifecycles = new Map<string, ResolvedClaim["session"]>();
        for (const { claim, payloadPath } of yield* readClaims(home, sessionId)) {
          if (!(yield* pageExists(claim.page))) {
            if (
              (yield* retireClaim(payloadPath, claim)) &&
              (yield* sessions.readLifecycle(claim.id)) !== null
            )
              yield* sessions.queueLines(claim.id, [
                `${claim.page} was moved or deleted, so this session no longer holds it ` +
                  "and nothing the user writes there reaches you. If it was moved, " +
                  "`leaf server start <its new path>` serves it there and holds it",
              ]);
            continue;
          }
          // Skip unreadable held page folders per claim so one PermissionDenied page
          // never fails `list` or hides the session's other pages (`session-lifetime.md`).
          const canonical = yield* canonicalPath(claim.page).pipe(
            Effect.catchIf(isPermissionDenied, () => Effect.undefined),
          );
          if (canonical === undefined || home.claimPath(canonical) !== payloadPath) {
            continue;
          }

          let session = lifecycles.get(claim.id);
          if (session === undefined) {
            session = yield* sessions.readLifecycle(claim.id);
            lifecycles.set(claim.id, session);
          }
          resolved.push({ claim, session });
        }
        return resolved;
      }, withFsPath);

      const held: ClaimsService["held"] = Effect.fn("Claims.held")(function* (
        sessionId,
      ) {
        const active = yield* Effect.filter(yield* list(sessionId), (resolved) =>
          isActive(resolved).pipe(
            Effect.flatMap((live) =>
              live
                ? initialized(resolved.claim.page).pipe(
                    // Skip unreadable page folders per claim rather than failing `held`
                    // for the session's other pages (`session-lifetime.md`).
                    Effect.catchIf(isPermissionDenied, () => Effect.succeed(false)),
                  )
                : Effect.succeed(false),
            ),
          ),
        );
        return active.sort((a, b) => (a.claim.page < b.claim.page ? -1 : 1));
      }, withFsPath);

      const namesSession = Effect.fn("Claims.namesSession")(function* (
        claim: PageClaim | null | undefined,
        sessionId: string,
      ): Effect.fn.Return<boolean, PlatformError.PlatformError> {
        if (claim === null || claim === undefined || claim.id !== sessionId) {
          return false;
        }
        return isSessionLive(yield* sessions.readLifecycle(sessionId));
      });

      const holder = Effect.fn("Claims.holder")(function* (
        pageDir: string,
      ): Effect.fn.Return<ResolvedClaim | null, PlatformError.PlatformError> {
        const resolved = yield* read(pageDir);
        return resolved !== null && (yield* isActive(resolved)) ? resolved : null;
      });

      const mayReceive = Effect.fn("Claims.mayReceive")(function* (
        pageDir: string,
        sessionId: string | null = null,
      ): Effect.fn.Return<boolean, PlatformError.PlatformError> {
        if (sessionId === null || sessionId.length === 0) {
          return (yield* holder(pageDir)) === null;
        }
        const resolved = yield* read(pageDir);
        return yield* namesSession(resolved?.claim ?? null, sessionId);
      });

      const refuseHeld = Effect.fn("Claims.refuseHeld")(function* (
        pageDir: string,
        harness: Pick<HarnessInstance, "name" | "session"> | null,
      ): Effect.fn.Return<void, RefusedError | PlatformError.PlatformError> {
        const current = yield* holder(pageDir);
        if (current === null || claimantMatches(current.claim, harness)) return;
        // Nobody is at work in a session whose terminal the user closed.
        if (!(yield* sessionOpen(current))) return;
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
        held,
        isActive,
        sessionOpen,
        namesSession,
        holder,
        mayReceive,
        refuseHeld,
        refusePastHooks,
      });
    }),
  );
}
