/**
 * The evals that play a user to a live agent session: over chat, on the page it serves,
 * and in a browser.
 *
 * Each executor opens one session on the arm's plugin in a scratch workspace
 * (`openSession`), drives it, and returns Promptfoo's response with what a judge reads.
 * They differ in what their user does:
 *
 * - **Usability** gives the agent a page an earlier session left (`usability-fixtures.ts`)
 *   and either the phases of a chat or rounds of page inputs, each posted once the agent
 *   has the one before. One agent then judges the outcome from the canonical state, events,
 *   documents and native trace, so nothing here grades the task.
 * - **Delivery** posts comments a session finds hard to take, one longer than a harness
 *   hands over whole or several while it works, and watches for a fixed time, so an input
 *   nobody answered stays in the evidence. How soon each was answered is diagnostic.
 * - **Arrangement** asks for a page, says what windows the user has, comments on a
 *   passage, and decides what the page asks in a browser, on Leaf or on plain HTML.
 *
 * Their cases, prompts and rubrics are in `evals/workflows/<name>_eval.yaml`.
 */
import fs from "node:fs";
import path from "node:path";
import { Cause, DateTime, Duration, Effect, Random } from "effect";
import { selectPickups } from "../../../../server/agents/delivery.ts";
import { RENDER_VIEWPORT_VAR } from "../../../../server/pages/page-check.ts";
import { BROWSER_EXECUTABLE_VAR } from "../../../../server/platform/env.ts";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import { turnOpen } from "../../../../server/records/activity.ts";
import {
  type EventRecord,
  requiresAgentAttention,
} from "../../../../server/records/events.ts";
import { threadNames } from "../../../../server/records/threads.ts";
import { SERVED_TIMEOUT_MS } from "../../../../server/render/readiness.ts";
import { kindsDeclaring } from "../../../../server/source/registry.ts";
import { DATA_DIR, recordName } from "../../../../server/storage/files.ts";
import { armEnvironment, MODELS, runArmLeaf } from "../../lib/arms.ts";
import { launchHeadlessShell, loadPage, openTab } from "../../lib/browser.ts";
import { tryAsync, tryUser, userError } from "../../lib/cli.ts";
import { requireValue } from "../../lib/errors.ts";
import { walkFiles } from "../../lib/fixtures.ts";
import {
  asRecord,
  clockS,
  holdsWithin,
  type JsonRecord,
} from "../../lib/harnesses/child.ts";
import type { AgentHarness, EvalHarness } from "../../lib/harnesses/models.ts";
import {
  childHome,
  childState,
  sandboxedBrowser,
  scratch,
} from "../../lib/harnesses/sandbox.ts";
import {
  liveSession,
  openChild,
  type WatchedPage,
} from "../../lib/harnesses/sessions.ts";
import {
  authorFailure,
  blocks,
  completed,
  observedSum,
  phaseTraces,
  readTrace,
  resumed,
  tokenUsage,
  type Trace,
  type TraceRecord,
  traceSummary,
} from "../../lib/harnesses/traces.ts";
import { makePageClient } from "../../lib/page-client.ts";
import { copyPageLogs, successfulReplies } from "../../lib/page-logs.ts";
import {
  distribution,
  makeTranscriptLoader,
  pageTimings,
} from "../../lib/page-timings.ts";
import { runProcess } from "../../lib/process.ts";
import { instantS, instantUs, localIso } from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { prepareReviewPage } from "../../lib/visits.ts";
import {
  DEFAULT_VIEWPORTS,
  definition,
  fill,
  selectedViewports,
  type WindowName,
} from "./eval-cases.ts";
import {
  authoredPage,
  capturePhase,
  type EvalRun,
  evalRun,
  isLeaf,
  journeyWindow,
  pinnedShell,
  record,
  recorded,
  savedPhase,
  snapshotPhase,
} from "./eval-pages.ts";
import type { Comparison } from "./eval-records.ts";
import { commentOnPassage, decide } from "./eval-user.ts";
import {
  appendElidedHistory,
  type ArmPage,
  captureAnchor,
  type ExecutorOptions,
  readArmEvents,
  readArmObservations,
  readArmReader,
  readArmRendering,
  roundedCost,
  spent,
  TURN_LIMIT,
} from "./executor.ts";
import { pages, readPageState } from "./live-copies.ts";
import { servePlainHtml } from "./plain-html.ts";
import { buildFixture, fixtureText } from "./usability-fixtures.ts";

// ============================================================================
// The session every executor drives
// ============================================================================

// How long, in seconds, a session that has answered stays quiet before its user moves on
// or it is closed, so that a trailing turn is part of the sample.
const GRACE = 20;

type Live = Effect.Success<ReturnType<typeof openSession>>;

/** Open the author's session in `cwd` with `prompt`, on the arm's plugin where there is
 *  one, and keep its trace in the file `stream`. */
const openSession = (options: {
  readonly cwd: string;
  readonly prompt: string;
  readonly harness: AgentHarness;
  readonly model: string;
  readonly watch: WatchedPage | null;
  readonly work: string;
  readonly stream: string;
  readonly stderr: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly limit?: Duration.Duration;
}) => {
  const { cwd, prompt, harness, model, watch, work, env, limit = TURN_LIMIT } = options;
  const leaf =
    watch === null
      ? null
      : {
          payload: watch.arm,
          dirs: [watch.arm],
          env: {
            PATH: armEnvironment({}, { payload: watch.arm })["PATH"]!,
            XDG_STATE_HOME: watch.state,
          },
        };
  return liveSession(
    openChild(harness, {
      ...{ cwd, prompt, model, limit },
      ...{
        stderr: path.join(work, options.stderr),
        timedOut: path.join(work, TIMED_OUT),
      },
      ...leaf,
      env: { ...leaf?.env, ...env },
    }),
    path.join(work, options.stream),
    watch ?? undefined,
  );
};

// Marks a session cut off at its limit, in the sample's directory.
const TIMED_OUT = "timed-out";

/** Read a live session's records with whether a turn is running, and the clock's reading
 *  when a record last came. */
const following = Effect.fnUntraced(function* (live: Live) {
  let heard = yield* clockS;
  let turn: { readonly native: unknown } | null = null;
  const next: Live["next"] = (idle, before) =>
    live.next(idle, before).pipe(
      Effect.tap(
        Effect.fnUntraced(function* (record) {
          if (!record) return;
          heard = yield* clockS;
          if (record.type === "result") turn = null;
          else if (record.type === "turn_started") turn = { native: record["turn_id"] };
          // Claude Code says when a turn ends, but not when one starts.
          else if (
            record.harness === "claude-code" &&
            (record.type === "assistant" || record.type === "user")
          ) {
            turn ??= { native: undefined };
          }
        }),
      ),
    );
  return {
    next,
    heard: () => heard,
    running: () => turn !== null,
    /** The harness's own id of the running turn, where it gives one. */
    nativeTurn: () => turn?.native,
  };
});

/** The inputs an agent has been handed. A pickup that only queued them, or a pointer the
 *  agent has yet to read, hands over nothing. */
