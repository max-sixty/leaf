/**
 * Canonical findings for event admission, static source checks, markup checks,
 * sample history validation, and command notes.
 *
 * Layer and capture findings (`older-protocol`, `newer-protocol`, `dependency-*`,
 * `registry-*`) live in `server/source/registry.ts` and share the same
 * `StructuredFinding` contract (`server/platform/refusals.ts`).
 */
import { Predicate, Schema } from "effect";
import { shellJoin } from "../platform/util";
import {
  RefusedError,
  type StructuredFinding,
  StructuredFindingSchema,
  elementAt,
  findingToJson,
  formatFindingText,
  formatQuoted,
  formatSamplePrefix,
} from "../platform/refusals";
import type { DataBindingConflict, DataBindingConflictSite } from "../source/data";
import {
  GUARANTEES as REGISTRY_GUARANTEES,
  admittedParts,
  formatFindingsMessage,
} from "../source/registry";

export { elementAt, findingToJson, type StructuredFinding as CheckFinding };

const GUARANTEES = {
  ...REGISTRY_GUARANTEES,
  admits: "each logged event fits its kind and names only what the page holds",
  ownVoice: "each writer's words and decisions come only from that writer",
  asSeen: "an update changes only what its sender saw when making it",
  withdrawn: "what the user withdrew stays withdrawn",
  live: "the log records decisions only from live widgets, never quoted ones",
  activated: "each revision's place in the log is where Leaf activated it",
  edited: "a message shows as edited only when its words changed",
  askedAgain: "each question a reply asks again stands on the user's Questions list",
  decides: "each decision the user makes is recorded and reads back as made",
  names: "each write acts on the item its id names",
  ended: "a task's recorded outcome stays as its first end gave it",
  once: "each undoable event is withdrawn once, and the agent hears of it once",
  retried: "a retried write returns the event it first made, never a second",
  serves: "every page Leaf activates can be served and loads its runtime",
  oneId: "each id names one element for comments and commands to reach",
  runtimeNames: "the runtime's own ids and markers name only what it wrote",
  refers: "each reference a widget makes reaches the element it names",
  data: "each widget reads the data its markup names, in its declared contract",
  unstyled: "the page looks as its source says, whatever its threads hold",
  opens: "each live sample opens from the template its id names",
  laysOut: "Leaf and the page lay out each allocation as one of the values it takes",
  asks: "each question on the user's Questions list shows the words that ask it",
  answerable:
    "each question on the user's Questions list changes what it shows when answered",
  sampled:
    "a live sample opens with its authored history, every event one the log admits",
  plain: "a command does only what its arguments plainly say",
} as const;

const DECLARES: Readonly<Record<string, string>> = {
  "<base>": "base URL",
  "<meta>": "HTTP headers",
  "<script>": "import map",
};

interface WidgetHintValues {
  readonly allowed?: ReadonlyArray<string>;
  readonly example?: string;
}

interface FixtureValues {
  readonly reference: string;
  readonly event?: number;
  readonly findings?: ReadonlyArray<Readonly<Record<string, unknown>>>;
}

export const PLACEMENTS =
  "--quote with the words that now show the change, such as those that replaced the " +
  "thread's words or, after a cut, carry their point, --element with the element that " +
  "shows it, or --detach where nothing on the page does";

/** An open thread a revision moved, and where it left it: on `element`, or on the words
 *  `quote` within it, or off the page where both are missing. */
export interface MovedThread {
  readonly thread: string;
  readonly element: string | null;
  readonly quote?: string;
}

/** What a revision left a moved thread standing on, or null where it left it nowhere. */
export const movedOnto = (moved: Omit<MovedThread, "thread">): string | null =>
  moved.quote !== undefined
    ? `the words ${formatQuoted(moved.quote)}`
    : moved.element !== null
      ? `element ${formatQuoted(moved.element)}`
      : null;

interface AuthoredBlock {
  readonly tag: string;
  readonly line: number;
  readonly enclosing?: string;
}

const authoredBlocks = (elements: ReadonlyArray<AuthoredBlock>): string => {
  const runs: Array<Array<AuthoredBlock>> = [];
  for (const element of elements) {
    const run = runs.at(-1);
    if (run?.[0]!.tag === element.tag && run[0]!.enclosing === element.enclosing) {
      run.push(element);
    } else {
      runs.push([element]);
    }
  }
  return runs
    .map((run) => {
      const { tag, line, enclosing } = run[0]!;
      const last = run.at(-1)!.line;
      return (
        `${run.length > 1 ? `${run.length} ` : ""}<${tag}> ` +
        (line === last ? `(line ${line})` : `(lines ${line}\u2013${last})`) +
        (enclosing !== undefined ? ` in #${enclosing}` : "")
      );
    })
    .join(", ");
};

const jsonValue = (value: unknown): string => JSON.stringify(value);

const lineAt = (at: string, line: number): string => `${at} (line ${line})`;

const bearing = (at: string, attr: string, line: number, value: string): string =>
  lineAt(`${at.slice(0, -1)} ${attr}=${value}>`, line);

const invalidRecordPrefix = (v: Readonly<Record<string, unknown>>): string =>
  `<${String(v["tag"])}> ${String(v["kind"])} ${formatQuoted(String(v["verb"]))} is invalid: `;

const widgetHint = (v: WidgetHintValues): string => {
  const parts: Array<string> = [];
  if (v.allowed !== undefined && v.allowed.length > 0) {
    parts.push(`allowed: ${v.allowed.join(", ")}`);
  }
  if (v.example !== undefined && v.example.length > 0) {
    parts.push(`example: ${v.example}`);
  }
  return parts.length > 0 ? `; ${parts.join("; ")}` : "";
};

