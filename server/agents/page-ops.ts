/**
 * Shared page-reading, message-validation, observation-append, registry-clause,
 * finding-formatting, and wake/delivery helpers composed directly on
 * `server/records/*` and `server/source/*`.
 */
import {
  DateTime,
  Effect,
  Equal,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
} from "effect";
import { type CommandObservationSummary } from "../platform/cli-presenter";
import { noteFindings } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import { getOrInsert, randomHex, shellJoin } from "../platform/util";
import {
  RefusedError,
  type StructuredFinding,
  formatFindingText,
  formatQuoted,
} from "../platform/refusals";
import {
  type PresenceReading,
  type ServedAnswer,
  type WorkState,
  holdingStart,
  answerCommand,
  workState,
} from "../records/activity";
import {
  type EventMap,
  type EventRecord,
  acknowledged,
  knownInput,
  withdrawnIds,
} from "../records/events";
import { actionSummary } from "../records/facts";
import { PLACEMENTS, makeCheckFinding } from "../records/findings";
import { noteObservation } from "../records/observations";
import { type DrawnVisual, drawnVisuals } from "../records/render-reading";
import {
  AuthoredOrders,
  attributeMarks,
  foldedPositions,
  foldedValue,
  loggedWords,
  markupValue,
  pageReading,
  stateProjection,
} from "../records/projection";
import { checkedText, loggedId, messageMarkupFindings } from "../records/source-checks";
import type { OwnTaskRecord } from "../records/tasks";
import {
  type Coordinate,
  InForce,
  coordinateKey,
  eventCoordinate,
  idSubject,
  unsent,
} from "../records/threads";
import { type PageLinks, tunnelCommand } from "../serving/service-record";
import { captureAnchor } from "../source/anchor-capture";
import { drawnReadings, readData, suppliedSources } from "../source/data";
import { type SourceDocument, parseSourceDocument, inSample } from "../source/html";
import { readPageCandidate } from "../source/layer";
import { type Passages, collapse, drawnMarkup, valueCopies } from "../source/passages";
import { type SourceReading, asks } from "../source/reading";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  elementDeclaration,
  visualParts,
} from "../source/registry";