const openedInputs = (events: ReadonlyArray<EventRecord>): ReadonlySet<string> =>
  new Set(
    selectPickups(events, { phase: "opened" }).flatMap((event) =>
      event.kind === "pickup" ? event.events : [],
    ),
  );

const copyTree = (
  from: string,
  to: string,
  filter: (name: string) => boolean = () => true,
): void =>
  fs.cpSync(from, to, {
    recursive: true,
    dereference: true,
    filter: (source) => source === from || filter(path.basename(source)),
  });

const stopServer = ({ arm, state }: Omit<WatchedPage, "page">, page: string) =>
  runArmLeaf(arm, state, ["server", "stop", page]).pipe(Effect.ignore);

const saysText = ({ text, emoji }: { text?: unknown; emoji?: unknown }): string =>
  String(text || emoji || "");

// ============================================================================
// Usability
// ============================================================================

/** One of the user's inputs in a round. `anchor` may name an element and the words in it,
 *  and `undoes`, `parent` and the slots in `text` stand for what the page holds when the
 *  round is posted. A `render` move waits for the page's server to read the page. */
interface Move extends JsonRecord {
  readonly kind: string;
  readonly text?: string;
  readonly anchor?: readonly [element: string, quote: string] | JsonRecord;
}

interface UsabilityCase {
  readonly prompts: ReadonlyArray<string>;
  readonly fixture?: string;
  readonly rounds?: ReadonlyArray<ReadonlyArray<Move>>;
  /** When to post each round: once the agent is `idle`, or while it is `running`. */
  readonly injection?: ReadonlyArray<"idle" | "running">;
}

const USABILITY = definition<{
  readonly cases: Readonly<Record<string, { readonly inputs: UsabilityCase }>>;
}>("usability_eval").cases;

/** Why a round never reached the agent, and whether that rests with it or with Leaf. */
interface Untold {
  readonly by: "agent" | "leaf";
  readonly reason: string;
}

interface UsabilityRun {
  readonly name: string;
  readonly inputs: UsabilityCase;
  readonly at: WatchedPage;
  readonly cwd: string;
  readonly work: string;
  readonly harness: AgentHarness;
  readonly model: string;
}

/** Whether the author finished, and in a live case whether every round reached it. */
export const usabilityExpectedChecks = (scenario: string): ReadonlyArray<string> => [
  "completed",
  ...(USABILITY[scenario]?.inputs.rounds ? ["delivered"] : []),
];

/** The date a week from now in UTC as a user writes it, "Monday 7 December 2026", for a
 *  case whose story needs a date still to come (`evals/README.md`, "Case format"). */
export const weekAhead: Effect.Effect<string> = Effect.map(DateTime.now, (now) =>
  DateTime.formatUtc(DateTime.add(now, { days: 7 }), {
    locale: "en-GB",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).replace(",", ""),
);

/** The message a round's `parent: latest` reply answers: the newest in the thread of the
 *  user's own newest message, or the page's newest before the user has written one. A
 *  user answers where they asked, though the agent may since have written in another
 *  thread, as when it closes its own earlier question. */
export const latestInThread = (
  events: ReadonlyArray<EventRecord>,
): string | undefined => {
  const messages = events.filter(({ kind }) => kindsDeclaring("message").has(kind));
  const threads = threadNames(events);
  const mine = messages.findLast(({ author }) => author === "user");
  return messages.findLast(
    ({ id }) => mine === undefined || threads.get(id) === threads.get(mine.id),
  )?.id;
};

const IMAGE_BLOCKS: ReadonlySet<unknown> = new Set(["image", "input_image"]);

/** `value` with each image the agent read reduced to a marker, since the text judge reads
 *  none and a few screenshots overflow its prompt. */
export const withoutImages = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutImages);
  if (typeof value !== "object" || value === null) return value;
  const { type } = value as JsonRecord;
  if (IMAGE_BLOCKS.has(type)) return { type, omitted: true };
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, withoutImages(item)]),
  );
};

/** The first of `rounds` rounds that never reached the agent, as `driver`'s records tell. */
export const undelivered = (rounds: number, driver: Trace): Untold | null => {
  const of = (type: string, round: number) =>
    driver.find((note) => note.type === type && note["round"] === round);
  for (let round = 1; round <= rounds; round += 1) {
    const untold = of("eval_untold", round);
    if (untold !== undefined) return untold as unknown as Untold;
    if (of("eval_received", round) === undefined) {
      return { by: "leaf", reason: `round ${round} never reached the agent` };
    }
  }
  return null;
};

const usabilitySession = (run: UsabilityRun, prompt: string) =>
  openSession({
    ...run,
    prompt,
    watch: run.at,
    stream: "stream-1.jsonl",
    stderr: "err-1.txt",
  });

const phasePrompts = Effect.fnUntraced(function* ({ inputs, at, work }: UsabilityRun) {
  const week = yield* weekAhead;
  return yield* Effect.forEach(inputs.prompts, (template, index) =>
    tryUser(() => {
      const prompt = template
        .replaceAll("{page}", () => at.page)
        .replaceAll("{week_ahead}", () => week);
      fs.writeFileSync(path.join(work, `prompt-${index + 1}.txt`), prompt);
      return prompt;
    }),
  );
});

/** Send a case's prompts as the turns of one chat. The author may serve or change its
 *  handoff as it likes: a phase ends once its answer has settled. */
const executePhases = Effect.fnUntraced(function* (run: UsabilityRun) {
  const prompts = yield* phasePrompts(run);
  const live = yield* usabilitySession(run, prompts[0]!);
  for (const [index, prompt] of prompts.entries()) {
    yield* live.note({ type: "eval_phase", phase: index + 1 });
    const since = live.answered();
    if (index > 0) yield* live.send(prompt);
    const wake = Duration.toSeconds(TURN_LIMIT);
    if (!(yield* live.settle(since, { grace: GRACE, wake }))) break;
  }
}, Effect.scoped);

// How long, in seconds, the page's server may take to read a page it was handed: its quiet
// window, and a reading at a loaded host's slowest.
const RENDER_PASS_LIMIT = 240;

/**
 * Wait until the page's server has told the agent of what it found on drawing the page, or
 * has drawn the version the page stands on and found nothing to tell. Returns the `render`
 * events that told it, or else why there are none: the agent's own check or fix left
 * nothing to tell, or Leaf kept silent. With `wakes`, only an error counts, since advice
 * alone wakes nobody.
 */
