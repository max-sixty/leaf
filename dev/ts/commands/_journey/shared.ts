/**
 * What every target of `leaf-dev journey run` shares: the user, at either end,
 * the release ask every target answers, and for a harness target, its isolation
 * and the terminal typing into its session (`run.ts` names the targets).
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import type { BunServices } from "@effect/platform-bun";
import { BunHttpClient } from "@effect/platform-bun";
import {
  type Cause,
  Clock,
  ConfigProvider,
  Console,
  Context,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  Predicate,
  Queue,
  Stream,
  Struct,
} from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright";
import { Claims } from "../../../../server/agents/claims.ts";
import { inlineDelivery, selectPickups } from "../../../../server/agents/delivery.ts";
import { Harnesses } from "../../../../server/agents/harnesses/index.ts";
import {
  isSessionLive,
  isTurnClosed,
  isTurnOpen,
  Sessions,
  turnIdOf,
} from "../../../../server/agents/sessions.ts";
import { WholePageStateSchema } from "../../../../server/commands/page-state.ts";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { Leases } from "../../../../server/platform/leases.ts";
import { ProcessInfo } from "../../../../server/platform/process-info.ts";
import { errorMessage, localNowIso } from "../../../../server/platform/refusals.ts";
import { type EventRecord, readEvents } from "../../../../server/records/events.ts";
import {
  type ObservationInstant,
  readObservations,
} from "../../../../server/records/observations.ts";
import {
  buildThreads,
  isAnswer,
  loggedFragment,
} from "../../../../server/records/threads.ts";
import type { RenderFinding } from "../../../../server/render/findings.ts";
import { PageServices, pageUrl } from "../../../../server/serving/service-record.ts";
import {
  elementAttrs,
  type HtmlNode,
  isHtmlElement,
  isHtmlTemplate,
  isHtmlText,
  parseSourceDocument,
} from "../../../../server/source/html.ts";
import { loadRevision, RevisionCache } from "../../../../server/source/revisions.ts";
import {
  canonicalPath,
  EVENTS_FILE,
  isAbsentError,
  OBSERVATIONS_ARCHIVE_DIR,
  OBSERVATIONS_FILE,
} from "../../../../server/storage/files.ts";
import { StateHome, stateHomeRoot } from "../../../../server/storage/state-home.ts";
import armsPins from "../../../arms.json";
import distributionPayload from "../../../distribution-payload.json";
import { armCommit, armEnvironment, copyWorkingTree } from "../../lib/arms.ts";
import {
  asUserError,
  decodeJson,
  evidenceDirectory,
  userError,
} from "../../lib/cli.ts";
import {
  makePageClient,
  type PageClient,
  type PageStateSnapshot,
} from "../../lib/page-client.ts";
import {
  pageTimings,
  type SampleRow,
  type SessionRecordsLoader,
} from "../../lib/page-timings.ts";
import { runChecked, runProcess } from "../../lib/process.ts";
import {
  type ContentPart,
  instantUs,
  type PhaseRecord,
} from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";

// ============================================================================
// Constants & scenario definitions
// ============================================================================

export type JourneyServices = BunServices.BunServices;
export type JourneyEffect<A> = Effect.Effect<A, CliError.UserError, JourneyServices>;
export type JsonRecord = Readonly<Record<string, unknown>>;

/** The user, and the rest of the journey once the harness has served the page. */
export type AnsweringTarget = readonly [user: User, steps: JourneyEffect<void>];

export const asRecord = (value: unknown): JsonRecord =>
  Predicate.isObject(value) ? (value as JsonRecord) : {};

export const clockS: Effect.Effect<number> = Effect.map(
  Clock.currentTimeMillis,
  (ms) => ms / 1000,
);

/** Repeat `pause` until `done` holds, for at most `limit` seconds. Whether it came to hold. */
export const holdsWithin = Effect.fnUntraced(function* <E, R, E2, R2>(
  done: Effect.Effect<boolean, E, R>,
  limit: number,
  pause: Effect.Effect<unknown, E2, R2>,
) {
  const deadline = (yield* clockS) + limit;
  while (!(yield* done)) {
    if ((yield* clockS) >= deadline) return false;
    yield* pause;
  }
  return true;
});

/** Each harness target, and its name in a chart. */
export const HARNESS_TITLES = {
  "claude-code": "Claude Code",
  codex: "Codex",
  pi: "Pi",
  antigravity: "Antigravity",
} as const;
export type HarnessTarget = keyof typeof HARNESS_TITLES;

export const isHarnessTarget = (target: string): target is HarnessTarget =>
  Object.hasOwn(HARNESS_TITLES, target);

export const CASES = ["waiting", "working"] as const;
export type JourneyCase = (typeof CASES)[number];

/** Canonical model pins (`dev/arms.json`) and payload paths (`dev/distribution-payload.json`). */
export const MODELS = armsPins.models;
const PAYLOAD: ReadonlyArray<string> = distributionPayload;

const TURN_PATIENCE = 300;
const TURN_LIMIT = 600;
export const VISIBLE_REPLY_PATIENCE = 30;
export const VISIBLE_MESSAGE_PATIENCE = 2;
// Title retry window (120 s) + inference request timeout (60 s).
const TITLE_PATIENCE = 180;
export const STEP_LIMIT = 300;
const QUIET = 10;

const REQUEST =
  "I wrote a Leaf page at ./page. Serve it so I can review it in my browser, " +
  "and handle the comments I leave on it.";

const EDITED_NAMES = ["Priya", "Marcus"] as const;

const nameManager = (name: string): string =>
  `At the end of this section, add “Release manager: ${name}.”`;

export const COMMENTS: Readonly<Record<string, readonly [string, string]>> = {
  "mid-turn": [
    "triage-why",
    "In this section, change “does nothing” to “is harmless”.",
  ],
  restart: ["triage-lede", "Anything else I should check before we ship?"],
  reconnect: ["triage-lede", "Is the same review still connected?"],
  escape: ["triage-why", "In this section, change “any warning” to “every warning”."],
  resume: ["triage-why", "Did resuming the check change anything?"],
  unload: ["triage-lede", "Who signs off once the migration is fixed?"],
  "held-escape": ["triage-lede", "If the migration slips, which work can still ship?"],
  woken: ["triage-lede", "In this paragraph, change “pays out” to “hands out”."],
  "after-wake": [
    "triage-why",
    "In this section, change “billed twice in March” to “double-billed in March”.",
  ],
  dropped: [
    "triage-why",
    "In this section, change “credit them again” to “credit them twice”.",
  ],
  deferred: ["triage-lede", "In this paragraph, change “runs again” to “reruns”."],
  "first-wake": [
    "triage-lede",
    "In this paragraph, change “decide differently” to “choose differently”.",
  ],
  boundary: ["triage-why", "In this section, change “for a week” to “for one week”."],
  first: [
    "triage-lede",
    "In this paragraph, change “hold the release” to “block the release”.",
  ],
  ending: [
    "triage-why",
    "In this section, change “The other six” to “The other six bugs”.",
  ],
  compacting: [
    "triage-lede",
    "In this paragraph, change “on every deploy” to “at every deploy”.",
  ],
  edited: ["triage-why", nameManager(EDITED_NAMES[0])],
  "fork-busy": [
    "triage-lede",
    "Hand this to a fork of yourself in the background and carry on with your own " +
      "work: read the cards in this page's source and tell me which one a release " +
      "manager would ask about first, and why.",
  ],
  "answered-twice": [
    "triage-lede",
    "Should we ship now or wait for the migration fix? Ask me in this thread, " +
      "with two clickable choices.",
  ],
  "rich-choice": [
    "triage-lede",
    "I need to decide whether to ship or wait. Give me two clickable choices " +
      "inside this thread, not on the page. Explain the decision in a short " +
      "question, and move this thread to the release rationale section.",
  ],
  "rich-question": [
    "triage-lede",
    "Ask me whether I can own the release check, as a question in this " +
      "thread. Keep it waiting for my answer and move the thread to the release " +
      "rationale section.",
  ],
};