type EventClause = ComposedRegistry["$events"]["handling"][string][number];
import {
  type LoadedRevision,
  type RevisionCache,
  latestRevision,
  loadRevision,
  pageUnreadable,
} from "../source/revisions";
import { type JsonSchema, jsonValidator } from "../source/schema";
import {
  EVENTS_FILE,
  KERNEL_PROTOCOL,
  canonicalPath,
  isAbsentError,
  statIfExists,
} from "../storage/files";
import { Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import { sessionContext } from "./session-context";
import { Sessions } from "./sessions";

export const PAGE_SUBJECT = "page";
export const ANSWER_REF_RE = /^([^:]+):([0-9a-f]{8}):(.+)$/;

export interface PageWorkReading {
  readonly pageDir: string;
  readonly work: WorkState;
  readonly active: LoadedRevision | null;
  readonly registry: ComposedRegistry;
  readonly events: ReadonlyArray<EventRecord>;
}

/** Parse an `answer.ref` string into `{ inputId, ownerPrefix, pageDir }`. */
export const parseAnswerRef = (
  reference: string,
):
  | {
      readonly inputId: string;
      readonly ownerPrefix: string;
      readonly pageDir: string;
    }
  | undefined => {
  const match = ANSWER_REF_RE.exec(reference);
  if (match === null) return undefined;
  try {
    return {
      inputId: match[1]!,
      ownerPrefix: match[2]!,
      pageDir: decodeURIComponent(match[3]!),
    };
  } catch {
    return undefined;
  }
};

/** Build shared `task` / `task_status` / `reply.task` fields. */
export const taskFields = (
  state: string | undefined,
  text: string | undefined,
  blocks: ReadonlyArray<string> | undefined,
): Readonly<Record<string, unknown>> => {
  const fields: Record<string, unknown> = {};
  if (state !== undefined) fields["state"] = state;
  if (text !== undefined) fields["detail"] = collapse(text);
  if (blocks !== undefined && blocks.length > 0) {
    fields["blocks"] = [...blocks];
  }
  return fields;
};

// ============================================================================
// Canonical agent/command findings
// ============================================================================

const KEEPS_NAMES = "each write acts on the item its id names";
const KEEPS_ACTIVATES = "a reply reaches the user with the page edits saved before it";
const KEEPS_PASSAGE = "each comment anchors to the one passage its quote or id names";
const KEEPS_SHOWN = "an answer settles only the input the agent was shown";
const KEEPS_IN_THREAD =
  "the questions, tasks and changes a message carries stay shown in its thread";
const KEEPS_HELD = "a thread sent from a widget stays shown in that widget";
const KEEPS_OWED = "what an answer leaves owed stays on the user's or agent's list";
const KEEPS_PLACED =
  "a thread the agent answers in words after a revision moved it to its element stands where the agent placed it";

/** The questions a task holds out of Questions, and those it leaves there. */
export const HOLDS =
  "the task redraws, settles, or carries out what it asks, the user asked for the result before deciding, or you would act on a pick only once the task ends, as when a merge waits for it";
export const STANDS =
  "a question the task only touches in part or gathers evidence on, or one whose pick you would act on now";

const makeStructuredFinding = (
  code: string,
  severity: "error" | "warning",
  said: string,
  values: Readonly<Record<string, unknown>>,
  options?: {
    readonly at?: string | undefined;
    readonly refuses?: boolean | undefined;
    readonly keeps?: string | undefined;
  },
): StructuredFinding => {
  const keeps = options?.keeps;
  const refuses = options?.refuses ?? false;
  const text = formatFindingText(said, refuses ? keeps : undefined);
  return {
    code,
    severity,
    refuses,
    ...(options?.at !== undefined ? { at: options.at } : {}),
    values,
    said,
    ...(keeps !== undefined ? { keeps } : {}),
    text,
  };
};

export const agentFindings = {
  serverDown: (page: string): StructuredFinding =>
    makeStructuredFinding(
      "server-down",
      "warning",
      `${page}: server is not running; restart it with \`${shellJoin("leaf", "server", "start", page)}\``,
      { page },
    ),
  notTakenUp: (page: string, error: string): StructuredFinding =>
    makeStructuredFinding(
      "not-taken-up",
      "warning",
      `${page}: this session held the page before and couldn't take it up again: ${error}. \`${shellJoin("leaf", "server", "start", page)}\` serves and holds it`,
      { page, error },
    ),
  notOwned: (pages: ReadonlyArray<string>): StructuredFinding =>
    makeStructuredFinding(
      "not-owned",
      "warning",
      `not watching ${pages.join(", ")}: this session doesn't hold ${pages.length === 1 ? "it" : "them"}; \`${pages.length === 1 ? shellJoin("leaf", "page", "claim", pages[0]!) : "leaf page claim <page>"}\` takes ${pages.length === 1 ? "it" : "one"}`,
      { pages },
    ),
  heldForSession: (page: string, holder: string): StructuredFinding =>
    makeStructuredFinding(
      "held-for-a-session",
      "warning",
      `not watching ${page}: ${holder} holds it, and this command runs outside any agent session; \`${shellJoin("leaf", "page", "claim", page)}\` in one takes it over`,
      { page, holder },
    ),
  nothingToWatch: (page: string | null): StructuredFinding =>
    makeStructuredFinding(
      "nothing-to-watch",
      "warning",
      `nothing to watch: ${page ? `${page} is not claimed by this session` : "no page named and none claimed by this session"}`,
      { page },
    ),
  waitActive: (target: string): StructuredFinding =>
    makeStructuredFinding(
      "wait-active",
      "warning",
      `another \`leaf wait\` is already active for ${target}`,
      { target },
    ),
  watchTakenOver: (): StructuredFinding =>
    makeStructuredFinding(
      "watch-taken-over",
      "warning",
      "a watch between turns took over this session's pages",
      {},
    ),
  unknownComment: (
    name: string,
    held: string | null,
    known: ReadonlyArray<string>,
  ): StructuredFinding =>
    makeStructuredFinding(
      "unknown-comment",
      "error",
      `unknown message id ${formatQuoted(name)}${held ? `; ${held}` : ""}; known: ${JSON.stringify(known)}`,
      { name, held, known },
      { refuses: true, keeps: KEEPS_NAMES },
    ),
  unknownSubject: (subject: string, page: string): StructuredFinding =>
    makeStructuredFinding(
      "unknown-subject",
      "error",
      `${formatQuoted(subject)} names no thread, widget or element on this page; \`${page}\` names the page as a whole`,
      { subject, page },
      { refuses: true, keeps: KEEPS_NAMES },
    ),
  invalidSource: (operation: string, error: string): StructuredFinding =>
    makeStructuredFinding(
      "invalid-source",
      "error",
      `cannot ${operation} while index.html is invalid: ${error}`,
      { operation, error },
      { refuses: true, keeps: KEEPS_ACTIVATES },
    ),
  unanchorable: (
    revision: number,
    error: string,
    held: string | null,
  ): StructuredFinding =>
    makeStructuredFinding(
      "unanchorable",
      "error",
      `can't anchor in revision r${revision}: ${error}${held ? `; ${held}, while \`--element\` takes an element id the page's markup declares` : ""}`,
      { revision, error, held },
      { refuses: true, keeps: KEEPS_PASSAGE },
    ),
  uncheckedPart: (pageDir: string, element: string, part: string): StructuredFinding =>
    makeStructuredFinding(
      "unchecked-part",
      "warning",
      `nothing has drawn #${element} as the page now stands, so Leaf didn't check part ${formatQuoted(part)}; \`${shellJoin("leaf", "page", "state", pageDir, element)}\` draws it and lists its parts`,
      { element, part },
    ),
  undrawnItems: (pageDir: string, element: string): StructuredFinding =>
    makeStructuredFinding(
      "undrawn-items",
      "warning",
      `nothing has drawn #${element} as the page now stands; \`${shellJoin("leaf", "page", "check", pageDir, "--render")}\` draws it, and then \`${shellJoin("leaf", "page", "state", pageDir, element)}\` lists any items of its data that --part takes`,
      { element },
    ),
  partOnWhole: (
    element: string,
    part: string,
    drew: ReadonlyArray<string>,
  ): StructuredFinding =>
    makeStructuredFinding(
      "part-on-whole",
      "warning",
      `#${element} drew no part ${formatQuoted(part)} when the page was last drawn, so the thread stands on the whole visual until the visual draws that part; it drew ${drew.join(", ")}`,
      { element, part, drew },
    ),
  supersededReply: (event: string, held: string): StructuredFinding =>
    makeStructuredFinding(
      "superseded-reply",
      "error",
      `the thread has changed since event ${formatQuoted(event)}; read it as it stands and write again: ${held}`,
      { event, held },
      { refuses: true, keeps: KEEPS_SHOWN },
    ),
  openOwnTask: (page: string, task: string, title: string): StructuredFinding =>
    makeStructuredFinding(
      "open-own-task",
      "warning",
      `your task ${formatQuoted(title)} is still open, since a reply ends no task; \`${shellJoin("leaf", "task", "status", page, task, "done", "--text")} "<where the result is>"\` ends it`,
      { page, task, title },
    ),
  // Which to hold is the rule that a delivery's `questions` carry
  // (`$events.answering.reply`), for a task that no delivery started.
  openQuestions: (
    status: string,
    questions: ReadonlyArray<{ readonly id: string; readonly text: string }>,
  ): StructuredFinding =>
    makeStructuredFinding(
      "open-questions",
      "warning",
      `the page still asks the user ${questions.map(({ id, text }) => `\`${id}\` “${text}”`).join(", ")}. Each belongs in Questions while you would act on an answer given now. Where the answer has to wait for this task, hold the question with \`${status} --blocks <id>\`, with a \`--blocks\` for each one you hold, and it returns when the task ends: ${HOLDS}. Leave the others there, since the user may be about to answer one: ${STANDS}`,
      { questions },
    ),
  changedMeanwhile: (
    pageDir: string,
    changes: ReadonlyArray<{ readonly widget: string; readonly did: string }>,
    handling: ReadonlyArray<string>,
  ): StructuredFinding => {
    const widgets = [...new Set(changes.map(({ widget }) => widget))];
    const reads = widgets.map(
      (widget) => `\`${shellJoin("leaf", "page", "state", pageDir, widget)}\``,
    );
    return makeStructuredFinding(
      "changed-meanwhile",
      "warning",
      `since you last heard from the page, the user ${changes.map(({ did }) => did).join("; ")}. ${reads.join(" and ")} prints what stands now. ${handling.join(" ")}`,
      { changes },
    );
  },
  owedResponse: (thread: string, answer: string): StructuredFinding =>
    makeStructuredFinding(
      "owed-response",
      "warning",
      `thread ${formatQuoted(thread)} still owes the user an answer, which this message doesn't give; ${answer} answers it, with \`--no-reply\` if this message already said it`,
      { thread, answer },
    ),
  doneWhileOwed: (thread: string, answer: string): StructuredFinding =>
    makeStructuredFinding(
      "done-while-owed",
      "error",
      `thread ${formatQuoted(thread)} still owes the user an answer, which this message isn't; leave out --done and --no-reply to post beside it, or answer it with them: ${answer}`,
      { thread, answer },
      { refuses: true, keeps: KEEPS_SHOWN },
    ),
  noReplyNothingOwed: (thread: string): StructuredFinding =>
    makeStructuredFinding(
      "no-reply-nothing-owed",
      "error",
      `thread ${formatQuoted(thread)} has no unanswered update there, and \`--no-reply\` only settles an update you owe an answer`,
      { thread },
      { refuses: true, keeps: KEEPS_IN_THREAD },
    ),
  progressContent: (): StructuredFinding =>
    makeStructuredFinding(
      "progress-content",
      "error",
      "--progress is for progress text, which the answer replaces; it cannot hold a widget",
      {},
      { refuses: true, keeps: KEEPS_IN_THREAD },
    ),
  heldAnchor: (thread: string): StructuredFinding =>
    makeStructuredFinding(
      "held-anchor",
      "error",
      `thread ${formatQuoted(thread)} holds the widget its first comment was sent from, so its anchor cannot be moved or detached`,
      { thread },
      { refuses: true, keeps: KEEPS_HELD },
    ),
  resolveWithOpenWork: (): StructuredFinding =>
    makeStructuredFinding(
      "resolve-with-open-work",
      "error",
      "--resolve resolves the thread and cannot be combined with a widget that asks",
      {},
      { refuses: true, keeps: KEEPS_OWED },
    ),
  rewrittenAnchor: (thread: string, element: string): StructuredFinding =>
    makeStructuredFinding(
      "rewritten-anchor",
      "error",
      `a revision dropped what thread ${formatQuoted(thread)} pointed at and left it on element ${formatQuoted(element)}; say where it stands now on this reply: ${PLACEMENTS}`,
      { thread, element },
      { refuses: true, keeps: KEEPS_PLACED },
    ),
  editAnsweredWidget: (
    at: string,
    message: string,
    left: "all" | "some" | "none",
  ): StructuredFinding =>
    makeStructuredFinding(
      "edit-answered-widget",
      "warning",
      `the user has acted on ${at} in message ${formatQuoted(message)}; their answer stays recorded against its ids` +
        {
          all: ", so it shows on the markup this edit leaves there",
          some: ", and this edit removes something it chose, which the thread goes on showing by name, asking again where nothing else they chose is left",
          none: ", and this edit removes the widget, so the thread no longer shows that answer",
        }[left],
      { message, kept: left === "all" },
      { at },
    ),
  editUnderSummary: (
    message: string,
    summary: string,
    from: string,
    through: string,
  ): StructuredFinding =>
    makeStructuredFinding(
      "edit-under-summary",
      "warning",
      `message ${formatQuoted(message)} is folded under summary ${formatQuoted(summary)}, which stands as you wrote it; if this edit changes what it reports, summarize ${formatQuoted(from)} through ${formatQuoted(through)} again with \`leaf thread summarize\``,
      { message, summary, from, through },
    ),
  sidecarHandoff: (url: string): StructuredFinding =>
    makeStructuredFinding(
      "sidecar-handoff",
      "warning",
      `this session's harness shows Leaf in its own panel; include [Leaf](${url}) beside the page URL so the user can open it inside the app`,
      { url },
    ),
  linkMayNeedTunnel: (
    url: string,
    tunnel: NonNullable<PageLinks["tunnel"]>,
  ): StructuredFinding => {
    const run = `run \`${tunnel.command}\` on that computer and leave it running, with what they usually give \`ssh\` in place of HOST, such as a user name and any \`-p\` or \`-J\``;
    return makeStructuredFinding(
      "link-may-need-tunnel",
      "warning",
      tunnel.url === url
        ? `the user's browser is on the computer they ssh from, where \`url\` opens only through a tunnel. In the message that gives the link, tell them to ${run}`
        : `the user is here over SSH, and \`url\` opens only if their browser shares this machine's network, such as an office's or Tailscale's, which Leaf can't tell. In the message that gives the link, say what to do if it doesn't load: ${run}, then open ${tunnel.url}`,
      { url, command: tunnel.command, tunnel_url: tunnel.url },
    );
  },
  linkInContainer: (pageDir: string, url: string, port: number): StructuredFinding =>
    makeStructuredFinding(
      "link-in-container",
      "warning",
      `this is a container, and \`url\` may open only inside it. In the message that gives the link, say so and ask whether Leaf may listen on the container's network, where other containers can open the page with its link. Once they agree, run \`${shellJoin("leaf", "server", "start", pageDir, "--host", "ADDRESS")}\` with the address \`hostname -i\` prints. That link opens on the Linux computer that runs the container. From a computer that reaches that one over SSH, it opens with 127.0.0.1 in place of ADDRESS while \`${tunnelCommand("ADDRESS", port)}\` runs there, with what they usually give \`ssh\` in place of HOST, such as any \`-p\` or \`-J\`. Docker Desktop opens only a port that the container published when it started, which \`--port\` serves on, at 127.0.0.1`,
      { url },
    ),
  turnNotOpened: (): StructuredFinding =>
    makeStructuredFinding(
      "turn-not-opened",
      "warning",
      "nothing on this machine can start a turn in this Codex task, so the user's updates reach you only while `leaf wait` runs in your turn: send them the page's link in a message, then keep polling `leaf wait` with `write_stdin`. In Codex Cloud, first read `references/codex-cloud.md` in Leaf's skill, which says what link they can open and how to wait",
      {},
    ),
  pageOpenOwes: (answers: ReadonlyArray<string>): StructuredFinding =>
    makeStructuredFinding(
      "page-open-owes",
      "warning",
      `${formatUnansweredStrings(answers)}; serving or claiming the page does not answer them`,
      { answers },
    ),
  otherPagesHeld: (pages: ReadonlyArray<string>): StructuredFinding =>
    makeStructuredFinding(
      "other-pages-held",
      "warning",
      `this session also holds ${pages.join(", ")}`,
      { pages },
    ),
  pageReleasedWithWork: (v: {
    readonly page: string;
    readonly unacknowledged: number;
    readonly owed: number;
    readonly tasks: number;
  }): StructuredFinding =>
    makeStructuredFinding(
      "page-released-with-work",
      "warning",
      `released ${v.page} with ` +
        [
          v.unacknowledged > 0
            ? `${v.unacknowledged} unacknowledged event${v.unacknowledged !== 1 ? "s" : ""}`
            : "",
          v.owed > 0 ? `${v.owed} owed answer${v.owed !== 1 ? "s" : ""}` : "",
          v.tasks > 0 ? `${v.tasks} open task${v.tasks !== 1 ? "s" : ""}` : "",
        ]
          .filter((part) => part.length > 0)
          .join(", ") +
        ` still on it; run \`${shellJoin("leaf", "page", "claim", v.page)}\` to take it back`,
      v,
    ),
  reviveRefused: (page: string, error: string): StructuredFinding =>
    makeStructuredFinding(
      "revive-refused",
      "warning",
      `${page}: server was down and did not start again: ${error}`,
      { page, error },
    ),
  moveRefused: (page: string, error: string): StructuredFinding =>
    makeStructuredFinding(
      "move-refused",
      "warning",
      `${page}: another copy of Leaf still serves this page, since this one can't: ${error}`,
      { page, error },
    ),
  droppedPackages: (packages: ReadonlyArray<string>): StructuredFinding =>
    makeStructuredFinding(
      "dropped-packages",
      "warning",
      `page no longer selects ${packages.join(" or ")}`,
      { packages },
    ),
  unreadyReinit: (page: string, errors: ReadonlyArray<string>): StructuredFinding =>
    makeStructuredFinding(
      "unready-reinit",
      "warning",
      `re-initialized ${page}, but index.html will not activate until \`leaf page check\` passes:\n` +
        errors.map((error) => `  - ${error}`).join("\n"),
      { page, errors },
    ),
  renewalRefused: (page: string, error: string): StructuredFinding =>
    makeStructuredFinding(
      "renewal-refused",
      "warning",
      `${page} is at an older page protocol, and this Leaf could not take it to its own: ${error}`,
      { page, error },
    ),
  serverRestarted: (page: string, url: string): StructuredFinding =>
    makeStructuredFinding(
      "server-restarted",
      "warning",
      `${page}: server was down; restarted at ${url}`,
      { page, url },
    ),
  serverStaysDown: (page: string): StructuredFinding =>
    makeStructuredFinding(
      "server-stays-down",
      "warning",
      `${page}'s server stays down; \`${shellJoin("leaf", "server", "start", page)}\` serves it again.`,
      { page },
    ),
  deliveryPartlyAcknowledged: (delivery: string, refusal: string): StructuredFinding =>
    makeStructuredFinding(
      "delivery-partly-acknowledged",
      "warning",
      `delivery ${delivery} acknowledged except on a page that refused it: ${refusal}`,
      { delivery, refusal },
    ),
  deliveryRepeated: (
    delivery: string,
    turns: ReadonlyArray<string | null>,
    answers: ReadonlyArray<string>,
  ): StructuredFinding =>
    makeStructuredFinding(
      "delivery-repeated",
      "warning",
      `an earlier turn already picked up delivery ${delivery}, so don't redo the work that turn did. ` +
        (answers.length > 0
          ? `Still unanswered: ${answers.join("; ")}.`
          : "None of its updates still owes an answer."),
      { delivery, turns, answers },
    ),
  deliveryPageUnread: (page: string, error: string): StructuredFinding =>
    makeStructuredFinding(
      "delivery-page-unread",
      "warning",
      `left out and not acknowledged, ${page}: ${error}`,
      { page, error },
    ),
  layerImportRemote: (file: string, specifier: string): StructuredFinding =>
    makeStructuredFinding(
      "layer-import-remote",
      "warning",
      `${file}: ${JSON.stringify(specifier)}: a layer module imports from another server, which the export leaves to load from there, so the file needs the network to draw`,
      { file, specifier },
    ),
};