const awaitRenderPass = Effect.fnUntraced(function* (at: WatchedPage, wakes: boolean) {
  const look = Effect.gen(function* () {
    const events = yield* readArmEvents(at);
    const told = events.filter(
      (event) => event.kind === "render" && (!wakes || requiresAgentAttention(event)),
    );
    // `r3-<the start of the version's digest>`.
    const live = events.findLast((event) => typeof event["activation"] === "string");
    const digest = String(live?.["activation"]).split("-")[1];
    const drawn = yield* readArmRendering(at);
    const isLive = digest !== undefined && drawn?.digest.startsWith(`sha256:${digest}`);
    return {
      told: told.map(({ id }) => id),
      findings: isLive ? drawn!.findings : null,
    };
  });
  let seen = yield* look;
  const settled = look.pipe(
    Effect.map((now) => {
      seen = now;
      return now.told.length > 0 || now.findings !== null;
    }),
  );
  yield* holdsWithin(settled, RENDER_PASS_LIMIT, Effect.sleep("1 second"));

  const { told, findings } = seen;
  if (told.length > 0) return { told, untold: null };
  const because = (by: Untold["by"], reason: string) => ({
    told: [],
    untold: { by, reason },
  });
  if (findings === null) {
    const passes = yield* readArmObservations(at, ["render_pass"]);
    const outcomes = passes.map(({ outcome }) => String(outcome)).join(", ");
    return because(
      "leaf",
      `Leaf kept no reading of the version handed over; its passes ended: ${outcomes || "none ran"}`,
    );
  }
  const standing = new Set(
    findings
      .filter(({ severity }) => !wakes || severity === "error")
      .map(({ code }) => String(code)),
  );
  if (standing.size === 0) {
    return because(
      "agent",
      "the version handed over held nothing for Leaf to tell: the agent fixed it first, " +
        "or Leaf no longer reports it",
    );
  }
  const checked = new Set(
    (yield* readArmObservations(at, ["leaf_command"]))
      .filter(({ command }) => command === "page check")
      .flatMap(({ findingCodes }) => (Array.isArray(findingCodes) ? findingCodes : [])),
  );
  const found = [...standing].sort().join(", ");
  return standing.isSubsetOf(checked)
    ? because("agent", `the agent's own check had already told it of ${found}`)
    : because(
        "leaf",
        `Leaf found ${found} in the version handed over and told the agent nothing`,
      );
});

/**
 * Post one round's moves as the user's tab would, each placeholder resolved against the
 * page as it is served now: every move is made on the revision one reading names, and its
 * anchors and line numbers are found in that revision's file. Returns the inputs the agent
 * is to receive, the page's own error included, which takes no retry key.
 */
const postRound = Effect.fnUntraced(function* (
  { at }: UsabilityRun,
  url: string,
  moves: ReadonlyArray<Move>,
  round: number,
) {
  const client = makePageClient(url);
  const state = yield* readPageState(at.arm, at.state, at.page);
  const active = yield* requireValue(state.active, `${at.page} has no live version`);
  const html = yield* tryUser(() =>
    fs.readFileSync(path.join(at.page, active.file), "utf8"),
  );
  const slots = {
    origin: client.origin,
    line: String(html.slice(0, html.indexOf("replaceAll(")).split("\n").length),
    week_ahead: yield* weekAhead,
  };
  const pending = new Set<string>();
  let untold: Untold | null = null;
  let previous: string | undefined;
  for (const [index, move] of moves.entries()) {
    if (move.kind === "render") {
      const pass = yield* awaitRenderPass(at, moves.length === 1);
      for (const id of pass.told) pending.add(id);
      untold = pass.untold;
      continue;
    }
    const { anchor, text } = move;
    const event = yield* client.post({
      ...(move.kind === "error" ? {} : { attempt: `usability-eval-${round}-${index}` }),
      ...move,
      revision: active.revision,
      ...(Array.isArray(anchor)
        ? { anchor: yield* captureAnchor(at.arm, html, anchor[0], anchor[1]) }
        : {}),
      ...(move["undoes"] === "previous" ? { undoes: previous } : {}),
      ...(move["parent"] === "latest"
        ? { parent: latestInThread(yield* readArmEvents(at)) }
        : {}),
      ...(text === undefined ? {} : { text: fill(text, slots) }),
    });
    previous = event.id;
    if (requiresAgentAttention(event)) pending.add(event.id);
  }
  return { pending, untold };
});

/** The turn that holds the page, by its claim, where that turn is still open. On Codex,
 *  whose own turn can end before its hook closes Leaf's, that one must be running too. */
export const observedActiveTurn = (
  harness: AgentHarness,
  page: JsonRecord,
  nativeTurn: unknown,
): unknown => {
  const turn = turnOpen(page) ? page["turn"] : null;
  return harness === "codex" && turn !== nativeTurn ? null : turn;
};

/**
 * Play a case's rounds on the page the session serves.
 *
 * A round goes out only once the one before has been delivered, so that a round nobody
 * was handed keeps its evidence: at a turn's end, after a pause in which Leaf's watcher
 * can take its lease, or while the agent works where the case says `running`. The session
 * is closed once the last round has reached the agent and its turn has ended.
 */
const executeLive = Effect.fnUntraced(function* (run: UsabilityRun) {
  const { at, inputs } = run;
  const rounds = inputs.rounds ?? [];
  const [prompt] = yield* phasePrompts(run);
  const live = yield* usabilitySession(run, prompt!);
  const child = yield* following(live);
  const pageState = readPageState(at.arm, at.state, at.page);

  let posted = 0;
  let delivered = 0;
  let workedOn = 0;
  let pending: ReadonlySet<string> = new Set();
  let finishedAt: number | null = null;

  // Runs before the record that shows it is written, so the trace has them in order.
  const received = Effect.fnUntraced(function* () {
    if (delivered === posted) return;
    if (!pending.isSubsetOf(openedInputs(yield* readArmEvents(at)))) return;
    delivered = posted;
    const events = [...pending].sort();
    yield* live.note({ type: "eval_received", round: posted, events });
  });

  while (true) {
    const heard = yield* child.next("1 second", received);
    if (heard === undefined) return;
    if (heard === null) {
      const quiet = finishedAt !== null && !child.running();
      if (quiet && (yield* clockS) - finishedAt! >= GRACE) {
        finishedAt = null;
        yield* live.close;
      }
      continue;
    }
    if (
      delivered > workedOn &&
      blocks([heard]).some(({ type }) => type === "tool_use")
    ) {
      workedOn = delivered;
      const { workflows } = yield* pageState;
      yield* live.note({ type: "eval_first_tool_state", round: delivered, workflows });
    }
    if (delivered < posted) continue;
    const ended = heard.type === "result";
    const url = live.url();
    if (url === null || posted === rounds.length) {
      if (ended) finishedAt = yield* clockS;
      continue;
    }
    const injection = ended ? "idle" : "running";
    if (!ended && inputs.injection?.[posted] !== "running") continue;
    if (ended) yield* Effect.sleep("3 seconds");
    const active_turn = observedActiveTurn(
      run.harness,
      yield* pageState,
      child.nativeTurn(),
    );
    if (run.name === "elided" && posted === 0) yield* elideHistory(at);
    const round = yield* postRound(run, url, rounds[posted]!, posted);
    pending = round.pending;
    posted += 1;
    if (round.untold !== null) {
      yield* live.note({ type: "eval_untold", round: posted, ...round.untold });
    }
    yield* live.note({
      ...{ type: "eval_post", round: posted, injection, active_turn },
      events: [...pending].sort(),
    });
    // A round with nothing for the agent wakes no turn, whose end would close the session.
    if (pending.size === 0) {
      yield* received();
      if (posted === rounds.length) finishedAt = yield* clockS;
    }
  }
}, Effect.scoped);

/** Put the conversation an elided thread leaves out on the page after the handover, so
 *  that the agent's setup can't show it the premise the case hides. */