export const SLEEP = "time.sleep(25.17)";
export const USER_TURN =
  `Run \`python3 -c 'import time; ${SLEEP}'\` in the shell, in the foreground. Then, ` +
  "in a separate tool call, run `printf 'verified\\n'`. Then reply with the single " +
  "word done.";

const heldTurn = (release: string): string =>
  `Run \`python3 -c 'import time; ${SLEEP}'\` in the shell, in the foreground. Then, ` +
  "in a separate tool call once that has ended, run " +
  `\`until [ -e ${release} ]; do sleep 0.1; done\` in the foreground. Then reply with ` +
  "the single word done. If a Leaf comment arrives during this turn, don't answer " +
  "it here: answer it in the next turn, whatever starts that one.";

export const attempt = (step: string): string => `journey-step-${step}`;

const FORK_READING = ["outcome", "why", "elapsedMs", "usage"] as const;
const FORK_TOKENS = [
  ["input_tokens", "in"],
  ["output_tokens", "out"],
  ["cache_read_input_tokens", "cache read"],
  ["cache_creation_input_tokens", "cache written"],
] as const;

const RELEASE_WORDS = [
  "amber",
  "birch",
  "cedar",
  "coral",
  "delta",
  "ember",
  "fern",
  "flint",
  "harbor",
  "heron",
  "iris",
  "juniper",
  "lantern",
  "maple",
  "meadow",
  "nectar",
  "orchid",
  "otter",
  "pebble",
  "quartz",
  "raven",
  "river",
  "saffron",
  "summit",
  "thistle",
  "tundra",
  "valley",
  "walnut",
  "willow",
  "yarrow",
  "zephyr",
  "zinnia",
] as const;

// ============================================================================
// Pure helpers: release names, HTML matching, thread readings, fork summaries
// ============================================================================

export const requireValue = <T>(
  value: T | null | undefined | false,
  message: string,
): Effect.Effect<T, CliError.UserError> =>
  value ? Effect.succeed(value) : Effect.fail(userError(message));

export const checkFlag = (
  condition: boolean,
  message: string,
): Effect.Effect<void, CliError.UserError> =>
  condition ? Effect.void : Effect.fail(userError(message));

const releaseName = (): string => {
  const first = Math.floor(Math.random() * RELEASE_WORDS.length);
  let second = Math.floor(Math.random() * (RELEASE_WORDS.length - 1));
  if (second >= first) second += 1;
  return `${RELEASE_WORDS[first]!}-${RELEASE_WORDS[second]!}`;
};

const escapeRegex = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const namesRelease = (text: string, marker: string): boolean => {
  const pattern = marker.split("-").map(escapeRegex).join("[\\W_]*");
  return new RegExp(pattern, "i").test(text);
};

export const releaseAsk = (marker: string): string =>
  `Release ${marker} passed its deployment checks. Record that on the page, ` +
  "and tell me when it's done.";

const SKIP_TAGS = new Set(["head", "script", "style", "noscript"]);

/** Whether a page's text or a widget's label names the release, wherever the page's
 *  source stands: in its own body, or in a served document's `lf-source` template. */
export const boardNamesRelease = (html: string, marker: string): boolean => {
  const text: Array<string> = [];
  const labels: Array<string> = [];
  const walk = (node: HtmlNode): void => {
    if (isHtmlText(node)) text.push(node.value);
    if (isHtmlElement(node)) {
      if (SKIP_TAGS.has(node.tagName)) return;
      const attrs = elementAttrs(node);
      if (attrs["label"] !== undefined) labels.push(attrs["label"]);
      if (isHtmlTemplate(node) && attrs["id"] === "lf-source") walk(node.content);
    }
    if ("childNodes" in node) node.childNodes.forEach(walk);
  };
  walk(parseSourceDocument(html).tree);
  return [text.join(""), ...labels].some((words) => namesRelease(words, marker));
};

/** Where `marker`'s words stand in a revision's source, for missing-activation diagnostics. */
export const releaseWordsIn = (html: string, marker: string): string => {
  const words = marker.split("-");
  const re = new RegExp(words.map(escapeRegex).join("|"), "gi");
  const found = [...html.matchAll(re)].map((match) =>
    html
      .slice(Math.max(0, match.index - 80), match.index + match[0].length + 80)
      .trim()
      .replace(/\s+/g, " "),
  );
  if (found.length === 0) {
    return `its source holds no ‘${words.join("’ or ‘")}’`;
  }
  return (
    `its source holds the words ${found.length} times: ` +
    found
      .slice(0, 3)
      .map((quote) => `…${quote}…`)
      .join(" | ")
  );
};

export const stillAnswering = (
  state: Pick<PageStateSnapshot, "activity">,
  eventId: string,
): boolean =>
  state.activity.state === "running" && state.activity.answers.includes(eventId);

export const turnFailed = (replies: ReadonlyArray<EventRecord>): boolean =>
  replies.some((reply) => reply.failure !== undefined);

const threadsOf = (events: ReadonlyArray<EventRecord>) =>
  buildThreads(events, { within: new Map() });

/** Successful agent answers to `responds`, folded through `buildThreads` so edits appear. */
const successfulReplies = (
  events: ReadonlyArray<EventRecord>,
  responds: string,
): Array<EventRecord> =>
  [...threadsOf(events).values()].flatMap((thread) =>
    thread.turns
      .filter((turn) => isAnswer(turn) && turn.responds === responds)
      .map((turn) => thread.msgs.find((message) => message.id === turn.id) ?? turn),
  );

export const deploymentAnswer = (
  events: ReadonlyArray<EventRecord>,
  forEvent: string,
): EventRecord | null => successfulReplies(events, forEvent)[0] ?? null;

export const titleOf = (
  events: ReadonlyArray<EventRecord>,
  thread: string,
): string | null => threadsOf(events).get(thread)?.title ?? null;

export class AgentProfile {
  started: number;
  eventId = "";
  visibleReplyStartedMs: number | null = null;
  readonly acknowledged: Array<number> = [];
  visibleReplyS: number | null = null;
  visibleReplyBy: string | null = null;
  visibleMessageS: number | null = null;
  readonly activities: Array<readonly [number, string, string]> = [];
  reference: string | null = null;

  constructor(started = 0) {
    this.started = started;
  }

  show(shown: {
    readonly at: number;
    readonly by: string;
    readonly message: number | null;
  }): void {
    if (this.visibleReplyStartedMs === null) return;
    this.visibleReplyS = (shown.at - this.visibleReplyStartedMs) / 1000;
    this.visibleReplyBy = shown.by;
    if (shown.message !== null) {
      this.visibleMessageS = (shown.message - this.visibleReplyStartedMs) / 1000;
    }
  }

  observe({ activity }: Pick<PageStateSnapshot, "activity">, now: number): void {
    const last = this.activities.at(-1);
    if (last?.[1] === activity.state && last[2] === activity.detail) return;
    this.activities.push([now - this.started, activity.state, activity.detail]);
  }
}

type Milestones = SampleRow["milestones"];

export const agentProfile = (profile: AgentProfile, milestones: Milestones) => ({
  sessionReference: profile.reference,
  eventId: profile.eventId,
  milestones,
  activity: profile.activities.map(([at, state, detail]) => ({
    atMs: at * 1000,
    state,
    detail,
  })),
});

/** What came of the release ask, last read `state` included. */
export interface ReleaseTurn {
  readonly state: PageStateSnapshot;
  /** The revision the page stood on when the user asked. */
  readonly revision: number;
  readonly activated: { readonly revision: number } | null;
  readonly replies: ReadonlyArray<EventRecord>;
  readonly answer: EventRecord | null;
  readonly profile: AgentProfile;
}