export const refusedFromFindings = (
  findings: ReadonlyArray<StructuredFinding>,
  heading?: string,
): RefusedError =>
  new RefusedError({
    reason:
      heading === undefined
        ? findings.map((f) => f.text).join("; ")
        : `${heading}:\n${findings.map((f) => `  - ${f.text}`).join("\n")}`,
    findings: [...findings],
  });

/** Each `line` that a finding's values name, at any depth. */
const linesNamed = (value: unknown): ReadonlyArray<number> =>
  Predicate.isObject(value)
    ? Object.entries(value).flatMap(([key, held]) =>
        key === "line" && Predicate.isNumber(held) ? [held] : linesNamed(held),
      )
    : Array.isArray(value)
      ? value.flatMap(linesNamed)
      : [];

/**
 * The lines `findings` name, with one either side, of the HTML that a message's
 * Markdown draws. Its writer never sees that HTML, which is often the cause, as where
 * Markdown puts a paragraph around a widget.
 */
const drawnLines = (
  markup: string,
  findings: ReadonlyArray<StructuredFinding>,
): string => {
  const lines = markup.trimEnd().split("\n");
  const near = new Set(
    findings
      .flatMap(({ values }) => linesNamed(values))
      .flatMap((line) => [line - 1, line, line + 1]),
  );
  const rows = lines.flatMap((text, index) =>
    near.has(index + 1)
      ? [`${String(index + 1).padStart(4)}  ${text}`]
      : near.has(index)
        ? ["     \u2026"]
        : [],
  );
  if (rows.at(-1) === "     \u2026") rows.pop();
  return rows.length === 0
    ? ""
    : `. Its Markdown draws this HTML, where the findings count lines:\n${rows.join("\n")}\nFindings`;
};

