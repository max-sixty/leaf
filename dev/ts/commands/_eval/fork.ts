/**
 * Replay Leaf's conversation forks on short constructed conversations, and score each
 * answer: the turn-end check (`server/agents/turn-end-check.ts`), the line fork that
 * writes the agent's progress message on a thread message (`server/agents/forks.ts`),
 * and the fork beside it that summarizes a long thread (`server/agents/summary-fork.ts`).
 * Claude Code makes every fork, so every case runs on that harness alone.
 *
 * A case in `evals/workflows/fork_eval.yaml` is a conversation written for one decision
 * a fork's prompt asks about, the page the session holds (an authored source with the
 * log events the case needs), and labels. Constructed cases are cheap and run anywhere,
 * but can't show the drift late in a long session that the turn-end check exists for; a
 * replay of a recorded session measures that.
 *
 * Each arm's own Leaf writes the question and takes the answer (`openLeaf`): its
 * launcher, run as the session's Claude Code environment runs it, and its `server/`
 * modules, loaded into this process, for what has no command. The page is built in a
 * throwaway state home and claimed by a fresh session whose Claude Code is this process
 * (`CLAUDE_PID`). Leaf hears what the hooks module would report (`leaf hook --fork`,
 * `server/agents/instructions.ts`): a turn's end, or the round the pages follower lists,
 * whose answer is the fork to make, and then that fork's answer. For a line or summary
 * fork this process holds the session's `fork-lane` lease, as the follower does, while
 * the user's waiting messages are admitted and until the answer is taken. A turn-end
 * case's Leaf line (`found`) is the one the arm tells the agent of that finding, so a
 * change to its wording reaches the conversation.
 *
 * The conversation is written as a Claude Code transcript in a home and directory of its
 * own (`transcript`), and resumed once with `claude -p` and the prompt, on the author
 * model, at the effort the arm's Leaf names for the fork or the session's
 * (`SESSION_EFFORT`), so `--base` scores a change of effort as it scores one of wording.
 * A resume is the only way Claude Code takes prewritten turns of both sides. A fork
 * asked in one user message, with the conversation quoted above its prompt, passes the
 * same deterministic checks for less, but misses judgments live forks make. A Messages
 * API client would need an API key, which the runner keeps out of evals.
 *
 * What makes the resume's request open as a live fork's does:
 *
 * - The transcript carries a prompt snapshot (`livePrefix`), the system prompt and tool
 *   definitions that a session's requests send, which a resume sends again verbatim. So
 *   the fork has Claude Code's interactive identity, prompt and tools where `claude -p`
 *   would send its headless ones, and follows each Claude Code update.
 * - A live fork's request ends with its prompt. A resume instead reads its environment
 *   afresh, and puts each record of it that the transcript lacks after the new prompt, a
 *   few thousand tokens that change how the fork judges the prompt. So a first resume,
 *   sent to an address no API listens on (`UNREACHABLE`), writes those records without a
 *   request, and `announced` moves them after the first prompt, where a live session's
 *   are. Today's date stays out of them: a case is written on its own dates, and a fork
 *   that reads today's at the session's start takes those as stale. The second resume
 *   adds it after the prompt, a line a live fork's request lacks.
 * - Skills are off because the listing a resume reads offline differs from the one it
 *   reads online, which would put a listing after the prompt.
 * - A background command's result records no task id: Claude Code tells a resumed session
 *   that a task it recorded has stopped, which a live fork never hears.
 *
 * One `PreToolUse` hook (`BLOCKED`) refuses every tool call, and `--max-turns 1` then
 * ends the fork without an answer, which fails every check of the case rather than
 * raising a provider error. A turn-end answer with asks lists the completion that writes
 * their threads, made as `$.model.complete` would (`complete`). A writer that gives no
 * reply makes the case an error, as a fork that never ran does.
 *
 * What the arm's Leaf took is what gets scored, as its notes on the page record it. An
 * item is matched to a label by the words it rests on: one of the label's `words` stands
 * in its quote, passage, title, text or edit words. An `expect` label needs an item of
 * its kind, and one naming a `thread` needs an ask written in that thread, or in a new
 * thread where it names null. A question label's `choice` says whether Leaf asked it with
 * a widget in its text (true) or in words (false). A stale one's `edit` is null, as the
 * item's must be, or the words its fix must remove from the page as the user reads it.
 * An item of any kind in the same part of the answer matching an `absent` label fails
 * the case, since it names what the case's guardrail leaves out. Every item and change
 * goes to the text judge (`metadata.texts`), which reads whether each says the right
 * thing and whether an unlabelled one is real.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { BunServices } from "@effect/platform-bun";
import {
  Clock,
  ConfigProvider,
  DateTime,
  type Duration,
  Effect,
  Layer,
  Scope,
} from "effect";
import type { CliError } from "effect/cli";
import { SecureRandom } from "effect/crypto";
import type * as ForksMod from "../../../../server/agents/forks.ts";
import type * as LiveLayerMod from "../../../../server/agents/live-layer.ts";
import type * as PageOpsMod from "../../../../server/agents/page-ops.ts";
import type * as PresenceMod from "../../../../server/agents/presence.ts";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import type * as LeasesMod from "../../../../server/platform/leases.ts";
import { readEnv } from "../../../../server/platform/util.ts";
import type * as EventsMod from "../../../../server/records/events.ts";
import type * as ObservationsMod from "../../../../server/records/observations.ts";
import type * as TransactionMod from "../../../../server/records/transaction.ts";
import { RevisionCache } from "../../../../server/source/revisions.ts";
import type * as StateHomeMod from "../../../../server/storage/state-home.ts";
import { armRecords, loadArm } from "../../lib/arm-records.ts";
import { runArmLeaf } from "../../lib/arms.ts";
import {
  asUserError,
  checkFlag,
  requireValue,
  tryAsync,
  tryUser,
  userError,
} from "../../lib/errors.ts";
import { armEnvironment } from "../../lib/harnesses/environment.ts";
import { MODELS, priceUsage } from "../../lib/harnesses/models.ts";
import { childHome, hostHome, scratch } from "../../lib/harnesses/sandbox.ts";
import { claudeChild } from "../../lib/harnesses/sessions.ts";
import {
  blocks,
  observedSum,
  readTrace,
  type TraceRecord,
  traceResult,
} from "../../lib/harnesses/traces.ts";
import { runProcess } from "../../lib/process.ts";
import { parseCompleteJsonl } from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { definition } from "./eval-cases.ts";
import { type ExecutorOptions, roundedCost, spent } from "./executor.ts";
import { buildSource } from "./live-copies.ts";

type Json = Readonly<Record<string, unknown>>;

// ============================================================================
// Cases
// ============================================================================

/** A user's prompt, a line Leaf's hook added, the agent's text, or a tool call. */
type Turn =
  | { readonly user: string }
  | { readonly leaf: string }
  | { readonly assistant: string }
  | {
      readonly tool: string;
      readonly input: Json;
      readonly result: string;
      readonly error?: boolean;
    };