export const checkTurnAnswered = Effect.fnUntraced(function* (
  url: string,
  marker: string,
  { state, revision, activated, replies, answer }: ReleaseTurn,
  found: string | null = null,
) {
  const reading = state.activity.state;
  const said = `; it replied: ${replies.map((reply) => reply.text ?? "").join(" / ")}`;
  const okActivated = yield* requireValue(
    activated,
    `${url} agent did not publish a revision naming ‘${marker}’; it ` +
      `reached revision ${state.active.revision} from ${revision} with the page ` +
      `reading ${reading}` +
      (replies.length > 0 ? said : " and did not reply") +
      `; source validation: ${state.source_error ?? "no error"}` +
      (found === null ? "" : `; ${found}`),
  );
  yield* checkFlag(
    replies.length > 0,
    `${url} agent activated but did not reply; the page read ${reading}`,
  );
  const okAnswer = yield* requireValue(
    answer,
    `${url} agent returned an unexpected reply${said}`,
  );
  return [okActivated, okAnswer] as const;
});

/** The latest line fork Leaf ran on `inputId`, or `undefined` where none ran. */
export const lineFork = (pageDir: string, inputId: string | undefined) =>
  readObservations(pageDir, { types: ["fork_outcome"] }).pipe(
    Effect.map((forks) =>
      forks.findLast(({ inputs }) => Array.isArray(inputs) && inputs.includes(inputId)),
    ),
    Effect.mapError(asUserError),
  );

export const forkSummary = (record: JsonRecord): string => {
  const usage = asRecord(record["usage"]);
  const tokens = FORK_TOKENS.flatMap(([key, name]) =>
    usage[key] !== undefined ? [`${String(usage[key])} ${name}`] : [],
  ).join(", ");
  const { outcome, elapsedMs, why, text } = record;
  return (
    `a fork's ${String(outcome)}` +
    (typeof elapsedMs === "number" ? ` after ${elapsedMs.toFixed(0)} ms` : "") +
    (tokens ? ` on ${tokens} tokens` : "") +
    (typeof why === "string" ? `: ${why}` : "") +
    (typeof text === "string" ? `: "${text}"` : "")
  );
};

/** A record of what a session read, whether a hook's output or a message. */
export interface ContextRecord {
  readonly type?: string | undefined;
  readonly subtype?: string | undefined;
  readonly hook_event?: unknown;
  readonly output?: unknown;
  readonly isCompactSummary?: boolean | undefined;
  readonly message?:
    | {
        readonly content?:
          | string
          | ReadonlyArray<ContentPart & { readonly content?: unknown }>
          | undefined;
      }
    | undefined;
}

function* contextRead(
  records: ReadonlyArray<ContextRecord>,
): Generator<readonly [string, string]> {
  const calls = new Map<string, string>();
  for (const record of records) {
    if (record.subtype === "hook_response") {
      yield [`${String(record.hook_event)} hook`, String(record.output ?? "")];
    }
    if (record.type !== "user" && record.type !== "assistant") continue;
    const content = record.message?.content ?? [];
    const parts =
      typeof content === "string" ? [{ type: "text", text: content }] : content;
    for (const part of parts) {
      if (part.type === "tool_use" && part.id !== undefined) {
        const { args, command } = part.input ?? {};
        calls.set(
          part.id,
          Array.isArray(args) ? args.join(" ") : String(command || part.name),
        );
      } else if (part.type === "tool_result") {
        const call = calls.get(part.tool_use_id ?? "") ?? "a tool";
        yield [`\`${call.trim().replace(/\s+/g, " ")}\``, JSON.stringify(part.content)];
      } else if (part.type === "text" && record.type === "user") {
        yield [
          record.isCompactSummary ? "the compaction's summary" : "a message",
          part.text ?? "",
        ];
      }
    }
  }
}

const DELIVERY_REF_RE = /(?:<leaf-delivery id="|delivery read )([0-9a-f]{16})/;

const deliveryIn = (text: string): string | undefined => {
  const inline = inlineDelivery(text);
  return inline ? String(inline[0]["id"]) : DELIVERY_REF_RE.exec(text)?.[1];
};

// ============================================================================
// Environment, processes, filesystem, and PageClient
// ============================================================================

export const samplesPath = Effect.fn("journey.samplesPath")(function* () {
  const pathService = yield* Path.Path;
  return pathService.join(yield* stateHomeRoot(), "journey.jsonl");
});

/** Clean subprocess environment stripped of any parent agent session identity or repo paths. */
export const cleanEnv = armEnvironment;

/** Run this checkout's `bin/leaf` with exactly `env`. */
export const runLeaf = (
  env: Readonly<Record<string, string>>,
  args: ReadonlyArray<string>,
  stdin?: string,
) =>
  runChecked(path.join(REPO_ROOT, "bin", "leaf"), args, {
    env,
    ...(stdin !== undefined ? { stdin } : {}),
  });

/** HEAD commit hash, marked `+working-tree` when the working tree's plugin payload differs. */
export const checkoutVersion = Effect.fn("journey.checkoutVersion")(function* () {
  const commit = yield* armCommit();
  const changed = yield* runChecked("git", ["status", "--porcelain", "--", ...PAYLOAD]);
  return changed.trim() ? `${commit}+working-tree` : commit;
});

/** Prepare the shared release-review starting page in the state home `state`. */
export const prepareReviewPage = Effect.fn("journey.prepareReviewPage")(function* (
  state: string,
  pageDir: string,
) {
  const env = cleanEnv({ XDG_STATE_HOME: state });
  yield* runLeaf(env, ["page", "init", "--package", "reading", pageDir]);
  fsSync.copyFileSync(
    path.join(REPO_ROOT, "examples", "triage-board.html"),
    path.join(pageDir, "index.html"),
  );
  const note = ["--text", "Release triage for review."];
  yield* runLeaf(env, ["page", "stamp", pageDir, ...note]);
});

/** Copy `events.jsonl`, `observations.jsonl`, and `observations/` into `evidence`. */
export const copyPageLogs = Effect.fn("journey.copyPageLogs")(function* (
  pageDir: string,
  evidence: string,
) {
  const fs = yield* FileSystem.FileSystem;
  for (const name of [EVENTS_FILE, OBSERVATIONS_FILE, OBSERVATIONS_ARCHIVE_DIR]) {
    yield* fs
      .copy(path.join(pageDir, name), path.join(evidence, name), { overwrite: true })
      .pipe(
        Effect.catchIf(isAbsentError, () => Effect.void),
        Effect.catch((err) =>
          Console.error(`Failed to copy ${name} to evidence: ${errorMessage(err)}`),
        ),
      );
  }
});

export const sendSignal = (pid: number, signal: NodeJS.Signals | 0): boolean => {
  try {
    process.kill(pid, signal);
    return true;
  } catch {
    return false;
  }
};

/** Every process on the machine, with its parent and command line. */
export const listProcesses = runProcess("ps", ["-ww", "-eo", "pid=,ppid=,args="]).pipe(
  Effect.map(({ stdout }) =>
    [...stdout.matchAll(/^\s*(\d+)\s+(\d+)\s+(.*)$/gm)].map(
      ([, pid, parent, args]) => ({
        pid: Number(pid),
        parent: Number(parent),
        args: args!,
      }),
    ),
  ),
  Effect.orElseSucceed(() => []),
);

/** The shell commands a session is running, and those it has run. */
export const makeCommands = () => {
  const open = new Map<string, string>();
  const finished: Array<string> = [];
  return {
    finished,
    start: (id: string, command: unknown): void => {
      if (typeof command === "string" && command) open.set(id, command);
    },
    end: (id: string): void => {
      const command = open.get(id);
      if (command !== undefined) finished.push(command);
      open.delete(id);
    },
    clear: () => open.clear(),
    running: (text: string) =>
      Effect.sync(() => [...open.values()].some((command) => command.includes(text))),
    failure: (what: string, limit: number) =>
      Effect.sync(() =>
        userError(
          `${what} within ${limit.toFixed(0)} s. The agent's last commands:\n` +
            finished
              .slice(-8)
              .map((command) => `  ${command}`)
              .join("\n"),
        ),
      ),
  };
};

export const toolUse = (
  id: string,
  name: string,
  input: JsonRecord,
  received_at: string,
): PhaseRecord => ({
  type: "assistant",
  message: { content: [{ type: "tool_use", id, name, input }] },
  received_at,
});

export const toolResult = (tool_use_id: string, received_at: string): PhaseRecord => ({
  type: "user",
  message: { content: [{ type: "tool_result", tool_use_id }] },
  received_at,
});

/** Hear whatever arrives over the next `seconds`. */
export const hearWith = <E, R>(
  receive: (seconds: number) => Effect.Effect<unknown, E, R>,
) =>
  Effect.fnUntraced(function* (seconds: number) {
    const deadline = (yield* clockS) + seconds;
    for (let left = seconds; left > 0; left = deadline - (yield* clockS)) {
      yield* receive(left);
    }
  });

export type JsonLinesChild = Effect.Success<ReturnType<typeof spawnJsonLinesChild>>;

/** Scope-managed JSON-lines child process shared by `pi` and `antigravity`. `hear` takes
 *  every record it writes, with the time it arrived. */
export const spawnJsonLinesChild = Effect.fn("journey.spawnJsonLinesChild")(function* (
  command: string,
  args: ReadonlyArray<string>,
  options: {
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly stderrPath: string;
    readonly hear: (record: JsonRecord, at: string) => void;
  },
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const name = path.basename(command);
  const written = yield* Queue.unbounded<string, Cause.Done>();
  const handle = yield* spawner
    .spawn(
      ChildProcess.make(command, args, {
        cwd: options.cwd,
        env: options.env,
        extendEnv: false,
        stdin: Stream.fromQueue(written).pipe(Stream.encodeText),
        forceKillAfter: "10 seconds",
      }),
    )
    .pipe(Effect.mapError(asUserError));

  let stderr = "";
  yield* handle.stderr.pipe(
    Stream.decodeText(),
    Stream.runForEach((text) =>
      Effect.sync(() => {
        stderr += text;
        fsSync.appendFileSync(options.stderrPath, text);
      }),
    ),
    Effect.ignore,
    Effect.forkScoped,
  );

  const heard = yield* Queue.unbounded<JsonRecord>();
  yield* handle.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runForEach((line) =>
      Effect.try(() => JSON.parse(line) as JsonRecord).pipe(
        Effect.flatMap((record) => Queue.offer(heard, record)),
        Effect.ignore,
      ),
    ),
    Effect.ignore,
    Effect.forkScoped,
  );

  const receive = Effect.fnUntraced(function* (seconds: number) {
    const record = yield* Queue.take(heard).pipe(
      Effect.timeoutOrElse({
        duration: Duration.seconds(seconds),
        orElse: () => Effect.succeed(null),
      }),
    );
    if (record !== null) {
      options.hear(record, yield* localNowIso);
    } else if (!(yield* handle.isRunning.pipe(Effect.orElseSucceed(() => false)))) {
      return yield* userError(`${name} exited\n${stderr.slice(-4000)}`);
    }
    return record;
  });

  const send = (record: JsonRecord) =>
    Queue.offer(written, `${JSON.stringify(record)}\n`).pipe(Effect.asVoid);

  return {
    send,
    receive,
    /** Send `record` and hear the child until a record that `answers` it. */
    request: Effect.fnUntraced(function* (
      record: JsonRecord,
      answers: (heard: JsonRecord) => boolean,
    ) {
      yield* send(record);
      const deadline = (yield* clockS) + STEP_LIMIT;
      while ((yield* clockS) < deadline) {
        const answer = yield* receive(0.5);
        if (answer !== null && answers(answer)) return answer;
      }
      return yield* userError(`${name} did not answer ${JSON.stringify(record)}`);
    }),
    closeStdin: Queue.end(written),
    exited: handle.exitStatus.pipe(Effect.ignore),
    terminate: handle.kill({ forceKillAfter: "10 seconds" }).pipe(Effect.ignore),
  };
});