// ============================================================================
// Registry `$events.handling` / `$events.answering` clause selection
// ============================================================================

const clauseValidatorCache = new WeakMap<object, ReturnType<typeof jsonValidator>>();

const matchesClause = (
  clause: EventClause,
  entry: Readonly<Record<string, unknown>>,
): boolean => {
  if (clause.when === undefined) return true;
  const schema = clause.when as JsonSchema;
  if (typeof schema === "boolean") return schema;
  let validator = clauseValidatorCache.get(schema);
  if (validator === undefined) {
    validator = jsonValidator(schema);
    clauseValidatorCache.set(schema, validator);
  }
  return validator(entry) === null;
};

/**
 * Matching `$events.handling[kind]` and `$events.answering[answer.kind]`
 * clauses from the page's composed `registry`.
 */
export const eventClauses = (
  entry: Readonly<Record<string, unknown>>,
  registry: ComposedRegistry | null,
): ReadonlyArray<EventClause> => {
  if (registry === null) return [];
  const kind = typeof entry["kind"] === "string" ? entry["kind"] : "";
  const declared = registry.$events;
  const clauses: Array<EventClause> = [...(declared.handling[kind] ?? [])];
  const answer = entry["answer"];
  if (Predicate.isObject(answer) && typeof answer["kind"] === "string") {
    clauses.push(...(declared.answering[answer["kind"]] ?? []));
  }
  return clauses.filter((clause) => matchesClause(clause, entry));
};

// ============================================================================
// Observation helpers
// ============================================================================

/** Append the same observation to every page in `pageDirs`, keyed once across pages. */
export const notePages = Effect.fn("pageOps.notePages")(function* (
  pageDirs: ReadonlyArray<string>,
  entry: Readonly<Record<string, unknown>>,
  options?: { readonly wait?: boolean },
): Effect.fn.Return<void, never, FileSystem.FileSystem | Path.Path | FileLock> {
  if (pageDirs.length === 0) return;
  const stamped = { observation: randomHex(16), ...entry };
  for (const dir of pageDirs) {
    yield* noteObservation(dir, stamped, options);
  }
});

/**
 * Record a completed CLI invocation's `leaf_command` observation across every
 * initialized page it acted on. Swallows all
 * errors so diagnostic writes never affect a command's outcome.
 */
export const recordCommandObservation = Effect.fn("pageOps.recordCommandObservation")(
  function* (
    summary: CommandObservationSummary,
  ): Effect.fn.Return<
    void,
    never,
    FileSystem.FileSystem | Path.Path | FileLock | Harnesses | Sessions
  > {
    if (summary.pages.length === 0) return;
    const pathService = yield* Path.Path;
    const harnesses = yield* Harnesses;

    const writable: Array<string> = [];
    for (const pageDir of summary.pages) {
      const logStat = yield* statIfExists(pathService.join(pageDir, EVENTS_FILE)).pipe(
        Effect.orElseSucceed(() => undefined),
      );
      if (logStat?.type === "File") {
        writable.push(pageDir);
      }
    }
    if (writable.length === 0) return;

    const harness = yield* harnesses.fromEnv.pipe(Effect.orElseSucceed(() => null));
    const session = harness?.session ?? null;
    const context = session === null ? null : yield* sessionContext(session, null);

    const durationMs =
      Math.round(Math.max(0, summary.endedMs - summary.startedMs) * 10) / 10;
    const record: Record<string, unknown> = {
      source: "cli",
      type: "leaf_command",
      command: summary.command,
      started: DateTime.formatIso(DateTime.makeUnsafe(summary.startedMs)),
      durationMs,
      session,
      ...(summary.exitCode !== undefined ? { exitCode: summary.exitCode } : {}),
      ...(!summary.printsItself ? { stdoutBytes: summary.stdoutBytes } : {}),
      ...(summary.findingCodes.length > 0
        ? { findingCodes: summary.findingCodes }
        : {}),
      ...(summary.refused !== undefined ? { refused: summary.refused } : {}),
      ...(summary.exception !== undefined ? { exception: summary.exception } : {}),
      context,
    };

    yield* notePages(writable, record);
  },
);

