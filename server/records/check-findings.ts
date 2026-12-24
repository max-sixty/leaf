/**
 * Structured findings emitted by static source checks, markup checks, sample
 * history validation, and command notes.
 *
 * Each finding code declares its typed value payload, refusal guarantee clause
 * (`refused so that …`), sample path prefixing (`sample '<id>': …`), and JSON
 * serialization (`text`, `severity`, `at`, `samples`, `values`).
 */
import { Schema } from "effect";
import type { DataBindingConflict, DataBindingConflictSeat } from "../source/data";
import { canonicalJsonString } from "../storage/records";
import { elementAt, quotePy } from "./findings";

export { elementAt, quotePy };

const GUARANTEES = {
  shows: "the user sees what the agent wrote",
  serves: "every page Leaf activates can be served and loads its runtime",
  oneId: "each id names one element for comments and commands to reach",
  runtimeNames: "the runtime's own ids and markers name only what it wrote",
  decides: "each decision the user makes is recorded and reads back as made",
  refers: "each reference a widget makes reaches the element it names",
  data: "each widget reads the data its markup names, in its declared contract",
  unstyled: "the page looks as its source says, whatever its threads hold",
  opens: "each live sample opens from the template its id names",
  laysOut:
    "Leaf and the page lay out each allocation as one of the values it takes",
  asks: "each question on the user's Questions list shows the words that ask it",
  answerable:
    "each question on the user's Questions list changes what it shows when answered",
  sampled:
    "a live sample opens with its authored history, every event one the log admits",
  selected: "the page draws with the packages it selected",
} as const;

const PLACEMENTS =
  "--quote with the words that now show the change, such as those that replaced the" +
  " thread's words or, after a cut, carry their point, --element with the element" +
  " that shows it, or --detach where nothing on the page does";

const DECLARES: Readonly<Record<string, string>> = {
  "<base>": "base URL",
  "<meta>": "HTTP headers",
  "<script>": "import map",
};

export interface BlockRef {
  readonly tag: string;
  readonly line: number;
  readonly enclosing?: string;
}

interface WidgetHintValues {
  readonly required?: ReadonlyArray<string>;
  readonly allowed?: ReadonlyArray<string>;
  readonly example?: string;
}

interface FixtureValues {
  readonly reference: string;
  readonly event?: number;
  readonly findings?: ReadonlyArray<Readonly<Record<string, unknown>>>;
}