const fieldSuffix = (field: unknown): string =>
  Predicate.isString(field) && field.length > 0 ? ` at ${field}` : "";

const foundAt = (lines: ReadonlyArray<number>): string =>
  lines.length === 0 ? "none" : `${lines.length}, at lines ${lines.join(", ")}`;

const questionGroups = (groups: ReadonlyArray<string>): string =>
  groups.map((tag) => `<${tag} id="\u2026">`).join(" or ");

const fixturePrefix = (v: FixtureValues): string => {
  const where = `data-sample-events ${formatQuoted(v.reference)}`;
  return v.event !== undefined ? `${where}, event ${v.event}: ` : where;
};

const formatSite = (seat: DataBindingConflictSite): string => {
  const doc = seat.document !== undefined ? `${seat.document} ` : "";
  const el = elementAt(seat.tag, seat.widget ?? "");
  return `${doc}${el} input \`${seat.input}\` (line ${seat.line})`;
};

interface AdmissionTemplate {
  readonly keeps: string;
  /**
   * What the browser shows the person whose act this refuses, where `say` names
   * internals they never see. It ends in no full stop, since the page may go on after it.
   */
  readonly person?: string;
  readonly say: (at: string, v: Readonly<Record<string, unknown>>) => string;
}

const ADMISSION_TEMPLATES = {
  "attempt-conflict": {
    keeps: GUARANTEES.retried,
    say: (_at, v) =>
      `attempt ${formatQuoted(String(v["attempt"]))} already belongs to another event`,
  },
  "unknown-kind": {
    keeps: GUARANTEES.admits,
    say: (_at, v) => `kind must be one of ${jsonValue(v["kinds"])}`,
  },
  "invalid-event": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${String(v["kind"])} event is invalid${fieldSuffix(v["field"])}: ${String(v["error"])}`,
  },
  "unknown-revision": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${String(v["kind"])} revision must be one of ${jsonValue(v["revisions"])}`,
  },
  "activation-owner": {
    keeps: GUARANTEES.activated,
    say: () => "only Leaf's activation of a checked source writes `activation`",
  },
  "unknown-sender": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `unknown action widget ${formatQuoted(String(v["widget"]))} in revision r${String(v["revision"])} or agent-authored thread markup`,
  },
  "undeclared-verb": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `<${String(v["tag"])}> does not declare ${String(v["kind"])} verb ${formatQuoted(String(v["verb"]))}`,
  },
  "invalid-detail": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `<${String(v["tag"])}> ${String(v["kind"])} ${formatQuoted(String(v["verb"]))} detail is invalid${fieldSuffix(v["field"])}: ${String(v["error"])}`,
  },
  "quoted-widget": {
    keeps: GUARANTEES.live,
    say: (_at, v) =>
      `<${String(v["tag"])}> ${formatQuoted(String(v["widget"]))} stands inside a read-only \`<lf-sample>\``,
  },
  "foreign-destination": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${invalidRecordPrefix(v)}position record destination ${formatQuoted(String(v["destination"]))} names no <${String(v["within"])}>`,
  },
  "foreign-unit": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${invalidRecordPrefix(v)}position record unit ${formatQuoted(String(v["unit"]))} is not owned by action widget ${formatQuoted(String(v["widget"]))}`,
  },
  "nested-unit": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${invalidRecordPrefix(v)}position record cannot put ${formatQuoted(String(v["unit"]))} inside itself or its descendant ${formatQuoted(String(v["destination"]))}`,
  },
  "outside-destination": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${invalidRecordPrefix(v)}position record destination ${formatQuoted(String(v["destination"]))} is outside action widget ${formatQuoted(String(v["widget"]))}`,
  },
  "unowned-placement": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${invalidRecordPrefix(v)}position record cannot put <${String(v["unit_tag"])}> ${formatQuoted(String(v["unit"]))} within <${String(v["within"])}> ${formatQuoted(String(v["destination"]))}`,
  },
  "unknown-members": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${invalidRecordPrefix(v)}${(v["strangers"] as ReadonlyArray<string>).join(", ")} name no member of ${formatQuoted(String(v["widget"]))}`,
  },
  "stale-move": {
    keeps: GUARANTEES.asSeen,
    person: "The page changed while I moved this; move it again",
    say: (_at, v) =>
      `${String(v["kind"])} ${formatQuoted(String(v["verb"]))} on ${formatQuoted(String(v["widget"]))} was made on r${String(v["revision"])}, and r${String(v["newest"])} authors ${formatQuoted(String(v["container"]))} differently`,
  },
  "stale-decision": {
    keeps: GUARANTEES.asSeen,
    person: "The agent has rewritten this; try again on the latest version",
    say: (_at, v) =>
      `${String(v["kind"])} ${formatQuoted(String(v["verb"]))} on ${formatQuoted(String(v["widget"]))} was made on r${String(v["revision"])}, and a revision since invalidated ${(v["invalidated"] as ReadonlyArray<string>).join(", ")}`,
  },
  "unread-action": {
    keeps: GUARANTEES.asSeen,
    person: "Changed elsewhere",
    say: (_at, v) => `${String(v["widget"])} has a newer action this one hadn't read`,
  },
  "left-out-widget": {
    keeps: GUARANTEES.asSeen,
    person: "No longer on the page",
    say: (_at, v) =>
      `${String(v["kind"])} ${formatQuoted(String(v["verb"]))} on ${formatQuoted(String(v["widget"]))} was made on r${String(v["revision"])}, and r${String(v["newest"])} holds no such widget`,
  },
  "item-unbound-source": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `item anchor source ${formatQuoted(String(v["source"]))} is not bound by element ${formatQuoted(String(v["element"]))}`,
  },
  "item-unsupplied-source": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `item anchor source ${formatQuoted(String(v["source"]))} has never been supplied to this page`,
  },
  "item-undrawn-source": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `item anchor names what source ${formatQuoted(String(v["source"]))} holds now, an error rather than a value #${String(v["element"])} could draw: ${String(v["why"])}`,
  },
  "hold-target": {
    keeps: GUARANTEES.admits,
    say: () =>
      "comment holds must name the widget on the page that its anchor names, with no passage, item or part",
  },
  "part-with-passage": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `visual part ${formatQuoted(String(v["part"]))} names a box rather than a passage, so its anchor cannot also carry a quote or an item`,
  },
  "undeclared-part": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `visual part ${formatQuoted(String(v["part"]))} is not declared on element ${formatQuoted(String(v["element"]))}; ${admittedParts(v["prefixes"] as ReadonlyArray<string>)}`,
  },
  "unknown-parent": {
    keeps: GUARANTEES.admits,
    say: (_at, v) => `unknown parent ${formatQuoted(String(v["parent"]))}`,
  },
  "withdrawn-parent": {
    keeps: GUARANTEES.withdrawn,
    person: "The message this answers was deleted",
    say: (_at, v) => `parent ${formatQuoted(String(v["parent"]))} has been withdrawn`,
  },
  "unknown-message": {
    keeps: GUARANTEES.admits,
    say: (_at, v) => `unknown message ${formatQuoted(String(v["message"]))}`,
  },
  "foreign-message": {
    keeps: GUARANTEES.ownVoice,
    say: (_at, v) =>
      `message ${formatQuoted(String(v["message"]))} is not ${String(v["author"])}-authored`,
  },
  "wordless-message": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `message ${formatQuoted(String(v["message"]))} has no words to revise`,
  },
  "withdrawn-message": {
    keeps: GUARANTEES.withdrawn,
    person: "The message was deleted",
    say: (_at, v) => `message ${formatQuoted(String(v["message"]))} has been withdrawn`,
  },
  "stale-edit": {
    keeps: GUARANTEES.asSeen,
    person: "The message changed while I edited it; edit it again",
    say: (_at, v) =>
      `edit of ${formatQuoted(String(v["message"]))} was written over ${formatQuoted(String(v["base"]))}, and ${formatQuoted(String(v["latest"]))} has since revised it`,
  },
  "edited-message": {
    keeps: GUARANTEES.asSeen,
    person: "The message has been edited since",
    say: (_at, v) => `message ${formatQuoted(String(v["message"]))} has a later edit`,
  },
  "unchanged-edit": {
    keeps: GUARANTEES.edited,
    say: (_at, v) =>
      `edit of ${formatQuoted(String(v["message"]))} says what the message already says`,
  },
  "missing-thread": {
    keeps: GUARANTEES.admits,
    person: "The comment that started this thread was deleted",
    say: (_at, v) => `unknown thread ${formatQuoted(String(v["thread"]))}`,
  },
  "summary-endpoints": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `--from ${formatQuoted(String(v["from"]))} and --through ${formatQuoted(String(v["through"]))} must each name a message of the same thread, and none the user deleted`,
  },
  "summary-order": {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `summary's \`from\` ${formatQuoted(String(v["from"]))} comes after its \`through\` ${formatQuoted(String(v["through"]))} in thread order`,
  },
  "unknown-content-version": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      `${formatQuoted(String(v["version"]))} is not a content version of agent message ${formatQuoted(String(v["message"]))}`,
  },
  "unknown-undo": {
    keeps: GUARANTEES.names,
    say: (_at, v) => `unknown undoes ${formatQuoted(String(v["undoes"]))}`,
  },
  "foreign-event": {
    keeps: GUARANTEES.ownVoice,
    say: (_at, v) =>
      `${String(v["target"])} ${String(v["undoes"])} is not the user's own event`,
  },
  "withdrawn-event": {
    keeps: GUARANTEES.once,
    person: "This has already been undone",
    say: (_at, v) => `${String(v["undoes"])} has already been withdrawn`,
  },
  "ran-script": {
    keeps: GUARANTEES.admits,
    person: "This has already started, so it can't be undone",
    say: (_at, v) =>
      `${String(v["undoes"])} ran a package's script, which an undo doesn't take back`,
  },
  unundoable: {
    keeps: GUARANTEES.admits,
    say: (_at, v) =>
      `${String(v["target"])} events cannot be withdrawn (the kinds that can are ${(v["undoable"] as ReadonlyArray<string>).join(", ")})`,
  },
  "unknown-parent-task": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      `${formatQuoted(String(v["parent"]))} is not a task you opened on this page; --parent takes the \`id\` that \`leaf task create\` or \`leaf thread reply --task\` printed`,
  },
  "not-pending-start": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      `${formatQuoted(String(v["item"]))} is not an open task of yours; pass the id a delivered update or \`leaf task create\` gave you. To show work that goes on after you have answered, open a task: \`leaf task create <page> <thread> --title "<the task>" --status running --text "<what you are doing>"\``,
  },
  "update-status": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      v["press"] === true
        ? `${formatQuoted(String(v["item"]))} is a press on a page widget, whose task only \`done\` ends; settle it with \`leaf task status <page> ${shellJoin(String(v["item"]), "done")}\` or mark it running with \`leaf task status <page> ${shellJoin(String(v["item"]), "running", "--text")} "<what you are doing>"\``
        : `${formatQuoted(String(v["item"]))} is an update from the user, whose task only a reply ends: \`leaf thread reply\` with the \`answer.ref\` its delivery gives. Until then, mark it running with \`leaf task status <page> ${shellJoin(String(v["item"]), "running", "--text")} "<what you are doing>"\``,
  },
  "not-pending-update": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      `${formatQuoted(String(v["item"]))} is not a press on a page widget you owe an answer (it was already settled, superseded, withdrawn, or needs no answer); check \`leaf page state <page>\` for what is owed now`,
  },
  "unasked-question": {
    keeps: GUARANTEES.askedAgain,
    say: (_at, v) =>
      `no message in this thread asks the question ${formatQuoted(String(v["question"]))}; --question takes an id from the delivery's \`settled\` or \`leaf page state\`, and without an id it asks a new question`,
  },
  "ended-task": {
    keeps: GUARANTEES.ended,
    say: (_at, v) =>
      `task ${formatQuoted(String(v["task"]))} has already ended (${String(v["state"])})`,
  },
  "unknown-task": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      `no task ${formatQuoted(String(v["task"]))} on this page; an update you have answered is settled and needs nothing more, a question ends with its thread or widget, and \`leaf page state <page>\` lists the open tasks`,
  },
  "unknown-gate-target": {
    keeps: GUARANTEES.names,
    say: (_at, v) =>
      `${formatQuoted(String(v["target"]))} is not a question on this page; pass a question's id, such as \`widget:<id>\`, from \`leaf page state\``,
  },
} satisfies Record<string, AdmissionTemplate>;