/** Note in each page a watch started on when it started and how it ended. */
export const recordWatch = Effect.fn("pageOps.recordWatch")(function* (
  pageDirs: ReadonlyArray<string>,
  sessionId: string,
  beganMs: number,
  ended: string,
): Effect.fn.Return<void, never, FileSystem.FileSystem | Path.Path | FileLock> {
  yield* notePages(pageDirs, {
    source: "cli",
    type: "watch",
    session: sessionId,
    started: DateTime.formatIso(DateTime.makeUnsafe(beganMs)),
    protocol: KERNEL_PROTOCOL,
    ended,
  });
});

/** Note in each page a session's pages follower starts listing that it runs. */
export const recordFollower = Effect.fn("pageOps.recordFollower")(function* (
  pageDirs: ReadonlyArray<string>,
  sessionId: string,
): Effect.fn.Return<void, never, FileSystem.FileSystem | Path.Path | FileLock> {
  yield* notePages(pageDirs, { source: "cli", type: "follower", session: sessionId });
});

// ============================================================================
// Active revision, WorkState, markup validation & anchor capture
// ============================================================================

/** Load the active revision of `pageDir` (using `preloaded` when revision matches). */
export const loadActiveRevision = Effect.fn("pageOps.loadActiveRevision")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  preloaded?: LoadedRevision | null,
): Effect.fn.Return<
  LoadedRevision | null,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const latest = latestRevision(events);
  if (latest === null) return null;
  if (preloaded !== undefined && preloaded !== null && preloaded.revision === latest) {
    return preloaded;
  }
  return yield* loadRevision(pageDir, latest, events);
});

/**
 * Read the full canonical `WorkState` for `pageDir` using `loadRevision`,
 * `workState`, and composed `ComposedRegistry`.
 */
export const readPageWork = Effect.fn("pageOps.readPageWork")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  present: PresenceReading,
  options?: {
    readonly nowIso?: string | undefined;
    readonly preloaded?: LoadedRevision | null | undefined;
  },
): Effect.fn.Return<
  PageWorkReading,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const canonical = yield* canonicalPath(pageDir);
  const active = yield* loadActiveRevision(canonical, events, options?.preloaded).pipe(
    Effect.catchTag("RefusedError", (refused) =>
      // Findings name what a package broke; a refusal of the page's own has its repair.
      refused.findings === undefined
        ? Effect.fail(refused)
        : pageUnreadable(refused.reason, canonical, { damaged: true }),
    ),
  );
  const nowIso = options?.nowIso ?? DateTime.formatIso(yield* DateTime.now);
  const work = workState(
    canonical,
    events,
    active !== null ? active.reading : null,
    active !== null ? active.revision : null,
    present,
    nowIso,
  );
  let registry: ComposedRegistry = EMPTY_COMPOSED_REGISTRY;
  if (active !== null) {
    registry = active.reading.registry;
  } else {
    const candidate = yield* readPageCandidate(canonical).pipe(
      Effect.catchTag("RefusedError", () => Effect.succeed(null)),
    );
    if (candidate !== null) registry = candidate.registry;
  }
  return { pageDir: canonical, work, active, registry, events };
});

/**
 * Whether `fragment` contains any widget that asks the user under `registry`
 * (not enclosed in `<lf-sample>`).
 */
export const widgetAsks = (
  fragment: SourceDocument | null | undefined,
  registry: ComposedRegistry,
): boolean => {
  if (fragment === null || fragment === undefined) return false;
  return fragment.lfElements.some((rec) => asks(rec, registry) && !inSample(rec));
};

/**
 * Validate agent message markup against the page's composed registry, active
 * revision document, and media references via `messageMarkupFindings` and
 * `textMediaErrors`.
 */
export const checkMessageMarkup = Effect.fn("pageOps.checkMessageMarkup")(function* (
  pageDir: string,
  kind: "comment" | "reply" | "edit",
  body: string,
  events: ReadonlyArray<EventRecord>,
  options?: {
    readonly threadId?: string | null | undefined;
    readonly replacing?: string | null | undefined;
    readonly active?:
      | LoadedRevision
      | { readonly reading: SourceReading; readonly revision: number }
      | null
      | undefined;
  },
): Effect.fn.Return<
  {
    readonly hasAskingWidget: boolean;
    readonly hasLfElement: boolean;
    readonly fragment: SourceDocument;
  },
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const canonical = yield* canonicalPath(pageDir);
  const provided =
    options?.active !== undefined &&
    options?.active !== null &&
    "reading" in options.active
      ? options.active
      : undefined;
  const active =
    provided ??
    (yield* loadActiveRevision(
      canonical,
      events,
      options?.active as LoadedRevision | null | undefined,
    ));
  let registry: ComposedRegistry = EMPTY_COMPOSED_REGISTRY;
  let pageDoc: SourceDocument;
  if (active !== null) {
    registry = active.reading.registry;
    pageDoc = active.reading.document;
  } else {
    const candidate = yield* readPageCandidate(canonical).pipe(
      Effect.catchTag("RefusedError", () => Effect.succeed(null)),
    );
    if (candidate !== null) {
      registry = candidate.registry;
    }
    const rawHtml = yield* fs
      .readFileString(pathService.join(canonical, "index.html"))
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed("")));
    pageDoc = parseSourceDocument(rawHtml);
  }

  yield* checkedText(canonical, body, { html: true });
  const markup = drawnMarkup(body);
  const frag = parseSourceDocument(markup);
  const markupErrs = yield* messageMarkupFindings({
    pageDir: canonical,
    frag,
    events,
    registry,
    page: pageDoc,
    priorIds: new Set(events.flatMap((event) => event.replaced?.ids ?? [])),
    supplied: yield* suppliedSources(canonical),
    threadId: options?.threadId ?? null,
    replacing: options?.replacing ?? null,
  });

  const errors = markupErrs.filter((f) => f.refuses);
  if (errors.length > 0) {
    return yield* refusedFromFindings(
      errors,
      `the HTML in the ${kind} doesn't validate${drawnLines(markup, errors)}`,
    );
  }
  yield* noteFindings(...markupErrs);

  return {
    hasAskingWidget: widgetAsks(frag, registry),
    hasLfElement: frag.lfElements.length > 0,
    fragment: frag,
  };
});

/** Whether the session running this command may take the page's deliveries. */
const mayAnswer = Effect.fn("pageOps.mayAnswer")(function* (pageDir: string) {
  const harness = yield* (yield* Harnesses).fromEnv;
  return yield* (yield* Claims).mayReceive(pageDir, harness?.session ?? null);
});

/** `answerCommand` for the session running this command. */
export const answerHere = Effect.fn("pageOps.answerHere")(function* (
  answer: ServedAnswer["answer"],
  pageDir: string,
) {
  return answerCommand(answer, pageDir, yield* mayAnswer(pageDir));
});

/** `loggedId` for the session running this command. */
export const loggedHere = Effect.fn("pageOps.loggedHere")(function* (
  pageDir: string,
  work: WorkState,
  value: string,
) {
  return loggedId(pageDir, work, value, yield* mayAnswer(pageDir));
});

/**
 * What the page's last drawing of the visual `element` says of a thread on `part`: a
 * note to give beside it, or a refusal where the page would show the thread nowhere.
 */