export interface CheckFindingValuesMap {
  "no-source": { readonly path: string };
  "not-utf8": { readonly path: string; readonly error: string };
  "no-layer": { readonly page: string };
  "sample-history": FixtureValues & { readonly error: string };
  "fixture-ts": FixtureValues;
  "fixture-id-repeated": FixtureValues & { readonly id: string };
  "fixture-media": FixtureValues;
  "fixture-markup": FixtureValues & { readonly kind: string };
  "fixture-event": FixtureValues;
  "fixture-refused": FixtureValues & { readonly error: string };
  "head-count": {
    readonly tags: number;
    readonly parsed: number;
    readonly direct: number;
  };
  "body-count": { readonly tags: number };
  unclosed: {
    readonly elements: ReadonlyArray<{ readonly tag: string; readonly line: number }>;
  };
  "self-closing": { readonly line: number };
  "split-pre": { readonly line: number; readonly block: string };
  "message-script-body": { readonly line: number };
  "unnamed-sample": { readonly line: number };
  "document-declaration": { readonly line: number };
  "allocation-value": {
    readonly line: number;
    readonly attr: string;
    readonly value: string;
    readonly allowed: ReadonlyArray<string>;
  };
  "inert-allocation": {
    readonly line: number;
    readonly attr: string;
    readonly value: string;
    readonly holds: string;
  };
  "duplicate-ids": { readonly ids: ReadonlyArray<string> };
  "reserved-ids": { readonly ids: ReadonlyArray<string> };
  "reserved-markers": {
    readonly line: number;
    readonly markers: ReadonlyArray<string>;
  };
  "ids-taken-by-events": { readonly ids: ReadonlyArray<string> };
  "ids-taken-by-messages": { readonly ids: ReadonlyArray<string> };
  "ids-taken": { readonly ids: ReadonlyArray<string> };
  "unknown-widget": {
    readonly line: number;
    readonly packages?: ReadonlyArray<string>;
  };
  "attribute-schema": WidgetHintValues & {
    readonly line: number;
    readonly reason: string;
    readonly [key: string]: unknown;
  };
  "instance-contract": {
    readonly line: number;
    readonly attribute: string;
    readonly contract: string;
    readonly verb: string;
    readonly field: string;
  };
  "member-record-slot": {
    readonly line: number;
    readonly attr: string;
    readonly value_verb: string;
    readonly owner: string;
    readonly owner_verb: string;
  };
  "not-member": WidgetHintValues & {
    readonly line: number;
    readonly owners: ReadonlyArray<string>;
    readonly parent: string | null;
  };
  "content-empty": WidgetHintValues & { readonly line: number };
  "data-body": WidgetHintValues & {
    readonly line: number;
    readonly children: ReadonlyArray<string>;
    readonly bound: boolean;
  };
  "text-outside-pre": { readonly line: number };
  "stray-members": {
    readonly line: number;
    readonly admits: ReadonlyArray<string>;
    readonly found: ReadonlyArray<string>;
  };
  "loose-text": { readonly line: number };
  "unnamed-question": {
    readonly line: number;
    readonly groups: ReadonlyArray<string>;
    readonly group?: string;
  };
  "unknown-reference": {
    readonly line: number;
    readonly attr: string;
    readonly target: string;
  };
  "output-contract": {
    readonly line: number;
    readonly input: string;
    readonly target: string;
    readonly outputs: ReadonlyArray<string>;
    readonly contract: string;
  };
  "unknown-command": { readonly line: number; readonly command: string };
  "empty-suggestion": { readonly line: number };
  "unknown-thread": { readonly line: number; readonly resolves: string };
  "unknown-goal": { readonly line: number; readonly goal: string };
  "contract-conflict": DataBindingConflict;
  "message-style": Record<string, never>;
  "message-stylesheet": Record<string, never>;
  "sample-loop": {
    readonly samples: ReadonlyArray<string>;
    readonly thread: string;
  };
  "unpointable-section": { readonly elements: ReadonlyArray<BlockRef> };
  unpointable: { readonly elements: ReadonlyArray<BlockRef> };
  "unpointable-wide": { readonly elements: ReadonlyArray<BlockRef> };
  "literal-markdown": { readonly elements: ReadonlyArray<BlockRef> };
  "unreadable-data": { readonly error: string };
  "relocated-anchor": {
    readonly thread: string;
    readonly element: string | null;
  };
  "dropped-quote": {
    readonly thread: string;
    readonly element: string;
    readonly quote: string;
  };
  "covered-rewrite": {
    readonly element: string;
    readonly page: string;
    readonly marked: boolean;
  };
  "source-not-activated": { readonly error: string };
  "unplaced-quote": {
    readonly element: string | null;
    readonly quote: string;
    readonly found: number;
  };
  "part-on-whole": {
    readonly element: string;
    readonly part: string;
    readonly drew: ReadonlyArray<string>;
  };
  "unchecked-part": { readonly element: string; readonly part: string };
}

export type CheckFindingCode = keyof CheckFindingValuesMap;

const jsonInline = (value: unknown): string => canonicalJsonString(value);

const lineAt = (at: string, line: number): string => `${at} (line ${line})`;

const bearing = (
  at: string,
  attr: string,
  line: number,
  value: string,
): string => lineAt(`${at.slice(0, -1)} ${attr}=${value}>`, line);

const widgetHint = (v: WidgetHintValues): string => {
  const parts: Array<string> = [];
  if (v.required !== undefined && v.required.length > 0) {
    parts.push(`required: ${v.required.join(", ")}`);
  }
  if (v.allowed !== undefined && v.allowed.length > 0) {
    parts.push(`allowed: ${v.allowed.join(", ")}`);
  }
  if (v.example !== undefined && v.example.length > 0) {
    parts.push(`example: ${v.example}`);
  }
  return parts.length > 0 ? `; ${parts.join("; ")}` : "";
};