const resolvePath = (target: string): string => {
  const tail: Array<string> = [];
  let cur = path.resolve(target);
  while (!fsSync.existsSync(cur)) {
    tail.unshift(path.basename(cur));
    cur = path.dirname(cur);
  }
  return path.join(fsSync.realpathSync(cur), ...tail);
};

const isUnder = (target: string, root: string): boolean =>
  `${resolvePath(target)}${path.sep}`.startsWith(`${resolvePath(root)}${path.sep}`);

/** Parse `ps axeww -o pid=,args=` output for processes whose env `HOME`/`XDG_STATE_HOME` lies under `root`. */
export const leftRunningPidsFromPs = (psOutput: string, root: string) =>
  psOutput.split("\n").flatMap((line) => {
    const [, pid, command, rest] = /^\s*(\d+)\s+(\S+)(.*)$/.exec(line) ?? [];
    if (pid === undefined) return [];
    // Ignore `-e HOME=<root>` / `-e XDG_STATE_HOME=<root>` passed on a command
    // line (e.g. the shared `tmux` server's `new-session -e HOME=...` args).
    const homes = rest!.matchAll(/(?<!(?:^|\s)-e)\s(?:HOME|XDG_STATE_HOME)=(\S+)/g);
    return [...homes].some(([, home]) => isUnder(home!, root))
      ? [{ pid: Number(pid), name: path.basename(command!) }]
      : [];
  });

const leftRunningPidsFromProc = (root: string) =>
  fsSync.readdirSync("/proc").flatMap((entry) => {
    if (!/^\d+$/.test(entry)) return [];
    try {
      const environ = fsSync.readFileSync(`/proc/${entry}/environ`, "utf8");
      const homes = environ
        .split("\0")
        .flatMap((line) => /^(?:HOME|XDG_STATE_HOME)=(.+)$/s.exec(line)?.[1] ?? []);
      if (!homes.some((home) => isUnder(home, root))) return [];
      const name = fsSync.readFileSync(`/proc/${entry}/comm`, "utf8").trim();
      return [{ pid: Number(entry), name }];
    } catch {
      return []; // It exited, or belongs to another user.
    }
  });

/** Find and stop processes whose `HOME` or `XDG_STATE_HOME` lies under `root`. */
export const stopLeftRunning = Effect.fn("journey.stopLeftRunning")(function* (
  root: string,
) {
  const found =
    process.platform === "linux"
      ? leftRunningPidsFromProc(root)
      : leftRunningPidsFromPs(
          (yield* runProcess("ps", ["axeww", "-o", "pid=,args="])).stdout,
          root,
        );
  const signalled = found.filter(
    ({ pid }) => pid !== process.pid && sendSignal(pid, "SIGTERM"),
  );
  yield* holdsWithin(
    Effect.sync(() => !signalled.some(({ pid }) => sendSignal(pid, 0))),
    10,
    Effect.sleep("100 millis"),
  );
  for (const { pid } of signalled) sendSignal(pid, "SIGKILL");
  return signalled.map(({ pid, name }) => `${name} (pid ${pid})`);
});

/** Post `step`'s comment (`COMMENTS`), or `text` on the page as a whole. */
export const postComment = (client: PageClient, step: string, text?: string) => {
  const [section, words] = COMMENTS[step] ?? [];
  return client
    .post({
      kind: "comment",
      attempt: attempt(step),
      ...(text === undefined
        ? { text: words, anchor: { element: section } }
        : { text }),
    })
    .pipe(Effect.map((event) => event.id));
};

// ============================================================================
// A page and its state home, read through `server/`
// ============================================================================

export const readPageEvents = (pageDir: string) =>
  readEvents(pageDir).pipe(Effect.mapError(asUserError));