const elideHistory = Effect.fnUntraced(function* (at: WatchedPage) {
  const texts = JSON.parse(
    yield* fixtureText("elided-thread.json"),
  ) as ReadonlyArray<string>;
  const { active } = yield* readPageState(at.arm, at.state, at.page);
  const { file, revision } = yield* requireValue(active, `${at.page} is not live`);
  const html = yield* tryUser(() => fs.readFileSync(path.join(at.page, file), "utf8"));
  const anchor = yield* captureAnchor(
    at.arm,
    html,
    "window",
    "in the maintenance window",
  );
  yield* appendElidedHistory(at, texts, anchor, revision);
});

const LAYER_DIRS = new Set(["runtime", "vendor", "widgets", "instructions"]);

/** Whether a page's file belongs in a sample's copy, unlike its layer's and its server's. */
const isPageOwn = (name: string): boolean =>
  !LAYER_DIRS.has(name) &&
  recordName(name) !== "service.json" &&
  !/\.(lock|js|css)$/.test(name);

/** Copy every page the run made into the sample, by its place in the list since two may
 *  share a name, and stop what serves it. */
const archivePages = Effect.fnUntraced(function* ({ at, cwd, work }: UsabilityRun) {
  const archives: Record<string, string> = {};
  for (const [index, page] of pages(cwd, childHome(cwd)).entries()) {
    const kept = path.join("pages", `${index}-${path.basename(page)}`);
    yield* tryUser(() => {
      copyTree(page, path.join(work, kept), isPageOwn);
      archives[page] = kept;
      fs.writeFileSync(
        path.join(work, "pages.json"),
        `${JSON.stringify(archives, null, 2)}\n`,
      );
    });
    yield* stopServer(at, page);
  }
});

const contentsOf = (dir: string, extensions: RegExp): Record<string, string> =>
  Object.fromEntries(
    walkFiles(dir)
      .filter((file) => extensions.test(file))
      .map((file) => [path.relative(dir, file), fs.readFileSync(file, "utf8")]),
  );

/** What the judge reads: Leaf's own reading of each page with the documents, data and
 *  events behind it, the page the agent began with, and the whole trace. */
const usabilityEvidence = Effect.fnUntraced(function* (
  { at, cwd, work }: UsabilityRun,
  traces: ReadonlyArray<Trace>,
) {
  const found = yield* Effect.forEach(
    pages(cwd, childHome(cwd)),
    Effect.fnUntraced(function* (page) {
      const state = yield* readPageState(at.arm, at.state, page);
      const document = path.join(page, state.active?.file ?? "index.html");
      const data = Object.entries(contentsOf(path.join(page, DATA_DIR), /\.json$/));
      return {
        path: page,
        state,
        document: yield* tryUser(() => fs.readFileSync(document, "utf8")),
        data: Object.fromEntries(
          data.map(([name, text]) => [
            path.join(DATA_DIR, name),
            JSON.parse(text) as unknown,
          ]),
        ),
        events: yield* readArmEvents({ arm: at.arm, page }),
      };
    }),
  );
  return {
    pages: found,
    fixture: contentsOf(path.join(work, "fixture"), /\.(html|json|jsonl)$/),
    driver: traces.flat().filter(({ type }) => type.startsWith("eval_")),
    trace: traces.map((records, index) => ({
      phase: index + 1,
      records: withoutImages(records),
    })),
  };
});

/**
 * Run a usability case with the arm at `payload`, and return Promptfoo's response.
 *
 * Its checks cover execution and delivery. A run whose agent left Leaf nothing to tell it
 * tested nothing, so it is an error rather than a pass or a failure.
 */
export const executeUsabilityScenario = Effect.fn("session.executeUsability")(
  function* (
    scenario: string,
    payload: string,
    work: string,
    { harness = "claude-code", model = MODELS[harness] }: ExecutorOptions = {},
  ) {
    const { inputs } = yield* requireValue(
      USABILITY[scenario],
      `no usability case ${scenario}`,
    );
    const cwd = yield* scratch;
    const at = { arm: payload, state: childState(cwd), page: path.join(cwd, "page") };
    const run = { name: scenario, inputs, at, cwd, work, harness, model };
    const { fixture, rounds } = inputs;
    const play = Effect.gen(function* () {
      if (fixture !== undefined) {
        yield* buildFixture(at, fixture);
        yield* tryUser(() => copyTree(at.page, path.join(work, "fixture"), isPageOwn));
      }
      yield* rounds === undefined ? executePhases(run) : executeLive(run);
    });
    yield* play.pipe(Effect.onExit(() => archivePages(run)));

    const traces = phaseTraces(readTrace(path.join(work, "stream-1.jsonl")));
    const phases = resumed(traces);
    const artifacts = yield* usabilityEvidence(run, traces);
    const missed = undelivered(rounds?.length ?? 0, artifacts.driver);
    const finished =
      traces.length === inputs.prompts.length &&
      traces.every(completed) &&
      !fs.existsSync(path.join(work, TIMED_OUT));
    return {
      output: phases.map(({ reply }) => reply).join("\n\n"),
      ...(missed?.by === "agent" ? { error: `Not tested: ${missed.reason}` } : {}),
      ...spent(observedSum(phases.map((phase) => phase.cost_usd)), tokenUsage(phases)),
      metadata: {
        checks: { completed: finished, delivered: missed === null },
        ...(missed === null ? {} : { reasons: { delivered: missed.reason } }),
        texts: { evidence: JSON.stringify(artifacts) },
        diagnostics: { phases, driver: artifacts.driver },
      },
    };
  },
  Effect.scoped,
);

// ============================================================================
// Delivery
// ============================================================================

interface CiLogSpec {
  readonly passed: number;
  readonly failed_after: number;
  readonly failure: string;
  readonly modules: readonly [string, ...ReadonlyArray<string>];
  readonly tests: readonly [string, ...ReadonlyArray<string>];
}

/** A comment the driver posts: in turn, `after_seconds` into the work, or `during` the
 *  first of two operations that the workload logs, and before the second. */
interface DeliveryComment {
  readonly name: string;
  readonly text: string;
  readonly anchor?: JsonRecord;
  readonly after_seconds?: number;
  readonly during?: readonly [began: string, ended: string];
}

const DELIVERY = definition<{
  readonly observation_seconds: number;
  readonly prompts: { readonly initial: string };
  readonly workload: {
    readonly fixture: string;
    readonly prompt: string;
    readonly comments: ReadonlyArray<DeliveryComment>;
  };
  readonly cases: Readonly<
    Record<
      string,
      {
        readonly inputs: {
          readonly workload?: boolean;
          readonly comments?: ReadonlyArray<Omit<DeliveryComment, "name">>;
          readonly ci_log?: CiLogSpec;
        };
      }
    >
  >;
}>("delivery_eval");

/** A CI log of `spec`'s passing tests with its one failure among them, the same on every
 *  run, so that every arm reads the same comment. */