const formatBlocks = (elements: ReadonlyArray<BlockRef>): string => {
  const runs: Array<Array<BlockRef>> = [];
  for (const element of elements) {
    const last = runs[runs.length - 1];
    if (
      last !== undefined &&
      last[0]!.tag === element.tag &&
      last[0]!.enclosing === element.enclosing
    ) {
      last.push(element);
    } else {
      runs.push([element]);
    }
  }
  return runs
    .map((run) => {
      const first = run[0]!.line;
      const last = run[run.length - 1]!.line;
      const lines =
        first === last ? `line ${first}` : `lines ${first}\u2013${last}`;
      const count = run.length > 1 ? `${run.length} ` : "";
      const enclosing = run[0]!.enclosing;
      const within = enclosing ? ` in #${enclosing}` : "";
      return `${count}<${run[0]!.tag}> (${lines})${within}`;
    })
    .join(", ");
};

const questionGroups = (groups: ReadonlyArray<string>): string =>
  groups.map((tag) => `<${tag} id="\u2026">`).join(" or ");

const fixturePrefix = (v: FixtureValues): string => {
  const where = `data-sample-events ${quotePy(v.reference)}`;
  return v.event !== undefined ? `${where}, event ${v.event}: ` : where;
};

const formatSeat = (seat: DataBindingConflictSeat): string => {
  const doc = seat.document !== undefined ? `${seat.document} ` : "";
  const el = elementAt(seat.tag, seat.widget ?? "");
  return `${doc}${el} input \`${seat.input}\` (line ${seat.line})`;
};

type TemplateMap = {
  readonly [K in CheckFindingCode]: {
    readonly keeps?: string;
    readonly say: (
      at: string,
      v: CheckFindingValuesMap[K],
      nested?: ReadonlyArray<CheckFinding>,
    ) => string;
  };
};

