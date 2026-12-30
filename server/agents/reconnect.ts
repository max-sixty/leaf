/**
 * Reconnecting resumed sessions, taking moved conversations' pages, reviving
 * down servers at prompt/start hooks, and migrating running servers to the
 * active Leaf copy.
 */
import {
  Clock,
  Context,
  Duration,
  Effect,
  Equal,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { RefusedError, type SourceFinding, errorMessage } from "../platform/refusals";
import { writeRefusal } from "../records/admission";
import { readEvents } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { renewLayer } from "../pages/renewal";
import { PageServices } from "../serving/service-record";
import { isRunningLeaf } from "../source/layer";
import type { RevisionCache } from "../source/revisions";
import {
  canonicalPath,
  initialized,
  isPermissionDenied,
  pluginRoot,
} from "../storage/files";
import type { LockedRecordError } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { Claims, claimantMatches } from "./claims";
import { preparingAdapter } from "./codex-adapter";
import type { DeliveryWriteError } from "./delivery";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import { HOOK_TIMEOUT_SECONDS } from "./harnesses/types";
import { agentFindings } from "./page-ops";
import { type PageClaim, type ResolvedClaim, terminalPid } from "./schemas";
import { ServerControl } from "./server-control";
import { Sessions, isSessionLive } from "./sessions";

/** Half of hook timeout reserved for lock acquisition + server revive confirmation. */
const CONFIRM_WITHIN_MS = (HOOK_TIMEOUT_SECONDS / 2) * 1000;

const remainingFrom = (startedMs: number, nowMs: number): Duration.Duration =>
  Duration.millis(Math.max(0, startedMs + CONFIRM_WITHIN_MS - nowMs));

export interface ReconnectService {
  readonly toServe: (
    harness: HarnessInstance,
  ) => Effect.Effect<ReadonlyArray<string>, LockedRecordError>;
  readonly toMove: (
    harness: HarnessInstance,
    resolved: ResolvedClaim | null,
  ) => Effect.Effect<boolean, PlatformError.PlatformError>;
  readonly moveServers: (
    harness: HarnessInstance,
    startedMs: number,
  ) => Effect.Effect<ReadonlyArray<SourceFinding>, LockedRecordError>;
  readonly serveAgain: (
    harness: HarnessInstance,
    startedMs: number,
    directory: string | null | undefined,
  ) => Effect.Effect<ReadonlyArray<SourceFinding>, LockedRecordError>;
  readonly serveResumed: (
    harness: HarnessInstance,
    options?: {
      readonly directory?: string | null | undefined;
      readonly replaced?: string | null | undefined;
      readonly startedMs?: number | undefined;
    },
  ) => Effect.Effect<ReadonlyArray<SourceFinding>, DeliveryWriteError>;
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
    | RevisionCache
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
      const ctx = yield* Effect.context<
        | FileSystem.FileSystem
        | Path.Path
        | FileLock
        | Leases
        | RevisionCache
        | StateHome
        | Sessions
        | Harnesses
        | Claims
        | PageServices
        | ChildProcessSpawner.ChildProcessSpawner
      >();
      const provide = Effect.provideContext(ctx);
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const leases = yield* Leases;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const pageServices = yield* PageServices;
      const serverControl = yield* ServerControl;

      const openNow = ({ claim, session }: ResolvedClaim) => {
        const holder = harnesses.fromClaim(claim, session);
        return holder === null ? Effect.succeed(false) : harnesses.sessionOpen(holder);
      };

      const toServe: ReconnectService["toServe"] = Effect.fn("Reconnect.toServe")(
        function* (harness) {
          const all = yield* claims.list(harness.session);
          const pages: Array<string> = [];
          for (const resolved of all) {
            if (!claimantMatches(resolved.claim, harness)) continue;
            const pageDir = resolved.claim.page;
            // Skip unreadable held page folders per claim (`session-lifetime.md`).
            const candidate = yield* Effect.gen(function* () {
              if (yield* pageServices.isPreview(pageDir)) return undefined;
              if (!(yield* provide(initialized(pageDir)))) return undefined;
              const service = yield* pageServices.readService(pageDir);
              if (service === undefined || !service.enabled) return undefined;
              const active = yield* claims.isActive(resolved);
              const canonical = yield* provide(canonicalPath(pageDir));
              const running = yield* pageServices.runningServer(canonical);
              return !(active && running !== undefined) ? canonical : undefined;
            }).pipe(Effect.catchIf(isPermissionDenied, () => Effect.undefined));
            if (candidate !== undefined) {
              pages.push(candidate);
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
          return yield* Effect.gen(function* () {
            if (yield* pageServices.isPreview(pageDir)) return false;
            const canonical = yield* provide(canonicalPath(pageDir));
            const running = yield* pageServices.runningServer(canonical);
            if (running === undefined) return false;

            const current = yield* provide(isRunningLeaf(running.runtime));
            if (current) return false;
            const runtimePath =
              typeof running.runtime["path"] === "string"
                ? running.runtime["path"]
                : undefined;
            const root = yield* provide(pluginRoot());
            if (
              runtimePath !== undefined &&
              runtimePath !== root &&
              runtimePath.length > 0
            ) {
              if (yield* fs.exists(pathService.join(runtimePath, ".git"))) return false;
            }
            const refusal = yield* provide(writeRefusal(canonical)).pipe(
              Effect.catchTag("RefusedError", () => Effect.succeed(null)),
            );
            return refusal === null;
          }).pipe(Effect.catchIf(isPermissionDenied, () => Effect.succeed(false)));
        },
      );

      const moveServers: ReconnectService["moveServers"] = Effect.fn(
        "Reconnect.moveServers",
      )(function* (harness, startedMs) {
        const refused: Array<SourceFinding> = [];
        const list = yield* claims.list(harness.session);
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
          ).pipe(
            Effect.catchTag("RefusedError", (err) =>
              Effect.sync(() => {
                refused.push(agentFindings.moveRefused(pageDir, err.reason));
              }),
            ),
            Effect.catchTag(
              ["ServerChangingError", "FileLockError", "PlatformError"],
              () => Effect.void,
            ),
          );
        }
        return refused;
      });

      // Whoever has a page taken lists it, to take it back once resumed.
      const listMoved = (session: string, page: string, moved: boolean) =>
        sessions.updateState(session, (state) => {
          const others = (state.movedPages ?? []).filter((other) => other !== page);
          const movedPages = moved ? [...others, page] : others;
          return Effect.succeed([{ ...state, movedPages }, undefined] as const);
        });

      const claimFrom = (
        holder: HarnessInstance,
        pageDir: string,
        claim: PageClaim,
        startedMs: number,
      ) =>
        Effect.scoped(
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            yield* leases.acquireServing(pageDir, {
              deadline: remainingFrom(startedMs, nowMs),
            });
            yield* provide(
              withPageTransaction(pageDir, {}, () =>
                Effect.gen(function* () {
                  const current = yield* claims.read(pageDir);
                  if (!claimantMatches(current?.claim, holder)) {
                    return yield* new RefusedError({
                      reason: "another session has taken the page, or it was released",
                    });
                  }
                  if (holder.session !== claim.id)
                    yield* listMoved(holder.session, pageDir, true);
                  yield* claims.publish(pageDir, claim);
                  yield* listMoved(claim.id, pageDir, false);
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
          found.push(agentFindings.reviveRefused(pageDir, reason));
        };

        const claimed: Array<string> = [];
        const candidates = yield* toServe(harness);

        for (const pageDir of candidates) {
          const outcome = yield* Effect.gen(function* () {
            const prior = yield* claims.read(pageDir);
            const claim = yield* claims.prepare(
              harness,
              pageDir,
              directory ?? prior?.claim.cwd ?? ".",
            );
            yield* claimFrom(harness, pageDir, claim, startedMs);
            return true as const;
          }).pipe(
            Effect.catchTags({
              ServerChangingError: (err) =>
                Effect.gen(function* () {
                  const active = yield* claims.holder(pageDir);
                  if (active === null) addRefused(pageDir, err.reason);
                  return false as const;
                }),
              RefusedError: (err) => {
                addRefused(pageDir, err.reason);
                return Effect.succeed(false as const);
              },
            }),
            Effect.catch((err) => {
              addRefused(pageDir, errorMessage(err));
              return Effect.succeed(false as const);
            }),
          );
          if (outcome) claimed.push(pageDir);
        }

        const spec = harnesses.specFor(harness.name);
        if (spec.adapter) {
          const held = yield* claims.held(harness.session);
          let speaksAny = false;
          for (const { claim } of held) {
            const pageDir = claim.page;
            const nowMs = yield* Clock.currentTimeMillis;
            const deadline = remainingFrom(startedMs, nowMs);
            const unready = yield* Effect.gen(function* () {
              if (yield* pageServices.isPreview(pageDir)) return null;
              return yield* provide(renewLayer(pageDir, harness, { deadline }));
            }).pipe(
              Effect.catchTag(["RefusedError", "PlatformError"], () =>
                Effect.succeed(null),
              ),
            );
            if (unready !== null && unready.code !== "renewal-refused") {
              found.push(unready);
            }
            const speaks = yield* provide(writeRefusal(pageDir)).pipe(
              Effect.map((refusal) => refusal === null),
              Effect.catchTag(["RefusedError", "PlatformError"], () =>
                Effect.succeed(false),
              ),
            );
            if (speaks) speaksAny = true;
          }
          if (speaksAny) {
            const nowMs = yield* Clock.currentTimeMillis;
            yield* provide(
              Effect.scoped(preparingAdapter(harness, remainingFrom(startedMs, nowMs))),
            ).pipe(
              Effect.catchTag(
                ["RefusedError", "PlatformError", "FileLockError", "LockTimeoutError"],
                () => Effect.void,
              ),
            );
          }
        }

        for (const pageDir of claimed) {
          const nowMs = yield* Clock.currentTimeMillis;
          const deadline = remainingFrom(startedMs, nowMs);
          const ready = yield* Effect.gen(function* () {
            const unready = yield* provide(renewLayer(pageDir, harness, { deadline }));
            if (unready !== null) found.push(unready);
            yield* provide(readEvents(pageDir));
            return true as const;
          }).pipe(
            // The hook names a page this Leaf can't read (`HookTransport.carryTurn`).
            Effect.catchTag(["RefusedError", "PlatformError"], () =>
              Effect.succeed(false as const),
            ),
          );
          if (!ready) continue;
          yield* serverControl.revive(pageDir, harness, { deadline }).pipe(
            Effect.catchTag("RefusedError", (err) => {
              addRefused(pageDir, err.reason);
              return Effect.void;
            }),
          );
        }

        return [...found, ...(yield* moveServers(harness, startedMs))];
      });

      const serveResumed: ReconnectService["serveResumed"] = Effect.fn(
        "Reconnect.serveResumed",
      )(function* (harness, options) {
        const record = yield* sessions.readLifecycle(harness.session);
        // At a resume, a missing owner env skips takeover rather than failing the hook,
        // matching UserPromptSubmit, so `toServe` still revives the session's pages.
        const named = harnesses.owner(harness);
        const owner = yield* options?.replaced
          ? named
          : named.pipe(Effect.catchTag("RefusedError", () => Effect.undefined));

        let moved = (yield* sessions.readState(harness.session))?.movedPages ?? [];
        const over =
          options?.replaced && record === null
            ? yield* sessions.readLifecycle(options.replaced)
            : null;
        const elsewhere =
          isSessionLive(over) &&
          terminalPid(over.owner) !== undefined &&
          terminalPid(owner) !== undefined &&
          terminalPid(over.owner) !== terminalPid(owner);
        if (over !== null && owner !== undefined && !elsewhere) {
          moved = (yield* claims.list(over.id)).map(({ claim }) => claim.page);
          yield* sessions.endSession(over.id);
          yield* sessions.carryOn(over, harness.session, owner);
          if (over.providerNamedTurns) {
            yield* sessions.recordHookSeen(harness.session);
          }
        }

        const holder = isSessionLive(record) ? record.owner : undefined;
        // A prompt that came first may have begun a generation nothing owns yet.
        // Compares owners, since another program can now have the old one's pid.
        if (
          record !== null &&
          holder?.kind !== "unowned" &&
          owner !== undefined &&
          !Equal.equals(holder, owner)
        ) {
          yield* sessions.takeUp(record, owner);
          if (record.providerNamedTurns) {
            yield* sessions.recordHookSeen(harness.session);
          }
        }

        const startedMs = options?.startedMs ?? (yield* Clock.currentTimeMillis);
        const untaken: Array<SourceFinding> = [];
        for (const page of moved) {
          const now = yield* claims.read(page);
          if (now === null || !(yield* provide(initialized(page)))) continue;
          // A session this process ran before may not have been recorded as ended yet.
          const ended =
            Equal.equals(now.session?.owner, owner) ||
            !(yield* claims.isActive(now)) ||
            !(yield* openNow(now));
          if (!ended) continue;
          const { cwd, id } = now.claim;
          yield* claims.prepare(harness, page, options?.directory ?? cwd).pipe(
            Effect.flatMap((claim) =>
              claimFrom({ ...harness, session: id }, page, claim, startedMs),
            ),
            Effect.catch(() =>
              Effect.sync(() => untaken.push(agentFindings.serverDown(page))),
            ),
          );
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
        return untaken;
      });

      return Reconnect.of({
        toServe,
        toMove,
        moveServers,
        serveAgain,
        serveResumed,
      });
    }),
  );
}