const drawnPart = (
  pageDir: string,
  element: string,
  part: string,
  visual: DrawnVisual | undefined,
): Result.Result<StructuredFinding | null, string> => {
  if (visual === undefined) {
    return Result.succeed(agentFindings.uncheckedPart(pageDir, element, part));
  }
  const drew = visual.parts.map(({ id }) => id);
  const kind = part.slice(0, part.indexOf(":") + 1);
  const listsKind = drew.some((id) => id.startsWith(kind));
  if (drew.includes(part) || (visual.whole && !listsKind)) {
    return Result.succeed(null);
  }
  if (visual.whole) {
    return Result.succeed(agentFindings.partOnWhole(element, part, drew));
  }
  const named =
    drew.length > 0
      ? `it drew ${drew.join(", ")}. Name one of those, or leave`
      : "it drew no part at all. Leave";
  return Result.fail(
    `#${element} drew no part ${formatQuoted(part)} when the page was last drawn; ${named} out --part to put the thread on the whole visual`,
  );
};

/**
 * Capture an anchor against the active or candidate revision's `SourceDocument`
 * and `ComposedRegistry` (with retired/rewritten passages applied).
 */
export const capturePageAnchor = Effect.fn("pageOps.capturePageAnchor")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  target: {
    readonly quote?: string | undefined;
    readonly element?: string | undefined;
    readonly part?: string | undefined;
    /** Refuse a quote that stands more than once, where the caller can still say which. */
    readonly once?: boolean | undefined;
  },
  source?: Pick<LoadedRevision, "reading" | "revision" | "artifact"> | null,
  work?: WorkState,
): Effect.fn.Return<
  {
    readonly anchor: Readonly<Record<string, unknown>>;
    readonly findings: ReadonlyArray<StructuredFinding>;
  },
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache | Harnesses | Claims
> {
  const canonical = yield* canonicalPath(pageDir);
  const active = source ?? (yield* loadActiveRevision(canonical, events, undefined));
  if (active === null) {
    const anchor: Record<string, unknown> = { element: target.element ?? null };
    if (target.quote) anchor["quote"] = collapse(target.quote);
    if (target.part) anchor["part"] = target.part;
    return { anchor, findings: [] };
  }

  const reading = pageReading(active.reading, events, active.revision);
  const { decided, rewrites } = loggedWords(reading.projection);
  const { document, registry } = active.reading;
  const widget =
    target.element && target.part && !target.quote
      ? document.byId.get(target.element)
      : undefined;
  let drawn: DrawnVisual | undefined;
  if (widget !== undefined) {
    const { version } = yield* readData(canonical, registry);
    drawn = (yield* drawnVisuals(canonical, active.artifact.digest, version))[
      target.element!
    ];
  }
  // What the page drew says whether a key names an item of the widget's data. A key it
  // didn't draw as one is a visual part's where the widget declares such parts.
  const item = drawn?.items?.find(({ id }) => id === target.part);
  const declared = widget && elementDeclaration(registry, widget.tag);
  const missing =
    item === undefined &&
    widget !== undefined &&
    declared !== undefined &&
    (declared.visual === undefined || declared.inputs !== undefined) &&
    !visualParts(widget, registry).has(target.part!);
  const result = captureAnchor(
    document,
    registry,
    target.quote ?? "",
    target.element ?? null,
    { decided, rewrites, part: item || missing ? null : (target.part ?? null) },
  );
  const unanchorable = Effect.fnUntraced(function* (error: string) {
    const held =
      target.element && work !== undefined
        ? yield* loggedHere(canonical, work, target.element)
        : null;
    return yield* refusedFromFindings([
      agentFindings.unanchorable(active.revision, error, held),
    ]);
  });
  if (Result.isFailure(result)) return yield* unanchorable(result.failure.message);
  if (item !== undefined) return { anchor: item.anchor, findings: [] };
  if (missing) {
    const { element, part } = target;
    return yield* unanchorable(
      drawn === undefined
        ? agentFindings.undrawnItems(canonical, element!).text
        : `#${element} drew no part or item ${formatQuoted(part!)} when the page was last drawn; \`${shellJoin("leaf", "page", "state", canonical, element!)}\` lists what it drew`,
    );
  }
  const findings: Array<StructuredFinding> = [];
  const { element, part } = result.success.anchor;
  if (element !== null && part !== undefined) {
    const checked = drawnPart(canonical, element, part, drawn);
    if (Result.isFailure(checked)) return yield* unanchorable(checked.failure);
    if (checked.success !== null) findings.push(checked.success);
  }
  if (result.success.note !== null) {
    const { element: on, found, holders, quote } = result.success.note.values;
    let copies = found;
    if (on !== null) {
      const shown = active.reading.decidedPassages(decided, rewrites);
      for (const [id, record] of document.byId) {
        if (!shown.enclosing.get(id)?.includes(on) || shown.retired.has(id)) continue;
        const drawn = yield* drawnReadings(canonical, record, registry);
        for (const { value } of drawn.values()) copies += valueCopies(value, quote);
      }
    }
    if (copies > 1 && target.once) {
      const where = holders.map((id) => `#${id}`).join(", ") || (on ? `#${on}` : "");
      return yield* unanchorable(
        `${formatQuoted(quote)} stands ${copies} times on the page${where ? `, in ${where}` : ""}; quote more of the words around the one you mean` +
          (holders.length > 1 ? ", name its element with --element too" : "") +
          (where ? ", or leave out --quote and name the element alone" : ""),
      );
    }
    if (copies !== 1) {
      findings.push(
        makeCheckFinding("unplaced-quote", "", { element: on, quote, found: copies }),
      );
    }
  }
  return {
    anchor: { ...result.success.anchor },
    findings,
  };
});

/** Render `passages` with one block per line using UTF-16 `passages.breaks`. */
export const passagesLines = (passages: Passages): string => {
  if (passages.breaks.size === 0) return passages.text;
  const sorted = [...passages.breaks]
    .filter((idx) => idx >= 0 && idx < passages.text.length)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return passages.text;
  const parts: Array<string> = [];
  let start = 0;
  for (const idx of sorted) {
    if (idx < start) continue;
    parts.push(passages.text.slice(start, idx), "\n");
    start = idx + 1;
  }
  parts.push(passages.text.slice(start));
  return parts.join("");
};

/** Render the active revision's readable page passages one block per line (empty when unactivated). */
export const pagePassagesText = (reading: PageWorkReading): string => {
  const page = reading.work.durable.page;
  return page === null ? "" : passagesLines(page.passages());
};

/**
 * Resolve `name` to a thread, widget, or element subject on `work` using
 * canonical `idSubject`.
 */
export const pageSubject = (
  work: WorkState,
  name: string,
):
  | { readonly kind: "thread" | "widget" | "element"; readonly id: string }
  | undefined => {
  const doc = work.durable.page?.document;
  const pageWidgets = new Set<string>(
    doc !== undefined
      ? [...doc.byId.entries()]
          .filter(([, rec]) => rec.tag.startsWith("lf-"))
          .map(([id]) => id)
      : [],
  );
  const direct = idSubject(
    work.durable.events,
    pageWidgets,
    work.durable.thread.threadByWidget,
    work.durable.within,
    name,
    work.durable.thread.threadByName,
  );
  if (direct !== null) return direct;
  if (doc !== undefined && doc.ids.has(name)) {
    return { kind: "element", id: name };
  }
  return undefined;
};

// ============================================================================
// Standing actions & user changes
// ============================================================================

