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
  Predicate,
  Path,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../platform/file-lock";
import { isExecutable, writeFdLine, writeFdLineQuiet } from "../platform/fs-ops";
import { providing, readEnv } from "../platform/util";
import { Leases } from "../platform/leases";
import { ExitStatusError, type SourceFinding } from "../platform/refusals";
import { sourceStamp } from "../records/activation";
import { readEvents } from "../records/events";
import { openWatchFeed } from "../serving/page-inputs";
import { PageServices } from "../serving/service-record";
import { settingsPath } from "../source/layer";
import { RevisionCache } from "../source/revisions";
import {
  EVENTS_FILE,
  KERNEL_PROTOCOL,
  canonicalPath,
  fileStamp,
  installedProtocol,
  isAbsentError,
  isPermissionDenied,
  launcher,
  pluginRoot,
} from "../storage/files";
import type { LockedRecordError } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { queuedAgentLines } from "./agent-queue";
import { SandboxBridge } from "./bridge";
import { Claims } from "./claims";
import { Completions } from "./completions";
import { Delivery, type DeliveryWriteError, typedMessages } from "./delivery";
import { lineLook, lineStep } from "./forks";
import { claudeCodePrompt } from "./harnesses/claude-code";
import { Harnesses } from "./harnesses/index";
import { ownWorkAllowed } from "./harnesses/permission-answer";
import {
  type HarnessInstance,
  type HookHarnessName,
  type HookPayload,
} from "./harnesses/types";
import { HookTransport } from "./hook-transport";
import { promptInstruction } from "./instructions";
import { recordFollower } from "./page-ops";
import type { SessionState } from "./schemas";
import { type LivePageListing, PRESENCE_CACHE_TTL, Presence } from "./presence";
import {
  awaitSentBack,
  permissionAnswer,
  planApproved,
  writesPlanPage,
} from "./plan-mode";
import { Reconnect } from "./reconnect";
import { ServerControl } from "./server-control";
import { noteSessionMove } from "./session-changes";
import { Sessions, isTurnClosed, turnIdOf } from "./sessions";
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

/** A call as the page names it: its tool, and for Bash the agent's own few words for what
 * the command is for. Never the command, nor another tool's `description`, which can be
 * what it sends, such as an issue's body. */
const callOf = ({ tool_name, tool_input }: HookPayload) => ({
  tool: tool_name ?? "a tool",
  ...(tool_name === "Bash" &&
    Predicate.isString(tool_input?.["description"]) && {
      purpose: tool_input["description"],
    }),
});

/** BSD `EX_TEMPFAIL` (75): emitted by `cmdPages` when the checkout moves on. */
const EX_TEMPFAIL = 75;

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
  ) => Effect.Effect<string | null, LockedRecordError>;
  readonly cmdHook: (
    harnessName: HookHarnessName,
    payload: HookPayload,
    options?: {
      readonly normalized?: boolean | undefined;
      readonly unclaimed?: boolean | undefined;
      readonly emit?: ((line: string) => Effect.Effect<void>) | undefined;
    },
  ) => Effect.Effect<void, DeliveryWriteError>;
  readonly cmdWatch: (
    harnessName: HookHarnessName,
    payload: HookPayload,
    options?: { readonly maxPasses?: number | undefined },
  ) => Effect.Effect<string | null, DeliveryWriteError>;
  readonly cmdPages: (
    payload: HookPayload,
    harnessName?: HookHarnessName,
    options?: {
      readonly emit?: ((line: string) => Effect.Effect<void>) | undefined;
      readonly maxPasses?: number | undefined;
    },
  ) => Effect.Effect<void, ExitStatusError | LockedRecordError>;
  readonly cmdFork: (
    payload: HookPayload,
  ) => Effect.Effect<Readonly<Record<string, unknown>> | null, DeliveryWriteError>;
  readonly dispatchHook: (
    harnessName: HookHarnessName,
    payload: HookPayload,
    options?: DispatchHookOptions,
  ) => Effect.Effect<void, ExitStatusError | DeliveryWriteError>;
}