const CHECK_TEMPLATES: TemplateMap = {
  // --- Source-level refusals ---
  "no-source": {
    keeps: GUARANTEES.serves,
    say: (_at, v) => `no ${v.path}; write index.html first`,
  },
  "not-utf8": {
    keeps: GUARANTEES.serves,
    say: (_at, v) => `${v.path} is not UTF-8: ${v.error}`,
  },
  "no-layer": {
    keeps: GUARANTEES.selected,
    say: (_at, v) => `${v.page} has no layer.json; run \`leaf page init\` first`,
  },

  // --- Sample history & fixture refusals ---
  "sample-history": {
    keeps: GUARANTEES.sampled,
    say: (_at, v) =>
      `${fixturePrefix(v)} must name one inline script here holding a JSON array of events: ${v.error}`,
  },
  "fixture-ts": {
    keeps: GUARANTEES.sampled,
    say: (_at, v) =>
      `${fixturePrefix(v)}ts must be an ISO timestamp with a time zone`,
  },
  "fixture-id-repeated": {
    keeps: GUARANTEES.sampled,
    say: (_at, v) =>
      `${fixturePrefix(v)}event id ${quotePy(v.id)} already exists`,
  },
  "fixture-media": {
    keeps: GUARANTEES.sampled,
    say: (_at, v, nested) =>
      `${fixturePrefix(v)}${(nested ?? []).map((f) => f.said).join("; ")}`,
  },
  "fixture-markup": {
    keeps: GUARANTEES.sampled,
    say: (_at, v, nested) =>
      `${fixturePrefix(v)}${v.kind} markup doesn't validate:\n${(nested ?? []).map((f) => `  - ${f.said}`).join("\n")}`,
  },
  "fixture-event": {
    keeps: GUARANTEES.sampled,
    say: (_at, v, nested) =>
      `${fixturePrefix(v)}${(nested ?? []).map((f) => f.said).join("; ")}`,
  },
  "fixture-refused": {
    keeps: GUARANTEES.sampled,
    say: (_at, v) => `${fixturePrefix(v)}${v.error}`,
  },

  // --- Markup structure & boundaries ---
  "head-count": {
    keeps: GUARANTEES.serves,
    say: (_at, v) =>
      `the page must have one explicit <head> directly under <html>; found ${v.tags} head tags, ${v.parsed} parsed heads, and ${v.direct} direct html heads`,
  },
  "body-count": {
    keeps: GUARANTEES.serves,
    say: (_at, v) =>
      `the page must have one explicit <body>; found ${v.tags} body tags`,
  },
  unclosed: {
    keeps: GUARANTEES.shows,
    say: (_at, v) =>
      "unclosed tags: " +
      v.elements.map((e) => `<${e.tag}> (line ${e.line})`).join(", "),
  },
  "self-closing": {
    keeps: GUARANTEES.shows,
    say: (at, v) =>
      `${at.slice(0, -1)}/> at line ${v.line} is self-closing: HTML ignores the slash and the element would swallow what follows \u2014 write ${at.slice(0, -1)} \u2026></${at.slice(1, -1)}>`,
  },
  "split-pre": {
    keeps: GUARANTEES.shows,
    say: (at, v) =>
      `${at} holds a <${v.block}> at line ${v.line}: a blank line inside a block of HTML ends the block, and Markdown read the lines after it as Markdown. Start the <pre> on its own line after a blank line, or write its text in a Markdown fence`,
  },
  "message-script-body": {
    keeps: GUARANTEES.shows,
    say: (at, v) =>
      `${lineAt(at, v.line)}: a thread message can't hold a <script type="text/plain"> body, since Markdown inserts tags into its text at line breaks; write the body in a <pre> with & < > escaped`,
  },
  "unnamed-sample": {
    keeps: GUARANTEES.opens,
    say: (_at, v) => `<template data-sample> at line ${v.line}: needs a stable id`,
  },
  "document-declaration": {
    keeps: GUARANTEES.serves,
    say: (at, v) =>
      `${lineAt(at, v.line)} declares the document's ${DECLARES[at] ?? at}; remove it` +
      (at === "<script>"
        ? ", and import a file under page/ by its path, or a package by its full http(s) URL (such as https://esm.sh/NAME)"
        : ""),
  },
  "allocation-value": {
    keeps: GUARANTEES.laysOut,
    say: (at, v) =>
      `${bearing(at, v.attr, v.line, jsonInline(v.value))} has an invalid value; expected one of ${v.allowed.join(", ")}`,
  },
  "inert-allocation": {
    say: (at, v) =>
      `${bearing(at, v.attr, v.line, jsonInline(v.value))} has no effect: ` +
      (v.holds === "flow"
        ? "the element takes no width of its own, so put it on the block inside that needs the room"
        : "only a block inside body, other than main, takes it, so put it on the block that needs it"),
  },

  // --- Ids & runtime markers ---
  "duplicate-ids": {
    keeps: GUARANTEES.oneId,
    say: (_at, v) => `duplicate ids: ${jsonInline(v.ids)}`,
  },
  "reserved-ids": {
    keeps: GUARANTEES.runtimeNames,
    say: (_at, v) => `ids in the runtime's own lf- namespace: ${jsonInline(v.ids)}`,
  },
  "reserved-markers": {
    keeps: GUARANTEES.runtimeNames,
    say: (at, v) =>
      `${at} at line ${v.line} wears the runtime's own markers (${v.markers.join(", ")}); the lf- and data-lf- namespaces are the runtime's to write, but for the classes Leaf's idioms name`,
  },
  "ids-taken-by-events": {
    keeps: GUARANTEES.oneId,
    say: (_at, v) =>
      `ids the page's log already gives its events, which a command's ID could name instead: ${jsonInline(v.ids)}`,
  },
  "ids-taken-by-messages": {
    keeps: GUARANTEES.oneId,
    say: (_at, v) => `ids already taken by message markup: ${jsonInline(v.ids)}`,
  },
  "ids-taken": {
    keeps: GUARANTEES.oneId,
    say: (_at, v) =>
      `ids already taken by the page or an earlier message: ${jsonInline(v.ids)}`,
  },

  // --- Widgets & references ---
  "unknown-widget": {
    keeps: GUARANTEES.shows,
    say: (at, v) =>
      `${lineAt(at, v.line)}: unknown widget \u2014 not in the page's registry` +
      (v.packages !== undefined && v.packages.length > 0
        ? `; add ${v.packages.map((n) => `\`--package ${n}\``).join(" or ")} to \`leaf page init\``
        : ""),
  },
  "attribute-schema": {
    keeps: GUARANTEES.shows,
    say: (at, v) => `${lineAt(at, v.line)}: ${v.reason}${widgetHint(v)}`,
  },
  "instance-contract": {
    keeps: GUARANTEES.decides,
    say: (at, v) =>
      `${at} attribute \`${v.attribute}\` names unknown data contract ${quotePy(v.contract)} for \`${v.verb}\` detail field \`${v.field}\``,
  },
  "member-record-slot": {
    keeps: GUARANTEES.decides,
    say: (at, v) =>
      `${lineAt(at, v.line)}: scalar verb \`${v.value_verb}\` and \`${v.owner}\`'s selection verb \`${v.owner_verb}\` both write attribute \`${v.attr}\``,
  },
  "not-member": {
    keeps: GUARANTEES.shows,
    say: (at, v) =>
      `${lineAt(at, v.line)}: must be a direct member of ${v.owners.map((o) => `<${o}>`).join(" or ")}` +
      (v.parent ? `, found <${v.parent}>` : "") +
      widgetHint(v),
  },
  "content-empty": {
    keeps: GUARANTEES.shows,
    say: (at, v) =>
      `${lineAt(at, v.line)}: takes no content \u2014 write ${at.slice(0, -1)} \u2026></${at.slice(1, -1)}>${widgetHint(v)}`,
  },
  "data-body": {
    keeps: GUARANTEES.shows,
    say: (at, v) =>
      `${lineAt(at, v.line)}: ` +
      (v.bound
        ? 'its bound input supplies the text, so it holds no <pre> or <script type="text/plain">'
        : 'its body is one <pre> (escape < and >) or <script type="text/plain"> holding the text') +
      ", found " +
      (v.children.map((c) => `<${c}>`).join(", ") || "nothing") +
      widgetHint(v),
  },
  "text-outside-pre": {
    keeps: GUARANTEES.shows,
    say: (at, v) =>
      `${lineAt(at, v.line)}: text outside its body (<pre> or <script type="text/plain">) \u2014 the whole body goes inside it`,
  },
  "stray-members": {
    keeps: GUARANTEES.shows,
    say: (at, v) =>
      `${lineAt(at, v.line)}: admits only ${jsonInline(v.admits)} members, found ${jsonInline(v.found)}`,
  },
  "loose-text": {
    keeps: GUARANTEES.shows,
    say: (at, v) =>
      `${lineAt(at, v.line)}: loose text between its members isn't allowed`,
  },
  "unnamed-question": {
    keeps: GUARANTEES.asks,
    say: (at, v) =>
      `${lineAt(at, v.line)}: asks the user, but ` +
      (v.group !== undefined
        ? `${v.group} round it has no name; open it with a heading or give it a label`
        : `no heading or label names its question; write its premise and this widget in ${questionGroups(v.groups)}, opening with a heading or carrying a label`) +
      " asking the question",
  },
  "unknown-reference": {
    keeps: GUARANTEES.refers,
    say: (at, v) =>
      `${lineAt(at, v.line)}: ${v.attr}="${v.target}" names no element on this page`,
  },
  "output-contract": {
    keeps: GUARANTEES.data,
    say: (at, v) =>
      `${lineAt(at, v.line)}: input ${quotePy(v.input)} reads the one output of ${quotePy(v.target)} with contract ${quotePy(v.contract)}, and it declares ${v.outputs.map(quotePy).join(", ") || "none"}`,
  },
  "unknown-command": {
    keeps: GUARANTEES.refers,
    say: (at, v) =>
      `${lineAt(at, v.line)}: command="${v.command}" is neither one of HTML's commands nor a custom command, which starts with --, so the button would do nothing`,
  },
  "empty-suggestion": {
    keeps: GUARANTEES.answerable,
    say: (at, v) =>
      `${lineAt(at, v.line)}: needs a <lf-old> (what it replaces), a <lf-new> (what it proposes), or both`,
  },
  "unknown-thread": {
    say: (at, v) =>
      `${lineAt(at, v.line)}: resolves=${quotePy(v.resolves)} names no thread in this document, so deciding it closes no thread`,
  },
  "unknown-goal": {
    say: (at, v) =>
      `${lineAt(at, v.line)}: goal=${quotePy(v.goal)} names no task you opened on this page, so its question stands under no goal; \`goal\` takes the \`id\` that \`leaf task create\` or \`leaf thread reply --task\` printed`,
  },
  "contract-conflict": {
    keeps: GUARANTEES.data,
    say: (_at, v) =>
      `source ${quotePy(v.source)} is bound to both contract ${quotePy(v.first.contract)} at ${formatSeat(v.first)} and contract ${quotePy(v.then.contract)} at ${formatSeat(v.then)}; use a new source id for the new meaning`,
  },

  // --- Message markup ---
  "message-style": {
    keeps: GUARANTEES.unstyled,
    say: () =>
      "<style> in message markup becomes a stylesheet of the whole document it is put into; a widget's look belongs in the layer's theme, beside its element declaration",
  },
  "message-stylesheet": {
    keeps: GUARANTEES.unstyled,
    say: () =>
      "<link rel=stylesheet> in message markup dresses the whole document it is put into; the page serves the one theme its layer composes",
  },
  "sample-loop": {
    keeps: GUARANTEES.serves,
    say: (_at, v) =>
      `sample ${jsonInline(v.samples)} selects thread ${quotePy(v.thread)}, which holds this message, so its child would hold the same sample again; select other threads`,
  },

  // --- Source advice & command notes ---
  "unpointable-section": {
    say: (_at, v) =>
      `unpointable \u2014 a reader cannot point at a whole section with no id: ${formatBlocks(v.elements)}; give each an id`,
  },
  unpointable: {
    say: (_at, v) =>
      `unpointable \u2014 these blocks have no id, nor does anything enclosing them, so element selection has no target: ${formatBlocks(v.elements)}; give the page's sections ids, or each block a reader may point at alone`,
  },
  "unpointable-wide": {
    say: (_at, v) =>
      `unpointable \u2014 a comment aimed at a block with no id lands on the whole of the element named: ${formatBlocks(v.elements)}; give each block its own id`,
  },
  "literal-markdown": {
    say: (_at, v) =>
      `Markdown shown as typed \u2014 HTML reads no Markdown, so the page shows the backticks, ** or brackets of a code span, bold or link in ${formatBlocks(v.elements)}; write each as <code>, <strong> or <a href>, or, where the syntax is itself the text, put it in <code>, <samp> or <pre>`,
  },
  "unreadable-data": {
    say: (_at, v) => `data source unreadable: ${v.error}`,
  },
  "relocated-anchor": {
    say: (_at, v) =>
      `open thread ${v.thread} anchor no longer resolves; its revision moves it` +
      (v.element !== null
        ? ` to element ${quotePy(v.element)}; your next reply in words in it has to say where it stands now: ${PLACEMENTS}`
        : " to a detached thread; a reply in it with --quote or --element places it again"),
  },
  "dropped-quote": {
    say: (_at, v) =>
      `Leaf's reading of the data #${v.element} draws doesn't find ${quotePy(v.quote)}, which open thread ${v.thread} quotes; if a change rewrote or cut those words, place the thread with a reply in it: ${PLACEMENTS}`,
  },
  "covered-rewrite": {
    say: (_at, v) =>
      `the page doesn't show your new words in #${v.element}, because the user's own edit of it stands; if they asked for these words, write them into the user's text and ` +
      (v.marked
        ? `mark it \`restated\` afresh: it still carries the mark of an earlier revision, so take that off, run \`leaf page state ${v.page}\`, then add it back`
        : "mark it `restated`"),
  },
  "source-not-activated": {
    say: (_at, v) =>
      `saved index.html failed activation (${v.error}); showing the last active revision (run \`leaf page check\` to inspect)`,
  },
  "unplaced-quote": {
    say: (_at, v) =>
      `Leaf's reading of the page's files finds ${quotePy(v.quote)}` +
      (!v.found ? " nowhere" : ` ${v.found} times`) +
      (v.element ? ` in #${v.element}` : "") +
      ", so unless the page as drawn shows it once, the thread stands " +
      (v.element
        ? `on #${v.element} as a whole, with the quote above its messages`
        : "in Threads, on no passage"),
  },
  "part-on-whole": {
    say: (_at, v) =>
      `#${v.element} drew no part ${quotePy(v.part)} when the page was last drawn, so the thread stands on the whole visual until the visual draws that part; it drew ${v.drew.join(", ")}`,
  },
  "unchecked-part": {
    say: (_at, v) =>
      `nothing has drawn #${v.element} as the page now stands, so Leaf didn't check part ${quotePy(v.part)}; \`leaf page state <page> ${v.element}\` draws it and lists its parts`,
  },
};