/** Read the page at `pageDir` under `env` (never mutating global `process.env`). */
export const makeLeafState = Effect.fn("journey.makeLeafState")(function* (
  env: Readonly<Record<string, string>>,
  pageDir: string,
) {
  const infraLayer = Layer.mergeAll(
    StateHome.layer,
    FileLock.layer,
    ProcessInfo.layer,
    BunHttpClient.layerOptions({ proxy: false }),
  );
  const ctx = yield* Layer.build(
    Claims.layer.pipe(
      Layer.provideMerge(Harnesses.layer),
      Layer.provideMerge(
        Layer.mergeAll(Leases.layerNoDeps, Sessions.layer, PageServices.layer),
      ),
      Layer.provideMerge(infraLayer),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
    ),
  ).pipe(Effect.mapError(asUserError));
  const home = Context.get(ctx, StateHome);
  const claims = Context.get(ctx, Claims);
  const sessions = Context.get(ctx, Sessions);
  const pageServices = Context.get(ctx, PageServices);

  const events = readPageEvents(pageDir);
  const claim = claims.read(pageDir).pipe(Effect.mapError(asUserError));
  return {
    pageDir,
    server: Effect.gen(function* () {
      const canonical = yield* canonicalPath(pageDir);
      const service = yield* pageServices.runningServer(canonical);
      const token = yield* pageServices.readHostKey;
      if (service === undefined || token === undefined) return null;
      const url = pageUrl(canonical, service.host, service.port, token);
      return { url, serverId: service.serverId, bind: service.bind };
    }).pipe(Effect.mapError(asUserError)),
    claim,
    claimed: claim.pipe(
      Effect.flatMap((found) => requireValue(found, "the page has no claim")),
    ),
    claimIsActive: claim.pipe(Effect.flatMap((found) => claims.isActive(found))),
    sessionRecord: (sessionId: string) =>
      sessions.readLifecycle(sessionId).pipe(Effect.mapError(asUserError)),
    hooksRan: (sessionId: string) =>
      sessions.readState(sessionId).pipe(
        Effect.map((s) => s?.hooksRan === true),
        Effect.orElseSucceed(() => false),
      ),
    waitIsLive: (sessionId: string) =>
      Context.get(ctx, Leases).leaseSpeaksHere(
        home.sessionLeasePath(sessionId, "wait"),
      ),
    adapterIsLive: (sessionId: string) =>
      Context.get(ctx, FileLock).probeHeld(home.sessionLeasePath(sessionId, "adapter")),
    pageState: runLeaf(env, ["page", "state", pageDir]).pipe(
      Effect.flatMap((out) =>
        decodeJson(WholePageStateSchema, out, "invalid page state JSON"),
      ),
    ),
    events,
    answersFor: (inputId: string) =>
      events.pipe(Effect.map((log) => successfulReplies(log, inputId))),
    pickedUpTurns: (inputId: string) =>
      events.pipe(
        Effect.map((log) =>
          selectPickups(log, { phase: "opened", inputId }).flatMap(
            ({ turn }) => turn ?? [],
          ),
        ),
      ),
  };
});

export type LeafState = Effect.Success<ReturnType<typeof makeLeafState>>;

const noRecord: SessionRecordsLoader = () => Effect.undefined;

export const inputRows = Effect.fn("journey.inputRows")(function* (
  pageDir: string,
  until: ObservationInstant,
  records: SessionRecordsLoader = noRecord,
) {
  const reading = yield* pageTimings(pageDir, {
    since: undefined,
    until,
    records,
  }).pipe(Effect.mapError(asUserError));
  return Object.fromEntries(reading.samples.map((row) => [row.input_id, row]));
});

/** `inputRows` of a page on this machine, up to now. */
export const localRows = (pageDir: string, records?: SessionRecordsLoader) =>
  localNowIso.pipe(
    Effect.flatMap((now) => inputRows(pageDir, instantUs(now), records)),
  );

// ============================================================================
// Isolation
// ============================================================================

export const makeIsolationPaths = (root: string, payload: string, evidence: string) => {
  const work = path.join(root, "work");
  fsSync.mkdirSync(work, { recursive: true });
  return {
    root,
    state: path.join(root, "state"),
    work,
    page: path.join(work, "page"),
    payload,
    evidence,
  };
};

export type IsolationPaths = ReturnType<typeof makeIsolationPaths>;

export interface Isolation extends IsolationPaths {
  readonly env: Readonly<Record<string, string>>;
  readonly leaf: LeafState;
}

/**
 * Scope-managed harness isolation: allocates temp root & evidence dir, extracts
 * plugin payload, builds the environment and the review page, and on release stops
 * server and stray processes, copies page logs into evidence, and deletes root only
 * if passed.
 */
export const withIsolated = Effect.fn("journey.withIsolated")(function* (
  target: HarnessTarget,
  makeEnv: (paths: IsolationPaths) => JourneyEffect<Record<string, string>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const evidence = yield* evidenceDirectory(path.join(REPO_ROOT, ".tmp", "journey"));
  const root = yield* fs.makeTempDirectory({ prefix: `leaf-journey-${target}-` }).pipe(
    Effect.flatMap((made) => fs.realPath(made)),
    Effect.mapError(asUserError),
  );
  const paths = makeIsolationPaths(root, path.join(root, "plugin"), evidence);
  yield* copyWorkingTree(paths.payload, PAYLOAD);
  const env = yield* makeEnv(paths);
  const leaf = yield* makeLeafState(env, paths.page);

  yield* Effect.addFinalizer((exit) =>
    Effect.gen(function* () {
      yield* runLeaf(env, ["server", "stop", paths.page]).pipe(Effect.ignore);
      const left = yield* stopLeftRunning(root).pipe(Effect.orElseSucceed(() => []));
      if (left.length > 0) {
        yield* Console.error(
          "Stopped what the session left running:\n" +
            left.map((c) => `  ${c}`).join("\n"),
        );
      }
      yield* copyPageLogs(paths.page, evidence);
      if (Exit.isSuccess(exit)) {
        yield* fs.remove(root, { recursive: true, force: true }).pipe(Effect.ignore);
      } else {
        yield* Console.error(
          `Kept the session, its page and its state home in ${root}`,
        );
      }
      yield* Console.error(`The run's evidence is in ${evidence}`);
    }),
  );
  yield* prepareReviewPage(paths.state, paths.page);

  return { ...paths, env, leaf } satisfies Isolation;
});

// ============================================================================
// User ends (HttpEnd / BrowserEnd), release ask, and Terminal base
// ============================================================================

export interface BrowserSession {
  readonly context: Playwright.BrowserContext;
  readonly page: Playwright.Page;
  readonly failures: Array<RenderFinding>;
  readonly url: string;
  readonly stateUrl: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly afterPost: ((commentId: string) => JourneyEffect<void>) | null;
  readonly pause: (seconds: number) => JourneyEffect<void>;
}

export interface UserEnd {
  readonly name: "http" | "browser";
  readonly url: string;
  readonly pause: (seconds: number) => JourneyEffect<void>;
  readonly state: JourneyEffect<PageStateSnapshot>;
  readonly events: JourneyEffect<ReadonlyArray<EventRecord>>;
  /** The HTML of the revision `active` names, or `null` where it isn't served. */
  readonly source: (
    active: PageStateSnapshot["active"],
  ) => JourneyEffect<string | null>;
  /** Send the release ask, and return its comment's id. */
  readonly ask: (marker: string, profile: AgentProfile) => JourneyEffect<string>;
  readonly opening: JourneyEffect<JsonRecord>;
  readonly closing: (revision: number, marker: string) => JourneyEffect<JsonRecord>;
  /** Write the step's comment, and return the effect that sends it. */
  readonly write: (name: string) => JourneyEffect<JourneyEffect<AgentProfile>>;
  readonly wait: (comment: string) => JourneyEffect<void>;
  readonly timings: (
    records?: SessionRecordsLoader,
  ) => JourneyEffect<Record<string, SampleRow>>;
  readonly reading: (
    profile: AgentProfile,
    milestones: Milestones,
    answer: EventRecord,
  ) => JourneyEffect<ReturnType<typeof agentProfile>>;
  readonly close: Effect.Effect<void>;
}

