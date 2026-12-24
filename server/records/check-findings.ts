/**
 * Structured findings emitted by static source checks, markup checks, sample
 * history validation, and command notes.
 *
 * Finding value types are inferred directly from `CHECK_TEMPLATES` so each
 * code's payload, wording, and guarantee clause have one canonical definition.
 */
import { Schema } from "effect";
import {
  type StructuredFinding,
  findingToJson,
  formatFindingText,
  formatQuoted,
} from "../platform/refusals";
import type { DataBindingConflict, DataBindingConflictSeat } from "../source/data";
import { canonicalJsonString } from "../storage/records";
import { elementAt } from "./findings";

export { elementAt, findingToJson, type StructuredFinding as CheckFinding };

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
  laysOut: "Leaf and the page lay out each allocation as one of the values it takes",
  asks: "each question on the user's Questions list shows the words that ask it",
  answerable:
    "each question on the user's Questions list changes what it shows when answered",
  sampled:
    "a live sample opens with its authored history, every event one the log admits",
  selected: "the page draws with the packages it selected",
} as const;

const DECLARES: Readonly<Record<string, string>> = {
  "<base>": "base URL",
  "<meta>": "HTTP headers",
  "<script>": "import map",
};

interface BlockRef {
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

const jsonInline = (value: unknown): string => canonicalJsonString(value);

const lineAt = (at: string, line: number): string => `${at} (line ${line})`;

const bearing = (at: string, attr: string, line: number, value: string): string =>
  lineAt(`${at.slice(0, -1)} ${attr}=${value}>`, line);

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
      const lines = first === last ? `line ${first}` : `lines ${first}\u2013${last}`;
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
  const where = `data-sample-events ${formatQuoted(v.reference)}`;
  return v.event !== undefined ? `${where}, event ${v.event}: ` : where;
};

const formatSeat = (seat: DataBindingConflictSeat): string => {
  const doc = seat.document !== undefined ? `${seat.document} ` : "";
  const el = elementAt(seat.tag, seat.widget ?? "");
  return `${doc}${el} input \`${seat.input}\` (line ${seat.line})`;
};

const defineTemplate = <V extends object>(
  say: (at: string, v: V, nested?: ReadonlyArray<StructuredFinding>) => string,
  keeps?: string,
) => ({ say, ...(keeps !== undefined ? { keeps } : {}) });