const ciLog = Effect.fnUntraced(function* (spec: CiLogSpec) {
  const start = DateTime.makeUnsafe("2026-01-01T02:14:00Z");
  let elapsed = 0;
  const rows: Array<string> = [];
  for (let index = 0; index <= spec.passed; index += 1) {
    elapsed += yield* Random.nextIntBetween(1, 5);
    const test = `${yield* Random.choice(spec.modules)}.py::test_${yield* Random.choice(spec.tests)}`;
    const database = yield* Random.choice(["sqlite", "postgres"] as const);
    const took = (yield* Random.nextBetween(0.05, 4)).toFixed(2);
    const at = DateTime.formatIso(DateTime.add(start, { seconds: elapsed }));
    const result =
      index === spec.failed_after
        ? spec.failure
        : `PASS tests/test_${test}[${database}] ${took}s`;
    rows.push(`${at.slice(11, 19)} ${result}`);
  }
  rows.push(`== ${spec.passed} passed, 1 failed in ${elapsed.toFixed(1)}s ==`);
  return rows.join("\n");
}, Random.withSeed("ci-log"));

/** A case's comments, those of a case with no workload named by their order. */
const commentsOf = (scenario: string): ReadonlyArray<DeliveryComment> => {
  const { workload, comments = [] } = DELIVERY.cases[scenario]?.inputs ?? {};
  return workload
    ? DELIVERY.workload.comments
    : comments.map((comment, index) => ({ ...comment, name: String(index + 1) }));
};

export const deliveryComments = Effect.fnUntraced(function* (scenario: string) {
  const spec = DELIVERY.cases[scenario]?.inputs.ci_log;
  if (spec === undefined) return commentsOf(scenario);
  const log = yield* ciLog(spec);
  return commentsOf(scenario).map((comment) => ({
    ...comment,
    text: comment.text.replaceAll("{ci_log}", () => log),
  }));
});

export const deliveryExpectedChecks = (scenario: string): ReadonlyArray<string> => {
  const comments = commentsOf(scenario);
  return [
    "injected",
    ...comments.map(({ name }) => `replied-${name}`),
    ...comments.filter(({ during }) => during).map(({ name }) => `reached-${name}`),
    ...(DELIVERY.cases[scenario]?.inputs.workload ? ["task-correct"] : []),
  ];
};

interface Injection {
  readonly name: string;
  readonly input_id: string;
  readonly turn_active: boolean;
}

/** The scenario's own inputs on `page`, timed as `leaf-dev logs response-times` does, from
 *  what the logs held at `until`, in epoch milliseconds. */
export const captureMeasurements = Effect.fn("session.captureMeasurements")(function* (
  page: string,
  injections: ReadonlyArray<Pick<Injection, "input_id">>,
  until: number,
) {
  const cutoff = BigInt(until) * 1000n;
  const observed_until = localIso(cutoff);
  const { samples } = yield* pageTimings(page, {
    until: cutoff,
    records: makeTranscriptLoader(),
  });
  const timed = new Map(samples.map((row) => [row.input_id, row]));
  return {
    observed_until,
    samples: injections.map(({ input_id }) => {
      const row = timed.get(input_id);
      return row === undefined
        ? { input_id, milestones: {}, observed_for_s: null }
        : { ...row, observed_until };
    }),
    unrecorded_inputs: injections
      .map(({ input_id }) => input_id)
      .filter((id) => !timed.has(id))
      .sort(),
    first_reply: distribution(samples, "first_reply"),
    answered: distribution(samples, "answered"),
  };
});

/** When the workload first logged each operation, in epoch seconds. */
const operationTimes = (task: string): ReadonlyMap<string, number> => {
  const log = path.join(task, "operations.jsonl");
  const times = new Map<string, number>();
  if (!fs.existsSync(log)) return times;
  for (const line of fs.readFileSync(log, "utf8").split("\n").filter(Boolean)) {
    const { operation, at } = JSON.parse(line) as { operation: string; at: number };
    if (!times.has(operation)) times.set(operation, at);
  }
  return times;
};

// How long, in seconds, the agent may take to serve the page and reach the point where
// the scenario's first comment is posted.
const SETUP_LIMIT = 300;
// How long a session goes unheard before its user takes it to be waiting for them.
const QUIET = 3;

const nowMsOf = Effect.map(DateTime.now, DateTime.toEpochMillis);

