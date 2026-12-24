/**
 * Unified agent-harness hook dispatcher (`src/leaf/commands/hooks.py`):
 * `cmdHook`, `reloadSkill`, `cmdWatch`, `cmdPages`, `cmdFork`, and `dispatchHook`.
 *
 * Replaces `hooks/scripts/background-watch.py` by folding `--rewake` directly
 * into `dispatchHook(..., { watch: true, rewake: true })` using structured
 * Effect `Scope` teardown and clean exit-2 stderr wakeup.
 */
import {
  Clock,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Stream,
} from "effect";
import { FileLock } from "../platform/file-lock";
import { homeDir, isExecutable, writeFdLine } from "../platform/fs-ops";
import { Leases } from "../platform/leases";
import { ExitStatusError } from "../platform/refusals";
import { PageServices } from "../serving/service-record";
import {
  canonicalPath,
  installedProtocol,
  KERNEL_PROTOCOL,
  launcher,
  pluginRoot,
} from "../storage/files";
import { StateHome } from "../storage/state-home";
import { SandboxBridge } from "./bridge";
import { Claims } from "./claims";
import { Completions } from "./completions";
import { Delivery } from "./delivery";
import { lineLook, lineStep } from "./forks";
import { Harnesses } from "./harnesses/index";
import { type EnvironmentHarnessName, type HookPayload, readEnv } from "./harnesses/types";
import { HookTransport } from "./hook-transport";
import {
  EventWriterPort,
  PageStatePort,
  ServerControlPort,
} from "./ports";
import {
  type LivePageListing,
  Presence,
  PRESENCE_CACHE_TTL,
} from "./presence";
import { Reconnect } from "./reconnect";
import { isTurnClosed, Sessions } from "./sessions";
import { noteSessionMove } from "./session-changes";
import { summaryTakeAnswer } from "./summary-fork";
import { Thread } from "./thread";
import {
  checked as turnEndChecked,
  pageFacts,
  type PageFacts,
  repaired as turnEndRepaired,
  turnEnded,
  written as turnEndWritten,
} from "./turn-end-check";
import { Wake } from "./wake";
import {
  emitWatchOutcome,
  rewakePermitted,
  watchBetweenTurns,
} from "./watch";
import { ChildProcessSpawner } from "effect/process";

/** BSD `EX_TEMPFAIL` (75): emitted by `cmdPages` when the checkout moves on. */
const EX_TEMPFAIL = 75;

const SKILL_FILE = "skills/leaf/SKILL.md";

interface DispatchHookOptions {
  readonly ifClaimed?: boolean | undefined;
  readonly watch?: boolean | undefined;
  readonly rewake?: boolean | undefined;
  readonly pages?: boolean | undefined;
  readonly fork?: boolean | undefined;
  readonly emitStdout?: ((line: string) => Effect.Effect<void>) | undefined;
  readonly emitStderr?: ((line: string) => Effect.Effect<void>) | undefined;
  readonly maxPasses?: number | undefined;
}