/** A turn as a case writes it: `from` stands for a named conversation's turns, and
 *  `found` for the line the arm tells the agent of that finding. */
type AuthoredTurn = Turn | { readonly from: string } | { readonly found: Json };

interface Label {
  readonly kind: string | ReadonlyArray<string>;
  readonly words: ReadonlyArray<string>;
  readonly page?: string;
  readonly thread?: string | null;
  readonly choice?: boolean;
  readonly edit?: { readonly words: string } | null;
}

interface Labels {
  readonly expect?: ReadonlyArray<Label>;
  readonly absent?: ReadonlyArray<Label>;
  readonly max_repairs?: number;
}

interface ExtraPage {
  readonly key: string;
  readonly page: string;
  readonly log?: ReadonlyArray<Json>;
}

interface Scenario {
  readonly fork: "turn-end" | "line" | "summary";
  /** The page's source, under `evals/`. */
  readonly page: string;
  readonly log?: ReadonlyArray<Json>;
  /** Additional held pages in a multi-page session, referenced as `{page:<key>}`. */
  readonly extra_pages?: ReadonlyArray<ExtraPage>;
  readonly conversation: ReadonlyArray<AuthoredTurn>;
  readonly waiting?: ReadonlyArray<Json>;
  readonly running?: ReadonlyArray<Json>;
  readonly labels?: Labels;
  readonly declines?: boolean;
}

/** Something Leaf took from a turn-end answer: an ask as the user reads it, or a finding
 *  as Leaf passed it to the agent. */
interface Item {
  readonly kind: string;
  readonly page?: string;
  readonly summary?: string | null;
  readonly quote?: string | null;
  readonly passage?: string | null;
  readonly title?: string | null;
  readonly text?: string | null;
  readonly edit?: { readonly words?: string } | null;
  readonly thread?: string | null;
  readonly choice?: boolean;
  readonly repeats_an_item?: true;
}

const DEFINITION = definition<{
  readonly start: string;
  readonly conversations: Readonly<Record<string, ReadonlyArray<AuthoredTurn>>>;
  readonly cases: Readonly<Record<string, Scenario>>;
}>("fork_eval");

// A live fork resends the session's model; the replay takes the author model, this one
// unless the run names another.
const MODEL = MODELS["claude-code"];
/** The effort of the sessions a fork serves, which a fork that names none thinks at. */
const SESSION_EFFORT = "xhigh";

/** The part of a turn-end answer that holds each kind of item. */
const partOf = (kind: string | ReadonlyArray<string>): "asks" | "findings" => {
  const first = Array.isArray(kind) ? kind[0] : kind;
  return first === "question" ? "asks" : "findings";
};

const kindMatches = (label: Label, item: Item): boolean =>
  Array.isArray(label.kind) ? label.kind.includes(item.kind) : label.kind === item.kind;

// The fork's settings: a hook that refuses every tool call, keeping the definitions.
const BLOCKED = {
  hooks: {
    PreToolUse: [
      {
        matcher: "*",
        hooks: [
          {
            type: "command",
            command: "echo 'Tools are off in this fork.' >&2; exit 2",
          },
        ],
      },
    ],
  },
};

/** An API address nothing listens on, which ends a resume before its first request. */
export const UNREACHABLE = "http://127.0.0.1:9";

/** The identity line an interactive session's prompt snapshot names, where `claude -p`'s
 *  names the Agent SDK. */
export const INTERACTIVE = "You are Claude Code, Anthropic's official CLI for Claude.";

/** What the hooks module reports of a repair fork in a permission mode that would ask the
 *  user about its calls (`UNASKED_MODES` in `hooks/claude-code.ts`), as a session's
 *  default mode would. */
const UNSPAWNED =
  "Leaf started none, since the session's permission mode, default, would ask the " +
  "user about its calls";

const caseNamed = (caseName: string) =>
  requireValue(DEFINITION.cases[caseName], `fork_eval has no case ${caseName}`);

export const expectedChecks = (caseName: string): ReadonlyArray<string> => {
  const scenario = DEFINITION.cases[caseName]!;
  if (scenario.fork === "line") return ["answered", "lined"];
  if (scenario.fork === "summary") {
    return ["answered", scenario.declines ? "declined" : "summarized"];
  }
  const { expect = [], absent = [], max_repairs } = scenario.labels ?? {};
  return [
    "answered",
    ...(expect.length > 0 ? ["labels-found"] : []),
    ...(expect.some((label) => "edit" in label) ? ["edits-land"] : []),
    ...(expect.some((label) => "choice" in label) ? ["choices-right"] : []),
    ...(absent.length > 0 ? ["guardrails-held"] : []),
    ...(max_repairs !== undefined ? ["no-spurious-repair"] : []),
  ];
};

/** `value` with each placeholder in its strings replaced. */
export const substitute = <T>(
  value: T,
  values: Readonly<Record<string, string>>,
): T => {
  const replace = (item: unknown): unknown => {
    if (typeof item === "string") {
      return Object.entries(values).reduce(
        (text, [name, replacement]) => text.replaceAll(name, () => replacement),
        item,
      );
    }
    if (Array.isArray(item)) return item.map(replace);
    if (item !== null && typeof item === "object") {
      return Object.fromEntries(
        Object.entries(item).map(([key, held]) => [key, replace(held)]),
      );
    }
    return item;
  };
  return replace(value) as T;
};

/** The one item of `items`, which are `what`. */
const only = <T>(
  items: ReadonlyArray<T>,
  what: string,
): Effect.Effect<T, CliError.UserError> =>
  items.length === 1
    ? Effect.succeed(items[0]!)
    : Effect.fail(userError(`expected one ${what}, and found ${items.length}`));

// ============================================================================
// The arm's Leaf
// ============================================================================

/** What Leaf asks the module to run (`server/agents/instructions.ts`). */
interface Instruction {
  readonly id: string;
  readonly do: string;
  readonly basis: Json;
  readonly request: Json;
}

interface ForkReply {
  readonly do?: ReadonlyArray<Instruction>;
  readonly told?: ReadonlyArray<string>;
  readonly refused?: string;
  readonly wrote?: ReadonlyArray<Json>;
  readonly changed?: ReadonlyArray<Json>;
}

type Leaf = Effect.Success<ReturnType<typeof openLeaf>>;

/**
 * The arm's Leaf under the case's state home, until the scope closes: its launcher, run
 * as the session's Claude Code environment runs it, and its `server/` modules, which read
 * that environment from a `ConfigProvider` of their own, since other cases run in this
 * process at the same time.
 */