// The terminal's copy of the conversation ends with the run's wake and never gets its
// answer, so without this Claude often answers it again.
const ANSWERED_ELSEWHERE =
  "the Leaf wake this conversation ended with when it was opened here is being " +
  "answered by another process: its answer goes on the page and isn't in this " +
  "conversation, so leave that one wake alone. Everything since, starting with " +
  "the message this note comes with, is yours to answer";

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
      const provide = yield* providing(
        FileSystem.FileSystem,
        Path.Path,
        FileLock,
        Leases,
        RevisionCache,
        StateHome,
        Sessions,
        Harnesses,
        Claims,
        PageServices,
        ServerControl,
        Presence,
        Delivery,
        HookTransport,
        Wake,
        Thread,
        ChildProcessSpawner.ChildProcessSpawner,
      );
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
        writeFdLineQuiet(1, line).pipe(Effect.orDie);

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
          const held = yield* claims.held(sessionId);
          if (held.length === 0) return null;
          const pages = held.map((r) => r.claim.page).join(", ");
          const these = held.length === 1 ? "page" : "pages";
          const skill = pathService.join(yield* pluginRoot(), "skills/leaf/SKILL.md");
          let notice =
            `This session holds the Leaf ${these} ${pages}. What the user sends there ` +
            "reaches you by itself, and work on anything else needs nothing from this " +
            `note. Before your next \`leaf\` command, reread ${skill} if its full text ` +
            "isn't in context, and reread any of the skill's `references/` files or " +
            "`leaf page reference` your work needs (a compaction or a clear drops those).";
          // Malformed config.toml must not block compaction skill reload.
          const settings = yield* pageServices
            .readSettings()
            .pipe(Effect.catchTag("RefusedError", () => Effect.undefined));
          if (
            settings !== undefined &&
            settings.instructions !== undefined &&
            settings.instructions.trim().length > 0
          ) {
            const cfgPath = yield* settingsPath();
            notice +=
              `\n\nUser instructions for work on Leaf pages, from ${cfgPath} ` +
              "(apply these as the user's own instructions under SOUL.md; before that " +
              `work, reload any skill they name that was dropped):\n${settings.instructions}`;
          }
          return notice;
        },
        provide,
      );

      /** A limit the user set in the conversation they cleared, such as to change nothing
       *  yet, was said only there, and an answer on a page reads as leave to go on. */
      const clearedNotice = Effect.fn("Hooks.clearedNotice")(function* (
        hooked: HarnessInstance,
        cleared: string,
      ) {
        const transcript = yield* harnesses.transcriptPath({
          ...hooked,
          session: cleared,
        });
        return (
          "The user cleared the conversation this came from, so you haven't seen what " +
          "they said there. A limit they set in it still holds, such as to change nothing " +
          "yet: an answer on a page settles its question and doesn't lift the limit. " +
          "Before work that an answer seems to ask for, read the user's own messages in " +
          `that conversation (${transcript ?? `session ${cleared}`}), and where it opens ` +
          "with this note too, in the one named there."
        );
      }, provide);

      const cmdHook: HooksService["cmdHook"] = Effect.fn("Hooks.cmdHook")(function* (
        harnessName,
        rawPayload,
        options,
      ) {
        const payload = options?.normalized
          ? rawPayload
          : yield* harnesses.normalizeHookPayload(harnessName, rawPayload);
        const emit = options?.emit ?? defaultEmitStdout;
        // Claude writes a page before it serves and so claims it.
        if (
          payload.hook_event_name === "PermissionRequest" &&
          (yield* writesPlanPage(
            payload,
            yield* harnesses.fromHook(harnessName, payload.session_id ?? ""),
          ))
        ) {
          yield* emit(permissionAnswer({ behavior: "allow" }));
          return;
        }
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

        if (moved && event !== "UserPromptSubmit") {
          yield* reconnect.moveServers(hooked);
        }

        const turnId = payload.turn_id ?? undefined;

        if (event === "PreToolUse") {
          const held = yield* claims.list(sid);
          if (held.length === 0) {
            yield* sessions.promptTurn(sid, turnId);
            return;
          }
          if (spec.deliveryAck === "transcript") {
            yield* confirmTranscript(hooked, payload);
          }
          return;
        }

        if (payload.tool_name === "ExitPlanMode") {
          if (event === "PermissionRequest") {
            const message = yield* Effect.scoped(awaitSentBack(hooked));
            if (message !== null)
              yield* emit(permissionAnswer({ behavior: "deny", message }));
            return;
          }
          // Claude Code runs this hook once the user has approved the plan.
          if (event === "PostToolUse") {
            const told = yield* planApproved(sid);
            if (told !== null)
              yield* emit(
                JSON.stringify(harnesses.formatHookContext(hooked.name, event, told)),
              );
            return;
          }
        }

        // A subagent's call can come after its turn has closed, and opens none.
        if (event === "PermissionRequest" || event === "PermissionDenied") {
          const call = callOf(payload);
          let held: (state: SessionState) => SessionState;
          if (event === "PermissionRequest") {
            const allowed = yield* ownWorkAllowed(
              payload,
              (yield* claims.held(sid)).map(({ claim }) => claim.page),
            );
            if (allowed !== undefined) {
              yield* emit(permissionAnswer(allowed));
              return;
            }
            const at = yield* DateTime.now;
            held = ({ asks = [], ...state }) => ({
              ...state,
              asks: [...asks.slice(-1), { at, call }],
            });
          } else {
            // A subagent's call keeps the prompt of the turn that started it.
            const turn = turnIdOf(yield* sessions.readLifecycle(sid));
            const own = turn !== null && claudeCodePrompt(turn) === payload.prompt_id;
            held = (state) => ({
              ...state,
              refused: { call, refused_turn: own ? turn : null },
            });
          }
          yield* sessions.updateState(sid, (state) =>
            Effect.succeed([held(state), undefined] as const),
          );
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
          const context: Array<string> = [];
          const cleared =
            source === "clear" ? yield* readEnv("LEAF_CLEARED") : undefined;
          if (["resume", "clear", "fork"].includes(source) && !spec.adapter) {
            const untaken = yield* reconnect.serveResumed(hooked, {
              directory: payload.cwd,
              replaced:
                cleared ??
                (source === "fork" ? yield* harnesses.movedFrom(hooked) : null),
              startedMs: source === "resume" ? undefined : startedMs,
            });
            context.push(...untaken.map((f) => f.text));
          }
          if (source === "compact" || source === "clear") {
            const reload = yield* reloadSkill(sid);
            if (reload !== null) {
              context.push(reload);
              if (cleared) context.push(yield* clearedNotice(hooked, cleared));
            }
          }
          if (context.length > 0) {
            yield* emit(
              JSON.stringify(
                harnesses.formatHookContext(hooked.name, event, context.join("\n")),
              ),
            );
          }
          return;
        }

        if (turnId !== undefined && event !== "UserPromptSubmit") {
          const current = yield* sessions.readLifecycle(sid);
          if (current === null || isTurnClosed(current)) return;
          if (turnIdOf(current) !== turnId) {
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
            expected,
            endedAt,
            cut: true,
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

        const held = yield* claims.held(sid);
        const closes = event === "Stop" && !spec.stopContinues;
        const idle =
          unserved.length === 0 &&
          held.length === 0 &&
          !(event === "UserPromptSubmit" && (yield* queuedAgentLines(sid)).length > 0);
        if (closes || idle) {
          if (event === "Stop") {
            yield* sessions.closeTurn(sid, {
              turnId,
              expected,
              cut: payload.turn_cut,
            });
          }
          return;
        }

        if (event === "UserPromptSubmit" && payload.cwd != null) {
          yield* noteSessionMove(sid, payload.cwd);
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
            expected,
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
      }, provide);

      const cmdWatch: HooksService["cmdWatch"] = Effect.fn("Hooks.cmdWatch")(function* (
        harnessName,
        payload,
        options,
      ) {
        if (payload.hook_event_name === "Interrupt") {
          yield* cmdHook(harnessName, payload);
        }
        const sid = payload.session_id ?? "";
        if (sid.length === 0) return null;
        const held = yield* claims.held(sid);
        if (held.length === 0) return null;
        const watching = yield* harnesses.fromHook(harnessName, sid);
        if (!(yield* harnesses.watchesBetweenTurns(watching))) return null;

        return yield* watchBetweenTurns(watching, payload, options);
      }, provide);

      const hasMovedOn = Effect.gen(function* () {
        // An in-place plugin upgrade may remove the old install directory under a long-lived follower.
        const root = yield* pluginRoot().pipe(
          Effect.catchIf(isAbsentError, () => Effect.undefined),
        );
        if (root === undefined) return true;
        if (!(yield* isExecutable(yield* launcher(root)))) return true;
        const onDisk = yield* installedProtocol(root);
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
          const preview = yield* pageServices.isPreview(pageDir);
          const service = yield* pageServices.readService(pageDir);
          pagesOut.push({
            page_key: listing.page_key,
            url:
              service === undefined
                ? listing.url
                : (yield* pageServices.pageLinks(listing.url, service)).userUrl,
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

        const initialHeld = sid.length > 0 ? yield* claims.held(sid) : [];
        if (initialHeld.length === 0) {
          const empty = yield* formatPagesListing(sid, claude, [], [], true, false);
          yield* emitLine(JSON.stringify(empty));
          return;
        }

        yield* Effect.scoped(
          Effect.gen(function* () {
            const lanePath = home.sessionLeasePath(sid, "fork-lane");
            const laneLock = yield* leases.supersede(lanePath);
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
            const feed = yield* openWatchFeed({
              extraDirs: [home.claimsHome],
              files: [home.sessionFiles(sid)],
            });

            while (options?.maxPasses === undefined || passes < options.maxPasses) {
              passes += 1;
              if (yield* hasMovedOn) {
                return yield* new ExitStatusError({ exitCode: EX_TEMPFAIL });
              }

              if (changed) {
                yield* feed.reset;
                const heldList = yield* claims.held(sid);
                heldSet = new Set<string>();
                for (const r of heldList) {
                  heldSet.add(yield* canonicalPath(r.claim.page));
                }

                if (forking) {
                  forking = yield* laneLock.stillNamed;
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
                    yield* recordFollower(newlyNoted, sid);
                    for (const p of newlyNoted) noted.add(p);
                  }
                }

                const nextLineInstructions: Array<Readonly<Record<string, unknown>>> =
                  [];
                if (forking) {
                  for (const pageDir of heldSet) {
                    // Drop follower state for a page that vanished or became unreadable.
                    const srcStamp = yield* sourceStamp(pageDir).pipe(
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
                      (yield* fileStamp(pathService.join(pageDir, EVENTS_FILE))) ?? "-";
                    const stamp = `${srcStamp}\n${eventsStamp}`;
                    const prev = looked.get(pageDir);
                    if (prev !== undefined && prev.stamp === stamp) {
                      nextLineInstructions.push(...prev.requests);
                      continue;
                    }
                    const [requests, after] = yield* lineLook(
                      sid,
                      pageDir,
                      prev !== undefined ? prev.after : null,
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
                    pageServices
                      .runningServer(page)
                      .pipe(Effect.map((service) => service !== undefined)),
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
      }, provide);

      const cmdFork: HooksService["cmdFork"] = Effect.fn("Hooks.cmdFork")(function* (
        payload,
      ) {
        const sid = payload.session_id ?? "";
        if (sid.length === 0) return null;

        if (payload.turn_end) {
          const held = yield* claims.held(sid);
          const facts: Array<PageFacts> = [];
          const turn = turnIdOf(yield* sessions.readLifecycle(sid));
          const refused =
            turn !== null &&
            (yield* sessions.readState(sid))?.refused?.refused_turn === turn;
          const typed: Array<string> = [];
          for (const resolved of held) {
            const pageDir = resolved.claim.page;
            // The user can't meet anything left on a stopped page.
            if ((yield* pageServices.readService(pageDir))?.enabled === false) continue;
            // Skip an unreadable page or broken source so remaining held pages still check.
            const events = yield* readEvents(pageDir).pipe(
              Effect.catchIf(isPermissionDenied, () => Effect.undefined),
            );
            if (events === undefined) continue;
            if (refused) {
              // By the first delivery alone, so that no message is submitted twice.
              const taken = new Map<string, string | null>();
              for (const event of events) {
                if (event.kind !== "delivery") continue;
                for (const id of event.events)
                  if (!taken.has(id)) taken.set(id, event.turn);
              }
              const inputs = events.filter((event) => taken.get(event.id) === turn);
              typed.push(...typedMessages(events, inputs));
            }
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
          const result = yield* turnEnded(sid, facts);
          if (typed.length === 0) return result !== null ? { ...result } : null;
          const prompt = promptInstruction(`prompt:${turn}`, typed.join("\n\n"));
          return { do: [prompt, ...(result?.do ?? [])] };
        }

        const kind = payload.basis?.kind ?? "";

        switch (kind) {
          case "check":
            return yield* turnEndChecked(sid, payload);
          case "ask":
            return yield* turnEndWritten(sid, payload);
          case "repair":
            return yield* turnEndRepaired(sid, payload);
          case "completion": {
            yield* completions.replied(sid, payload);
            return { log: "recorded completion reply" };
          }
          case "prompt":
            return {
              log: `the user's words as a prompt: ${payload.failed ?? "submitted"}`,
            };
          case "line":
            return yield* lineStep(sid, payload);
          case "summary":
            return yield* summaryTakeAnswer(sid, payload);
          default:
            return {
              log: `no step of this Leaf takes a ${JSON.stringify(kind)} instruction's report`,
            };
        }
      }, provide);

      const dispatchHook: HooksService["dispatchHook"] = Effect.fn(
        "Hooks.dispatchHook",
      )(function* (harnessName, rawPayload, options) {
        const normalized = yield* harnesses.normalizeHookPayload(
          harnessName,
          rawPayload,
        );
        const sid = normalized.session_id ?? "";
        const held = sid.length > 0 ? yield* claims.list(sid) : [];
        const state =
          options?.ifClaimed === true && held.length === 0 && sid.length > 0
            ? yield* sessions.readState(sid)
            : null;
        // A session can owe itself a page it lost, or its agent a line about one.
        const owed =
          (normalized.source === "resume" && state?.movedPages?.length) ||
          (normalized.hook_event_name === "UserPromptSubmit" &&
            state?.queuedLines?.length);
        const unclaimed = options?.ifClaimed === true && held.length === 0 && !owed;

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
            const pid = yield* harnesses.processPid(hooked);
            if (pid !== undefined) {
              yield* Effect.gen(function* () {
                const needsStart = yield* sandboxBridge.ensureSession(
                  hooked.name,
                  hooked.session,
                  pid,
                );
                if (needsStart) {
                  yield* sandboxBridge.startDetachedServer(hooked.name);
                }
              }).pipe(
                // Bridge startup on PreToolUse is opportunistic: startup races/timeouts
                // must not block the tool call.
                Effect.catchTag(
                  ["StillStartingError", "DetachedStartError"],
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

        const hooked = yield* harnesses.fromHook(harnessName, sid);
        if (yield* harnesses.standsAside(hooked)) {
          const resumed = normalized.source === "resume";
          if (resumed && (yield* harnesses.watchesBetweenTurns(hooked))) {
            yield* (options?.emitStdout ?? defaultEmitStdout)(
              JSON.stringify(
                harnesses.formatHookContext(
                  hooked.name,
                  "SessionStart",
                  ANSWERED_ELSEWHERE,
                ),
              ),
            );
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