export interface HooksService {
  readonly reloadSkill: (sessionId: string) => Effect.Effect<string | null>;
  readonly cmdHook: (
    harnessName: EnvironmentHarnessName,
    payload: HookPayload,
    options?: {
      readonly normalized?: boolean | undefined;
      readonly unclaimed?: boolean | undefined;
      readonly emit?: ((line: string) => Effect.Effect<void>) | undefined;
    },
  ) => Effect.Effect<void>;
  readonly cmdWatch: (
    harnessName: EnvironmentHarnessName,
    payload: HookPayload,
    options?: { readonly maxPasses?: number | undefined },
  ) => Effect.Effect<string | null>;
  readonly cmdPages: (
    payload: HookPayload,
    harnessName?: EnvironmentHarnessName,
    options?: {
      readonly emit?: ((line: string) => Effect.Effect<void>) | undefined;
      readonly maxPasses?: number | undefined;
    },
  ) => Effect.Effect<void, ExitStatusError>;
  readonly cmdFork: (
    payload: HookPayload,
  ) => Effect.Effect<Readonly<Record<string, unknown>> | null>;
  readonly dispatchHook: (
    harnessName: EnvironmentHarnessName,
    payload: HookPayload,
    options?: DispatchHookOptions,
  ) => Effect.Effect<void, ExitStatusError>;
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
    | StateHome
    | Sessions
    | Harnesses
    | Claims
    | PageServices
    | SandboxBridge
    | EventWriterPort
    | PageStatePort
    | ServerControlPort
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
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const leases = yield* Leases;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const pageServices = yield* PageServices;
      const sandboxBridge = yield* SandboxBridge;
      const eventWriter = yield* EventWriterPort;
      const pageState = yield* PageStatePort;
      const serverControl = yield* ServerControlPort;
      const presence = yield* Presence;
      const delivery = yield* Delivery;
      const wake = yield* Wake;
      const completions = yield* Completions;
      const threadService = yield* Thread;
      const reconnect = yield* Reconnect;
      const hookTransport = yield* HookTransport;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      const withFsPath = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );

      const defaultEmitStdout = (line: string) =>
        writeFdLine(1, line).pipe(
          Effect.catchTag("BrokenPipeError", () => Effect.void),
          Effect.orDie,
        );

      const reloadSkill: HooksService["reloadSkill"] = Effect.fn(
        "Hooks.reloadSkill",
      )(function* (sessionId) {
        const held = yield* claims
          .list(sessionId)
          .pipe(Effect.orElseSucceed(() => []));
        if (held.length === 0) return null;
        const pages = held.map((r) => r.claim.page).join(", ");
        let notice =
          `This session holds the Leaf page ${pages}. Before your next \`leaf\` command, ` +
          `reread ${SKILL_FILE} if its full text isn't in context, and reread any of ` +
          "the skill's `references/` files or `leaf page reference` your work needs " +
          "(compaction drops those).";
        const settings = yield* pageServices
          .readSettings()
          .pipe(Effect.orElseSucceed(() => undefined));
        if (
          settings !== undefined &&
          settings.instructions !== undefined &&
          settings.instructions.trim().length > 0
        ) {
          const configHome =
            (yield* readEnv("XDG_CONFIG_HOME")) ?? pathService.join(homeDir(), ".config");
          const cfgPath = pathService.join(configHome, "leaf", "config.toml");
          notice +=
            `\n\nUser instructions from ${cfgPath} ` +
            "(apply these as the user's own instructions under SOUL.md; reload any " +
            `skill they name if compaction dropped it):\n${settings.instructions}`;
        }
        return notice;
      });

      const cmdHook: HooksService["cmdHook"] = Effect.fn("Hooks.cmdHook")(function* (
        harnessName,
        rawPayload,
        options,
      ) {
        const payload = options?.normalized
          ? rawPayload
          : yield* harnesses.normalizeHookPayload(harnessName, rawPayload);
        if (options?.unclaimed) return;

        const startedMs = yield* Clock.currentTimeMillis;
        const sid = typeof payload["session_id"] === "string" ? payload["session_id"] : "";
        if (sid.length === 0) return;

        const hooked = yield* harnesses.fromHook(harnessName, sid);
        const spec = harnesses.specFor(hooked.name);
        const silent = yield* harnesses.hooksSilent(hooked);
        const moved =
          !silent &&
          (yield* sessions.recordHookSeen(sid).pipe(Effect.orElseSucceed(() => false)));

        const event =
          typeof payload["hook_event_name"] === "string"
            ? payload["hook_event_name"]
            : "";
        if (event.length === 0) return;

        const emit = options?.emit ?? defaultEmitStdout;

        if (moved && event !== "UserPromptSubmit") {
          yield* reconnect.moveServers(hooked, startedMs);
        }

        const turnId =
          typeof payload["turn_id"] === "string" ? payload["turn_id"] : undefined;

        if (event === "PreToolUse") {
          const held = yield* claims
            .list(sid)
            .pipe(Effect.orElseSucceed(() => []));
          if (held.length === 0) {
            yield* sessions.promptTurn(sid, turnId).pipe(Effect.ignore);
            return;
          }
          if (spec.deliveryAck === "transcript") {
            yield* delivery.confirmEntered(hooked, payload).pipe(Effect.ignore);
          }
          return;
        }

        let unserved: ReadonlyArray<
          Awaited<ReturnType<typeof reconnect.serveAgain>> extends Effect.Effect<infer A, infer _E, infer _R>
            ? A extends ReadonlyArray<infer F>
              ? F
              : never
            : never
        > = [];
        let expected = yield* sessions
          .readLifecycle(sid)
          .pipe(Effect.orElseSucceed(() => null));

        if (event === "UserPromptSubmit" || event === "TurnStart") {
          if (event === "UserPromptSubmit") {
            const cwd = typeof payload["cwd"] === "string" ? payload["cwd"] : null;
            unserved = yield* reconnect.serveAgain(hooked, startedMs, cwd);
          }
          expected = yield* sessions
            .promptTurn(sid, turnId)
            .pipe(Effect.orElseSucceed(() => null));
          if (expected === null || event === "TurnStart") return;
        }

        expected = yield* harnesses.reconcileTurn(hooked, payload, expected);

        if (event === "SessionStart") {
          const source = typeof payload["source"] === "string" ? payload["source"] : "";
          if (source === "compact") {
            const context = yield* reloadSkill(sid);
            if (context !== null) {
              yield* emit(
                JSON.stringify(harnesses.formatHookContext(hooked.name, event, context)),
              );
            }
          } else if (source === "resume" && !spec.adapter) {
            yield* reconnect.serveResumed(hooked);
          } else if (source === "fork" && !spec.adapter) {
            const cwd = typeof payload["cwd"] === "string" ? payload["cwd"] : null;
            const untaken = yield* reconnect.takeMoved(hooked, startedMs, cwd);
            yield* reconnect.serveResumed(hooked, { startedMs });
            if (untaken.length > 0) {
              const context = untaken.map((f) => f.text).join("\n");
              yield* emit(
                JSON.stringify(harnesses.formatHookContext(hooked.name, event, context)),
              );
            }
          }
          return;
        }

        if (turnId !== undefined && event !== "UserPromptSubmit") {
          const current = yield* sessions
            .readLifecycle(sid)
            .pipe(Effect.orElseSucceed(() => null));
          if (current === null || isTurnClosed(current)) return;
          const currentTurnId =
            current.turn.kind !== "unstarted" ? current.turn.id : null;
          if (currentTurnId !== turnId) {
            if (current.providerNamedTurns || event !== "PostToolUse") return;
            expected = yield* sessions
              .advanceTurn(sid, { turnId, running: true })
              .pipe(Effect.orElseSucceed(() => current));
          } else if (event === "PostToolUse") {
            expected = yield* sessions
              .stepTurn(sid, current)
              .pipe(Effect.orElseSucceed(() => current));
          } else {
            expected = current;
          }
        }

        if (event === "Interrupt") {
          const endedAtSeconds =
            typeof payload["ended_at"] === "number" ? payload["ended_at"] : undefined;
          yield* sessions
            .closeTurn(sid, {
              turnId,
              expected: expected ?? undefined,
              endedAtSeconds,
            })
            .pipe(Effect.ignore);
          return;
        }

        const heldClaims = yield* claims
          .list(sid)
          .pipe(Effect.orElseSucceed(() => []));
        if (
          (event === "UserPromptSubmit" ||
            event === "PostToolBatch" ||
            event === "PostToolUse" ||
            event === "Stop") &&
          spec.deliveryAck === "transcript" &&
          heldClaims.length > 0
        ) {
          yield* delivery.confirmEntered(hooked, payload).pipe(Effect.ignore);
        }

        const closes = event === "Stop" && !spec.stopContinues;
        if (closes || (unserved.length === 0 && heldClaims.length === 0)) {
          if (event === "Stop") {
            yield* sessions
              .closeTurn(sid, { turnId, expected: expected ?? undefined })
              .pipe(Effect.ignore);
          }
          return;
        }

        if (event === "UserPromptSubmit" && typeof payload["cwd"] === "string") {
          yield* noteSessionMove(sid, payload["cwd"]).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, pathService),
            Effect.provideService(Sessions, sessions),
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            Effect.ignore,
          );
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
          yield* sessions
            .closeTurn(sid, { turnId, expected: expected ?? undefined })
            .pipe(Effect.ignore);
          const watchesBetween = yield* harnesses.watchesBetweenTurns(hooked);
          const wakes = yield* harnesses.inputWakes(hooked);
          if (!watchesBetween && wakes) {
            yield* wake.wakeSession(sid).pipe(Effect.ignore);
          }
        }
      });

      const cmdWatch: HooksService["cmdWatch"] = Effect.fn("Hooks.cmdWatch")(
        function* (harnessName, payload, options) {
          if (payload["hook_event_name"] === "Interrupt") {
            yield* cmdHook(harnessName, payload);
          }
          const sid = typeof payload["session_id"] === "string" ? payload["session_id"] : "";
          if (sid.length === 0) return null;
          const held = yield* claims
            .list(sid)
            .pipe(Effect.orElseSucceed(() => []));
          if (held.length === 0) return null;
          const watching = yield* harnesses.fromHook(harnessName, sid);
          if (!(yield* harnesses.watchesBetweenTurns(watching))) return null;

          return yield* watchBetweenTurns(watching, payload, options).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, pathService),
            Effect.provideService(FileLock, fileLock),
            Effect.provideService(Leases, leases),
            Effect.provideService(StateHome, home),
            Effect.provideService(Sessions, sessions),
            Effect.provideService(Harnesses, harnesses),
            Effect.provideService(Claims, claims),
            Effect.provideService(PageServices, pageServices),
            Effect.provideService(EventWriterPort, eventWriter),
            Effect.provideService(PageStatePort, pageState),
            Effect.provideService(ServerControlPort, serverControl),
            Effect.provideService(Presence, presence),
            Effect.provideService(Delivery, delivery),
            Effect.provideService(Wake, wake),
          );
        },
      );

      const hasMovedOn = Effect.gen(function* () {
        const bin = yield* withFsPath(launcher()).pipe(
          Effect.orElseSucceed(() => undefined),
        );
        if (bin === undefined || !(yield* isExecutable(bin))) return true;
        const root = yield* withFsPath(pluginRoot()).pipe(
          Effect.orElseSucceed(() => undefined),
        );
        if (root === undefined) return false;
        const onDisk = yield* withFsPath(installedProtocol(root)).pipe(
          Effect.orElseSucceed(() => undefined),
        );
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
            .pipe(Effect.orElseSucceed(() => false));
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

      const cmdPages: HooksService["cmdPages"] = Effect.fn("Hooks.cmdPages")(
        function* (payload, harnessName = "claude-code", options) {
          const sid = typeof payload["session_id"] === "string" ? payload["session_id"] : "";
          const claude = harnessName === "claude-code";
          const emit = options?.emit ?? defaultEmitStdout;

          const initialHeld =
            sid.length > 0
              ? yield* claims.list(sid).pipe(Effect.orElseSucceed(() => []))
              : [];
          if (initialHeld.length === 0) {
            const empty = yield* formatPagesListing(sid, claude, [], [], true, false);
            yield* emit(JSON.stringify(empty));
            return;
          }

          yield* Effect.scoped(
            Effect.gen(function* () {
              const lanePath = home.sessionLeasePath(sid, "fork-lane");
              let laneLock = claude
                ? yield* leases
                    .takeLease(lanePath, { supersede: true })
                    .pipe(Effect.orElseSucceed(() => Option.none()))
                : Option.none();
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
              let passes = 0;

              while (options?.maxPasses === undefined || passes < options.maxPasses) {
                passes += 1;
                if (yield* hasMovedOn) {
                  return yield* new ExitStatusError({ exitCode: EX_TEMPFAIL });
                }

                const heldList = yield* claims
                  .list(sid)
                  .pipe(Effect.orElseSucceed(() => []));
                const heldSet = new Set<string>();
                for (const r of heldList) {
                  heldSet.add(
                    yield* withFsPath(canonicalPath(r.claim.page)).pipe(
                      Effect.orElseSucceed(() => r.claim.page),
                    ),
                  );
                }

                if (claude) {
                  const newlyNoted = [...heldSet].filter((p) => !noted.has(p)).sort();
                  if (newlyNoted.length > 0) {
                    yield* eventWriter.recordFollower(newlyNoted, sid);
                    for (const p of newlyNoted) noted.add(p);
                  }
                }

                const live =
                  claude && heldSet.size > 0
                    ? yield* presence
                        .livePages(heldSet)
                        .pipe(Effect.orElseSucceed(() => []))
                    : [];

                if (Option.isSome(laneLock)) {
                  const stillOwnsLane = yield* laneLock.value.stillNamed.pipe(
                    Effect.orElseSucceed(() => false),
                  );
                  if (!stillOwnsLane) laneLock = Option.none();
                }

                const lineInstructions: Array<Readonly<Record<string, unknown>>> = [];
                if (Option.isSome(laneLock)) {
                  for (const pageDir of heldSet) {
                    const stamp = yield* pageState
                      .pageReadingStamp(pageDir)
                      .pipe(Effect.orElseSucceed(() => undefined));
                    if (stamp === undefined) {
                      looked.delete(pageDir);
                      continue;
                    }
                    const prev = looked.get(pageDir);
                    if (prev !== undefined && prev.stamp === stamp) {
                      lineInstructions.push(...prev.requests);
                      continue;
                    }
                    const [requests, after] = yield* lineLook(
                      sid,
                      pageDir,
                      prev !== undefined ? prev.after : null,
                    ).pipe(
                      Effect.provideService(FileSystem.FileSystem, fs),
                      Effect.provideService(Path.Path, pathService),
                      Effect.provideService(Claims, claims),
                      Effect.provideService(EventWriterPort, eventWriter),
                      Effect.provideService(Presence, presence),
                    );
                    const asRecords = requests.map(
                      (r) => ({ ...r }) as Readonly<Record<string, unknown>>,
                    );
                    looked.set(pageDir, { stamp, after, requests: asRecords });
                    lineInstructions.push(...asRecords);
                  }
                }

                const completionItems = yield* completions
                  .listed(sid)
                  .pipe(Effect.orElseSucceed(() => []));
                const waiting =
                  claude && heldSet.size > 0
                    ? yield* hookTransport.stepWaits(sid)
                    : false;

                const listingObj = yield* formatPagesListing(
                  sid,
                  claude,
                  live,
                  [...completionItems, ...lineInstructions],
                  true,
                  waiting,
                );
                const serialized = JSON.stringify(listingObj);
                if (serialized !== shown) {
                  yield* emit(serialized);
                  shown = serialized;
                }

                if (heldSet.size === 0) return;
                if (options?.maxPasses !== undefined && passes >= options.maxPasses) {
                  return;
                }

                // Wait for completion notifications, page changes, or presence TTL tick.
                const watchDirs = [home.sessionsDir, ...heldSet];
                const streams = watchDirs.map((d) =>
                  fs.watch(d).pipe(Stream.catch(() => Stream.empty)),
                );
                const onChange = Stream.mergeAll(streams, { concurrency: "unbounded" }).pipe(
                  Stream.take(1),
                  Stream.runDrain,
                  Effect.orElseSucceed(() => undefined),
                );
                yield* onChange.pipe(
                  Effect.timeoutOption(PRESENCE_CACHE_TTL),
                  Effect.asVoid,
                );
              }
            }),
          );
        },
      );

      const cmdFork: HooksService["cmdFork"] = Effect.fn("Hooks.cmdFork")(function* (
        payload,
      ) {
        const sid = typeof payload["session_id"] === "string" ? payload["session_id"] : "";
        if (sid.length === 0) return null;

        const provideForkDeps = <A, E>(
          eff: Effect.Effect<
            A,
            E,
            | FileSystem.FileSystem
            | Path.Path
            | Sessions
            | Claims
            | EventWriterPort
            | PageStatePort
            | ServerControlPort
            | Presence
            | Delivery
            | Thread
          >,
        ) =>
          eff.pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, pathService),
            Effect.provideService(Sessions, sessions),
            Effect.provideService(Claims, claims),
            Effect.provideService(EventWriterPort, eventWriter),
            Effect.provideService(PageStatePort, pageState),
            Effect.provideService(ServerControlPort, serverControl),
            Effect.provideService(Presence, presence),
            Effect.provideService(Delivery, delivery),
            Effect.provideService(Thread, threadService),
          );

        if (payload["turn_end"]) {
          const held = yield* claims
            .list(sid)
            .pipe(Effect.orElseSucceed(() => []));
          const facts: Array<PageFacts> = [];
          for (const resolved of held) {
            const pageDir = resolved.claim.page;
            const events = yield* eventWriter
              .readEvents(pageDir)
              .pipe(Effect.orElseSucceed(() => undefined));
            if (events === undefined) continue;
            const work = yield* presence
              .readWork(pageDir, events)
              .pipe(Effect.orElseSucceed(() => undefined));
            if (work === undefined) continue;
            facts.push(yield* pageFacts(work));
          }
          const result = yield* provideForkDeps(turnEnded(sid, facts));
          return result !== null ? { ...result } : null;
        }

        const rawBasis = Predicate.isObject(payload["basis"])
          ? (payload["basis"] as Readonly<Record<string, unknown>>)
          : {};
        const kind = typeof rawBasis["kind"] === "string" ? rawBasis["kind"] : "";

        switch (kind) {
          case "check":
            return yield* provideForkDeps(turnEndChecked(sid, payload));
          case "ask":
            return yield* provideForkDeps(turnEndWritten(sid, payload));
          case "repair":
            return yield* provideForkDeps(turnEndRepaired(sid, payload));
          case "completion": {
            yield* completions.replied(sid, payload).pipe(Effect.ignore);
            return { log: "recorded completion reply" };
          }
          case "line":
            return yield* provideForkDeps(lineStep(sid, payload));
          case "summary":
            return yield* provideForkDeps(summaryTakeAnswer(sid, payload));
          default:
            return {
              log: `no step of this Leaf takes a ${JSON.stringify(kind)} instruction's report`,
            };
        }
      });

      const dispatchHook: HooksService["dispatchHook"] = Effect.fn(
        "Hooks.dispatchHook",
      )(function* (harnessName, rawPayload, options) {
        const normalized = yield* harnesses.normalizeHookPayload(
          harnessName,
          rawPayload,
        );
        const sid =
          typeof normalized["session_id"] === "string"
            ? normalized["session_id"]
            : "";
        const held =
          sid.length > 0
            ? yield* claims.list(sid).pipe(Effect.orElseSucceed(() => []))
            : [];
        const unclaimed = Boolean(options?.ifClaimed) && held.length === 0;

        if (unclaimed && (options?.watch || options?.pages || options?.fork)) {
          return;
        }

        if (
          !unclaimed &&
          normalized["hook_event_name"] === "PreToolUse" &&
          sid.length > 0
        ) {
          const hooked = yield* harnesses.fromHook(harnessName, sid);
          if (harnesses.specFor(hooked.name).sandboxBridge) {
            const owner = yield* harnesses
              .owner(hooked)
              .pipe(Effect.orElseSucceed(() => undefined));
            if (owner !== undefined) {
              yield* Effect.scoped(
                sandboxBridge.ensureSession(hooked.name, hooked.session, owner),
              ).pipe(Effect.ignore);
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
          const rewake = Boolean(options.rewake);
          if (rewake && !(yield* rewakePermitted)) {
            return;
          }
          const woke = yield* cmdWatch(harnessName, rawPayload, {
            maxPasses: options.maxPasses,
          });
          yield* emitWatchOutcome(woke, {
            rewake,
            writeStdout: options.emitStdout,
            writeStderr: options.emitStderr,
          });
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