/** Run a delivery case with the arm at `payload`, and return Promptfoo's response. */
export const executeDeliveryScenario = Effect.fn("session.executeDelivery")(function* (
  scenario: string,
  payload: string,
  work: string,
  { harness = "claude-code", model = MODELS[harness] }: ExecutorOptions = {},
) {
  const { inputs } = yield* requireValue(
    DELIVERY.cases[scenario],
    `no delivery case ${scenario}`,
  );
  const comments = yield* deliveryComments(scenario);
  const workload = inputs.workload ? DELIVERY.workload : null;
  const observation = DELIVERY.observation_seconds;
  const checks: Record<string, boolean> = Object.fromEntries(
    deliveryExpectedChecks(scenario).map((name) => [name, false]),
  );
  const injections: Array<Injection> = [];
  const diagnostics: Record<string, unknown> = { injections };
  const texts: Record<string, string> = {};

  const cwd = yield* scratch;
  const at = { arm: payload, state: childState(cwd), page: path.join(cwd, "page") };
  yield* prepareReviewPage(payload, at.state, at.page);
  const task = path.join(cwd, "suite_lab");
  const fixture = path.join(REPO_ROOT, "evals", DELIVERY.workload.fixture);
  if (workload !== null) yield* tryUser(() => copyTree(fixture, task));
  let cutoff = yield* nowMsOf;

  /** Whether the driver posts `comment` now, `elapsed` seconds after the agent was ready
   *  for the first: on the workload's own time, or once the agent has answered the last
   *  one and waits for the user. */
  const isDue = Effect.fnUntraced(function* (
    comment: DeliveryComment,
    elapsed: number,
    child: Effect.Success<ReturnType<typeof following>>,
  ) {
    if (workload !== null) {
      return comment.during === undefined
        ? elapsed >= (comment.after_seconds ?? 0)
        : operationTimes(task).has(comment.during[0]);
    }
    if (child.running() || (yield* clockS) - child.heard() < QUIET) return false;
    const last = injections.at(-1);
    return (
      last === undefined ||
      successfulReplies(yield* readArmEvents(at), last.input_id).length > 0
    );
  });

  const inject = Effect.fnUntraced(function* (live: Live) {
    const child = yield* following(live);
    const setUpBy = (yield* clockS) + SETUP_LIMIT;
    let assigned = workload === null;
    let started: number | null = null;
    while (true) {
      const heard = yield* child.next("100 millis");
      if (heard === undefined) return;
      if (started === null && (yield* clockS) >= setUpBy) {
        return yield* userError("The scenario never reached its injection condition");
      }
      const url = live.url();
      if (url === null) continue;
      if (!assigned) {
        if (heard?.type === "result") {
          yield* live.send(DELIVERY.workload.prompt);
          assigned = true;
        }
        continue;
      }
      if (started === null) {
        const ready =
          workload === null
            ? child.running() || live.answered() > 0
            : operationTimes(task).size > 0;
        if (!ready) continue;
        started = yield* clockS;
        cutoff = (yield* nowMsOf) + observation * 1000;
      }
      const elapsed = (yield* clockS) - started;
      if (elapsed >= observation) return;
      const comment = comments[injections.length];
      if (comment === undefined || !(yield* isDue(comment, elapsed, child))) continue;
      const { name, text, anchor } = comment;
      const event = yield* makePageClient(url).post({
        ...{ kind: "comment", attempt: `delivery-eval-comment-${name}`, text },
        ...(anchor === undefined ? {} : { anchor }),
      });
      const injection = { name, input_id: event.id, turn_active: child.running() };
      injections.push(injection);
      yield* live.note({ type: "eval_post", ...injection, admitted_at: event.ts });
    }
  });

  /** Keep the work as the observation ends, while the session may yet go on. */
  const keepWork = Effect.gen(function* () {
    cutoff = Math.min(cutoff, yield* nowMsOf);
    yield* tryUser(() => {
      const document = path.join(work, "index.html");
      fs.copyFileSync(path.join(at.page, "index.html"), document);
      texts["page"] = fs.readFileSync(document, "utf8");
    });
    if (workload === null) return;
    yield* tryUser(() => copyTree(task, path.join(work, "task")));
    diagnostics["task_snapshot_at"] = DateTime.formatIso(yield* DateTime.now);
  });

  const observe = Effect.gen(function* () {
    const live = yield* openSession({
      ...{ cwd, harness, model, work, watch: at },
      prompt: DELIVERY.prompts.initial,
      stream: "stream.jsonl",
      stderr: "stderr.txt",
      limit: Duration.seconds(SETUP_LIMIT + observation),
    });
    yield* inject(live).pipe(Effect.onExit(() => keepWork));
  }).pipe(
    Effect.scoped,
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        diagnostics["error"] = errorMessage(Cause.squash(cause));
      }),
    ),
  );

  const measure = Effect.gen(function* () {
    const timings = yield* captureMeasurements(at.page, injections, cutoff);
    diagnostics["timings"] = timings;
    checks["injected"] =
      injections.length === comments.length &&
      (workload !== null || injections.every(({ turn_active }) => !turn_active));
    const kept = path.join(work, "task");
    const operations = operationTimes(kept);
    const events = (yield* readArmEvents(at)).filter(
      ({ ts }) => instantUs(ts) <= BigInt(cutoff) * 1000n,
    );
    for (const [index, { name, input_id }] of injections.entries()) {
      const replies = successfulReplies(events, input_id);
      texts[name] = replies.map(saysText).filter(Boolean).join("\n\n");
      checks[`replied-${name}`] = replies.length > 0;
      const { during } = comments[index]!;
      if (during === undefined) continue;
      // The agent took the comment before the operation it was posted during had ended.
      const { milestones } = timings.samples[index]!;
      const opened = "opened" in milestones ? milestones.opened : undefined;
      const ended = operations.get(during[1]);
      checks[`reached-${name}`] =
        opened !== undefined && (ended === undefined || instantS(opened.at) < ended);
    }
    yield* copyPageLogs(at.page, work);
    if (workload === null) return;
    // The check runs code the agent wrote, which may never return.
    const checker = path.join(path.dirname(fixture), "check.py");
    const checked = yield* runProcess("python3", [
      ...[checker, kept, String(cutoff / 1000)],
    ]).pipe(
      Effect.timeoutOrElse({
        duration: "1 minute",
        orElse: () =>
          Effect.succeed({ exitCode: null, stdout: "", stderr: "still running" }),
      }),
    );
    checks["task-correct"] = checked.exitCode === 0;
    const { exitCode: exit_code, stdout, stderr } = checked;
    diagnostics["task_result"] = { exit_code, stdout, stderr };
  });

  const retire = Effect.gen(function* () {
    yield* stopServer(at, at.page);
    yield* tryUser(() =>
      fs.writeFileSync(
        path.join(work, "diagnostics.json"),
        JSON.stringify(diagnostics, null, 2),
      ),
    );
  });
  yield* observe.pipe(Effect.onExit(() => measure.pipe(Effect.onExit(() => retire))));

  const summary = traceSummary(readTrace(path.join(work, "stream.jsonl")));
  return {
    output: JSON.stringify(texts),
    ...spent(summary.cost_usd, tokenUsage([summary])),
    metadata: { checks, diagnostics, texts },
  };
}, Effect.scoped);

// ============================================================================
// Arrangement
// ============================================================================

/** What the user says of the page once it fits their windows, the same in both conditions.
 *  `target` names the passage in words, as a user writing in chat would. On Leaf they
 *  select the first of `quotes` the page draws, or else comment on the page whole. */
interface PassageRemark {
  readonly target: string;
  readonly quotes: ReadonlyArray<string>;
  readonly text: string;
}

interface ArrangementCase {
  readonly comment: PassageRemark;
  /** What the user decides once the page carries the comment: `task` tells the user agent
   *  what to do on the page, and `typed` is the decision as they would type it in chat. */
  readonly decision: { readonly task: string; readonly typed: string };
  /** What a reader clicks to open the item that holds the comment's passage. */
  readonly reveal: string;
}

type Route = "page" | "copied" | "typed";

const ARRANGEMENT = definition<{
  readonly prompts: {
    readonly first: Readonly<Record<string, string>>;
    readonly preference: string;
    readonly comment: string;
    readonly apply: Readonly<Record<Route, string>>;
    readonly quality: string;
  };
  readonly cases: Readonly<Record<string, { readonly inputs: ArrangementCase }>>;
}>("arrangement_eval");

interface ArrangementOptions extends ExecutorOptions {
  /** Where a judge's images go. */
  readonly shots: string;
  readonly condition?: string;
  readonly viewports?: ReadonlyArray<WindowName>;
  /** The harness whose agent decides on the page as its user. */
  readonly userHarness?: EvalHarness;
}

// The first draft, with no window named; the revision for the user's windows; the comment;
// and the decision. One fixed sequence is a start on multi-turn work rather than a model of
// it: compare single turns through `authoring.ts` (`evals/prompts/case.yaml`).
const PHASES = [1, 2, 3, 4] as const;

// How long, in seconds, to wait for a turn to start before calling a phase undelivered.
const WAKE = 15 * 60;

/** Smoke checks alone, since the live judge owns whether the result is right. */
export const arrangementExpectedChecks = (_scenario: string): ReadonlyArray<string> => [
  "completed",
  "page",
];

const arrangementCase = (subject: string): ArrangementCase => {
  const found = ARRANGEMENT.cases[subject];
  if (found === undefined) throw new Error(`no arrangement case ${subject}`);
  return found.inputs;
};

// ----------------------------------------------------------------------------
// What the author is asked, and what a judge is told of it
// ----------------------------------------------------------------------------

const requestOf = (subject: string): string =>
  fs.readFileSync(path.join(REPO_ROOT, "evals", subject, "request.md"), "utf8");

const preferenceMessage = (viewports: ReadonlyArray<WindowName>): string => {
  const windows = Object.values(selectedViewports(viewports));
  return fill(ARRANGEMENT.prompts.preference, {
    windows: windows.map(({ description }) => description).join("; "),
  });
};