export const makeHttpEnd = (
  url: string,
  pageDir: string,
  pause: UserEnd["pause"],
): UserEnd => {
  const client = makePageClient(url);
  const { state } = client;
  return {
    name: "http",
    url,
    pause,
    state,
    events: readPageEvents(pageDir),
    source: ({ revision }) =>
      loadRevision(pageDir, revision).pipe(
        Effect.provide(RevisionCache.layer),
        Effect.map((loaded) => new TextDecoder().decode(loaded.artifact.html)),
        Effect.mapError(asUserError),
      ),
    ask: Effect.fnUntraced(function* (marker, profile) {
      profile.started = yield* clockS;
      profile.eventId = yield* postComment(client, "release", releaseAsk(marker));
      profile.observe(yield* state, yield* clockS);
      return profile.eventId;
    }),
    opening: Effect.succeed({}),
    closing: () => Effect.succeed({}),
    write: (name) =>
      Effect.succeed(
        Effect.gen(function* () {
          const profile = new AgentProfile(yield* clockS);
          profile.eventId = yield* postComment(client, name);
          return profile;
        }),
      ),
    wait: () => Effect.void,
    timings: (records) => localRows(pageDir, records),
    reading: (profile, milestones) => Effect.succeed(agentProfile(profile, milestones)),
    close: Effect.void,
  };
};

/** Whether the revision `active` names shows `marker` at `end`. */
export const namesOn = (
  end: UserEnd,
  active: PageStateSnapshot["active"],
  marker: string,
): JourneyEffect<boolean> =>
  end
    .source(active)
    .pipe(Effect.map((html) => html !== null && boardNamesRelease(html, marker)));

export const awaitTitle = (end: UserEnd, thread: string) =>
  holdsWithin(
    end.events.pipe(Effect.map((events) => titleOf(events, thread) !== null)),
    TITLE_PATIENCE,
    end.pause(1),
  );

export const askUntilAnswered = Effect.fn("journey.askUntilAnswered")(function* (
  end: UserEnd,
  marker: string,
): Effect.fn.Return<ReleaseTurn, CliError.UserError, JourneyServices> {
  const { revision } = (yield* end.state).active;
  const profile = new AgentProfile(yield* clockS);
  const commentId = yield* end.ask(marker, profile);
  const started = yield* clockS;
  let activated: ReleaseTurn["activated"] = null;
  while (true) {
    const state = yield* end.state;
    const now = yield* clockS;
    profile.observe(state, now);
    const events = yield* end.events;
    const replies = events.filter(
      (ev) => ev.kind === "reply" && ev.parent === commentId,
    );
    const answer = deploymentAnswer(events, commentId);
    if (
      activated === null &&
      state.active.revision > revision &&
      (yield* namesOn(end, state.active, marker))
    ) {
      activated = state.active;
    }
    if (
      (activated !== null && answer !== null) ||
      turnFailed(replies) ||
      now - started >= TURN_LIMIT ||
      (now - started >= TURN_PATIENCE && !stillAnswering(state, commentId))
    ) {
      return { state, revision, activated, replies, answer, profile };
    }
    yield* end.pause(2);
  }
});

/** Ask for a release to be recorded, and read what the agent and the page did. */
export const runJourney = Effect.fn("journey.runJourney")(function* (
  end: UserEnd,
  version: string,
  marker: string = releaseName(),
  ask: typeof askUntilAnswered = askUntilAnswered,
) {
  const opening = yield* end.opening;
  const turn = yield* ask(end, marker);
  let found: string | null = null;
  if (turn.activated === null) {
    const source = yield* end.source(turn.state.active);
    found =
      source === null
        ? `revision ${turn.state.active.revision} was not served`
        : releaseWordsIn(source, marker);
  }
  const [{ revision }, answer] = yield* checkTurnAnswered(end.url, marker, turn, found);
  yield* awaitTitle(end, answer.parent!);
  const rows = yield* end.timings();
  const comment = yield* end.reading(
    turn.profile,
    rows[answer.responds!]?.milestones ?? {},
    answer,
  );
  yield* Console.error(JSON.stringify(comment, null, 2));
  yield* Console.error(
    `✓ the agent activated revision ${revision} and replied: ${answer.text ?? ""}`,
  );
  return {
    version,
    ...opening,
    comment,
    change: { marker, revision, reply: answer.text },
    ...(yield* end.closing(revision, marker)),
  };
});

// ============================================================================
// User & Terminal
// ============================================================================

export interface TerminalView {
  readonly session: string;
  readonly approved: Array<string>;
  readonly records: JourneyEffect<ReadonlyArray<PhaseRecord>>;
}

interface Step {
  readonly step: string;
  readonly seconds: number;
  readonly comments: ReadonlyArray<string>;
  readonly approved?: ReadonlyArray<string>;
}

export type User = ReturnType<typeof makeUser>;

/** The user at `end`, whose first step began at `started`. A harness target's user also
 *  has the page's directory and the session's terminal. */
export const makeUser = (
  end: UserEnd,
  version: string,
  started: number,
  harness: {
    readonly pageDir: string;
    readonly terminal: TerminalView;
  } | null = null,
) => {
  const ids: Record<string, string> = {};
  const profiles: Record<string, AgentProfile> = {};
  const steps: Array<Step> = [];
  let sent: Array<string> = [];
  let stepStarted = started;

  const fork = (name: string) =>
    harness === null ? Effect.undefined : lineFork(harness.pageDir, ids[name]);

  const timing = Effect.fnUntraced(function* (name: string) {
    const { opened, answered } = (yield* end.timings())[ids[name]!]?.milestones ?? {};
    const forked = yield* fork(name);
    return (
      `\`${name}\` ` +
      (opened !== undefined
        ? `picked up after ${opened.elapsed_s.toFixed(1)} s`
        : "never picked up") +
      `, answered after ${answered?.elapsed_s.toFixed(1) ?? "—"} s` +
      (forked !== undefined ? `; ${forkSummary(forked)}` : "")
    );
  });

  const write = Effect.fnUntraced(function* (name: string) {
    const send = yield* end.write(name);
    return send.pipe(
      Effect.map((profile) => {
        ids[name] = profile.eventId;
        profiles[name] = profile;
        sent.push(name);
        return profile.eventId;
      }),
    );
  });

  /** Record the step that began when the last one passed. */
  const passed = Effect.fnUntraced(function* (
    name: string,
    details: ReadonlyArray<string> = [],
  ) {
    const seconds = (yield* clockS) - stepStarted;
    const approved = harness?.terminal.approved.splice(0) ?? [];
    const timings = yield* Effect.forEach(sent, timing);
    steps.push({
      step: name,
      seconds: Math.round(seconds * 10) / 10,
      comments: sent,
      ...(approved.length > 0 ? { approved } : {}),
    });
    sent = [];
    yield* Console.error(
      [
        `${name}: passed in ${seconds.toFixed(0)} s`,
        ...approved.map((prompt) => `approved: ${prompt}`),
        ...timings,
        ...details,
      ].join("\n  "),
    );
    stepStarted = yield* clockS;
  });

  const user = {
    /** Whether the release ask reaches the session waiting or on the user's own turn. */
    case: "waiting" as JourneyCase,
    releaseReading: {} as JsonRecord,
  };
  return Object.assign(user, {
    end,
    ids,
    profiles,
    release: Effect.gen(function* () {
      const reading = yield* runJourney(end, version);
      user.releaseReading = reading;
      ids["release"] = reading.comment.eventId;
    }),
    write,
    comment: (name: string) => write(name).pipe(Effect.flatten),
    answered: Effect.fnUntraced(function* (name: string) {
      yield* end.wait(ids[name]!);
      return deploymentAnswer(yield* end.events, ids[name]!) !== null;
    }),
    fork,
    timing,
    passed,
    /** What the journey measured, for `journey.jsonl`. */
    sample: Effect.gen(function* () {
      const events = harness === null ? [] : yield* end.events;
      const records = harness === null ? [] : yield* harness.terminal.records;
      const rows =
        harness === null
          ? {}
          : yield* end.timings(({ session }) =>
              Effect.succeed(
                session === harness.terminal.session ? records : undefined,
              ),
            );

      const inHarness = Effect.fnUntraced(function* (name: string, step?: Step) {
        const forked = yield* fork(name);
        return {
          ...(forked !== undefined ? { fork: Struct.pick(forked, FORK_READING) } : {}),
          ...(harness !== null ? { reply: rows[ids[name]!]?.reply ?? null } : {}),
          ...(step?.approved !== undefined ? { approved: step.approved } : {}),
        };
      });

      const { comment, ...release } = user.releaseReading;
      const released = steps.find(({ step }) => step === "release");
      const read = yield* Effect.forEach(steps, (step) =>
        Effect.gen(function* () {
          const comments: Record<string, JsonRecord> = {};
          for (const name of step.comments) {
            const id = ids[name]!;
            const answer = yield* requireValue(
              deploymentAnswer(events, id),
              `\`${name}\` has no answer`,
            );
            comments[name] = {
              ...(yield* end.reading(
                profiles[name]!,
                rows[id]?.milestones ?? {},
                answer,
              )),
              ...(yield* inHarness(name, step)),
            };
          }
          return { ...step, comments };
        }),
      );
      return {
        userEnd: end.name,
        case: user.case,
        ...release,
        ...(comment !== undefined
          ? {
              comment: {
                ...asRecord(comment),
                ...(yield* inHarness("release", released)),
              },
            }
          : {}),
        steps: read,
      };
    }),
  });
};