export interface CheckFinding {
  readonly code: string;
  readonly severity: "error" | "advice";
  readonly refuses: boolean;
  readonly at?: string;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly samples?: ReadonlyArray<string | null>;
  readonly said: string;
  readonly text: string;
}

const samplePrefix = (
  samples: ReadonlyArray<string | null> | undefined,
): string =>
  samples === undefined || samples.length === 0
    ? ""
    : samples.map((s) => `sample ${quotePy(s || "<unnamed>")}: `).join("");

export const makeCheckFinding = <K extends CheckFindingCode>(
  code: K,
  at: string,
  values: CheckFindingValuesMap[K],
  options?: {
    readonly samples?: ReadonlyArray<string | null>;
    readonly nested?: ReadonlyArray<CheckFinding>;
  },
): CheckFinding => {
  const template = CHECK_TEMPLATES[code];
  const samples =
    options?.samples !== undefined && options.samples.length > 0
      ? [...options.samples]
      : undefined;
  const baseSaid = template.say(at, values, options?.nested);
  const said = `${samplePrefix(samples)}${baseSaid}`;
  const refuses = template.keeps !== undefined;
  const text = refuses ? `${said} (refused so that ${template.keeps})` : said;
  const recordValues = values as Readonly<Record<string, unknown>>;
  return {
    code,
    severity: refuses ? "error" : "advice",
    refuses,
    ...(at.length > 0 ? { at } : {}),
    ...(Object.keys(recordValues).length > 0
      ? { values: { ...recordValues } }
      : {}),
    ...(samples !== undefined ? { samples } : {}),
    said,
    text,
  };
};

