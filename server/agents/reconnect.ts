/**
 * Reconnecting resumed sessions, taking moved conversations' pages, reviving
 * down servers at prompt/start hooks, and migrating running servers to the
 * active Leaf copy.
 */
import { Clock, Context, Duration, Effect, FileSystem, Layer, Path } from "effect";
import { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { RefusedError, type SourceFinding } from "../platform/refusals";
import { writeRefusal } from "../records/admission";
import { withPageTransaction } from "../records/transaction";
import { PageServices } from "../serving/service-record";
import {
  EVENTS_FILE,
  KERNEL_PROTOCOL,
  canonicalPath,
  pluginRoot,
} from "../storage/files";
import { StateHome } from "../storage/state-home";
import { Claims, claimantMatches } from "./claims";
import { preparingAdapter } from "./codex-adapter";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import { HOOK_TIMEOUT_SECONDS } from "./harnesses/types";
import { readPageEvents } from "./page-ops";
import type { ResolvedClaim } from "./schemas";
import { ServerControl } from "./server-control";
import { Sessions, isSessionLive } from "./sessions";

/** Half of hook timeout reserved for lock acquisition + server revive confirmation. */
const CONFIRM_WITHIN_MS = (HOOK_TIMEOUT_SECONDS / 2) * 1000;

const remainingFrom = (startedMs: number, nowMs: number): Duration.Duration =>
  Duration.millis(Math.max(0, startedMs + CONFIRM_WITHIN_MS - nowMs));

const makeFinding = (
  code: string,
  values: Readonly<Record<string, unknown>>,
  text: string,
): SourceFinding => ({
  code,
  severity: "advice",
  values,
  text,
});

export interface ReconnectService {
  readonly toServe: (harness: HarnessInstance) => Effect.Effect<ReadonlyArray<string>>;
  readonly toMove: (
    harness: HarnessInstance,
    resolved: ResolvedClaim | null,
  ) => Effect.Effect<boolean>;
  readonly moveServers: (
    harness: HarnessInstance,
    startedMs: number,
  ) => Effect.Effect<void>;
  readonly serveAgain: (
    harness: HarnessInstance,
    startedMs: number,
    directory: string | null | undefined,
  ) => Effect.Effect<ReadonlyArray<SourceFinding>>;
  readonly takeMoved: (
    harness: HarnessInstance,
    startedMs: number,
    directory: string | null | undefined,
  ) => Effect.Effect<ReadonlyArray<SourceFinding>>;
  readonly serveResumed: (
    harness: HarnessInstance,
    options?: { readonly startedMs?: number | undefined },
  ) => Effect.Effect<void>;
}

export class Reconnect extends Context.Service<Reconnect, ReconnectService>()(
  "leaf/server/agents/Reconnect",
) {
  static readonly layer: Layer.Layer<
    Reconnect,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | Leases
    | StateHome
    | Sessions
    | Harnesses
    | Claims
    | PageServices
    | ServerControl
    | ChildProcessSpawner.ChildProcessSpawner
  > = Layer.effect(
    Reconnect,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const leases = yield* Leases;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const pageServices = yield* PageServices;
      const serverControl = yield* ServerControl;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      const withFsPath = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );

      const withFsPathLock = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | FileLock>,
      ): Effect.Effect<A, E> =>
        withFsPath(eff.pipe(Effect.provideService(FileLock, fileLock)));

      const isInitialized = (pageDir: string) =>
        fs
          .exists(pathService.join(pageDir, EVENTS_FILE))
          .pipe(Effect.orElseSucceed(() => false));

      const toServe: ReconnectService["toServe"] = Effect.fn("Reconnect.toServe")(
        function* (harness) {
          const all = yield* claims
            .list(harness.session)
            .pipe(Effect.orElseSucceed((): ReadonlyArray<ResolvedClaim> => []));
          const pages: Array<string> = [];
          for (const resolved of all) {
            if (!claimantMatches(resolved.claim, harness)) continue;
            const pageDir = resolved.claim.page;
            if (
              yield* pageServices
                .isPreview(pageDir)
                .pipe(Effect.orElseSucceed(() => false))
            ) {
              continue;
            }
            if (!(yield* isInitialized(pageDir))) continue;
            const service = yield* pageServices
              .readService(pageDir)
              .pipe(Effect.orElseSucceed(() => undefined));
            if (service === undefined || !service.enabled) continue;
            const active = yield* claims.isActive(resolved);
            const canonical = yield* withFsPath(canonicalPath(pageDir)).pipe(
              Effect.orElseSucceed(() => pageDir),
            );
            const running = yield* pageServices
              .runningServer(canonical)
              .pipe(Effect.orElseSucceed(() => undefined));
            if (!(active && running !== undefined)) {
              pages.push(canonical);
            }
          }
          return pages;
        },
      );

      const toMove: ReconnectService["toMove"] = Effect.fn("Reconnect.toMove")(
        function* (harness, resolved) {
          if (resolved === null || !claimantMatches(resolved.claim, harness)) {
            return false;
          }
          const pageDir = resolved.claim.page;
          if (!(yield* claims.isActive(resolved))) return false;
          if (
            yield* pageServices
              .isPreview(pageDir)
              .pipe(Effect.orElseSucceed(() => false))
          ) {
            return false;
          }
          const canonical = yield* withFsPath(canonicalPath(pageDir)).pipe(
            Effect.orElseSucceed(() => pageDir),
          );
          const running = yield* pageServices
            .runningServer(canonical)
            .pipe(Effect.orElseSucceed(() => undefined));
          if (running === undefined) return false;

          const runtimeProto = running.runtime["protocol"];
          const runtimePath =
            typeof running.runtime["path"] === "string"
              ? running.runtime["path"]
              : undefined;
          const root = yield* withFsPath(pluginRoot()).pipe(
            Effect.orElseSucceed(() => ""),
          );
          if (runtimeProto === KERNEL_PROTOCOL && runtimePath === root) {
            return false;
          }
          if (
            runtimePath !== undefined &&
            runtimePath !== root &&
            runtimePath.length > 0
          ) {
            const hasGit = yield* fs
              .exists(pathService.join(runtimePath, ".git"))
              .pipe(Effect.orElseSucceed(() => false));
            if (hasGit) return false;
          }
          const refusal = yield* withFsPath(writeRefusal(canonical)).pipe(
            Effect.catchTag("RefusedError", () => Effect.succeed(null)),
            Effect.orElseSucceed(() => null),
          );
          return refusal === null;
        },
      );

      const moveServers: ReconnectService["moveServers"] = Effect.fn(
        "Reconnect.moveServers",
      )(function* (harness, startedMs) {
        const list = yield* claims
          .list(harness.session)
          .pipe(Effect.orElseSucceed((): ReadonlyArray<ResolvedClaim> => []));
        for (const resolved of list) {
          if (!(yield* toMove(harness, resolved))) continue;
          const nowMs = yield* Clock.currentTimeMillis;
          const pageDir = resolved.claim.page;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const lock = yield* leases.acquireServing(pageDir, {
                deadline: remainingFrom(startedMs, nowMs),
              });
              const latest = yield* claims.read(pageDir);
              if (yield* toMove(harness, latest)) {
                yield* serverControl.moveServer(pageDir, lock);
              }
            }),
          ).pipe(Effect.ignore);
        }
      });

      const claimFrom = (
        holder: HarnessInstance,
        pageDir: string,
        claim: Awaited<ReturnType<typeof claims.prepare>> extends Effect.Effect<
          infer A,
          infer _E,
          infer _R
        >
          ? A
          : never,
        startedMs: number,
      ) =>
        Effect.scoped(
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            yield* leases.acquireServing(pageDir, {
              deadline: remainingFrom(startedMs, nowMs),
            });
            yield* withFsPathLock(
              withPageTransaction(pageDir, {}, () =>
                Effect.gen(function* () {
                  const current = yield* claims.read(pageDir);
                  if (!claimantMatches(current?.claim, holder)) {
                    return yield* new RefusedError({
                      reason: "another session has taken the page, or it was released",
                    });
                  }
                  yield* claims.publish(pageDir, claim);
                }),
              ),
            );
          }),
        );

      const serveAgain: ReconnectService["serveAgain"] = Effect.fn(
        "Reconnect.serveAgain",
      )(function* (harness, startedMs, directory) {
        const found: Array<SourceFinding> = [];
        const addRefused = (pageDir: string, reason: string) => {
          found.push(
            makeFinding(
              "revive-refused",
              { page: pageDir, error: reason },
              `${pageDir}: ${reason}`,
            ),
          );
        };

        const claimed: Array<string> = [];
        const candidates = yield* toServe(harness);
        const cwd = directory ?? ".";

        for (const pageDir of candidates) {
          const outcome = yield* Effect.gen(function* () {
            const claim = yield* claims.prepare(harness, pageDir, cwd);
            yield* claimFrom(harness, pageDir, claim, startedMs);
            return true as const;
          }).pipe(
            Effect.catchTags({
              ServerChangingError: (err) =>
                Effect.gen(function* () {
                  const active = yield* claims
                    .holder(pageDir)
                    .pipe(Effect.orElseSucceed(() => null));
                  if (active === null) addRefused(pageDir, err.reason);
                  return false as const;
                }),
              RefusedError: (err) => {
                addRefused(pageDir, err.reason);
                return Effect.succeed(false as const);
              },
            }),
            Effect.catch((err) => {
              addRefused(pageDir, String(err));
              return Effect.succeed(false as const);
            }),
          );
          if (outcome) claimed.push(pageDir);
        }

        const spec = harnesses.specFor(harness.name);
        if (spec.adapter) {
          const held = yield* claims
            .list(harness.session)
            .pipe(Effect.orElseSucceed(() => []));
          if (held.length > 0) {
            const nowMs = yield* Clock.currentTimeMillis;
            yield* Effect.scoped(
              preparingAdapter(harness, remainingFrom(startedMs, nowMs)).pipe(
                Effect.provideService(FileSystem.FileSystem, fs),
                Effect.provideService(Path.Path, pathService),
                Effect.provideService(FileLock, fileLock),
                Effect.provideService(Leases, leases),
                Effect.provideService(StateHome, home),
                Effect.provideService(Sessions, sessions),
                Effect.provideService(Harnesses, harnesses),
                Effect.provideService(Claims, claims),
                Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
              ),
            ).pipe(Effect.ignore);
          }
        }

        for (const pageDir of claimed) {
          const nowMs = yield* Clock.currentTimeMillis;
          const deadline = remainingFrom(startedMs, nowMs);
          yield* Effect.gen(function* () {
            yield* withFsPath(readPageEvents(pageDir));
            yield* serverControl.revive(pageDir, harness, { deadline });
          }).pipe(
            Effect.catchTag("RefusedError", (err) => {
              addRefused(pageDir, err.reason);
              return Effect.void;
            }),
            Effect.ignore,
          );
        }

        yield* moveServers(harness, startedMs);
        return found;
      });

      const takeMoved: ReconnectService["takeMoved"] = Effect.fn("Reconnect.takeMoved")(
        function* (harness, startedMs, directory) {
          const existing = yield* sessions
            .readLifecycle(harness.session)
            .pipe(Effect.orElseSucceed(() => null));
          if (existing !== null) return [];

          const moved = yield* harnesses.movedFrom(harness);
          if (moved === null) return [];

          const over = yield* sessions
            .readLifecycle(moved)
            .pipe(Effect.orElseSucceed(() => null));
          if (over === null) return [];

          const holder: HarnessInstance = { ...harness, session: moved };
          yield* sessions.endSession(moved).pipe(Effect.ignore);
          const owner = yield* harnesses
            .owner(harness)
            .pipe(Effect.orElseSucceed(() => undefined));
          if (owner === undefined) return [];
          yield* sessions.carryOn(over, harness.session, owner).pipe(Effect.ignore);
          if (over.providerNamedTurns) {
            yield* sessions.recordHookSeen(harness.session).pipe(Effect.ignore);
          }

          const priorClaims = yield* claims
            .list(moved)
            .pipe(Effect.orElseSucceed((): ReadonlyArray<ResolvedClaim> => []));
          const untaken: Array<SourceFinding> = [];
          const cwd = directory ?? ".";

          for (const resolved of priorClaims) {
            const pageDir = resolved.claim.page;
            const ok = yield* Effect.gen(function* () {
              const claim = yield* claims.prepare(harness, pageDir, cwd);
              yield* claimFrom(holder, pageDir, claim, startedMs);
              return true;
            }).pipe(Effect.orElseSucceed(() => false));
            if (!ok) {
              untaken.push(
                makeFinding(
                  "server-down",
                  { page: pageDir },
                  `${pageDir}: server is down`,
                ),
              );
            }
          }
          return untaken;
        },
      );

      const serveResumed: ReconnectService["serveResumed"] = Effect.fn(
        "Reconnect.serveResumed",
      )(function* (harness, options) {
        const record = yield* sessions
          .readLifecycle(harness.session)
          .pipe(Effect.orElseSucceed(() => null));
        if (record !== null) {
          const alive = yield* harnesses.ownerLives(
            record.owner,
            record,
            harness.session,
          );
          if (!alive || !isSessionLive(record)) {
            const owner = yield* harnesses
              .owner(harness)
              .pipe(Effect.orElseSucceed(() => undefined));
            if (owner !== undefined) {
              yield* sessions.takeUp(record, owner).pipe(Effect.ignore);
              if (record.providerNamedTurns) {
                yield* sessions.recordHookSeen(harness.session).pipe(Effect.ignore);
              }
            }
          }
        }

        const pages = yield* toServe(harness);
        for (const pageDir of pages) {
          const deadline =
            options?.startedMs !== undefined
              ? remainingFrom(options.startedMs, yield* Clock.currentTimeMillis)
              : undefined;
          yield* serverControl
            .revive(pageDir, harness, { deadline })
            .pipe(Effect.ignore);
        }
      });

      return Reconnect.of({
        toServe,
        toMove,
        moveServers,
        serveAgain,
        takeMoved,
        serveResumed,
      });
    }),
  );
}