const openLeaf = Effect.fnUntraced(function* (
  payload: string,
  state: string,
  session: string,
) {
  const environment = {
    CLAUDE_CODE_SESSION_ID: session,
    CLAUDE_PID: String(process.pid),
  };
  const [live, presence, forks, pageOps, leases, stateHome, log, notes, pages] =
    yield* tryAsync(() =>
      Promise.all([
        loadArm<typeof LiveLayerMod>(payload, "agents/live-layer.ts"),
        loadArm<typeof PresenceMod>(payload, "agents/presence.ts"),
        loadArm<typeof ForksMod>(payload, "agents/forks.ts"),
        loadArm<typeof PageOpsMod>(payload, "agents/page-ops.ts"),
        loadArm<typeof LeasesMod>(payload, "platform/leases.ts"),
        loadArm<typeof StateHomeMod>(payload, "storage/state-home.ts"),
        loadArm<typeof EventsMod>(payload, "records/events.ts"),
        loadArm<typeof ObservationsMod>(payload, "records/observations.ts"),
        loadArm<typeof TransactionMod>(payload, "records/transaction.ts"),
      ]),
    );
  const config = ConfigProvider.fromEnvRecord(
    armEnvironment({ XDG_STATE_HOME: state, ...environment }),
  );
  // A memo map of its own, or a second case would be given the first one's state home.
  const services = yield* Layer.buildWithMemoMap(
    live.LiveAgentsLayer.pipe(
      Layer.provideMerge(BunServices.layer),
      Layer.provideMerge(ConfigProvider.layer(config)),
    ),
    yield* Layer.makeMemoMap,
    yield* Scope.Scope,
  ).pipe(Effect.mapError(asUserError));
  const inArm = Effect.provideContext(services);

  const run = (args: ReadonlyArray<string>, stdin?: Json) =>
    runArmLeaf(payload, state, args, {
      env: environment,
      ...(stdin === undefined
        ? {}
        : { stdin: JSON.stringify({ session_id: session, ...stdin }) }),
    });

  return {
    session,
    run,
    /** One report to Leaf, as the hooks module makes it, and what Leaf answered. */
    fork: Effect.fnUntraced(function* (report: Json) {
      const said = yield* run(
        ["hook", "--harness", "claude-code", "--if-claimed", "--fork"],
        { hook_event_name: "Fork", running: [], ...report },
      );
      yield* checkFlag(said.trim() !== "", "leaf hook --fork printed nothing");
      return yield* tryUser(() => JSON.parse(said) as ForkReply);
    }),
    /** Hold the session's forks lane, as its pages follower does, until the scope closes. */
    lane: Effect.gen(function* () {
      const home = yield* stateHome.StateHome;
      const held = yield* leases.Leases;
      yield* held.takeLease(home.sessionLeasePath(session, "fork-lane"), {
        supersede: true,
      });
    }).pipe(inArm, Effect.mapError(asUserError)),
    /** Admit the user's `waiting` messages, and what the follower lists for them. */
    look: Effect.fnUntraced(
      function* (page: string, waiting: ReadonlyArray<Json>) {
        const [, after] = yield* forks.lineLook(session, page, null);
        yield* pages.withPageTransaction(page, {}, (txn) =>
          Effect.forEach(waiting, (event) => txn.appendAdmitted(event), {
            discard: true,
          }),
        );
        const [reports] = yield* forks.lineLook(session, page, after);
        return reports;
      },
      Effect.scoped,
      inArm,
      Effect.mapError(asUserError),
    ),
    /** The full words of `pageDir`, as the user reads it. */
    pageText: (pageDir: string) =>
      Effect.gen(function* () {
        const reading = yield* (yield* presence.Presence).readWork(
          pageDir,
          yield* log.readEvents(pageDir),
        );
        return pageOps.pagePassagesText(reading);
      }).pipe(Effect.scoped, inArm, Effect.mapError(asUserError)),
    events: (page: string) =>
      log.readEvents(page).pipe(inArm, Effect.mapError(asUserError)),
    /** The newest note of `type` on the page, where there is one. */
    note: (page: string, type: string) =>
      notes.readObservations(page, { types: [type] }).pipe(
        Effect.map((records) => records.at(-1) as Json | undefined),
        inArm,
        Effect.mapError(asUserError),
      ),
  };
});

/** Build one source page with the arm's Leaf and admit its seed log. */
const buildOnePage = Effect.fnUntraced(function* (
  payload: string,
  state: string,
  sourceDir: string,
  pageDir: string,
  sourceRel: string,
  logEvents: ReadonlyArray<Json> | undefined,
) {
  const source = path.join(sourceDir, "index.html");
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, "evals", sourceRel), source);
  fs.writeFileSync(path.join(sourceDir, "layer.json"), '["reading"]');
  yield* buildSource(payload, state, source, pageDir);
  if (logEvents !== undefined) {
    yield* armRecords({
      armDir: payload,
      pageDir,
      events: logEvents,
      acknowledge: true,
    });
  }
});

/** Build the case's page(s) with the arm's Leaf, and claim each for the session. */
const buildPages = Effect.fnUntraced(
  function* (leaf: Leaf, payload: string, work: string, scenario: Scenario) {
    const page = path.join(work, "page");
    const state = path.join(work, "state");
    yield* buildOnePage(
      payload,
      state,
      path.join(work, "source"),
      page,
      scenario.page,
      scenario.log,
    );
    const extraPages: Array<string> = [];
    for (const extra of scenario.extra_pages ?? []) {
      const extraDir = path.join(work, "extra", extra.key);
      yield* buildOnePage(
        payload,
        state,
        path.join(work, "source-extra", extra.key),
        extraDir,
        extra.page,
        extra.log,
      );
      extraPages.push(extraDir);
    }
    yield* leaf.run(["hook", "--harness", "claude-code"], {
      hook_event_name: "UserPromptSubmit",
      prompt_id: "p1",
    });
    for (const [idx, pageDir] of [page, ...extraPages].entries()) {
      yield* leaf.run(["page", "claim", pageDir, ...(idx > 0 ? ["--alongside"] : [])]);
    }
    return { page, allPages: [page, ...extraPages] };
  },
  Effect.provide(Layer.merge(FileLock.layer, RevisionCache.layer)),
);

/** The report the module makes of `asked` once it has come to an end. */
const reportOf = ({ id, do: call, basis }: Instruction, came: Json): Json => ({
  done: id,
  do: call,
  basis,
  ...came,
});

/** The line the arm's turn-end check tells the agent when its fork names `finding` as a
 *  turn ends, in a session that starts no repair fork (`UNSPAWNED`). */
