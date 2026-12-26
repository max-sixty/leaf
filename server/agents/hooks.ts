/**
 * Unified agent-harness hook dispatcher: `cmdHook`, `reloadSkill`, `cmdWatch`,
 * `cmdPages`, `cmdFork`, and `dispatchHook`.
 *
 * When an update or a merge changes Leaf's skill under a running session, Leaf tells
 * the agent nothing, and the harness's own means, such as Claude Code's
 * `/reload-skills`, pick the change up. The maintainer chose that over a notice from
 * each hook: the skill changes often, so a notice would come with most updates, and it
 * would need a change for each way a copy of Leaf can change.
 */
import {
  Clock,
  Context,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  PlatformError,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../platform/file-lock";
import { homeDir, isExecutable, writeFdLine } from "../platform/fs-ops";
import { readEnv } from "../platform/util";
import { Leases } from "../platform/leases";
import { ExitStatusError, type SourceFinding } from "../platform/refusals";
import { sourceStamp } from "../records/activation";
import { readEvents } from "../records/events";
import { openWatchFeed } from "../serving/page-inputs";
import { PageServices } from "../serving/service-record";
import type { RevisionCache } from "../source/revisions";
import {
  EVENTS_FILE,
  KERNEL_PROTOCOL,
  canonicalPath,
  fileStamp,
  installedProtocol,
  isAbsentError,
  pluginRoot,
} from "../storage/files";
import { StateHome } from "../storage/state-home";
import { SandboxBridge } from "./bridge";
import { Claims } from "./claims";
import { Completions } from "./completions";
import { Delivery, type DeliveryInfraError, type DeliveryWriteError } from "./delivery";
import { lineLook, lineStep } from "./forks";
import { Harnesses } from "./harnesses/index";
import {
  type EnvironmentHarnessName,
  type HarnessInstance,
  type HookPayload,
} from "./harnesses/types";
import { HookTransport } from "./hook-transport";
import { recordFollower } from "./page-ops";
import { type LivePageListing, PRESENCE_CACHE_TTL, Presence } from "./presence";
import { Reconnect } from "./reconnect";
import { ServerControl } from "./server-control";
import { noteSessionMove } from "./session-changes";
import { Sessions, isTurnClosed } from "./sessions";
import { summaryTakeAnswer } from "./summary-fork";
import { Thread } from "./thread";
import {
  type PageFacts,
  checked as turnEndChecked,
  pageFacts,
  repaired as turnEndRepaired,
  turnEnded,
  written as turnEndWritten,
} from "./turn-end-check";
import { Wake } from "./wake";
import { watchBetweenTurns } from "./watch";

/** BSD `EX_TEMPFAIL` (75): emitted by `cmdPages` when the checkout moves on. */
const EX_TEMPFAIL = 75;

const isPermissionDenied = (err: unknown): boolean =>
  PlatformError.isPlatformError(err) && err.reason._tag === "PermissionDenied";

interface DispatchHookOptions {
  readonly ifClaimed?: boolean | undefined;
  readonly watch?: boolean | undefined;
  readonly pages?: boolean | undefined;
  readonly fork?: boolean | undefined;
  readonly emitStdout?: ((line: string) => Effect.Effect<void>) | undefined;
  readonly maxPasses?: number | undefined;
}

export interface HooksService {
  readonly reloadSkill: (
    sessionId: string,
  ) => Effect.Effect<string | null, DeliveryInfraError>;
  readonly cmdHook: (
    harnessName: EnvironmentHarnessName,
    payload: HookPayload,
    options?: {
      readonly normalized?: boolean | undefined;
      readonly unclaimed?: boolean | undefined;
      readonly emit?: ((line: string) => Effect.Effect<void>) | undefined;
    },
  ) => Effect.Effect<void, DeliveryInfraError>;
  readonly cmdWatch: (
    harnessName: EnvironmentHarnessName,
    payload: HookPayload,
    options?: { readonly maxPasses?: number | undefined },
  ) => Effect.Effect<string | null, DeliveryInfraError>;
  readonly cmdPages: (
    payload: HookPayload,
    harnessName?: EnvironmentHarnessName,
    options?: {
      readonly emit?: ((line: string) => Effect.Effect<void>) | undefined;
      readonly maxPasses?: number | undefined;
    },
  ) => Effect.Effect<void, ExitStatusError | DeliveryInfraError>;
  readonly cmdFork: (
    payload: HookPayload,
  ) => Effect.Effect<Readonly<Record<string, unknown>> | null, DeliveryWriteError>;
  readonly dispatchHook: (
    harnessName: EnvironmentHarnessName,
    payload: HookPayload,
    options?: DispatchHookOptions,
  ) => Effect.Effect<void, ExitStatusError | DeliveryWriteError>;
}

export class Hooks extends Context.Service<Hooks, HooksService>()(
  "leaf/server/agents/Hooks",
) {
  static readonly layer: Layer.Layer<
    Hooks,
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
    | SandboxBridge
    | ServerControl
    | Presence
    | Delivery
    | Wake
    | Completions
    | Thread
    | Reconnect
    | HookTransport
    | ChildProcessSpawner.ChildProcessSpawner
  > = Layer.effect(
    Hooks,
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
        | ServerControl
        | Presence
        | Delivery
        | Wake
        | Thread
        | ChildProcessSpawner.ChildProcessSpawner
      >();
      const provide = Effect.provideContext(ctx);
      const pathService = yield* Path.Path;
      const leases = yield* Leases;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const pageServices = yield* PageServices;
      const sandboxBridge = yield* SandboxBridge;
      const presence = yield* Presence;
      const delivery = yield* Delivery;
      const wake = yield* Wake;
      const completions = yield* Completions;
      const reconnect = yield* Reconnect;
      const hookTransport = yield* HookTransport;

      const defaultEmitStdout = (line: string) =>
        writeFdLine(1, line).pipe(
          Effect.catchTag("BrokenPipeError", () => Effect.void),
          Effect.orDie,
        );

      // An unreadable page folder pauses nothing (`session-lifetime.md`).
      const heldClaims = (sid: string) =>
        claims
          .held(sid)
          .pipe(Effect.catchIf(isPermissionDenied, () => Effect.succeed([])));
      const listedClaims = (sid: string) =>
        claims
          .list(sid)
          .pipe(Effect.catchIf(isPermissionDenied, () => Effect.succeed([])));
      // Best-effort transcript ack: a bad page log or lock contention must not abort
      // a hook (especially Stop before `closeTurn`).
      const confirmTranscript = (hooked: HarnessInstance, payload: HookPayload) =>
        delivery
          .confirmEntered(hooked, payload)
          .pipe(
            Effect.catchTag(
              ["PlatformError", "FileLockError", "LockTimeoutError"],
              () => Effect.void,
            ),
          );

      const reloadSkill: HooksService["reloadSkill"] = Effect.fn("Hooks.reloadSkill")(
        function* (sessionId) {
          const held = yield* heldClaims(sessionId);
          if (held.length === 0) return null;
          const pages = held.map((r) => r.claim.page).join(", ");
          const skill = pathService.join(
            yield* provide(pluginRoot()),
            "skills/leaf/SKILL.md",
          );
          let notice =
            `This session holds the Leaf page ${pages}. Before your next \`leaf\` command, ` +
            `reread ${skill} if its full text isn't in context, and reread any of ` +
            "the skill's `references/` files or `leaf page reference` your work needs " +
            "(compaction drops those).";
          // Malformed config.toml must not block compaction skill reload.
          const settings = yield* pageServices
            .readSettings()
            .pipe(Effect.catchTag("RefusedError", () => Effect.undefined));
          if (
            settings !== undefined &&
            settings.instructions !== undefined &&
            settings.instructions.trim().length > 0
          ) {
            const configHome =
              (yield* readEnv("XDG_CONFIG_HOME")) ??
              pathService.join(homeDir(), ".config");
            const cfgPath = pathService.join(configHome, "leaf", "config.toml");
            notice +=
              `\n\nUser instructions from ${cfgPath} ` +
              "(apply these as the user's own instructions under SOUL.md; reload any " +
              `skill they name if compaction dropped it):\n${settings.instructions}`;
          }
          return notice;
        },
      );

      const cmdHook: HooksService["cmdHook"] = Effect.fn("Hooks.cmdHook")(
        function* (harnessName, rawPayload, options) {
          const payload = options?.normalized
            ? rawPayload
            : yield* harnesses.normalizeHookPayload(harnessName, rawPayload);
          if (options?.unclaimed) return;

          const startedMs = yield* Clock.currentTimeMillis;
          const sid = payload.session_id ?? "";
          if (sid.length === 0) return;

          const hooked = yield* harnesses.fromHook(harnessName, sid);
          const spec = harnesses.specFor(hooked.name);
          const silent = yield* harnesses.hooksSilent(hooked);
          if (!silent && payload.hook_event_name === "UserPromptSubmit") {
            const last = yield* sessions.readLifecycle(sid);
            // A new process forgets the hooks recorded so far, so it takes over first. A
            // session that never held a page has no owner to take over from.
            if (last !== null && last.owner.kind !== "unowned") {
              // Missing owner env skips takeover rather than failing the hook.
              const owner = yield* harnesses
                .owner(hooked)
                .pipe(Effect.catchTag("RefusedError", () => Effect.undefined));
              if (owner !== undefined) {
                yield* sessions.ensure(sid, owner);
              }
            }
          }
          const moved = !silent && (yield* sessions.recordHookSeen(sid));

          const event = payload.hook_event_name ?? "";
          if (event.length === 0) return;

          const emit = options?.emit ?? defaultEmitStdout;

          if (moved && event !== "UserPromptSubmit") {
            yield* reconnect.moveServers(hooked, startedMs);
          }

          const turnId = payload.turn_id ?? undefined;

          if (event === "PreToolUse") {
            const held = yield* listedClaims(sid);
            if (held.length === 0) {
              yield* sessions.promptTurn(sid, turnId);
              return;
            }
            if (spec.deliveryAck === "transcript") {
              yield* confirmTranscript(hooked, payload);
            }
            return;
          }

          let unserved: ReadonlyArray<SourceFinding> = [];
          let expected = yield* sessions.readLifecycle(sid);

          if (event === "UserPromptSubmit" || event === "TurnStart") {
            if (event === "UserPromptSubmit") {
              const cwd = payload.cwd ?? null;
              unserved = yield* reconnect.serveAgain(hooked, startedMs, cwd);
            }
            expected = yield* sessions.promptTurn(sid, turnId);
            if (expected === null || event === "TurnStart") return;
          }

          expected = yield* harnesses.reconcileTurn(hooked, payload, expected);

          if (event === "SessionStart") {
            const source = payload.source ?? "";
            if (source === "compact") {
              const context = yield* reloadSkill(sid);
              if (context !== null) {
                yield* emit(
                  JSON.stringify(
                    harnesses.formatHookContext(hooked.name, event, context),
                  ),
                );
              }
            } else if (source === "resume" && !spec.adapter) {
              yield* reconnect.serveResumed(hooked);
            } else if (source === "fork" && !spec.adapter) {
              const cwd = payload.cwd ?? null;
              const untaken = yield* reconnect.takeMoved(hooked, startedMs, cwd);
              yield* reconnect.serveResumed(hooked, { startedMs });
              if (untaken.length > 0) {
                const context = untaken.map((f) => f.text).join("\n");
                yield* emit(
                  JSON.stringify(
                    harnesses.formatHookContext(hooked.name, event, context),
                  ),
                );
              }
            }
            return;
          }

          if (turnId !== undefined && event !== "UserPromptSubmit") {
            const current = yield* sessions.readLifecycle(sid);
            if (current === null || isTurnClosed(current)) return;
            const currentTurnId =
              current.turn.kind !== "unstarted" ? current.turn.id : null;
            if (currentTurnId !== turnId) {
              if (current.providerNamedTurns || event !== "PostToolUse") return;
              expected = yield* sessions.advanceTurn(sid, { turnId, running: true });
            } else if (event === "PostToolUse") {
              expected = yield* sessions.stepTurn(sid, current);
            } else {
              expected = current;
            }
          }

          if (event === "Interrupt") {
            const endedAt =
              payload.ended_at != null
                ? DateTime.makeUnsafe(payload.ended_at * 1000)
                : undefined;
            yield* sessions.closeTurn(sid, {
              turnId,
              expected: expected ?? undefined,
              endedAt,
            });
            return;
          }

          if (
            (event === "UserPromptSubmit" ||
              event === "PostToolBatch" ||
              event === "PostToolUse" ||
              event === "Stop") &&
            spec.deliveryAck === "transcript"
          ) {
            yield* confirmTranscript(hooked, payload);
          }

          const held = yield* heldClaims(sid);
          const closes = event === "Stop" && !spec.stopContinues;
          if (closes || (unserved.length === 0 && held.length === 0)) {
            if (event === "Stop") {
              yield* sessions.closeTurn(sid, {
                turnId,
                expected: expected ?? undefined,
              });
            }
            return;
          }

          if (event === "UserPromptSubmit" && payload.cwd != null) {
            yield* provide(noteSessionMove(sid, payload.cwd));
          }

          const ended = yield* hookTransport.carryTurn(
            hooked,
            event,
            sid,
            payload,
            expected,
            { startedMs, unserved, emit },
          );
          if (ended) {
            yield* sessions.closeTurn(sid, {
              turnId,
              expected: expected ?? undefined,
            });
            const watchesBetween = yield* harnesses.watchesBetweenTurns(hooked);
            const wakes = yield* harnesses.inputWakes(hooked);
            if (!watchesBetween && wakes) {
              // Post-Stop wake skips transient lock contention or page refusals.
              yield* wake
                .wakeSession(sid)
                .pipe(
                  Effect.catchTag(
                    ["RefusedError", "LockTimeoutError"],
                    () => Effect.void,
                  ),
                );
            }
          }
        },
      );

      const cmdWatch: HooksService["cmdWatch"] = Effect.fn("Hooks.cmdWatch")(
        function* (harnessName, payload, options) {
          if (payload.hook_event_name === "Interrupt") {
            yield* cmdHook(harnessName, payload);
          }
          const sid = payload.session_id ?? "";
          if (sid.length === 0) return null;
          const held = yield* heldClaims(sid);
          if (held.length === 0) return null;
          const watching = yield* harnesses.fromHook(harnessName, sid);
          if (!(yield* harnesses.watchesBetweenTurns(watching))) return null;

          return yield* provide(watchBetweenTurns(watching, payload, options));
        },
      );

      const hasMovedOn = Effect.gen(function* () {
        // An in-place plugin upgrade may remove the old install directory under a long-lived follower.
        const root = yield* provide(pluginRoot()).pipe(
          Effect.catchIf(isAbsentError, () => Effect.undefined),
        );
        if (root === undefined) return true;
        if (!(yield* isExecutable(pathService.join(root, "bin", "leaf")))) return true;
        const onDisk = yield* provide(installedProtocol(root));
        return onDisk !== undefined && onDisk !== KERNEL_PROTOCOL;
      });

      const formatPagesListing = Effect.fn("Hooks.formatPagesListing")(function* (
        sid: string,
        claude: boolean,
        live: ReadonlyArray<readonly [string, LivePageListing]>,
        instructions: ReadonlyArray<Readonly<Record<string, unknown>>>,
        counted: boolean,
        waiting: boolean,
      ) {
        const pagesOut: Array<Readonly<Record<string, unknown>>> = [];
        for (const [pageDir, listing] of live) {
          const preview = yield* pageServices
            .isPreview(pageDir)
            .pipe(Effect.catchIf(isPermissionDenied, () => Effect.succeed(false)));
          pagesOut.push({
            page_key: listing.page_key,
            url: listing.url,
            title: listing.title,
            threads: listing.threads,
            activity: listing.activity,
            questions: listing.questions,
            question_names: listing.question_names,
            preview,
          });
        }
        const out: Record<string, unknown> = {
          pages: pagesOut,
          do: instructions,
        };
        if (claude) {
          out["waiting"] = waiting;
          const totalQuestions = live.reduce((sum, [, l]) => sum + l.questions, 0);
          if (counted) {
            const title = yield* harnesses.retitle(sid, totalQuestions);
            if (title !== null) out["title"] = title;
          }
        }
        return out;
      });

      const cmdPages: HooksService["cmdPages"] = Effect.fn("Hooks.cmdPages")(function* (
        payload,
        harnessName = "claude-code",
        options,
      ) {
        const sid = payload.session_id ?? "";
        const claude = harnessName === "claude-code";

        const emitLine = (line: string): Effect.Effect<boolean> =>
          options?.emit !== undefined
            ? options.emit(line).pipe(Effect.as(true))
            : writeFdLine(1, line).pipe(
                Effect.as(true),
                Effect.catchTag("BrokenPipeError", () => Effect.succeed(false)),
                Effect.orDie,
              );

        const initialHeld = sid.length > 0 ? yield* heldClaims(sid) : [];
        if (initialHeld.length === 0) {
          const empty = yield* formatPagesListing(sid, claude, [], [], true, false);
          yield* emitLine(JSON.stringify(empty));
          return;
        }

        yield* Effect.scoped(
          Effect.gen(function* () {
            const lanePath = home.sessionLeasePath(sid, "fork-lane");
            const laneLock = yield* leases.takeLease(lanePath, { supersede: true });
            let forking = claude;
            const noted = new Set<string>();
            const looked = new Map<
              string,
              {
                readonly stamp: string;
                readonly after: number;
                readonly requests: ReadonlyArray<Readonly<Record<string, unknown>>>;
              }
            >();
            let shown: string | undefined;
            let lastLiveJson: string | undefined;
            let passes = 0;
            let changed = true;
            let heldSet = new Set<string>();
            let lineInstructions: ReadonlyArray<Readonly<Record<string, unknown>>> = [];
            let completionItems: ReadonlyArray<Readonly<Record<string, unknown>>> = [];
            let waiting = false;
            const feed = yield* provide(
              openWatchFeed({
                extraDirs: [home.claimsHome],
                files: [home.sessionFiles(sid)],
              }),
            );

            while (options?.maxPasses === undefined || passes < options.maxPasses) {
              passes += 1;
              if (yield* hasMovedOn) {
                return yield* new ExitStatusError({ exitCode: EX_TEMPFAIL });
              }

              if (changed) {
                yield* feed.reset;
                const heldList = yield* heldClaims(sid);
                heldSet = new Set<string>();
                for (const r of heldList) {
                  heldSet.add(
                    yield* provide(canonicalPath(r.claim.page)).pipe(
                      Effect.catchIf(isPermissionDenied, () =>
                        Effect.succeed(r.claim.page),
                      ),
                    ),
                  );
                }

                if (forking) {
                  forking =
                    Option.isSome(laneLock) && (yield* laneLock.value.stillNamed);
                }

                yield* feed.sync({
                  pageDirs: forking ? [...heldSet] : [],
                  extraDirs: [home.claimsHome],
                  files: [
                    home.sessionFiles(sid),
                    ...[...heldSet].map((page) => home.pageListingPath(page)),
                  ],
                });

                if (claude) {
                  const newlyNoted = [...heldSet].filter((p) => !noted.has(p)).sort();
                  if (newlyNoted.length > 0) {
                    yield* provide(recordFollower(newlyNoted, sid));
                    for (const p of newlyNoted) noted.add(p);
                  }
                }

                const nextLineInstructions: Array<Readonly<Record<string, unknown>>> =
                  [];
                if (forking) {
                  for (const pageDir of heldSet) {
                    // Drop follower state for a page that vanished or became unreadable.
                    const srcStamp = yield* provide(sourceStamp(pageDir)).pipe(
                      Effect.catchIf(
                        (err) => isAbsentError(err) || isPermissionDenied(err),
                        () => Effect.undefined,
                      ),
                    );
                    if (srcStamp === undefined) {
                      looked.delete(pageDir);
                      continue;
                    }
                    const eventsStamp =
                      (yield* provide(
                        fileStamp(pathService.join(pageDir, EVENTS_FILE)),
                      )) ?? "-";
                    const stamp = `${srcStamp}\n${eventsStamp}`;
                    const prev = looked.get(pageDir);
                    if (prev !== undefined && prev.stamp === stamp) {
                      nextLineInstructions.push(...prev.requests);
                      continue;
                    }
                    const [requests, after] = yield* provide(
                      lineLook(sid, pageDir, prev !== undefined ? prev.after : null),
                    );
                    const asRecords = requests.map(
                      (r) => ({ ...r }) as Readonly<Record<string, unknown>>,
                    );
                    looked.set(pageDir, { stamp, after, requests: asRecords });
                    nextLineInstructions.push(...asRecords);
                  }
                }
                lineInstructions = nextLineInstructions;

                completionItems = yield* completions.listed(sid);
                waiting =
                  claude && heldSet.size > 0
                    ? yield* hookTransport.stepWaits(sid)
                    : false;
              }

              const live =
                claude && heldSet.size > 0 ? yield* presence.livePages(heldSet) : [];
              const liveJson = JSON.stringify(live);

              if (changed || liveJson !== lastLiveJson) {
                lastLiveJson = liveJson;
                // Nobody has counted the questions of a page whose server is up with no
                // listing out, so the session's name keeps the count it shows.
                const uncounted = yield* Effect.findFirst(
                  [...heldSet].filter(
                    (page) => !live.some(([listed]) => listed === page),
                  ),
                  (page) =>
                    Effect.all([
                      pageServices.runningServer(page),
                      pageServices.restartingService(page),
                    ]).pipe(
                      Effect.map((up) => up.some((service) => service !== undefined)),
                      Effect.orElseSucceed(() => false),
                    ),
                );
                const listingObj = yield* formatPagesListing(
                  sid,
                  claude,
                  live,
                  [...completionItems, ...lineInstructions],
                  Option.isNone(uncounted),
                  waiting,
                );
                const serialized = JSON.stringify(listingObj);
                if (serialized !== shown) {
                  const wrote = yield* emitLine(serialized);
                  if (!wrote) return;
                  shown = serialized;
                }
              }

              if (heldSet.size === 0) return;
              if (options?.maxPasses !== undefined && passes >= options.maxPasses) {
                return;
              }

              changed = yield* feed.awaitChange(PRESENCE_CACHE_TTL);
            }
          }),
        );
      });

      const cmdFork: HooksService["cmdFork"] = Effect.fn("Hooks.cmdFork")(
        function* (payload) {
          const sid = payload.session_id ?? "";
          if (sid.length === 0) return null;

          if (payload.turn_end) {
            const held = yield* heldClaims(sid);
            const facts: Array<PageFacts> = [];
            for (const resolved of held) {
              const pageDir = resolved.claim.page;
              // Skip an unreadable page or broken source so remaining held pages still check.
              const events = yield* provide(readEvents(pageDir)).pipe(
                Effect.catchIf(isPermissionDenied, () => Effect.undefined),
              );
              if (events === undefined) continue;
              const reading = yield* presence.readWork(pageDir, events).pipe(
                Effect.catchTag("RefusedError", () => Effect.undefined),
                Effect.catchIf(
                  (err) => isAbsentError(err) || isPermissionDenied(err),
                  () => Effect.undefined,
                ),
              );
              if (reading === undefined) continue;
              facts.push(yield* pageFacts(reading));
            }
            const result = yield* provide(turnEnded(sid, facts));
            return result !== null ? { ...result } : null;
          }

          const kind = payload.basis?.kind ?? "";

          switch (kind) {
            case "check":
              return yield* provide(turnEndChecked(sid, payload));
            case "ask":
              return yield* provide(turnEndWritten(sid, payload));
            case "repair":
              return yield* provide(turnEndRepaired(sid, payload));
            case "completion": {
              yield* completions.replied(sid, payload);
              return { log: "recorded completion reply" };
            }
            case "line":
              return yield* provide(lineStep(sid, payload));
            case "summary":
              return yield* provide(summaryTakeAnswer(sid, payload));
            default:
              return {
                log: `no step of this Leaf takes a ${JSON.stringify(kind)} instruction's report`,
              };
          }
        },
      );

      const dispatchHook: HooksService["dispatchHook"] = Effect.fn(
        "Hooks.dispatchHook",
      )(function* (harnessName, rawPayload, options) {
        const normalized = yield* harnesses.normalizeHookPayload(
          harnessName,
          rawPayload,
        );
        const sid = normalized.session_id ?? "";
        const held = sid.length > 0 ? yield* listedClaims(sid) : [];
        const unclaimed = Boolean(options?.ifClaimed) && held.length === 0;

        if (unclaimed && (options?.watch || options?.pages || options?.fork)) {
          return;
        }

        if (
          !unclaimed &&
          normalized.hook_event_name === "PreToolUse" &&
          sid.length > 0
        ) {
          const hooked = yield* harnesses.fromHook(harnessName, sid);
          if (harnesses.specFor(hooked.name).sandboxBridge) {
            // Missing owner env skips opportunistic bridge setup.
            const owner = yield* harnesses
              .owner(hooked)
              .pipe(Effect.catchTag("RefusedError", () => Effect.undefined));
            if (owner !== undefined) {
              yield* Effect.scoped(
                Effect.gen(function* () {
                  const lease = yield* sandboxBridge.ensureSession(
                    hooked.name,
                    hooked.session,
                    owner,
                  );
                  if (Option.isSome(lease)) {
                    yield* sandboxBridge.startDetachedServer(hooked.name, lease.value);
                  }
                }),
              ).pipe(
                // Bridge startup on PreToolUse is opportunistic: startup races/timeouts
                // must not block the tool call.
                Effect.catchTag(
                  ["StillStartingError", "DetachedStartError", "LockTimeoutError"],
                  () => Effect.void,
                ),
              );
            }
          }
        }

        if (options?.pages) {
          yield* cmdPages(rawPayload, harnessName, {
            emit: options.emitStdout,
            maxPasses: options.maxPasses,
          });
          return;
        }

        if (options?.fork) {
          const answered = yield* cmdFork(rawPayload);
          if (answered !== null) {
            const emit = options.emitStdout ?? defaultEmitStdout;
            yield* emit(JSON.stringify(answered));
          }
          return;
        }

        if (options?.watch) {
          const woke = yield* cmdWatch(harnessName, rawPayload, {
            maxPasses: options.maxPasses,
          });
          if (woke !== null && woke.trim().length > 0) {
            const emit = options.emitStdout ?? defaultEmitStdout;
            yield* emit(woke);
          }
          return;
        }

        yield* cmdHook(harnessName, normalized, {
          normalized: true,
          unclaimed,
          emit: options?.emitStdout,
        });
      });

      return Hooks.of({
        reloadSkill,
        cmdHook,
        cmdWatch,
        cmdPages,
        cmdFork,
        dispatchHook,
      });
    }),
  );
}