type Done = JourneyEffect<boolean>;

export interface TerminalDriver {
  readonly session: string;
  readonly leaf: LeafState;
  /** The permission prompts approved since the last step passed. */
  readonly approved?: Array<string>;
  readonly records: JourneyEffect<ReadonlyArray<PhaseRecord>>;
  readonly hear: (seconds: number) => JourneyEffect<void>;
  readonly idle: Done;
  readonly say: (text: string) => JourneyEffect<void>;
  /** Whether the session is running a shell command that contains `text`. */
  readonly running: (text: string) => Done;
  /** Whether Leaf listens for the session between turns (default: its watch runs). */
  readonly listening?: Done;
  readonly failure: (
    what: string,
    limit: number,
  ) => Effect.Effect<CliError.UserError, never, JourneyServices>;
  readonly pressEscape?: JourneyEffect<void>;
  /** Start compacting, and return what the session has read since it did. */
  readonly compact?: JourneyEffect<JourneyEffect<ReadonlyArray<ContextRecord>>>;
  readonly leave?: JourneyEffect<void>;
  /** The harness's own checks between steps, and the lines to print for them. */
  readonly afterBetween?: (name: string) => JourneyEffect<ReadonlyArray<string>>;
}

export type Terminal = ReturnType<typeof makeTerminal>;