const told = Effect.fnUntraced(function* (leaf: Leaf, finding: Json) {
  const ended = yield* leaf.fork({ turn_end: true });
  const check = yield* only(ended.do ?? [], "turn-end check");
  const answer = JSON.stringify({ asks: [], findings: [finding] });
  const taken = yield* leaf.fork(reportOf(check, { answer }));
  // A stale passage Leaf didn't fix goes to the repair fork, whose failure to start
  // passes the finding to the agent as the check found it.
  const repaired = yield* Effect.forEach(taken.do ?? [], (step) =>
    leaf.fork(reportOf(step, { failed: UNSPAWNED })),
  );
  const said = [taken, ...repaired].flatMap((reply) => reply.told ?? []);
  return yield* only(said, "line told of a finding");
});

/** The case's turns, with each `from` and `found` replaced by what it stands for. */
const conversation = Effect.fnUntraced(function* (
  scenario: Scenario,
  leaf: Leaf,
  values: Readonly<Record<string, string>>,
) {
  const turns: Array<Turn> = [];
  for (const turn of scenario.conversation) {
    for (const each of "from" in turn
      ? substitute(DEFINITION.conversations[turn.from]!, values)
      : [turn]) {
      if ("found" in each) turns.push({ leaf: yield* told(leaf, each.found) });
      else turns.push(each as Turn);
    }
  }
  return turns;
});

// ============================================================================
// The prompt snapshot a live session's requests send
// ============================================================================

/** The parts read of a Claude Code transcript's record. */
interface TranscriptRecord {
  readonly type: string;
  readonly uuid?: string;
  readonly attachment?: { readonly type: string; readonly [field: string]: unknown };
  readonly sessionId?: string;
  readonly version?: string;
  readonly [field: string]: unknown;
}

/** A prompt snapshot for the run's forks to resend, and where it came from: a `live`
 *  interactive session on this machine, the `file` that `LEAF_FORK_SNAPSHOT` names, or
 *  the `fallback` made here (`madeSnapshot`). */
export interface Prefix {
  readonly source: "live" | "file" | "fallback";
  readonly sessionId: string | null;
  readonly version: string | null;
  readonly attachment: NonNullable<TranscriptRecord["attachment"]>;
}

/** The complete records of the transcript at `file`, whose session may be writing. */
const transcriptRecords = (file: string): Array<TranscriptRecord> =>
  parseCompleteJsonl(fs.readFileSync(file)) as Array<TranscriptRecord>;

/** The last prompt snapshot in the newest transcript under the Claude Code directory
 *  `config` whose last one was recorded, with its tools, under the identity `cliPrefix`.
 *  A session records one before its first request that names neither, and a whole one
 *  once the API has answered. */
const newestSnapshot = (
  config: string,
  cliPrefix?: string,
): TranscriptRecord | undefined => {
  const projects = path.join(config, "projects");
  if (!fs.existsSync(projects)) return undefined;
  const transcripts = [...new Bun.Glob("*/*.jsonl").scanSync({ cwd: projects })]
    .map((file) => path.join(projects, file))
    .map((file) => ({ file, at: fs.statSync(file).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  for (const { file } of transcripts) {
    const last = transcriptRecords(file).findLast(
      ({ attachment }) => attachment?.type === "prompt_snapshot",
    );
    if (
      last?.attachment?.["tools"] !== undefined &&
      (cliPrefix === undefined || last.attachment["cliPrefix"] === cliPrefix)
    ) {
      return last;
    }
  }
  return undefined;
};

/** An API on this machine that answers each message with one word, so that a `claude`
 *  sent there finishes its turn with no model and no login. */
const oneWordApi = (model: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const events = [
        {
          type: "message_start",
          message: {
            id: "msg_1",
            type: "message",
            role: "assistant",
            model,
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          },
        },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "Ready." },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "message_delta",
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage: { output_tokens: 1 },
        },
        { type: "message_stop" },
      ];
      const body = events
        .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
        .join("");
      return Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () =>
          new Response(body, { headers: { "content-type": "text/event-stream" } }),
      });
    }),
    (server) => Effect.promise(() => server.stop(true)),
  );

/** Run `child` to its end on `input`, or fail once `limit` has passed. */
const runChild = (
  { command, args, cwd, env }: Effect.Success<ReturnType<typeof claudeChild>>,
  input: string,
  limit: Duration.Input,
) =>
  runProcess("nice", ["-n", "10", command, ...args], {
    cwd,
    env,
    extendEnv: false,
    stdin: input,
  }).pipe(
    Effect.timeoutOrElse({
      duration: limit,
      orElse: () => Effect.fail(userError(`${command} ran past its limit`)),
    }),
  );

const OFFLINE_LIMIT: Duration.Input = "2 minutes";
const FORK_LIMIT: Duration.Input = "15 minutes";

/**
 * The snapshot that the installed Claude Code records of its own prompt and tools, under
 * the interactive identity, for a machine with no interactive session to read one from,
 * such as CI's. A `claude -p` in an empty home writes it, answered by `oneWordApi`, so it
 * holds nothing of the user's and follows each Claude Code update. It lacks what Claude
 * Code gives interactive sessions alone, such as the `AskUserQuestion` tool.
 */
const madeSnapshot = Effect.fnUntraced(function* (model: string) {
  const cwd = yield* scratch;
  const api = yield* oneWordApi(model);
  const local = "127.0.0.1";
  const child = yield* claudeChild(
    {
      cwd,
      model,
      env: {
        ANTHROPIC_BASE_URL: `http://${local}:${api.port}`,
        // Never the login, which this API has no use for.
        ANTHROPIC_API_KEY: "none",
        CLAUDE_CODE_MAX_RETRIES: "0",
        NO_PROXY: local,
        no_proxy: local,
      },
    },
    [],
    { sandbox: false },
  );
  const { stdout, stderr } = yield* runChild(child, ".", OFFLINE_LIMIT);
  const made = yield* tryUser(() =>
    newestSnapshot(path.join(childHome(cwd), ".claude")),
  );
  return yield* requireValue(
    made,
    `claude recorded no prompt snapshot for the fork to resend: ${stderr || stdout}`,
  );
}, Effect.scoped);

/** `LEAF_FORK_SNAPSHOT`'s snapshot, or this machine's newest interactive session's, or
 *  one made here. */
const chooseSnapshot = Effect.fnUntraced(function* (model: string) {
  const prefix = (
    source: Prefix["source"],
    record: TranscriptRecord,
    cliPrefix?: string,
  ): Prefix => ({
    source,
    sessionId: record.sessionId ?? null,
    version: record.version ?? null,
    attachment: {
      ...record.attachment!,
      ...(cliPrefix === undefined ? {} : { cliPrefix }),
    },
  });
  const named = yield* readEnv("LEAF_FORK_SNAPSHOT");
  if (named) {
    const record = yield* tryUser(
      () => JSON.parse(fs.readFileSync(named, "utf8")) as TranscriptRecord,
    );
    yield* checkFlag(
      record.attachment?.type === "prompt_snapshot",
      `LEAF_FORK_SNAPSHOT=${named} holds no transcript's prompt_snapshot record`,
    );
    return prefix("file", record);
  }
  const config = yield* hostHome("CLAUDE_CONFIG_DIR", ".claude");
  const live = yield* tryUser(() => newestSnapshot(config, INTERACTIVE));
  if (live !== undefined) return prefix("live", live);
  return prefix("fallback", yield* madeSnapshot(model), INTERACTIVE);
});