const CHECK_TEMPLATES = {
  // --- Source-level refusals ---
  "no-source": defineTemplate(
    (_at, v: { readonly path: string }) => `no ${v.path}; write index.html first`,
    GUARANTEES.serves,
  ),
  "not-utf8": defineTemplate(
    (_at, v: { readonly path: string; readonly error: string }) =>
      `${v.path} is not UTF-8: ${v.error}`,
    GUARANTEES.serves,
  ),
  "no-layer": defineTemplate(
    (_at, v: { readonly page: string }) =>
      `${v.page} has no layer.json; run \`leaf page init\` first`,
    GUARANTEES.selected,
  ),

  // --- Sample history & fixture refusals ---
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

  // --- Markup structure & boundaries ---
  "head-count": defineTemplate(
    (
      _at,
      v: {
        readonly tags: number;
        readonly parsed: number;
        readonly direct: number;
      },
    ) =>
      `the page must have one explicit <head> directly under <html>; found ${v.tags} head tags, ${v.parsed} parsed heads, and ${v.direct} direct html heads`,
    GUARANTEES.serves,
  ),
  "body-count": defineTemplate(
    (_at, v: { readonly tags: number }) =>
      `the page must have one explicit <body>; found ${v.tags} body tags`,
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
      v.elements.map((e) => `<${e.tag}> (line ${e.line})`).join(", "),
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
      `${lineAt(at, v.line)}: a thread message can't hold a <script type="text/plain"> body, since Markdown inserts tags into its text at line breaks; write the body in a <pre> with & < > escaped`,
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
      `${bearing(at, v.attr, v.line, jsonInline(v.value))} has an invalid value; expected one of ${v.allowed.join(", ")}`,
    GUARANTEES.laysOut,
  ),
  "inert-allocation": defineTemplate(
    (
      at,
      v: {
        readonly line: number;
        readonly attr: string;
        readonly value: string;
        readonly holds: string;
      },
    ) =>
      `${bearing(at, v.attr, v.line, jsonInline(v.value))} has no effect: ` +
      (v.holds === "flow"
        ? "the element takes no width of its own, so put it on the block inside that needs the room"
        : "only a block inside body, other than main, takes it, so put it on the block that needs it"),
  ),

  // --- Ids & runtime markers ---
  "duplicate-ids": defineTemplate(
    (_at, v: { readonly ids: ReadonlyArray<string> }) =>
      `duplicate ids: ${jsonInline(v.ids)}`,
    GUARANTEES.oneId,
  ),
  "reserved-ids": defineTemplate(
    (_at, v: { readonly ids: ReadonlyArray<string> }) =>
      `ids in the runtime's own lf- namespace: ${jsonInline(v.ids)}`,
    GUARANTEES.runtimeNames,
  ),
  "reserved-markers": defineTemplate(
    (at, v: { readonly line: number; readonly markers: ReadonlyArray<string> }) =>
      `${at} at line ${v.line} wears the runtime's own markers (${v.markers.join(", ")}); the lf- and data-lf- namespaces are the runtime's to write, but for the classes Leaf's idioms name`,
    GUARANTEES.runtimeNames,
  ),
  "ids-taken-by-events": defineTemplate(
    (_at, v: { readonly ids: ReadonlyArray<string> }) =>
      `ids the page's log already gives its events, which a command's ID could name instead: ${jsonInline(v.ids)}`,
    GUARANTEES.oneId,
  ),
  "ids-taken-by-messages": defineTemplate(
    (_at, v: { readonly ids: ReadonlyArray<string> }) =>
      `ids already taken by message markup: ${jsonInline(v.ids)}`,
    GUARANTEES.oneId,
  ),
  "ids-taken": defineTemplate(
    (_at, v: { readonly ids: ReadonlyArray<string> }) =>
      `ids already taken by the page or an earlier message: ${jsonInline(v.ids)}`,
    GUARANTEES.oneId,
  ),

  // --- Widgets & references ---
  "unknown-widget": defineTemplate(
    (at, v: { readonly line: number; readonly packages?: ReadonlyArray<string> }) =>
      `${lineAt(at, v.line)}: unknown widget \u2014 not in the page's registry` +
      (v.packages !== undefined && v.packages.length > 0
        ? `; add ${v.packages.map((n) => `\`--package ${n}\``).join(" or ")} to \`leaf page init\``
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
  "instance-contract": defineTemplate(
    (
      at,
      v: {
        readonly line: number;
        readonly attribute: string;
        readonly contract: string;
        readonly verb: string;
        readonly field: string;
      },
    ) =>
      `${at} attribute \`${v.attribute}\` names unknown data contract ${formatQuoted(v.contract)} for \`${v.verb}\` detail field \`${v.field}\``,
    GUARANTEES.decides,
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
      `${lineAt(at, v.line)}: scalar verb \`${v.value_verb}\` and \`${v.owner}\`'s selection verb \`${v.owner_verb}\` both write attribute \`${v.attr}\``,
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
      (v.children.map((c) => `<${c}>`).join(", ") || "nothing") +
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
      `${lineAt(at, v.line)}: admits only ${jsonInline(v.admits)} members, found ${jsonInline(v.found)}`,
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
        : `no heading or label names its question; write its premise and this widget in ${questionGroups(v.groups)}, opening with a heading or carrying a label`) +
      " asking the question",
    GUARANTEES.asks,
  ),
  "unknown-reference": defineTemplate(
    (
      at,
      v: { readonly line: number; readonly attr: string; readonly target: string },
    ) => `${lineAt(at, v.line)}: ${v.attr}="${v.target}" names no element on this page`,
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
      `source ${formatQuoted(v.source)} is bound to both contract ${formatQuoted(v.first.contract)} at ${formatSeat(v.first)} and contract ${formatQuoted(v.then.contract)} at ${formatSeat(v.then)}; use a new source id for the new meaning`,
    GUARANTEES.data,
  ),

  // --- Message markup ---
  "message-style": defineTemplate(
    (_at, _v: Record<string, never>) =>
      "<style> in message markup becomes a stylesheet of the whole document it is put into; a widget's look belongs in the layer's theme, beside its element declaration",
    GUARANTEES.unstyled,
  ),
  "message-stylesheet": defineTemplate(
    (_at, _v: Record<string, never>) =>
      "<link rel=stylesheet> in message markup dresses the whole document it is put into; the page serves the one theme its layer composes",
    GUARANTEES.unstyled,
  ),
  "sample-loop": defineTemplate(
    (_at, v: { readonly samples: ReadonlyArray<string>; readonly thread: string }) =>
      `sample ${jsonInline(v.samples)} selects thread ${formatQuoted(v.thread)}, which holds this message, so its child would hold the same sample again; select other threads`,
    GUARANTEES.serves,
  ),

  // --- Source advice & command notes ---
  "literal-markdown": defineTemplate(
    (_at, v: { readonly elements: ReadonlyArray<BlockRef> }) =>
      `Markdown shown as typed \u2014 HTML reads no Markdown, so the page shows the backticks, ** or brackets of a code span, bold or link in ${formatBlocks(v.elements)}; write each as <code>, <strong> or <a href>, or, where the syntax is itself the text, put it in <code>, <samp> or <pre>`,
  ),
  "source-not-activated": defineTemplate(
    (_at, v: { readonly error: string }) =>
      `saved index.html failed activation (${v.error}); showing the last active revision (run \`leaf page check\` to inspect)`,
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
      ", so unless the page as drawn shows it once, the thread stands " +
      (v.element
        ? `on #${v.element} as a whole, with the quote above its messages`
        : "in Threads, on no passage"),
  ),
} as const;

export type CheckFindingCode = keyof typeof CHECK_TEMPLATES;
export type CheckFindingValues<K extends CheckFindingCode> = Parameters<
  (typeof CHECK_TEMPLATES)[K]["say"]
>[1];

const samplePrefix = (samples: ReadonlyArray<string | null> | undefined): string =>
  samples === undefined || samples.length === 0
    ? ""
    : samples.map((s) => `sample ${formatQuoted(s || "<unnamed>")}: `).join("");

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
  const said = `${samplePrefix(samples)}${template.say(at, values, options?.nested)}`;
  const refuses = template.keeps !== undefined;
  const recordValues = values as Readonly<Record<string, unknown>>;
  return {
    code,
    severity: refuses ? "error" : "advice",
    refuses,
    ...(at.length > 0 ? { at } : {}),
    ...(Object.keys(recordValues).length > 0 ? { values: { ...recordValues } } : {}),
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
  const said = `${samplePrefix(samples)}${finding.said}`;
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
  findings: Schema.Array(Schema.declare((_: unknown): _ is StructuredFinding => true)),
}) {
  override get message(): string {
    return this.findings.map((f) => f.text).join("\n");
  }
}