export type AdmissionFindingCode = keyof typeof ADMISSION_TEMPLATES;

export type AdmissionFinding = StructuredFinding;

export const makeFinding = (
  code: AdmissionFindingCode,
  values: Readonly<Record<string, unknown>> = {},
  at = "",
): StructuredFinding => {
  const template = ADMISSION_TEMPLATES[code];
  const said = template.say(at, values);
  return {
    code,
    severity: "error",
    refuses: true,
    ...(at.length > 0 ? { at } : {}),
    values: { ...values },
    said,
    keeps: template.keeps,
    text: formatFindingText(said, template.keeps),
  };
};

/** The words for the person whose act `finding` refused, without the agent's guarantee. */
export const personWords = (finding: StructuredFinding): string => {
  const templates: Readonly<Record<string, AdmissionTemplate>> = ADMISSION_TEMPLATES;
  return templates[finding.code]?.person ?? finding.said;
};

export const withFindingValues = (
  finding: StructuredFinding,
  extra: Readonly<Record<string, unknown>>,
): StructuredFinding => {
  if (!Object.hasOwn(ADMISSION_TEMPLATES, finding.code)) {
    return {
      ...finding,
      values: { ...(finding.values ?? {}), ...extra },
    };
  }
  return makeFinding(
    finding.code as AdmissionFindingCode,
    { ...(finding.values ?? {}), ...extra },
    finding.at ?? "",
  );
};