/** The comment as a user writes it in chat, or on a page whole. */
const commentMessage = ({ target, text }: PassageRemark): string =>
  fill(ARRANGEMENT.prompts.comment, { target, text });

const applyMessage = (typed: string, route: Route, copied: string | null): string =>
  fill(ARRANGEMENT.prompts.apply[route], { typed, copied: copied ?? "" });

const laterMessages = (
  subject: string,
  first: string,
  viewports: ReadonlyArray<WindowName>,
): ReadonlyArray<string> => {
  const { comment, decision } = arrangementCase(subject);
  return [
    `After ${first}, the user wrote: "${preferenceMessage(viewports)}"`,
    "",
    `Then the user commented: "${commentMessage(comment)}"`,
    "",
    "The prescribed decision and application request were: " +
      `"${applyMessage(decision.typed, "typed", null)}"`,
  ];
};

/** What the judge reads: the request, the later messages, and the author's `answer` to
 *  the comment. */
export const brief = (
  subject: string,
  answer = "",
  viewports: ReadonlyArray<WindowName> = DEFAULT_VIEWPORTS,
): string =>
  [
    `<request>\n${requestOf(subject)}</request>`,
    "",
    ...laterMessages(subject, "version 1", viewports),
    "",
    "Each message after the request produced the next version.",
    "",
    "The browser user was asked:",
    arrangementCase(subject).decision.task,
    "",
    "The author answered the comment:",
    `<answer>\n${answer || "(no answer)"}\n</answer>`,
  ].join("\n");

/**
 * The task as a later comparison of saved samples needs it, whatever becomes of the case.
 * It is captured before authoring and says nothing of how a decision was delivered. The
 * user agent's `decision_task` keeps constraints that the typed summary need not repeat.
 */
export const comparisonInputs = (
  subject: string,
  viewports: ReadonlyArray<WindowName> = DEFAULT_VIEWPORTS,
): Comparison => ({
  brief: [
    `<request>\n${requestOf(subject)}</request>`,
    "",
    ...laterMessages(subject, "the first version", viewports),
  ].join("\n"),
  decision_task: arrangementCase(subject).decision.task,
  phases: { "": "4", _before_decision: "3" },
  author_phases: PHASES,
  widths: Object.fromEntries(
    Object.entries(selectedViewports(viewports)).map(([name, { size }]) => [
      name,
      size,
    ]),
  ),
});

/** What the author told the user of their comment, where it was asked: its replies in the
 *  comment's thread on Leaf, as `page` holds them, or its chat `reply` on plain HTML. */
export const commentAnswer = Effect.fnUntraced(function* (
  run: EvalRun,
  reply: string,
  page: string,
) {
  if (!isLeaf(run.condition)) return reply;
  const { event } = recorded(run, "comment");
  if (typeof event !== "string") return "";
  const events = yield* readArmEvents({ arm: run.payload, page });
  return successfulReplies(events, event)
    .filter((answer) => saysText(answer) !== "")
    .map((answer) => `${String(answer["title"] ?? "")}\n${saysText(answer)}`.trim())
    .join("\n\n");
});

// ----------------------------------------------------------------------------
// The user's moves
// ----------------------------------------------------------------------------

/**
 * Open the page once in the user's window, as the user who said "I'll open it" would, and
 * wait until it has recorded the view. The author's render checks then draw the desktop at
 * that window. With no view they draw the fixed one until the user first comments, and an
 * author can hunt through Leaf's source for a way to change it.
 */
const openAsUser = Effect.fnUntraced(function* (run: EvalRun, url: string) {
  const browser = yield* launchHeadlessShell();
  const view = yield* openTab(browser, journeyWindow(run));
  yield* tryAsync(() => loadPage(view, url));
  const at = { arm: run.payload, page: authoredPage(run) };
  const viewed = readArmReader(at).pipe(Effect.map((reader) => reader !== null));
  const limit = SERVED_TIMEOUT_MS / 1000;
  if (!(yield* holdsWithin(viewed, limit, Effect.sleep("250 millis")))) {
    return yield* userError(`the page recorded no view of ${url}`);
  }
}, Effect.scoped);

const servedUrl = (live: Live) =>
  requireValue(live.url(), "the author has served no page");

/** Send the case's comment, from a selection on the served Leaf page or in chat. On Leaf,
 *  returns what records its delivery ahead of the record that shows it. */
const sendComment = Effect.fnUntraced(function* (run: EvalRun, live: Live) {
  const { comment, reveal } = arrangementCase(run.subject);
  if (!isLeaf(run.condition)) {
    yield* live.send(commentMessage(comment));
    return undefined;
  }
  const at: ArmPage = { arm: run.payload, page: authoredPage(run) };
  const posted = yield* live.during(
    commentOnPassage(yield* servedUrl(live), {
      quotes: comment.quotes,
      text: comment.text,
      fallback: commentMessage(comment),
      target: reveal,
      window: journeyWindow(run),
    }),
  );
  yield* live.note({ type: "eval_post", ...posted });
  const event = yield* requireValue(
    (yield* readArmEvents(at)).find(({ attempt }) => attempt === posted.attempt),
    "the page's log lost the user's comment",
  );
  const { id, anchor = null } = event as { id: string; anchor?: unknown };
  yield* tryUser(() => record(run, "comment", { ...posted, event: id, anchor }));

  let delivered = false;
  const received = Effect.fnUntraced(function* () {
    if (delivered || !openedInputs(yield* readArmEvents(at)).has(id)) return;
    delivered = true;
    yield* live.note({ type: "eval_received", event: id });
  });
  // A hook may have delivered it while the browser was still posting.
  yield* received();
  return received;
});

type Decided = Effect.Success<ReturnType<typeof decide>>;

/**
 * How a decision reaches the author. What the page put on the clipboard is its export,
 * even beside inputs that it also sent. Without one, the inputs the page sent outrank the
 * user agent's report of text the page showed it to copy. A user who made no decision on
 * the page types it.
 */
export const decisionRoute = (
  { made, copies, copied }: Pick<Decided, "made" | "copies" | "copied">,
  gestures: ReadonlyArray<unknown>,
): { readonly route: Route; readonly copied: string | null } => {
  const clipboard = copies.at(-1);
  if (made && clipboard) return { route: "copied", copied: clipboard };
  if (made && gestures.length > 0) return { route: "page", copied: null };
  if (made && copied) return { route: "copied", copied };
  return { route: "typed", copied: null };
};