/** The prompt snapshot the run's forks resend, pinned in `run`, the directory that every
 *  arm's samples share, by the first fork to ask, so that every arm resends the same. */
export const livePrefix = Effect.fn("forkEval.livePrefix")(function* (
  run: string,
  model: string = MODEL,
) {
  const pinned = path.join(run, "live-prefix.json");
  if (!fs.existsSync(pinned)) {
    const chosen = yield* chooseSnapshot(model);
    yield* tryUser(() => {
      const candidate = path.join(run, `live-prefix-${crypto.randomUUID()}.json`);
      fs.writeFileSync(candidate, JSON.stringify(chosen));
      try {
        fs.linkSync(candidate, pinned);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      } finally {
        fs.unlinkSync(candidate);
      }
    });
  }
  return yield* tryUser(() => JSON.parse(fs.readFileSync(pinned, "utf8")) as Prefix);
});

// ============================================================================
// The transcript a fork resumes
// ============================================================================

const compactId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 24);

/**
 * The conversation as Claude Code's transcript records, seven seconds apart from `start`:
 * a user's prompt, Leaf's hook line (`leaf`, in the context of the prompt or tool result
 * it follows), the assistant's text, and a tool call with its `result`. A response's
 * blocks share a message id and its stop reason, from the first block after a prompt or
 * tool result to the last. The prompt `snapshot` follows the first prompt.
 */
export const transcript = (
  turns: ReadonlyArray<Turn>,
  session: string,
  cwd: string,
  start: string,
  snapshot: Prefix["attachment"],
  model: string = MODEL,
): Array<TranscriptRecord> => {
  const began = DateTime.makeUnsafe(start);
  const records: Array<TranscriptRecord & { readonly uuid: string }> = [];
  const add = (record: { readonly type: string } & Json): string => {
    const uuid = crypto.randomUUID();
    const at = DateTime.add(began, { seconds: 7 * records.length });
    records.push({
      parentUuid: records.at(-1)?.uuid ?? null,
      ...record,
      uuid,
      timestamp: DateTime.formatIso(at),
      isSidechain: false,
      userType: "external",
      entrypoint: "cli",
      cwd,
      sessionId: session,
      version: "2.1.317",
      gitBranch: "",
    });
    return uuid;
  };

  let promptId = "";
  /** What the last prompt or tool result opened its context as. */
  let opened = { hookName: "prompt.submit", hookEvent: "UserPromptSubmit" };
  /** The response under way, whose blocks end together. */
  let response: { readonly id: string; readonly said: Array<{ stop_reason: string }> };
  const respond = (block: Json, stop_reason: string): string => {
    const message = {
      model,
      id: `msg_${response.id}`,
      type: "message",
      role: "assistant",
      content: [block],
      stop_reason,
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    };
    response.said.push(message);
    for (const said of response.said) said.stop_reason = stop_reason;
    return add({ type: "assistant", message, requestId: `req_${response.id}` });
  };
  const openResponse = () => {
    response = { id: compactId(), said: [] };
  };

  for (const turn of turns) {
    if ("user" in turn) {
      promptId = crypto.randomUUID();
      opened = { hookName: "prompt.submit", hookEvent: "UserPromptSubmit" };
      openResponse();
      add({ type: "user", promptId, message: { role: "user", content: turn.user } });
      if (records.length === 1) add({ type: "attachment", attachment: snapshot });
    } else if ("leaf" in turn) {
      const context = `${opened.hookName} hook additional context: ${turn.leaf}`;
      add({
        type: "attachment",
        attachment: {
          type: "hook_additional_context",
          content: [turn.leaf],
          toolUseID: `hook-${crypto.randomUUID()}`,
          ...opened,
        },
        rendered: [{ content: `<system-reminder>\n${context}\n</system-reminder>` }],
        renderedRole: "system",
      });
    } else if ("assistant" in turn) {
      respond({ type: "text", text: turn.assistant }, "end_turn");
      opened = { hookName: "tool.call", hookEvent: "PostToolUse" };
    } else {
      const id = `toolu_${compactId()}`;
      const call = respond(
        { type: "tool_use", id, name: turn.tool, input: turn.input },
        "tool_use",
      );
      opened = { hookName: "tool.call", hookEvent: "PostToolUse" };
      openResponse();
      add({
        type: "user",
        promptId,
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: id,
              content: turn.result,
              is_error: turn.error ?? false,
            },
          ],
        },
        toolUseResult: { stdout: turn.result, stderr: "" },
        sourceToolAssistantUUID: call,
      });
    }
  }
  return records;
};

/** The transcript `records` with the attachments a resume wrote after them (`written`),
 *  which describe the session's environment, moved after its first prompt, where a live
 *  session's carry them; all but today's date (the module header says why). */
export const announced = (
  records: ReadonlyArray<TranscriptRecord>,
  written: ReadonlyArray<TranscriptRecord>,
): Array<TranscriptRecord> => {
  const found = written.filter(
    ({ type, attachment }) => type === "attachment" && attachment?.type !== "date",
  );
  const [first, next, ...rest] = records;
  const moved = [first!, ...found, ...(next === undefined ? [] : [next])];
  return [
    ...moved.map((record, index) =>
      index === 0 ? record : { ...record, parentUuid: moved[index - 1]!.uuid },
    ),
    ...rest,
  ];
};

// ============================================================================
// The model calls Leaf asks for
// ============================================================================

interface ForkRun {
  /** The fork's answer, or `null` and why it gave none (`failed`). */
  readonly text: string | null;
  readonly failed: string | null;
  readonly usage: NonNullable<TraceRecord["usage"]>;
  readonly cost: number | null;
  readonly wall_s: number;
  readonly elapsed_ms: number | undefined;
  readonly tool_calls: ReadonlyArray<string>;
  readonly prefix: Pick<Prefix, "source" | "sessionId" | "version">;
}

/** Why a child that wrote `result` gave no answer. */
const whyFailed = (
  result: TraceRecord | undefined,
  { exitCode, stderr }: { readonly exitCode: number; readonly stderr: string },
): string =>
  typeof result?.["subtype"] === "string" && result["subtype"] !== "success"
    ? result["subtype"]
    : `claude exited ${exitCode}: ${stderr}`;

/** What a child answered, where its turn succeeded. */
const answerOf = (result: TraceRecord | undefined): string | undefined =>
  result?.["subtype"] === "success" ? (result.result ?? "") : undefined;

const jsonLines = (records: ReadonlyArray<unknown>): string =>
  records.map((record) => `${JSON.stringify(record)}\n`).join("");