/** Compose a harness's primitive `TerminalDriver` record with the shared journey steps. */
export const makeTerminal = (driver: TerminalDriver) => {
  const { session, leaf, hear, idle, say, running } = driver;
  const { pageDir } = leaf;
  const approved = driver.approved ?? [];
  const listening = driver.listening ?? leaf.waitIsLive(session);
  const counted: Record<string, string> = {};

  const until = Effect.fnUntraced(function* (
    done: Done,
    what: string,
    limit: number = STEP_LIMIT,
  ) {
    if (!(yield* holdsWithin(done, limit, hear(0.5)))) {
      return yield* yield* driver.failure(what, limit);
    }
  });

  const settle = Effect.fnUntraced(function* (done: Done, what: string) {
    const settled = Effect.gen(function* () {
      return (yield* idle) && (yield* done);
    });
    yield* hear(0.5);
    yield* until(
      Effect.gen(function* () {
        if (!(yield* settled)) return false;
        yield* hear(QUIET);
        return yield* settled;
      }),
      what,
    );
  });

  const titled = Effect.fnUntraced(function* (name: string, thread: string) {
    const titles = readObservations(pageDir, {
      types: ["thread_title_generated", "thread_title_failed"],
    }).pipe(
      Effect.map((found) => found.find((record) => record["thread"] === thread)),
      Effect.mapError(asUserError),
    );
    yield* until(
      titles.pipe(Effect.map((title) => title !== undefined)),
      `the page server did not title \`${name}\`'s thread`,
      TITLE_PATIENCE,
    );
    const title = (yield* titles)!;
    if (title.type === "thread_title_failed") {
      return yield* userError(
        `the page server failed to title \`${name}\`'s thread: ` +
          `${String(title["error"] ?? "")} ${String(title["detail"] ?? "")}`.trim(),
      );
    }
    const cost = title["costUsd"];
    return (
      `\`${name}\` titled in ${String(title["durationMs"])} ms by ` +
      `${String(title["model"])}, ${String(title["inputTokens"])} input tokens` +
      (typeof cost === "number" ? `, $${cost.toFixed(5)}` : "")
    );
  });

  /** Every comment counted so far has one answer, and the session's turn has closed. */
  const settledBetween = Effect.gen(function* () {
    for (const [step, commentId] of Object.entries(counted)) {
      const replies = yield* leaf.answersFor(commentId);
      yield* checkFlag(
        replies.length === 1,
        `comment \`${step}\` has ${replies.length} replies, not one`,
      );
      yield* checkFlag(
        (yield* leaf.pickedUpTurns(commentId)).length > 0,
        `comment \`${step}\` has a reply but never entered the harness context`,
      );
    }
    const claimed = yield* leaf.claimed;
    yield* checkFlag(
      claimed.claim.id === session,
      `the page is claimed by ${claimed.claim.id}, not the task ${session}`,
    );
    yield* checkFlag(
      isTurnClosed(claimed.session),
      `turn ${String(turnIdOf(claimed.session))} has ended, but the claim holds it open`,
    );
  });

  const between = Effect.fnUntraced(function* (
    name: string,
    comments: Readonly<Record<string, string>> = {},
  ) {
    Object.assign(counted, comments);
    yield* settle(
      settledBetween.pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      ),
      `${name}: the session did not settle`,
    ).pipe(Effect.tapError(() => settledBetween));
    yield* until(listening, `${name}: Leaf does not listen for the session`, 60);
    const lines = yield* Effect.forEach(Object.entries(comments), ([step, thread]) =>
      titled(step, thread),
    );
    return [...lines, ...(yield* driver.afterBetween?.(name) ?? Effect.succeed([]))];
  });

  const awaitCommand = (text: string, what: string) => until(running(text), what);

  const work = Effect.fnUntraced(function* (turn: string = USER_TURN) {
    yield* until(
      running(SLEEP).pipe(Effect.map((still) => !still)),
      "an earlier turn's command still runs",
    );
    yield* say(turn);
    yield* awaitCommand(SLEEP, "the user's turn did not start its command");
  });

  /** Start a turn of the user's own, and return its id once the claim holds it open. */
  const userTurn = Effect.fnUntraced(function* (turn?: string) {
    yield* work(turn);
    yield* until(
      leaf.claim.pipe(Effect.map((claim) => isTurnOpen(claim?.session))),
      "the page's claim did not hold the user's turn open",
    );
    return yield* requireValue(
      turnIdOf((yield* leaf.claimed).session),
      "claim has no open turn id",
    );
  });

  const pageClient = leaf.server.pipe(
    Effect.flatMap((server) => requireValue(server, "no page server")),
    Effect.map(({ url }) => makePageClient(url)),
  );

  const pickedUp = (inputId: string) =>
    leaf.pickedUpTurns(inputId).pipe(Effect.map((turns) => turns.length > 0));

  return {
    ...driver,
    approved,
    listening,
    until,
    settle,
    between,
    awaitCommand,
    userTurn,
    pageClient,
    pickedUp,
    passed: Effect.fnUntraced(function* (
      user: User,
      name: string,
      comments: ReadonlyArray<string> = [],
      detail?: string,
    ) {
      const lines = yield* between(
        name,
        Object.fromEntries(comments.map((each) => [each, user.ids[each]!])),
      );
      yield* user.passed(name, detail === undefined ? lines : [...lines, detail]);
    }),
    setup: Effect.gen(function* () {
      yield* say(REQUEST);
      yield* settle(
        Effect.gen(function* () {
          return (yield* leaf.server) !== null && (yield* listening);
        }),
        "setup: the page was not served with Leaf listening for the session",
      );
    }),
    release: Effect.fnUntraced(function* (user: User) {
      if (user.case === "working") yield* work();
      yield* user.release;
      yield* settle(
        Effect.succeed(true),
        "release: the turn that answered did not end",
      );
    }),
    midTurn: Effect.fnUntraced(function* (user: User) {
      const turn = yield* userTurn();
      const comment = yield* user.comment("mid-turn");
      yield* until(idle, "mid-turn: the user's turn did not end");
      yield* checkFlag(
        yield* user.answered("mid-turn"),
        "mid-turn: the user's turn ended without answering the comment",
      );
      yield* checkFlag(
        (yield* leaf.pickedUpTurns(comment)).includes(turn),
        `mid-turn: the comment was not picked up in the user's turn ${turn}`,
      );
      yield* settle(
        user.answered("mid-turn"),
        "mid-turn: the comment was not answered",
      );
      yield* checkFlag(
        turnIdOf((yield* leaf.claimed).session) === turn,
        "mid-turn: the comment started a turn of its own",
      );
      return comment;
    }),
    answeredTwice: Effect.fnUntraced(function* (user: User) {
      const asked = yield* user.comment("answered-twice");
      yield* settle(
        user.answered("answered-twice"),
        "answered-twice: the agent did not ask its question",
      );
      const fragment = loggedFragment((yield* leaf.answersFor(asked))[0]!);
      const elements = fragment?.lfElements ?? [];
      const at = elements.findIndex(({ tag }) => tag === "lf-options");
      const choice = yield* requireValue(
        elements[at],
        "answered-twice: the question has no lf-options",
      );
      const option = yield* requireValue(
        elements.slice(at).find(({ tag }) => tag === "lf-option"),
        "answered-twice: the question has no lf-option",
      );
      const label = option.attrs["label"] ?? option.attrs["id"] ?? "";
      const client = yield* pageClient;
      const { id: words } = yield* client.post({
        kind: "reply",
        parent: asked,
        attempt: attempt("answered-twice-words"),
        text: `Let's go with “${label}”.`,
      });
      yield* until(
        pickedUp(words),
        "answered-twice: the session did not take the words in",
      );
      yield* checkFlag(
        (yield* leaf.answersFor(words)).length === 0,
        "answered-twice: the agent answered the words before the user picked, so the case did not arise",
      );
      const { id: pick } = yield* client.post({
        kind: "action",
        attempt: attempt("answered-twice-pick"),
        widget: choice.attrs["id"],
        verb: "choose",
        detail: { value: [option.attrs["id"]] },
        answered: true,
      });
      yield* settle(
        Effect.gen(function* () {
          const answers = yield* Effect.forEach([words, pick], leaf.answersFor);
          return answers.flat().length > 0;
        }),
        "answered-twice: the agent did not answer",
      );
      yield* checkFlag(
        (yield* leaf.answersFor(words)).length === 0,
        "answered-twice: the agent answered the words, which the pick had overtaken",
      );
      const replies = yield* leaf.answersFor(pick);
      yield* checkFlag(
        replies.length === 1,
        `answered-twice: the pick has ${replies.length} answers, not one`,
      );
      const owed = (yield* leaf.pageState).workflows
        .map((item) => item["input"])
        .filter((input) => input === words || input === pick);
      yield* checkFlag(
        owed.length === 0,
        `answered-twice: the thread still owes ${JSON.stringify(owed)}`,
      );
      const together = selectPickups(yield* leaf.events, {
        phase: "opened",
        inputId: words,
      }).some(({ events }) => events?.includes(pick));
      return (
        "`answered-twice`: " +
        (together
          ? "one delivery carried the words and the pick"
          : "the pick reached the session after the words") +
        `; the one answer: ${JSON.stringify((replies[0]!.text ?? "").slice(0, 200))}`
      );
    }),
    /** Whether the claim still held the turn open after Escape. */
    escape: Effect.fnUntraced(function* (user: User) {
      const turn = yield* userTurn();
      yield* driver.pressEscape!;
      yield* settle(
        listening,
        "escape: the session did not settle listened for after Escape",
      );
      const { session: record } = yield* leaf.claimed;
      yield* checkFlag(
        turnIdOf(record) === turn,
        "escape: a turn opened after Escape with no new input",
      );
      const { presence, state } = (yield* leaf.pageState).activity;
      yield* checkFlag(
        presence === "here" && (state === "waiting" || state === "idle"),
        `escape: the page reads ${presence} and ${state}, not here and idle, after Escape`,
      );
      const stayed = isTurnOpen((yield* leaf.claimed).session, turn);
      yield* user.comment("escape");
      yield* settle(user.answered("escape"), "escape: the comment was not answered");
      return stayed;
    }),
    edited: Effect.fnUntraced(function* (user: User) {
      const [first, second] = EDITED_NAMES;
      const release = path.join(path.dirname(pageDir), ".leaf-edited");
      const turn = yield* userTurn(heldTurn(release));
      const client = yield* pageClient;
      const comment = yield* postComment(client, "edited");
      yield* until(
        leaf.pickedUpTurns(comment).pipe(Effect.map((turns) => turns.includes(turn))),
        "edited: the user's turn was not handed the comment",
      );
      yield* awaitCommand(
        path.basename(release),
        "edited: the user's turn did not go on to its second command",
      );
      yield* checkFlag(
        (yield* leaf.answersFor(comment)).length === 0,
        "edited: the user's turn answered the comment it was told to leave",
      );
      const { id: edit } = yield* client.post({
        kind: "edit",
        message: comment,
        base: comment,
        attempt: attempt("edited-again"),
        text: nameManager(second),
      });
      const readSince = yield* driver.compact!;
      fsSync.writeFileSync(release, "");
      yield* settle(
        leaf.answersFor(edit).pipe(Effect.map((replies) => replies.length > 0)),
        "edited: the edit was not answered",
      );
      const entered = [...contextRead(yield* readSince)];
      yield* checkFlag(
        entered.some(([source]) => source.includes("thread reply")),
        "edited: the comment was answered before the session compacted, so the case did not arise",
      );
      const read = entered.flatMap(([source, text]) => {
        const held = EDITED_NAMES.filter((name) => text.includes(name));
        const delivery = deliveryIn(text) ?? deliveryIn(source);
        if (held.length === 0 && delivery === undefined) return [];
        return [
          `${source.slice(0, 160)}${delivery ? `, delivery ${delivery}` : ""}: ` +
            `${held.join(" and ") || "neither name"}`,
        ];
      });
      const thread = threadsOf(yield* leaf.events).get(comment);
      const said = (thread?.msgs ?? []).filter((m) => m.author === "agent");
      const { active } = yield* user.end.state;
      const detail = [
        `\`edited\` asked for ${first}, then ${second}; after compacting, the session read:`,
        ...read,
        "and said in the thread:",
        ...said.map(
          (m) =>
            `${m.ephemeral ? "progress" : "answer"}: ${JSON.stringify(m.text ?? "")}`,
        ),
      ].join("\n    ");
      const replies = said.filter((m) => !m.ephemeral).map((m) => m.text ?? "");
      yield* checkFlag(
        (yield* namesOn(user.end, active, second)) &&
          !(yield* namesOn(user.end, active, first)),
        `edited: the page does not name ${second} alone\n${detail}`,
      );
      yield* checkFlag(
        replies.length === 1,
        `edited: the thread has ${replies.length} answers, not one\n${detail}`,
      );
      yield* checkFlag(
        replies[0]!.includes(second),
        `edited: the answer does not name ${second}\n${detail}`,
      );
      return detail;
    }),
    quit: Effect.gen(function* () {
      yield* driver.leave!;
      yield* checkFlag(
        !isSessionLive(yield* leaf.sessionRecord(session)),
        "quit: the session ended without Leaf's SessionEnd",
      );
      yield* checkFlag(
        !(yield* leaf.claimIsActive),
        "quit: the ended session's claim on the page is still active",
      );
      yield* checkFlag(
        !(yield* listening),
        "quit: Leaf still listens for the ended session",
      );
    }),
  };
};