const REFUSED_SUFFIX_RE = / \((?:refused|fails the check) so that [^)]+\)$/;

export const conflictToCheckFinding = (
  conflict: DataBindingConflict,
): CheckFinding => makeCheckFinding("contract-conflict", "", conflict);

export const toCheckFinding = (
  raw: Readonly<{
    readonly code: string;
    readonly severity?: string;
    readonly at?: string;
    readonly values?: Readonly<Record<string, unknown>>;
    readonly samples?: ReadonlyArray<string | null>;
    readonly said?: string;
    readonly text?: string;
  }>,
): CheckFinding => {
  const severity: "error" | "advice" =
    raw.severity === "advice" ? "advice" : "error";
  const refuses = severity === "error";
  const text = raw.text ?? raw.code;
  const said = raw.said ?? text.replace(REFUSED_SUFFIX_RE, "");
  return {
    code: raw.code,
    severity,
    refuses,
    ...(raw.at !== undefined && raw.at.length > 0 ? { at: raw.at } : {}),
    ...(raw.values !== undefined && Object.keys(raw.values).length > 0
      ? { values: { ...raw.values } }
      : {}),
    ...(raw.samples !== undefined && raw.samples.length > 0
      ? { samples: [...raw.samples] }
      : {}),
    said,
    text,
  };
};