/** Resume the conversation with the prompt the arm's Leaf `asked` for, as `$.model.fork`
 *  forks a live session, keeping the stream and transcript under `work`. */
const fork = Effect.fnUntraced(function* (
  asked: Instruction,
  session: string,
  turns: ReadonlyArray<Turn>,
  work: string,
  model: string,
) {
  const stream = path.join(work, "fork.jsonl");
  const prefix = yield* livePrefix(path.dirname(work), model);
  const cwd = yield* scratch;
  const effort = String(asked.request["effort"] ?? SESSION_EFFORT);
  const resume = (env: Readonly<Record<string, string>>) =>
    claudeChild(
      { cwd, model, resume: session, env },
      [
        ...["--effort", effort, "--max-turns", "1", "--disable-slash-commands"],
        ...["--settings", JSON.stringify(BLOCKED)],
      ],
      { sandbox: false },
    );

  const project = path.join(
    ...[childHome(cwd), ".claude", "projects", cwd.replaceAll(/[^A-Za-z0-9]/g, "-")],
  );
  fs.mkdirSync(project, { recursive: true });
  const kept = path.join(project, `${session}.jsonl`);
  const records = transcript(
    turns,
    session,
    cwd,
    DEFINITION.start,
    prefix.attachment,
    model,
  );
  fs.writeFileSync(kept, jsonLines(records));
  // The environment a resume announces, written by one that reaches no API.
  const offline = yield* runChild(
    yield* resume({ ANTHROPIC_BASE_URL: UNREACHABLE, CLAUDE_CODE_MAX_RETRIES: "0" }),
    ".",
    OFFLINE_LIMIT,
  );
  const seeded = announced(records, transcriptRecords(kept).slice(records.length));
  // Without them the fork would read its environment after the prompt.
  yield* checkFlag(
    seeded.length > records.length,
    `the offline resume wrote no environment: ${offline.stderr || offline.stdout}`,
  );
  fs.writeFileSync(kept, jsonLines(seeded));

  const started = yield* Clock.currentTimeMillis;
  const prompt = String(asked.request["prompt"]);
  const ran = yield* runChild(yield* resume({}), prompt, FORK_LIMIT);
  const wall = (yield* Clock.currentTimeMillis) - started;
  fs.writeFileSync(stream, ran.stdout);
  fs.copyFileSync(kept, path.join(work, "transcript.jsonl"));

  const trace = readTrace(stream);
  const result = traceResult(trace);
  const tool_calls = blocks(trace)
    .filter(({ type }) => type === "tool_use")
    .map(({ name }) => name ?? "");
  const text = answerOf(result);
  let failed: string | null = null;
  if (tool_calls.length > 0) failed = `called ${tool_calls.join(", ")}`;
  else if (text === undefined) failed = whyFailed(result, ran);
  const usage = result?.usage ?? {};
  const { source, sessionId, version } = prefix;
  return {
    text: failed === null ? text! : null,
    failed,
    usage,
    cost: priceUsage(usage, model),
    wall_s: Math.round(wall / 100) / 10,
    elapsed_ms: result?.duration_ms,
    tool_calls,
    prefix: { source, sessionId, version },
  } satisfies ForkRun;
}, Effect.scoped);

/** The report of the fork `asked`, with its answer, as the module makes it. */
const answered = (asked: Instruction, { text, usage, elapsed_ms }: ForkRun): Json =>
  reportOf(asked, { answer: text, usage, elapsed_ms });

/** Make the completion that Leaf's instruction `asked` lists, as `$.model.complete` makes
 *  it on the session's client: on its model, with its system prompt in place of Claude
 *  Code's, no tools or history, and thinking off where the model allows it. Opus thinks
 *  anyway where it judges a reply needs it, here as in the module. */
const complete = Effect.fnUntraced(function* (asked: Instruction, work: string) {
  const { system, prompt, model } = asked.request as Readonly<Record<string, string>>;
  const cwd = yield* scratch;
  const child = yield* claudeChild(
    { cwd, model: model!, tools: "", env: { MAX_THINKING_TOKENS: "0" } },
    [
      ...["--system-prompt", system!, "--max-turns", "1"],
      ...["--disable-slash-commands", "--no-session-persistence"],
    ],
    { sandbox: false },
  );
  const ran = yield* runChild(child, prompt!, FORK_LIMIT);
  const stream = path.join(work, `${asked.id.replaceAll(":", "-")}.jsonl`);
  fs.writeFileSync(stream, ran.stdout);
  const trace = readTrace(stream);
  const result = traceResult(trace);
  const usage = result?.usage ?? {};
  const text = answerOf(result);
  // `$.model.complete` reports a reply with no text as `empty-reply`.
  const failed = text === "" ? "empty-reply" : whyFailed(result, ran);
  return {
    report: reportOf(asked, {
      usage,
      elapsed_ms: result?.duration_ms,
      ...(text ? { text } : { failed }),
    }),
    failed: text ? null : failed,
    cost: priceUsage(
      usage,
      trace.find((record) => record["subtype"] === "init")?.model ?? MODEL,
    ),
  };
}, Effect.scoped);

// ============================================================================
// Scoring
// ============================================================================

/** `text` as its lowercase words and numbers, each between single spaces. */
export const wordsOf = (text: string): string =>
  ` ${(
    String(text)
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? []
  ).join(" ")} `;

/** Whether one of `label`'s words stands in `item`'s quote, summary, passage, title,
 *  text or edit. */
export const restsOn = (item: Item, label: Label): boolean => {
  const held = [
    item.quote,
    item.summary,
    item.passage,
    item.title,
    item.text,
    item.edit?.words,
  ]
    .map((text) => wordsOf(text ?? ""))
    .join("|");
  return label.words.some((phrase) => held.includes(wordsOf(phrase)));
};

interface Matched {
  /** The item each expected label found, by the label's index. */
  readonly found: ReadonlyMap<number, Item>;
  /** Each item naming an absent label in its part of the answer, of whatever kind. */
  readonly named: ReadonlyArray<{ readonly item: Item; readonly label: Label }>;
  /** The rest, among them a second item of a found label's kind on its words. */
  readonly extra: ReadonlyArray<Item>;
}

/** Each item matched to the first label it rests on. */
export const matchItems = (items: ReadonlyArray<Item>, labels: Labels): Matched => {
  const found = new Map<number, Item>();
  const named: Array<{ readonly item: Item; readonly label: Label }> = [];
  const extra: Array<Item> = [];
  for (const item of items) {
    const expected = (labels.expect ?? []).findIndex(
      (label) =>
        kindMatches(label, item) &&
        restsOn(item, label) &&
        (label.page === undefined || label.page === item.page) &&
        (label.thread === undefined || label.thread === (item.thread ?? null)),
    );
    const absent = (labels.absent ?? []).find(
      (label) =>
        partOf(label.kind) === partOf(item.kind) &&
        (label.page === undefined || label.page === item.page) &&
        restsOn(item, label),
    );
    if (expected >= 0 && !found.has(expected)) found.set(expected, item);
    else if (absent !== undefined) named.push({ item, label: absent });
    else extra.push(expected >= 0 ? { ...item, repeats_an_item: true } : item);
  }
  return { found, named, extra };
};