/** The refusal of `event`, for the reason that `finding` gives. */
export const eventRefused = (
  finding: StructuredFinding,
  event: Readonly<Record<string, unknown>>,
): RefusedError => {
  const found = withFindingValues(finding, { kind: event["kind"] });
  return new RefusedError({ reason: found.text, findings: [found] });
};

// --- Static source & markup check findings (typed template inference) ---

const defineTemplate = <V extends object>(
  say: (at: string, v: V, nested?: ReadonlyArray<StructuredFinding>) => string,
  keeps?: string,
) => ({ say, ...(keeps !== undefined ? { keeps } : {}) });

const CHECK_TEMPLATES = {
  "no-source": defineTemplate(
    (_at, v: { readonly path: string }) => `no ${v.path}; write index.html first`,
    GUARANTEES.serves,
  ),
  "skipped-log-lines": defineTemplate(
    (_at, v: { readonly path: string; readonly lines: ReadonlyArray<number> }) =>
      `${v.path} holds no event Leaf can read at line ${v.lines.join(", ")}; \`sed -n <line>p\` shows it`,
  ),
  "not-utf8": defineTemplate(
    (_at, v: { readonly path: string; readonly error: string }) =>
      `${v.path} is not UTF-8: ${v.error}`,
    GUARANTEES.serves,
  ),
  "sample-history": defineTemplate(
    (_at, v: FixtureValues & { readonly error: string }) =>
      `${fixturePrefix(v)} must name one inline script here holding a JSON array of events: ${v.error}`,
    GUARANTEES.sampled,
  ),
  "fixture-ts": defineTemplate(
    (_at, v: FixtureValues) =>
      `${fixturePrefix(v)}ts must be an ISO timestamp with a time zone`,
    GUARANTEES.sampled,
  ),
  "fixture-id-repeated": defineTemplate(
    (_at, v: FixtureValues & { readonly id: string }) =>
      `${fixturePrefix(v)}event id ${formatQuoted(v.id)} already exists`,
    GUARANTEES.sampled,
  ),
  "fixture-media": defineTemplate(
    (_at, v: FixtureValues, nested) =>
      `${fixturePrefix(v)}${(nested ?? []).map((f) => f.said).join("; ")}`,
    GUARANTEES.sampled,
  ),
  "fixture-markup": defineTemplate(
    (_at, v: FixtureValues & { readonly kind: string }, nested) =>
      `${fixturePrefix(v)}${v.kind} markup doesn't validate:\n${(nested ?? []).map((f) => `  - ${f.said}`).join("\n")}`,
    GUARANTEES.sampled,
  ),
  "fixture-event": defineTemplate(
    (_at, v: FixtureValues, nested) =>
      `${fixturePrefix(v)}${(nested ?? []).map((f) => f.said).join("; ")}`,
    GUARANTEES.sampled,
  ),
  "fixture-refused": defineTemplate(
    (_at, v: FixtureValues & { readonly error: string }) =>
      `${fixturePrefix(v)}${v.error}`,
    GUARANTEES.sampled,
  ),
  "head-count": defineTemplate(
    (_at, v: { readonly lines: ReadonlyArray<number> }) =>
      "the page must have one explicit <head>, first inside <html>; " +
      (v.lines.length === 1
        ? `the one at line ${v.lines[0]} comes after a tag or text that already opened the head or body`
        : `found ${foundAt(v.lines)}`),
    GUARANTEES.serves,
  ),
  "body-count": defineTemplate(
    (_at, v: { readonly lines: ReadonlyArray<number> }) =>
      `the page must have one explicit <body>; found ${foundAt(v.lines)}`,
    GUARANTEES.serves,
  ),
  unclosed: defineTemplate(
    (
      _at,
      v: {
        readonly elements: ReadonlyArray<{
          readonly tag: string;
          readonly line: number;
        }>;
      },
    ) =>
      "unclosed tags: " +
      v.elements.map((e) => `<${e.tag}> (line ${e.line})`).join(", ") +
      "; close each before its parent ends. A block such as a <pre> ends a <p> it stands in, and Markdown puts a message's tag in a <p> unless it is alone on its line",
    GUARANTEES.shows,
  ),
  "self-closing": defineTemplate(
    (at, v: { readonly line: number }) =>
      `${at.slice(0, -1)}/> at line ${v.line} is self-closing: HTML ignores the slash and the element would swallow what follows \u2014 write ${at.slice(0, -1)} \u2026></${at.slice(1, -1)}>`,
    GUARANTEES.shows,
  ),
  "split-pre": defineTemplate(
    (at, v: { readonly line: number; readonly block: string }) =>
      `${at} holds a <${v.block}> at line ${v.line}: a blank line inside a block of HTML ends the block, and Markdown read the lines after it as Markdown. Start the <pre> on its own line after a blank line, or write its text in a Markdown fence`,
    GUARANTEES.shows,
  ),
  "message-script-body": defineTemplate(
    (at, v: { readonly line: number }) =>
      `${lineAt(at, v.line)}: a thread message can't hold a <script type="text/plain"> body, since Markdown inserts tags into its text at line breaks; put ${at} alone on its line, then the body in a <pre> with & < > escaped`,
    GUARANTEES.shows,
  ),
  "unnamed-sample": defineTemplate(
    (_at, v: { readonly line: number }) =>
      `<template data-sample> at line ${v.line}: needs a stable id`,
    GUARANTEES.opens,
  ),
  "document-declaration": defineTemplate(
    (at, v: { readonly line: number }) =>
      `${lineAt(at, v.line)} declares the document's ${DECLARES[at] ?? at}; remove it` +
      (at === "<script>"
        ? ", and import a file under page/ by its path, or a package by its full http(s) URL (such as https://esm.sh/NAME)"
        : at === "<base>"
          ? ", and write out in full each URL and link it completed"
          : ""),
    GUARANTEES.serves,
  ),
  "allocation-value": defineTemplate(
    (
      at,
      v: {
        readonly line: number;
        readonly attr: string;
        readonly value: string;
        readonly allowed: ReadonlyArray<string>;
      },
    ) =>
      `${bearing(at, v.attr, v.line, jsonValue(v.value))} has an invalid value; expected one of ${v.allowed.join(", ")}`,
    GUARANTEES.laysOut,
  ),
  "duplicate-ids": defineTemplate(
    (_at, v: { readonly ids: ReadonlyArray<string> }) =>
      `duplicate ids: ${jsonValue(v.ids)}`,
    GUARANTEES.oneId,
  ),
  "reserved-ids": defineTemplate(
    (_at, v: { readonly ids: ReadonlyArray<string> }) =>
      `ids in the runtime's own lf- namespace: ${jsonValue(v.ids)}; rename each so it doesn't start with lf-`,
    GUARANTEES.runtimeNames,
  ),
  "reserved-markers": defineTemplate(
    (at, v: { readonly line: number; readonly markers: ReadonlyArray<string> }) =>
      `${at} at line ${v.line} wears names only Leaf's runtime writes (${v.markers.join(", ")}); take each off, or rename one of your own so it doesn't start with lf- or data-lf-. The .lf- classes a page may use are keys of \`leaf page reference <page>\``,
    GUARANTEES.runtimeNames,
  ),
  "ids-taken-by-events": defineTemplate(
    (_at, v: { readonly ids: ReadonlyArray<string> }) =>
      `ids the page's log already gives its events: ${jsonValue(v.ids)}`,
    GUARANTEES.oneId,
  ),
  "ids-taken-by-messages": defineTemplate(
    (_at, v: { readonly ids: ReadonlyArray<string> }) =>
      `ids already taken by message markup: ${jsonValue(v.ids)}`,
    GUARANTEES.oneId,
  ),
  "ids-taken": defineTemplate(
    (_at, v: { readonly ids: ReadonlyArray<string> }) =>
      `ids already taken by the page or an earlier message: ${jsonValue(v.ids)}`,
    GUARANTEES.oneId,
  ),
  "unknown-widget": defineTemplate(
    (at, v: { readonly line: number; readonly packages?: ReadonlyArray<string> }) =>
      `${lineAt(at, v.line)}: unknown widget \u2014 not in the page's registry` +
      (v.packages !== undefined && v.packages.length > 0
        ? `; run \`leaf page init <page>\` with ${v.packages.map((n) => `\`--package ${n}\``).join(" or ")} and the page's own packages (\`$layer.packages\` in \`leaf page reference <page>\`), since init replaces them`
        : ""),
    GUARANTEES.shows,
  ),
  "attribute-schema": defineTemplate(
    (
      at,
      v: WidgetHintValues & {
        readonly line: number;
        readonly reason: string;
        readonly [key: string]: unknown;
      },
    ) => `${lineAt(at, v.line)}: ${v.reason}${widgetHint(v)}`,
    GUARANTEES.shows,
  ),
  "member-record-slot": defineTemplate(
    (
      at,
      v: {
        readonly line: number;
        readonly attr: string;
        readonly value_verb: string;
        readonly owner: string;
        readonly owner_verb: string;
      },
    ) =>
      `${lineAt(at, v.line)}: its verb \`${v.value_verb}\` and #${v.owner}'s verb \`${v.owner_verb}\` both write its attribute \`${v.attr}\`; have one of them record another attribute`,
    GUARANTEES.decides,
  ),
  "not-member": defineTemplate(
    (
      at,
      v: WidgetHintValues & {
        readonly line: number;
        readonly owners: ReadonlyArray<string>;
        readonly parent: string | null;
      },
    ) =>
      `${lineAt(at, v.line)}: must be a direct member of ${v.owners.map((o) => `<${o}>`).join(" or ")}` +
      (v.parent ? `, found <${v.parent}>` : "") +
      widgetHint(v),
    GUARANTEES.shows,
  ),
  "content-empty": defineTemplate(
    (at, v: WidgetHintValues & { readonly line: number }) =>
      `${lineAt(at, v.line)}: takes no content \u2014 write ${at.slice(0, -1)} \u2026></${at.slice(1, -1)}>${widgetHint(v)}`,
    GUARANTEES.shows,
  ),
  "data-body": defineTemplate(
    (
      at,
      v: WidgetHintValues & {
        readonly line: number;
        readonly children: ReadonlyArray<string>;
        readonly bound: boolean;
      },
    ) =>
      `${lineAt(at, v.line)}: ` +
      (v.bound
        ? 'its bound input supplies the text, so it holds no <pre> or <script type="text/plain">'
        : 'its body is one <pre> (escape < and >) or <script type="text/plain"> holding the text') +
      ", found " +
      (v.children.map((c) => `<${c}>`).join(", ") || "neither") +
      widgetHint(v),
    GUARANTEES.shows,
  ),
  "text-outside-pre": defineTemplate(
    (at, v: { readonly line: number }) =>
      `${lineAt(at, v.line)}: text outside its body (<pre> or <script type="text/plain">) \u2014 the whole body goes inside it`,
    GUARANTEES.shows,
  ),
  "stray-members": defineTemplate(
    (
      at,
      v: {
        readonly line: number;
        readonly admits: ReadonlyArray<string>;
        readonly found: ReadonlyArray<string>;
      },
    ) =>
      `${lineAt(at, v.line)}: admits only ${jsonValue(v.admits)} members, found ${jsonValue(v.found)}`,
    GUARANTEES.shows,
  ),
  "loose-text": defineTemplate(
    (at, v: { readonly line: number }) =>
      `${lineAt(at, v.line)}: loose text between its members isn't allowed`,
    GUARANTEES.shows,
  ),
  "unnamed-question": defineTemplate(
    (
      at,
      v: {
        readonly line: number;
        readonly groups: ReadonlyArray<string>;
        readonly group?: string;
      },
    ) =>
      `${lineAt(at, v.line)}: asks the user, but ` +
      (v.group !== undefined
        ? `${v.group} round it has no name; open it with a heading or give it a label`
        : `no group round it names its question; write its premise and this widget in ${questionGroups(v.groups)}, opening with a heading or carrying a label`) +
      " asking the question",
    GUARANTEES.asks,
  ),
  "unknown-reference": defineTemplate(
    (
      at,
      v: { readonly line: number; readonly attr: string; readonly target: string },
    ) =>
      `${lineAt(at, v.line)}: ${v.attr}="${v.target}" names no element in this document`,
    GUARANTEES.refers,
  ),
  "output-contract": defineTemplate(
    (
      at,
      v: {
        readonly line: number;
        readonly input: string;
        readonly target: string;
        readonly outputs: ReadonlyArray<string>;
        readonly contract: string;
      },
    ) =>
      `${lineAt(at, v.line)}: input ${formatQuoted(v.input)} reads the one output of ${formatQuoted(v.target)} with contract ${formatQuoted(v.contract)}, and it declares ${v.outputs.map(formatQuoted).join(", ") || "none"}`,
    GUARANTEES.data,
  ),
  "unknown-command": defineTemplate(
    (at, v: { readonly line: number; readonly command: string }) =>
      `${lineAt(at, v.line)}: command="${v.command}" is neither one of HTML's commands nor a custom command, which starts with --, so the button would do nothing`,
    GUARANTEES.refers,
  ),
  "empty-suggestion": defineTemplate(
    (at, v: { readonly line: number }) =>
      `${lineAt(at, v.line)}: needs a <lf-old> (what it replaces), a <lf-new> (what it proposes), or both`,
    GUARANTEES.answerable,
  ),
  "unknown-thread": defineTemplate(
    (at, v: { readonly line: number; readonly resolves: string }) =>
      `${lineAt(at, v.line)}: resolves=${formatQuoted(v.resolves)} names no thread in this document, so deciding it closes no thread`,
  ),
  "unknown-goal": defineTemplate(
    (at, v: { readonly line: number; readonly goal: string }) =>
      `${lineAt(at, v.line)}: goal=${formatQuoted(v.goal)} names no task you opened on this page, so its question stands under no goal; \`goal\` takes the \`id\` that \`leaf task create\` or \`leaf thread reply --task\` printed`,
  ),
  "contract-conflict": defineTemplate(
    (_at, v: DataBindingConflict) =>
      `source ${formatQuoted(v.source)} is bound to both contract ${formatQuoted(v.first.contract)} at ${formatSite(v.first)} and contract ${formatQuoted(v.then.contract)} at ${formatSite(v.then)}; use a new source id for the new meaning`,
    GUARANTEES.data,
  ),
  "message-style": defineTemplate(
    (_at, _v: Record<string, never>) =>
      "<style> in message markup becomes a stylesheet of the whole document it is put into; take it out, since a message is drawn in the page's theme",
    GUARANTEES.unstyled,
  ),
  "message-stylesheet": defineTemplate(
    (_at, _v: Record<string, never>) =>
      "<link rel=stylesheet> in message markup dresses the whole document it is put into; take it out, since a message is drawn in the page's theme",
    GUARANTEES.unstyled,
  ),
  "sample-loop": defineTemplate(
    (_at, v: { readonly samples: ReadonlyArray<string>; readonly thread: string }) =>
      `sample ${jsonValue(v.samples)} selects thread ${formatQuoted(v.thread)}, which holds this message, so its child would hold the same sample again; select other threads`,
    GUARANTEES.serves,
  ),
  "source-not-activated": defineTemplate(
    (_at, v: { readonly page: string; readonly error: string }) =>
      `the saved index.html isn't live, so the page shows its last valid save, if any: ${v.error}. \`${shellJoin("leaf", "page", "check", v.page)}\` checks it again`,
  ),
  "unplaced-quote": defineTemplate(
    (
      _at,
      v: {
        readonly element: string | null;
        readonly quote: string;
        readonly found: number;
      },
    ) =>
      `Leaf's reading of the page's files finds ${formatQuoted(v.quote)}` +
      (!v.found ? " nowhere" : ` ${v.found} times`) +
      (v.element ? ` in #${v.element}` : "") +
      (v.found
        ? ", so unless"
        : "; if your message says that you wrote those words, your edit missed: make it, " +
          "and correct the message. Unless") +
      " the page as drawn shows it once, the thread stands " +
      (v.element
        ? `on #${v.element} as a whole, with the quote above its messages`
        : "in Threads, on no passage"),
  ),
  "inert-allocation": defineTemplate(
    (
      at,
      v: {
        readonly line: number;
        readonly attr: string;
        readonly value: string;
        readonly holds: "flow" | "content";
      },
    ) =>
      `${bearing(at, v.attr, v.line, jsonValue(v.value))} has no effect: ` +
      (v.holds === "flow"
        ? "the element takes no width of its own, so put it on the block inside that needs the room"
        : "only a block inside body, other than main, takes it, so put it on the block that needs it"),
  ),
  "literal-markdown": defineTemplate(
    (_at, v: { readonly elements: ReadonlyArray<AuthoredBlock> }) =>
      `Markdown shown as typed \u2014 HTML reads no Markdown, so the page shows the backticks, ** or brackets of a code span, bold or link in ${authoredBlocks(v.elements)}; write each as <code>, <strong> or <a href>, or, where the syntax is itself the text, put it in <code>, <samp> or <pre>`,
  ),
  "formula-refused": defineTemplate(
    (
      _at,
      v: {
        readonly formulas: ReadonlyArray<{
          readonly line: number;
          readonly reason: string;
        }>;
      },
    ) =>
      `Temml refuses a formula, so its LaTeX shows as written: ${v.formulas
        .map(({ line, reason }) => `<code> (line ${line}), ${reason}`)
        .join("; ")}`,
  ),
  "formula-numbers": defineTemplate(
    (_at, v: { readonly elements: ReadonlyArray<AuthoredBlock> }) =>
      `a number LaTeX gives by itself starts again at (1) in each formula, so a number in ${authoredBlocks(v.elements)} stands on another equation too; write each as \\tag{n}, which also shows you the number the user reads`,
  ),
  "formula-references": defineTemplate(
    (_at, v: { readonly elements: ReadonlyArray<AuthoredBlock> }) =>
      `\\ref and \\eqref draw nothing in ${authoredBlocks(v.elements)}; write the number in words, as a link to the formula's id`,
  ),
  "dead-link": defineTemplate(
    (
      _at,
      v: {
        readonly links: ReadonlyArray<{ readonly href: string; readonly line: number }>;
      },
    ) =>
      `links that open nothing, since the page holds no such file: ${v.links
        .map(({ href, line }) => `${formatQuoted(href)} (line ${line})`)
        .join(", ")}; put each file under page/ and link it as /page/…, link its ` +
      "address on the web, or, for the page itself, link ./",
  ),
  "unpointable-section": defineTemplate(
    (_at, v: { readonly elements: ReadonlyArray<AuthoredBlock> }) =>
      `unpointable \u2014 a reader cannot point at a whole section with no id: ${authoredBlocks(v.elements)}; give each an id`,
  ),
  unpointable: defineTemplate(
    (_at, v: { readonly elements: ReadonlyArray<AuthoredBlock> }) =>
      `unpointable \u2014 these blocks have no id, nor does anything enclosing them, so element selection has no target: ${authoredBlocks(v.elements)}; give each its own id`,
  ),
  "unpointable-wide": defineTemplate(
    (_at, v: { readonly elements: ReadonlyArray<AuthoredBlock> }) =>
      `unpointable \u2014 a comment aimed at a block with no id lands on the whole of the element named: ${authoredBlocks(v.elements)}; give each block its own id`,
  ),
  "no-data": defineTemplate(
    (at, v: { readonly line: number; readonly source: string }) =>
      `${lineAt(at, v.line)} has no data: ${formatQuoted(v.source)} holds no value; \`${shellJoin("leaf", "data", "set", "PAGE", v.source)}\` stores one`,
  ),
  "unreadable-data": defineTemplate(
    (_at, v: { readonly source: string; readonly error: string }) =>
      `data source ${formatQuoted(v.source)} is unreadable: ${v.error}`,
  ),
  "relocated-anchor": defineTemplate(
    (_at, v: MovedThread) =>
      `the words open thread ${v.thread} quotes are gone, so it ` +
      (movedOnto(v) !== null
        ? `stands on ${movedOnto(v)}, which needs no message only to place it; your next reply in words in it has to say where it stands now: ${PLACEMENTS}`
        : "stands in Threads, off the page; your next reply in it places it again with --quote or --element"),
  ),
  "dropped-quote": defineTemplate(
    (
      _at,
      v: {
        readonly thread: string;
        readonly element: string;
        readonly quote: string;
      },
    ) =>
      `Leaf's reading of the data #${v.element} draws doesn't find ${formatQuoted(v.quote)}, which open thread ${v.thread} quotes; if a change rewrote or cut those words, place the thread with a reply in it: ${PLACEMENTS}`,
  ),
  "covered-rewrite": defineTemplate(
    (
      _at,
      v: {
        readonly element: string;
        readonly marked: boolean;
        readonly page: string;
      },
    ) =>
      `the page doesn't show your new words in #${v.element}, because the user's own edit of it stands; if they asked for these words, then once that edit has been delivered to you, write them into the user's text and ` +
      (v.marked
        ? `mark it \`invalidated\` afresh: it still carries the mark of an earlier revision, so take that off, run \`${shellJoin("leaf", "page", "state", v.page)}\`, then add it back`
        : "mark it `invalidated`"),
  ),
  "stopped-actions": defineTemplate(
    (
      _at,
      v: { readonly element: string; readonly verb: string; readonly count: number },
    ) =>
      `${v.count} of the user's \`${v.verb}\` actions in #${v.element} no longer count, because its widget no longer declares that verb as they were recorded; put the verb and its fields back, or tell the user what they'll have to do again`,
  ),
  "unplaced-moves": defineTemplate(
    (
      _at,
      v: {
        readonly element: string;
        readonly place: string;
        readonly units: ReadonlyArray<string>;
      },
    ) =>
      `the user moved ${v.units.map((unit) => `#${unit}`).join(", ")} to #${v.place} in #${v.element}, which the page no longer has, so each goes back to where your HTML has it; put #${v.place} back, write each where they would want it now, or tell them`,
  ),
  "unplaced-picks": defineTemplate(
    (
      _at,
      v: {
        readonly element: string;
        readonly picks: Readonly<Record<string, string>>;
      },
    ) =>
      `the user picked ${Object.entries(v.picks)
        .map(([id, name]) => `\u201c${name}\u201d (#${id})`)
        .join(
          ", ",
        )} in #${v.element}, which the page no longer has; it still shows what they picked, by that name and as no longer offered, and asks them again where they picked nothing else. Where you only renamed an option, give it its old id back`,
  ),
  "another-leaf-serving": defineTemplate(
    (
      _at,
      v: {
        readonly page: string;
        readonly path: unknown;
        readonly commit?: unknown;
        readonly installed?: unknown;
      },
    ) =>
      `${v.page}'s server runs the Leaf at ${v.path}` +
      (v.commit !== undefined
        ? ` (${v.commit})`
        : v.installed !== undefined
          ? ` (installed ${v.installed})`
          : "") +
      `, not this one, so the user's tab may not draw what this Leaf checked; if the page needs something that Leaf lacks, \`${shellJoin("leaf", "server", "start", v.page)}\` restarts it on this one, which reloads the page under the user`,
  ),
} as const;