/** Prefix a finding with a live sample's template id chain. */
export const withCheckSamples = (
  finding: CheckFinding,
  samples: ReadonlyArray<string | null>,
): CheckFinding => {
  if (samples.length === 0) return finding;
  const oldPrefix = samplePrefix(finding.samples);
  const baseSaid =
    oldPrefix.length > 0 && finding.said.startsWith(oldPrefix)
      ? finding.said.slice(oldPrefix.length)
      : finding.said;
  const suffix = finding.text.startsWith(finding.said)
    ? finding.text.slice(finding.said.length)
    : "";
  const nextSaid = `${samplePrefix(samples)}${baseSaid}`;
  return {
    ...finding,
    samples: [...samples],
    said: nextSaid,
    text: `${nextSaid}${suffix}`,
  };
};

export const checkFindingJson = (
  finding: CheckFinding,
  options?: { readonly text?: boolean },
): Record<string, unknown> => {
  const includeText = options?.text ?? true;
  const out: Record<string, unknown> = {
    code: finding.code,
    severity: finding.severity,
  };
  if (finding.at !== undefined && finding.at.length > 0) out["at"] = finding.at;
  if (finding.samples !== undefined && finding.samples.length > 0) {
    out["samples"] = [...finding.samples];
  }
  if (finding.values !== undefined && Object.keys(finding.values).length > 0) {
    out["values"] = finding.values;
  }
  if (includeText) out["text"] = finding.text;
  return out;
};

export class CheckRejectedError extends Schema.TaggedError<
  CheckRejectedError,
  { readonly brand: unique symbol }
>()("CheckRejectedError", {
  findings: Schema.Array(
    Schema.declare((_: unknown): _ is CheckFinding => true),
  ),
  heading: Schema.optional(Schema.String),
}) {
  override get message(): string {
    if (this.heading !== undefined && this.heading.length > 0) {
      return `${this.heading}:\n${this.findings.map((f) => `  - ${f.text}`).join("\n")}`;
    }
    return this.findings.map((f) => f.text).join("\n");
  }
}