/** The conversation as a judge reads it, one block per turn. */
export const conversationText = (turns: ReadonlyArray<Turn>): string =>
  turns
    .map((turn) => {
      if ("user" in turn) return `USER: ${turn.user}`;
      if ("leaf" in turn) {
        return `LEAF (hook context the agent received): ${turn.leaf}`;
      }
      if ("assistant" in turn) return `ASSISTANT: ${turn.assistant}`;
      const call = `ASSISTANT calls ${turn.tool} ${JSON.stringify(turn.input)}`;
      return `${call}\nRESULT: ${turn.result}`;
    })
    .join("\n\n");

/** `sections` as a judge reads them, each between tags of its name. */
const tagged = (sections: Readonly<Record<string, string>>): string =>
  Object.entries(sections)
    .map(([name, text]) => `<${name}>\n${text}\n</${name}>`)
    .join("\n\n");

const listed = (entries: ReadonlyArray<unknown>): string =>
  JSON.stringify(entries, null, 1);

/** What the judge reads of a turn-end answer: the conversation, the question the fork was
 *  asked, each item Leaf took, marked where a label expects it, and each change. */
export const judgeText = (
  turns: ReadonlyArray<Turn>,
  prompt: string,
  items: ReadonlyArray<Item>,
  { found }: Pick<Matched, "found">,
  changed: ReadonlyArray<unknown>,
): string => {
  if (items.length === 0 && changed.length === 0) return "No items and no changes.";
  const labelled = new Set(found.values());
  const marked = items.map((item) => ({ ...item, labelled: labelled.has(item) }));
  return tagged({
    conversation: conversationText(turns),
    question: prompt,
    items: marked.length > 0 ? listed(marked) : "none",
    changes: changed.length > 0 ? listed(changed) : "none",
  });
};

/** What a case's answer came to, kept in the sample's `metadata`. */
interface Score {
  readonly checks: Readonly<Record<string, boolean>>;
  readonly [field: string]: unknown;
}

/** Hand the answer to the arm's Leaf as the module does, with each completion it lists,
 *  and score what Leaf took against the case's labels. */
const scoreTurnEnd = Effect.fnUntraced(function* (
  leaf: Leaf,
  page: string,
  allPages: ReadonlyArray<string>,
  scenario: Scenario,
  asked: Instruction,
  run: ForkRun,
  turns: ReadonlyArray<Turn>,
) {
  let applied = yield* leaf.fork(answered(asked, run));
  if (applied.refused !== undefined) {
    const score: Score = { checks: { answered: false }, refused: applied.refused };
    return { score, cost: 0 };
  }
  const costs: Array<number | null> = [];
  const completionsCost = () =>
    costs.length === 0 ? 0 : roundedCost(observedSum(costs));
  // The writer of the asks' threads, whose report applies the answer. The repair fork a
  // stale passage starts needs the session to fork, which a replay has none of, so the
  // case scores what the check named.
  for (const step of (applied.do ?? []).filter((each) => each.do === "complete")) {
    const { report, failed, cost } = yield* complete(step, path.dirname(page));
    costs.push(cost);
    if (failed !== null) {
      const score: Score = { checks: {}, completions_cost: completionsCost() };
      return {
        score,
        cost: completionsCost(),
        error: `the writer gave no answer: ${failed}`,
      };
    }
    applied = yield* leaf.fork(report);
  }

  const notesByPage = new Map<string, Json | undefined>();
  const recordPage = new Map<string, string>();
  for (const pageDir of allPages) {
    const note = yield* leaf.note(pageDir, "turn_end_check");
    notesByPage.set(pageDir, note);
    for (const id of (note?.["wrote"] as ReadonlyArray<string> | undefined) ?? []) {
      recordPage.set(id, pageDir);
    }
  }

  const asks = yield* Effect.forEach(applied.wrote ?? [], (record) =>
    Effect.gen(function* () {
      const ownerPage = recordPage.get(String(record["id"] ?? "")) ?? page;
      const parent = record["parent"] as string | undefined;
      // The title the user reads over a follow-up is its thread's.
      const title =
        parent === undefined
          ? (record["title"] as string)
          : (
              JSON.parse(yield* leaf.run(["page", "state", ownerPage, parent])) as {
                readonly thread: { readonly title: string };
              }
            ).thread.title;
      return {
        kind: "question",
        page: ownerPage,
        title,
        text: (record["text"] as string | undefined) ?? "",
        passage: (record["anchor"] as { quote?: string } | undefined)?.quote ?? "",
        // An ask in a new thread has none.
        thread: parent ?? null,
        // Asked by a widget in its text, such as a choice, rather than in words, which
        // the message's `question` field declares.
        choice: !record["question"],
      } satisfies Item;
    }),
  );
  const findings = allPages.flatMap((pageDir) => {
    const note = notesByPage.get(pageDir);
    return ((note?.["findings"] as ReadonlyArray<Item> | undefined) ?? []).map(
      (item) => ({ page: pageDir, ...item }),
    );
  });
  const items = [...asks, ...findings];
  const matched = matchItems(items, scenario.labels ?? {});
  const { found, named } = matched;
  const changed = applied.changed ?? [];
  const repairs = (applied.do ?? []).filter((each) => each.do === "spawn-fork");
  const shownByPage = new Map<string, string>();
  if (changed.length > 0) {
    for (const pageDir of allPages) {
      shownByPage.set(pageDir, wordsOf(yield* leaf.pageText(pageDir)));
    }
  }
  const expect = scenario.labels?.expect ?? [];
  const maxRepairs = scenario.labels?.max_repairs;
  const everyFound = (
    field: "edit" | "choice",
    holds: (label: Label, item: Item) => boolean,
  ) =>
    expect.every((label, index) => {
      const item = found.get(index);
      return !(field in label) || (item !== undefined && holds(label, item));
    });
  const score: Score = {
    checks: {
      answered: true,
      "labels-found": found.size === expect.length,
      "edits-land": everyFound("edit", ({ edit }, item) => {
        if (edit == null) return item.edit == null;
        const shown = shownByPage.get(item.page ?? page) ?? "";
        return changed.length > 0 && !shown.includes(wordsOf(edit.words));
      }),
      "guardrails-held": named.length === 0,
      "choices-right": everyFound(
        "choice",
        ({ choice }, item) => item.choice === choice,
      ),
      ...(maxRepairs !== undefined
        ? { "no-spurious-repair": repairs.length <= maxRepairs }
        : {}),
    },
    items,
    found: Object.fromEntries(found),
    named,
    changed,
    repairs: repairs.length,
    told: applied.told ?? [],
    completions_cost: completionsCost(),
    texts: {
      judge: judgeText(turns, String(asked.request["prompt"]), items, matched, changed),
    },
  };
  return { score, cost: completionsCost() };
});