/** The action in force at each coordinate key. */
export const actionsInForce = (
  events: ReadonlyArray<EventRecord>,
  within: ReadonlyMap<string, ReadonlyArray<string>>,
): ReadonlyMap<string, EventMap["action"]> => {
  const walk = new InForce(within);
  for (const event of events) walk.step(event);
  const actions = new Map<string, EventMap["action"]>();
  for (const [key, { event }] of walk.winners()) actions.set(key, event);
  return actions;
};

/**
 * What the user changed through widgets on the page or in threads since `toldSeq`: each
 * standing non-exhibit action that differs from `toldSeq`, plus the `undo` of each action
 * standing at `toldSeq` that was undone. A quiet act is one of them at its last state,
 * unless an answer its widget gave since has sent what it held. A `task` is none once
 * `toldSeq` passes it, since it went as input of its own.
 */
export const changesSince = (
  events: ReadonlyArray<EventRecord>,
  work: WorkState,
  toldSeq: number,
): ReadonlyArray<EventRecord> => {
  if (events.length === 0) return [];
  const durable = work.durable;
  const undos = new Map<string, EventRecord>();
  for (const event of events) {
    if (event.kind === "undo") undos.set(event.undoes, event);
  }

  const activeThrough = (through: number) =>
    actionsInForce(
      events.filter((e) => e.seq <= through),
      durable.within,
    );

  const tells = toldOf(work);
  const then = activeThrough(toldSeq);
  const now = activeThrough(events[events.length - 1]!.seq);
  const answeredAt = new Map<string, number>();
  for (const { widget, meaning, seq } of now.values()) {
    if (meaning.answer !== undefined) answeredAt.set(widget, seq);
  }
  const out: Array<EventRecord> = [];
  for (const [coord, action] of now) {
    if (
      changed(action, then.get(coord), tells, toldSeq, answeredAt.get(action.widget))
    ) {
      out.push(action);
    }
  }
  for (const action of then.values()) {
    const undo = undos.get(action.id);
    if (undo !== undefined && tells.has(action.id)) {
      out.push(undo);
    }
  }
  return out;
};

/** Whether the agent was told, by the command that logged `event`, what the user had
 *  changed: each status it gave, and each message that answered them (`changedMeanwhile`). */
const wasTold = (event: EventRecord): boolean =>
  event.author === "agent" &&
  (event.kind === "task_status" ||
    (event.kind === "reply" &&
      event.responds !== undefined &&
      event.failure === undefined));

/**
 * What the user has changed without sending it since the agent last heard from the page,
 * in a delivery or from `changedMeanwhile`. It leaves out a change that came to nothing,
 * as a card moved and moved back does.
 */
const changesUnheard = (
  work: WorkState,
): ReadonlyArray<readonly [change: EventRecord, acted: EventMap["action"]]> => {
  const { events, page, thread } = work.durable;
  const handed = knownInput(events);
  let told = acknowledged(events);
  for (const event of events) {
    if (wasTold(event) || handed.has(event.id)) told = Math.max(told, event.seq);
  }
  const since = events.filter((event) => event.seq > told);
  if (
    page === null ||
    !since.some(({ kind }) => kind === "action" || kind === "undo")
  ) {
    return [];
  }
  const { registry } = page;
  const before = events.filter((event) => event.seq <= told);
  const byId = new Map(events.map((event) => [event.id, event]));

  // The page's widgets and those in its threads, each read at once, when first needed.
  const sourceOf = ({
    byId,
    spoken,
    projection,
    revision,
  }: Pick<typeof thread, "byId" | "spoken" | "projection"> & {
    readonly revision: number | null;
  }) => {
    let then: typeof projection | undefined;
    return {
      byId,
      spoken,
      projection,
      orders: new AuthoredOrders(byId, registry),
      then: () => (then ??= stateProjection(before, byId, spoken, registry, revision)),
    };
  };
  const onPage = sourceOf({ ...page, byId: page.document.byId });
  const inThreads = sourceOf({ ...thread, revision: null });

  const cameToNothing = (acted: EventMap["action"]): boolean => {
    const source = onPage.byId.has(acted.widget) ? onPage : inThreads;
    const spec = source.projection.classified.get(acted.id)?.spec;
    if (spec === undefined) return false;
    const key = coordinateKey(eventCoordinate(acted));
    const [was, is] = [source.then(), source.projection].map((projection) => {
      if (spec.record?.kind === "position") {
        return foldedPositions(
          acted.widget,
          acted.verb,
          spec.record,
          source.orders,
          projection,
        );
      }
      const stands = projection.actions.get(key)?.event;
      if (spec.record === undefined) return stands?.detail;
      return stands !== undefined
        ? foldedValue(stands, spec)
        : markupValue(
            acted.meaning.unit,
            spec,
            source.byId,
            attributeMarks(source.byId, source.spoken, registry),
          );
    });
    return Equal.equals(was, is);
  };

  return changesSince(events, work, told).flatMap((change) => {
    const acted = change.kind === "undo" ? byId.get(change.undoes) : change;
    return change.seq > told &&
      acted?.kind === "action" &&
      unsent(acted) &&
      !cameToNothing(acted)
      ? [[change, acted] as const]
      : [];
  });
};

/** What the log records of a quiet act, in the agent's terms. */
const recordedChange = (acted: EventMap["action"]): string => {
  const did = actionSummary(acted);
  const on = `\`${acted.widget}\``;
  switch (did.form) {
    case "move":
      return `moved “${did.unit}”${did.to === undefined ? "" : ` in “${did.to}”`} on ${on}`;
    case "edit":
      return `rewrote ${on}`;
    case "choice":
      return `set ${on} to ${did.chosen.map((name) => `“${name}”`).join(", ") || "nothing"}`;
    case "set":
      return `set ${on} to ${JSON.stringify(did.value)}`;
    case "verb":
      return `\`${did.verb}\` ${JSON.stringify(acted.detail)} on ${on}`;
  }
};

/** What to tell the agent, as it acts on the user's input or reports it done, of changes
 *  it hasn't heard of. */
export const changedMeanwhile = (
  pageDir: string,
  work: WorkState,
): ReadonlyArray<StructuredFinding> => {
  const changes = changesUnheard(work);
  const registry = work.durable.page?.registry;
  if (changes.length === 0 || registry === undefined) return [];
  const clauses = (act: object) =>
    eventClauses({ kind: "action", ...act }, registry).map(({ text }) => text);
  const always = new Set(clauses({}));
  return [
    agentFindings.changedMeanwhile(
      pageDir,
      changes.map(([change, acted]) => ({
        widget: acted.widget,
        did: `${change === acted ? "" : "took back: "}${recordedChange(acted)}`,
      })),
      clauses({ sent: false }).filter((text) => !always.has(text)),
    ),
  ];
};

/**
 * The quiet changes that wake the agent: those made once it has finished every press of
 * the user's, since no later step of that work would tell it. A widget that asks sends what
 * is set in it by its own press, so a change there waits for that.
 */