export type CheckFindingCode = keyof typeof CHECK_TEMPLATES;
export type CheckFindingValues<K extends CheckFindingCode> = Parameters<
  (typeof CHECK_TEMPLATES)[K]["say"]
>[1];

export const makeCheckFinding = <K extends CheckFindingCode>(
  code: K,
  at: string,
  values: CheckFindingValues<K>,
  options?: {
    readonly samples?: ReadonlyArray<string | null>;
    readonly nested?: ReadonlyArray<StructuredFinding>;
  },
): StructuredFinding => {
  const template = CHECK_TEMPLATES[code] as {
    readonly keeps?: string;
    readonly say: (
      at: string,
      v: CheckFindingValues<K>,
      nested?: ReadonlyArray<StructuredFinding>,
    ) => string;
  };
  const samples =
    options?.samples !== undefined && options.samples.length > 0
      ? [...options.samples]
      : undefined;
  const said = `${formatSamplePrefix(samples)}${template.say(at, values, options?.nested)}`;
  const refuses = template.keeps !== undefined;
  const recordValues = values as Readonly<Record<string, unknown>>;
  return {
    code,
    severity: refuses ? "error" : "warning",
    refuses,
    ...(at.length > 0 ? { at } : {}),
    values: { ...recordValues },
    ...(samples !== undefined ? { samples } : {}),
    said,
    ...(template.keeps !== undefined ? { keeps: template.keeps } : {}),
    text: formatFindingText(said, template.keeps),
  };
};

export const conflictToCheckFinding = (
  conflict: DataBindingConflict,
): StructuredFinding => makeCheckFinding("contract-conflict", "", conflict);

/** Prepend a live sample's template id chain to a finding's `said` and `text`. */
export const withCheckSamples = (
  finding: StructuredFinding,
  samples: ReadonlyArray<string | null>,
): StructuredFinding => {
  if (samples.length === 0) return finding;
  const nextSamples = [...samples, ...(finding.samples ?? [])];
  const said = `${formatSamplePrefix(samples)}${finding.said}`;
  return {
    ...finding,
    samples: nextSamples,
    said,
    text: formatFindingText(said, finding.keeps),
  };
};

export class CheckRejectedError extends Schema.TaggedError<
  CheckRejectedError,
  { readonly brand: unique symbol }
>()("CheckRejectedError", {
  findings: Schema.Array(StructuredFindingSchema),
}) {
  override get message(): string {
    return formatFindingsMessage(this.findings);
  }
}