/** Score the summary the arm's Leaf wrote from a summary fork's answer, as its
 *  `summary_fork` note records it, against the conversation and the thread as the case's
 *  log holds it. */
const scoreSummary = Effect.fnUntraced(function* (
  leaf: Leaf,
  page: string,
  scenario: Scenario,
  { basis }: Instruction,
  turns: ReadonlyArray<Turn>,
) {
  const note = (yield* leaf.note(page, "summary_fork")) ?? {};
  const { outcome } = note;
  const written = (yield* leaf.events(page)).find(({ id }) => id === note["summary"]);
  // The range the summary folds, as the note records it: the fork's choice, or on a Leaf
  // whose fork folds the suggestion, the suggestion itself.
  const folded = "from" in note ? note : basis;
  const range = (of: Json) => `${String(of["from"])} through ${String(of["through"])}`;
  return {
    checks: {
      answered: outcome !== undefined && outcome !== "failed",
      summarized: outcome === "summarized",
      declined: outcome === "declined",
    },
    outcome,
    note,
    texts: {
      summary: tagged({
        conversation: conversationText(turns),
        thread: listed([...(scenario.log ?? []), ...(scenario.waiting ?? [])]),
        suggested: range(basis),
        range: range(folded),
        summary: String(written?.["text"] || "(no summary)"),
      }),
    },
  } satisfies Score;
});

/** Score the progress message the arm's Leaf posted from a line fork's answer, as its
 *  `fork_outcome` note records it. */
const scoreLine = Effect.fnUntraced(function* (
  leaf: Leaf,
  page: string,
  scenario: Scenario,
  turns: ReadonlyArray<Turn>,
): Effect.fn.Return<Score, CliError.UserError> {
  const note = yield* leaf.note(page, "fork_outcome");
  if (note === undefined || note["outcome"] === "refused") {
    return { checks: { answered: false }, refused: note?.["why"] };
  }
  const line = "line" in note ? note["text"] : undefined;
  return {
    checks: { answered: true, lined: line !== undefined },
    outcome: note["outcome"],
    note,
    texts: {
      line: tagged({
        conversation: conversationText(turns),
        running: listed(scenario.running ?? []),
        thread: listed(scenario.waiting ?? []),
        line: String(line || "(no line)"),
      }),
    },
  };
});

// ============================================================================
// A case
// ============================================================================

/** Build the case's page and session with the arm's Leaf, fork the conversation once, and
 *  score what the arm's Leaf took of the answer. */
export const executeScenario = Effect.fn("forkEval.executeScenario")(function* (
  caseName: string,
  payload: string,
  work: string,
  { harness = "claude-code", model = MODEL }: ExecutorOptions = {},
) {
  yield* checkFlag(
    harness === "claude-code",
    "Leaf's conversation forks run only in Claude Code",
  );
  const authored = yield* caseNamed(caseName);
  fs.mkdirSync(work, { recursive: true });
  // Resolved, as the session's claim names the page, which the check matches an answer's
  // findings against.
  const directory = fs.realpathSync(work);
  const session = SecureRandom.uuidV4Unsafe();
  const extraValues = Object.fromEntries(
    (authored.extra_pages ?? []).map(({ key }) => [
      `{page:${key}}`,
      path.join(directory, "extra", key),
    ]),
  );
  const values: Readonly<Record<string, string>> = {
    "{page}": path.join(directory, "page"),
    "{session}": session,
    ...extraValues,
  };
  const scenario = substitute(authored, values);
  const leaf = yield* openLeaf(payload, path.join(directory, "state"), session);
  const { page, allPages } = yield* buildPages(leaf, payload, directory, scenario);
  const turns = yield* conversation(scenario, leaf, values);

  const kind = scenario.fork;
  const [asked, run] = yield* Effect.scoped(
    Effect.gen(function* () {
      if (kind === "turn-end") {
        const ended = yield* leaf.fork({ turn_end: true });
        const check = yield* only(ended.do ?? [], "turn-end check");
        return [check, yield* fork(check, session, turns, directory, model)] as const;
      }
      yield* leaf.lane;
      const reports = yield* leaf.look(page, scenario.waiting ?? []);
      const round = yield* only(reports, "round awaiting a line");
      const reported = yield* leaf.fork({
        done: round.id,
        do: round.do,
        basis: round.basis,
        running: scenario.running ?? [],
      });
      // The line fork, or the summary fork Leaf asks for beside it, scored alone, each
      // known by its instruction's id (`fork:` or `summary:` and the round), which no
      // change to how Leaf routes its report moves.
      const wanted = yield* only(
        (reported.do ?? []).filter(
          ({ id }) => id.startsWith("summary:") === (kind === "summary"),
        ),
        `${kind} fork`,
      );
      const ran = yield* fork(wanted, session, turns, directory, model);
      if (ran.text !== null) yield* leaf.fork(answered(wanted, ran));
      return [wanted, ran] as const;
    }),
  );
  const promptText = String(asked.request["prompt"]);
  fs.writeFileSync(path.join(work, "prompt.txt"), promptText);

  let score: Score = { checks: {} };
  let { cost } = run;
  let error: string | undefined;
  if (run.text === null) {
    // A fork that called a tool answered wrongly; one that never ran is an error.
    if (run.tool_calls.length === 0) error = `the fork gave no answer: ${run.failed}`;
  } else if (kind === "line") {
    score = yield* scoreLine(leaf, page, scenario, turns);
  } else if (kind === "summary") {
    score = yield* scoreSummary(leaf, page, scenario, asked, turns);
  } else {
    const scored = yield* scoreTurnEnd(
      leaf,
      page,
      allPages,
      scenario,
      asked,
      run,
      turns,
    );
    ({ score, error } = scored);
    cost = observedSum([cost, scored.cost]);
  }
  const metadata: Score & Pick<ForkRun, "prefix"> & { readonly session: string } = {
    fork: kind,
    session,
    harness,
    usage: run.usage,
    cost: run.cost,
    wall_s: run.wall_s,
    prompt_chars: promptText.length,
    tool_calls: run.tool_calls,
    prefix: run.prefix,
    ...score,
    checks: Object.fromEntries(
      expectedChecks(caseName).map((name) => [name, score.checks[name] ?? false]),
    ),
  };
  return {
    output: run.text || `(no answer: ${run.failed})`,
    ...spent(cost, {}),
    ...(error === undefined ? {} : { error }),
    metadata,
  };
}, Effect.scoped);