export const changedAfterFinishing = (work: WorkState): ReadonlyArray<EventRecord> => {
  const { events } = work.durable;
  if (work.answers.length > 0 || runningWorkItems(work).length > 0) return [];
  const withdrawn = withdrawnIds(events);
  const pressed = new Set(
    events.flatMap((event) =>
      event.kind === "action" && !unsent(event) && !withdrawn.has(event.id)
        ? [event.id]
        : [],
    ),
  );
  const finished = events.some(
    (event) =>
      wasTold(event) &&
      (event.kind === "task_status"
        ? event.state === "done" && pressed.has(event.item)
        : event.kind === "reply" && pressed.has(event.responds ?? "")),
  );
  if (!finished) return [];
  const registry = work.durable.page?.registry;
  return changesUnheard(work).flatMap(([change, { meaning }]) =>
    registry !== undefined &&
    elementDeclaration(registry, meaning.state?.origin ?? "")?.question === undefined
      ? [change]
      : [],
  );
};

/** The actions a delivery may tell of: each the projection classifies, less exhibits. */
const toldOf = (work: WorkState): ReadonlySet<string> => {
  const durable = work.durable;
  const tells = new Set<string>();
  const sources: Array<
    readonly [typeof durable.thread.projection, typeof durable.thread.byId]
  > = [[durable.thread.projection, durable.thread.byId]];
  if (durable.page !== null) {
    sources.push([durable.page.projection, durable.page.document.byId]);
  }
  for (const [projection, elements] of sources) {
    for (const [identity, entry] of projection.classified) {
      if (entry.event.kind !== "action") continue;
      const element = elements.get(entry.event.widget);
      if (element !== undefined && inSample(element)) continue;
      tells.add(identity);
    }
  }
  return tells;
};

/** Whether `changesSince` carries `action`, in force at a coordinate where `then` stood
 *  at `toldSeq`, when its widget last answered at `answeredAt`. */
const changed = (
  action: EventMap["action"],
  then: EventMap["action"] | undefined,
  tells: ReadonlySet<string>,
  toldSeq: number,
  answeredAt: number | undefined,
): boolean =>
  !(unsent(action) && action.seq < (answeredAt ?? 0)) &&
  action.id !== then?.id &&
  tells.has(action.id) &&
  (action.seq > toldSeq || !action.attention);

/**
 * The quiet acts `changesSince` would carry over the log up to each of the user's messages
 * past `toldSeq`: those in force as the user wrote them. One walk serves every message, so
 * the cost grows with the log rather than with the log times its messages. At each message
 * it reads only the coordinates whose winner, or whose widget's answer, moved since the
 * previous one, since every other coordinate reads as it did there.
 */
export const quietActsAsWritten = (
  events: ReadonlyArray<EventRecord>,
  work: WorkState,
  toldSeq: number,
): ReadonlyArray<EventMap["action"]> => {
  const tells = toldOf(work);
  const walk = new InForce(work.durable.within);
  const coordinates = new Map<string, Coordinate>();
  const keysOf = new Map<string, Array<string>>();
  const dirty = new Set<string>();
  const out = new Map<string, EventMap["action"]>();
  let then: ReadonlyMap<string, EventMap["action"]> | null = null;

  for (const event of events) {
    if (then === null && event.seq > toldSeq) {
      then = new Map([...walk.winners()].map(([key, { event: e }]) => [key, e]));
    }
    for (const { coordinate, before, after } of walk.step(event)) {
      const key = coordinateKey(coordinate);
      if (!coordinates.has(key)) {
        coordinates.set(key, coordinate);
        getOrInsert(keysOf, coordinate[0], () => []).push(key);
      }
      if (then === null) continue;
      dirty.add(key);
      if (before?.meaning.answer !== undefined || after?.meaning.answer !== undefined) {
        for (const k of keysOf.get(coordinate[0])!) dirty.add(k);
      }
    }
    if (
      then === null ||
      (event.kind !== "comment" && event.kind !== "reply") ||
      event.author !== "user"
    ) {
      continue;
    }
    // A widget answered where its last coordinate holding an answer did, as in `changesSince`.
    const answers = new Map<string, number | undefined>();
    const answeredAt = (widget: string): number | undefined => {
      if (answers.has(widget)) return answers.get(widget);
      let at: number | undefined;
      for (const key of keysOf.get(widget)!) {
        const winner = walk.winner(coordinates.get(key)!);
        if (winner?.meaning.answer !== undefined) at = winner.seq;
      }
      answers.set(widget, at);
      return at;
    };
    for (const key of dirty) {
      const action = walk.winner(coordinates.get(key)!);
      if (
        action !== null &&
        unsent(action) &&
        changed(action, then.get(key), tells, toldSeq, answeredAt(action.widget))
      ) {
        out.set(action.id, action);
      }
    }
    dirty.clear();
  }
  return [...out.values()];
};

const formatUnansweredStrings = (
  commands: ReadonlyArray<string>,
  which = "",
): string => {
  const updates = `user update${commands.length !== 1 ? "s" : ""}`;
  return `${commands.length} ${which}${updates} with no answer (${commands.join("; ")})`;
};

/** Format unanswered user items. */
export const formatUnanswered = (
  items: ReadonlyArray<ServedAnswer>,
  pageDir: string,
  which = "",
): string =>
  formatUnansweredStrings(
    items.map((item) => answerCommand(item.answer, pageDir, true)),
    which,
  );

/** Format due own-task choices for wake/hook reminders. */
export const formatOwnTaskChoices = (
  tasks: ReadonlyArray<OwnTaskRecord>,
  pageDir: string,
): string => {
  const named = tasks.map((t) => `${t.id} (${t.prompt.text ?? t.id})`).join("; ");
  return (
    `Leaf sees no work of yours going on for ${tasks.length} waiting ` +
    `task${tasks.length !== 1 ? "s" : ""}: ${named}. Set each with ` +
    `\`${shellJoin("leaf", "task", "status", pageDir)} <id> ...\`: ` +
    '`running --text "<what you are doing>"` if you go on with it; ' +
    '`on_hold --text "<what it waits on>"` if it waits on anything else; `later` to defer it; ' +
    'or `done|dropped --text "<detail>"` to end it'
  );
};

export interface RunningItem {
  readonly item: string;
  readonly text: string | null;
  readonly ts: string;
}

/** The items the page still shows as "On it" by the agent's word, with their ages. */
export const formatRunningList = (
  items: ReadonlyArray<RunningItem>,
  nowMs: number,
): string => {
  const one = items.length === 1;
  const named = items
    .map(({ item, text, ts }) => {
      const minutes = Math.floor(
        (nowMs - DateTime.makeUnsafe(ts).epochMilliseconds) / 60_000,
      );
      return text
        ? `${item} (“${text}”, for ${minutes} min)`
        : `${item} (for ${minutes} min)`;
    })
    .join("; ");
  return (
    `the page shows ${items.length} item${one ? "" : "s"} you marked running as “On it” ` +
    `until you answer or end ${one ? "it" : "each"}: ${named}`
  );
};

/**
 * The items the claimant's session has marked running and still holds, by the id its
 * start named: updates owed an answer, then its own open tasks.
 */
export const runningWorkItems = (work: WorkState): ReadonlyArray<RunningItem> => {
  const session = work.presence.claim_session;
  const found = new Map<string, RunningItem>();
  for (const owed of work.answers) {
    const start = holdingStart(owed, work.presence);
    if (start !== undefined) {
      found.set(start.item, { item: start.item, text: start.text, ts: start.ts });
    }
  }
  for (const { id, start, state } of work.activity.own_tasks) {
    if (state !== "running" || start === null || start.session !== session) continue;
    if (found.has(id)) continue;
    found.set(id, { item: id, text: start.text, ts: start.ts });
  }
  return [...found.values()];
};