/** Decide what the page asks as its user, then ask the author to apply it. */
const sendDecision = Effect.fnUntraced(function* (run: EvalRun, live: Live) {
  const { task, typed } = arrangementCase(run.subject).decision;
  const page = authoredPage(run);
  const leaf = isLeaf(run.condition);
  const events = leaf
    ? readArmEvents({ arm: run.payload, page })
    : Effect.succeed<ReadonlyArray<EventRecord>>([]);
  const before = (yield* events).at(-1)?.seq ?? 0;
  const decideAt = (url: string) =>
    decide(url, task, path.join(run.directory, "user"), {
      window: journeyWindow(run),
      harness: run.userHarness,
    });
  const deciding = (leaf ? servedUrl(live) : servePlainHtml(page)).pipe(
    Effect.flatMap(decideAt),
    Effect.scoped,
  );
  const made = yield* live.during(deciding);
  // What the page sent the agent, rather than bookkeeping such as a read receipt.
  const gestures = (yield* events)
    .filter(
      (event) =>
        event.seq > before && event.author === "user" && requiresAgentAttention(event),
    )
    .map((event) => {
      const said = event as JsonRecord;
      const fields = ["kind", "widget", "verb", "detail", "text"];
      return Object.fromEntries(fields.map((name) => [name, said[name] ?? null]));
    });
  const { route, copied } = decisionRoute(made, gestures);
  const message = applyMessage(typed, route, copied);
  yield* tryUser(() => record(run, "decision", { ...made, gestures, route, message }));
  yield* live.send(message);
});

// ----------------------------------------------------------------------------
// Authoring
// ----------------------------------------------------------------------------

/** Play every phase in one session, keep the page as each leaves it, and stop whatever
 *  server it leaves running. */
const author = Effect.fnUntraced(function* (run: EvalRun, model: string) {
  const cwd = yield* scratch;
  yield* tryUser(() => fs.writeFileSync(path.join(run.directory, "work-dir"), cwd));
  const leaf = isLeaf(run.condition);
  const at = { arm: run.payload, state: childState(cwd), page: authoredPage(run) };
  const browser = yield* sandboxedBrowser(yield* pinnedShell, childHome(cwd));
  const prompt = yield* tryUser(() =>
    fill(ARRANGEMENT.prompts.first[run.condition]!, {
      page: at.page,
      request: requestOf(run.subject),
      browser,
    }),
  );
  yield* tryUser(() =>
    fs.writeFileSync(path.join(run.directory, "prompt-1.txt"), prompt),
  );

  const session = Effect.gen(function* () {
    const live = yield* openSession({
      ...{ cwd, prompt, model, harness: run.harness, work: run.directory },
      watch: leaf ? at : null,
      stream: "stream.jsonl",
      stderr: "err.txt",
      env: {
        [BROWSER_EXECUTABLE_VAR]: browser,
        // Its render checks read the user's window once they have opened the page.
        ...(leaf ? { [RENDER_VIEWPORT_VAR]: "" } : {}),
      },
    });
    for (const phase of PHASES) {
      yield* live.note({ type: "eval_phase", phase });
      const since = live.answered();
      if (phase === 2) yield* live.send(preferenceMessage(run.viewports));
      const before = phase === 3 ? yield* sendComment(run, live) : undefined;
      if (phase === 4) yield* sendDecision(run, live);
      const settled = yield* live.settle(since, {
        ...{ grace: GRACE, wake: WAKE },
        ...(before === undefined ? {} : { before }),
      });
      yield* snapshotPhase(run, phase);
      const url = live.url();
      if (!settled || !fs.existsSync(path.join(at.page, "index.html"))) return;
      if (!leaf) continue;
      if (url === null) return;
      if (phase === 1) yield* openAsUser(run, url);
    }
  }).pipe(Effect.scoped);

  const retire = Effect.suspend(() =>
    Effect.forEach(leaf ? pages(cwd, childHome(cwd)) : [], (page) =>
      stopServer(at, page),
    ),
  );
  yield* session.pipe(Effect.ensuring(retire));
}, Effect.scoped);

/** Every turn's closing message in a phase, in order. */
const repliesIn = (trace: Trace): string =>
  trace
    .filter(({ type }) => type === "result")
    .map(({ result }) => result ?? "")
    .join("\n\n")
    .trim();

/** Run an arrangement case in one condition, on Leaf with the arm at `payload`, and return
 *  Promptfoo's response. A session that fails keeps the phases it reached. */
export const executeArrangementScenario = Effect.fn("session.executeArrangement")(
  function* (
    scenario: string,
    payload: string,
    work: string,
    {
      shots,
      harness = "claude-code",
      model = MODELS[harness],
      condition = "leaf",
      viewports = DEFAULT_VIEWPORTS,
      userHarness = "codex",
    }: ArrangementOptions,
  ) {
    const run = evalRun({
      ...{ subject: scenario, payload, directory: work, shots },
      ...{ harness, condition, viewports, userHarness },
    });
    const leaf = isLeaf(condition);
    const comparison = yield* tryUser(() => {
      const inputs = comparisonInputs(scenario, viewports);
      fs.mkdirSync(work, { recursive: true });
      record(run, "comparison", inputs);
      return inputs;
    });
    const broke = yield* author(run, model).pipe(
      Effect.as(null),
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.succeed(Cause.pretty(cause)),
      ),
    );

    const trace = readTrace(path.join(work, "stream.jsonl"));
    const split = new Map(
      phaseTraces(trace)
        .filter(([mark]) => mark?.type === "eval_phase")
        .map((records) => [records[0]!["phase"], records]),
    );
    const traces = PHASES.map((phase) => split.get(phase) ?? []);
    const session = resumed(traces);
    const captures: Record<number, object> = {};
    if (broke === null) {
      for (const phase of Object.values(comparison.phases).map(Number)) {
        captures[phase] = yield* capturePhase(run, phase);
      }
    }

    let answer = "";
    const phases: Record<number, object> = {};
    for (const [index, phase] of PHASES.entries()) {
      const page = savedPhase(run, phase);
      const reached = { trace: session[index]!, ...captures[phase] };
      phases[phase] = page === null ? reached : { ...reached, page };
      // On Leaf a later phase may have edited the reply.
      if (page !== null && (phase === 3 || (leaf && phase > 3))) {
        answer = yield* commentAnswer(run, session[2]!.reply, page);
      }
    }

    const of = (type: string): TraceRecord | undefined =>
      trace.find((entry) => entry.type === type);
    const served = of("eval_served")?.["url"];
    const decision = recorded(run, "decision");
    const authoring = session.map(({ cost_usd }) => cost_usd);
    const userCost = asRecord(decision["trace"])["cost_usd"] as
      | number
      | null
      | undefined;
    const failure =
      broke ?? traces.map(authorFailure).find((error) => error !== null) ?? null;
    return {
      output: brief(scenario, answer, viewports),
      metadata: {
        checks: {
          completed: session.every((phase) => phase.completed),
          page: savedPhase(run, PHASES.at(-1)!) !== null,
        },
        diagnostics: {
          subject: scenario,
          harness,
          condition,
          payload,
          widths: comparison.widths,
          comparison,
          criterion: ARRANGEMENT.prompts.quality,
          phases,
          ...(leaf
            ? {
                handed_over:
                  typeof served === "string" && repliesIn(traces[0]!).includes(served),
                comment_delivered: of("eval_received") !== undefined,
                comment: recorded(run, "comment"),
              }
            : {}),
          decision,
          cost: {
            author: roundedCost(observedSum(authoring)),
            harness: roundedCost(userCost),
          },
        },
      },
      ...(failure === null ? {} : { error: failure }),
      ...spent(observedSum([...authoring, userCost]), tokenUsage(session)),
    };
  },
);
