/**
 * Recorded event facts, action words, anchor context, and history rows.
 *
 * Uses `diffArrays` from `diff` for paragraph diffing in `widgetFacts`.
 * Pure TypeScript functions with zero I/O or global caches.
 */
import { diffArrays } from "diff";
import { Predicate } from "effect";
import { isQuiet } from "../../browser/runtime/shared/question";
import { namesWhole } from "../../browser/runtime/shared/thread-readings";
import { excerptWords } from "../../browser/runtime/lib/text-format";
import { SUGGESTION, retiredSlot } from "../../browser/runtime/shared/suggestion";
import { quoteContext } from "../source/anchor-capture";
import type { AuthoringElement, AuthoringNode } from "../source/html";
import { type Passages, elementName } from "../source/passages";
import type { SourceReading } from "../source/reading";
import { elementDeclaration } from "../source/registry";
import {
  type EventMap,
  type EventRecord,
  type FoldedMessage,
  type ServedActionWords,
  type ServedAnchor,
  agentName,
  withdrawnIds,
} from "./events";
import {
  type StateProjection,
  type WidgetEvent,
  loggedWords,
  markupValue,
  rewrittenBodies,
} from "./projection";
import type { ServedHistoryRow } from "./served-readings";
import {
  type FoldedThread,
  actionNames,
  coordinateKey,
  eventThreads,
  pickedMembers,
  removedPicks,
  unsent,
} from "./threads";

const SECTION_EXCERPT_CHARS = 400;
const PY_WS_STRIP_RE = /^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/g;
const PY_PARAGRAPH_SPLIT_RE = /\n[\s\x1c-\x1f\x85]*\n/;

const walkAuthoringElements = (
  content: ReadonlyArray<AuthoringNode>,
  out: Array<AuthoringElement>,
): void => {
  for (const node of content) {
    if (typeof node === "string") continue;
    out.push(node);
    walkAuthoringElements(node.content, out);
  }
};

const namedNodes = (
  reading: SourceReading,
  ids: Iterable<string>,
): Map<string, AuthoringElement> => {
  const wanted = new Set(ids);
  const all: Array<AuthoringElement> = [];
  walkAuthoringElements(reading.document.authoring.content, all);
  const found = new Map<string, AuthoringElement>();
  for (const node of all) {
    const id = node.attrs.id;
    if (id !== undefined && wanted.has(id)) found.set(id, node);
  }
  return found;
};

export const elementNames = (
  reading: SourceReading,
  ids: Iterable<string>,
): Record<string, string> => {
  const names = new Map<string, string>();
  for (const [identity, node] of namedNodes(reading, ids)) {
    const name = elementName(node, reading.registry);
    if (name.length > 0) names.set(identity, name);
  }
  return Object.fromEntries(names);
};

const passagesInForce = (
  reading: SourceReading,
  projection: StateProjection,
  actedOn?: string,
): Passages => {
  const logged = loggedWords(projection);
  const decided = new Map(logged.decided);
  if (actedOn !== undefined) decided.delete(actedOn);
  return reading.decidedPassages(decided, logged.rewrites);
};

export interface DescribedElement {
  readonly tag: string;
  readonly name: string;
  readonly excerpt: string;
}

export const described = (
  reading: SourceReading,
  projection: StateProjection,
  identity: string,
): DescribedElement | null => {
  const node = namedNodes(reading, [identity]).get(identity);
  if (node === undefined || !reading.spoken.has(identity)) return null;
  const name = elementName(node, reading.registry);
  return {
    tag: node.tag,
    name,
    excerpt: excerptWords(
      passagesInForce(reading, projection).said(identity),
      [...name].length + 1 + SECTION_EXCERPT_CHARS,
    ),
  };
};

const splitParagraphs = (text: string): Array<string> =>
  text.replace(PY_WS_STRIP_RE, "").split(PY_PARAGRAPH_SPLIT_RE);

const changedParagraphs = (was: string, now: string): Array<string> => {
  const out: Array<string> = [];
  for (const change of diffArrays(splitParagraphs(was), splitParagraphs(now))) {
    if (change.added) out.push(...change.value);
  }
  return out;
};

const saidFacts = (
  ids: ReadonlyArray<string>,
  reading: SourceReading,
  passages: Passages,
  namedOnlyInput: ReadonlySet<string>,
): {
  readonly excerpts: Record<string, string>;
  readonly names: Record<string, string>;
} => {
  const namedOnly = new Set(namedOnlyInput);
  for (const id of ids) {
    const around = passages.enclosing.get(id) ?? [];
    for (let i = 0; i < around.length - 1; i++) namedOnly.add(around[i]!);
  }
  const excerpts = new Map<string, string>();
  for (const id of ids) {
    if (namedOnly.has(id)) continue;
    const words = passages.said(id);
    if (words.length > 0) excerpts.set(id, excerptWords(words, SECTION_EXCERPT_CHARS));
  }
  const names = new Map<string, string>();
  for (const [identity, node] of namedNodes(reading, ids)) {
    const name = elementName(node, reading.registry);
    if (name.length > 0 && name !== excerpts.get(identity)) names.set(identity, name);
  }
  return {
    excerpts: Object.fromEntries(excerpts),
    names: Object.fromEntries(names),
  };
};

export const rewrite = (
  event: Readonly<{
    readonly meaning?:
      | {
          readonly state?: { readonly record?: { readonly kind?: string } | null };
        }
      | undefined;
    readonly detail?: unknown;
  }>,
): string | null => {
  if (event.meaning?.state?.record?.kind !== "body") return null;
  if (!Predicate.isObject(event.detail)) return null;
  const value = event.detail["value"];
  return Predicate.isString(value) ? value : null;
};

export const ownWords = (event: WidgetEvent): Array<string> => {
  const hasRecord = Boolean(event.meaning.state?.record);
  const raw = hasRecord ? event.detail["words"] : event.facts?.words;
  return Array.isArray(raw) ? [...(raw as ReadonlyArray<string>)] : [];
};

/** What a suggestion decided on the page proposed, and where it stood. */
const changeFacts = (
  widget: string,
  outcome: unknown,
  reading: SourceReading,
  projection: StateProjection,
): NonNullable<NonNullable<EventMap["action"]["facts"]>["change"]> => {
  const { decided, rewrites } = loggedWords(projection);
  const saidAs = (outcome: string) =>
    reading
      .decidedPassages(new Map([...decided, [widget, outcome]]), rewrites)
      .said(widget);
  const passages = passagesInForce(reading, projection, widget);
  const [start, end] = passages.spans.get(widget) ?? [0, 0];
  // Its own edges fence its words only until a revision writes them into the prose.
  const fences = new Set(passages.fences);
  fences.delete(start);
  fences.delete(end);
  const old = saidAs("reject");
  const put = saidAs("accept");
  const around = (...edges: ReadonlyArray<number | undefined>) =>
    quoteContext(
      {
        ...passages,
        fences: new Set([...fences, ...edges.filter((edge) => edge !== undefined)]),
      },
      start,
      end,
    );
  let context = around();
  // Where the decision leaves no words, those beside it say where it was: the rest of its
  // own block, or for a whole block the one on each side.
  if (!(retiredSlot(outcome) === "lf-old" ? put : old)) {
    const breaks = [...passages.breaks].toSorted((a, b) => a - b);
    const before = breaks.filter((edge) => edge <= start).toReversed();
    const after = breaks.filter((edge) => edge >= end);
    const inBlock = around(before[0], after[0]);
    context = inBlock.prefix || inBlock.suffix ? inBlock : around(before[1], after[1]);
  }
  return {
    old,
    new: put,
    element: passages.enclosing.get(widget)?.at(-2) ?? null,
    ...context,
  };
};

export const widgetFacts = (
  event: WidgetEvent,
  reading: SourceReading,
  projection: StateProjection,
  received: number,
): Record<string, unknown> => {
  const byId = reading.document.byId;
  const tag = byId.get(event.widget)!.tag;
  const entry = elementDeclaration(reading.registry, tag)!;
  const acted = entry.verbs![event.verb]!;
  const quiet = isQuiet(entry, event.verb);
  const depends = event.meaning.depends;

  let facts: Record<string, unknown>;
  const nowText = rewrite(event);
  if (nowText !== null) {
    const unit = event.meaning.unit;
    const bodies = rewrittenBodies(projection.actions);
    const stood =
      bodies.get(unit)?.[1] ?? String(markupValue(unit, acted, byId, new Map()));
    let words = changedParagraphs(stood, nowText);
    const held = projection.actions.get(
      coordinateKey([event.widget, unit, event.verb]),
    );
    if (held !== undefined && held.event.seq > received) {
      const changed = new Set([...words, ...(held.event.facts?.words ?? [])]);
      words = splitParagraphs(nowText).filter((p) => changed.has(p));
    }
    facts = {
      excerpts: {},
      names: elementNames(reading, [event.widget]),
      words,
    };
  } else {
    const passages = passagesInForce(reading, projection, event.widget);
    const rec = event.meaning.state?.record;
    const namedOnly = new Set<string>(
      rec?.["kind"] === "position" ? [String(event.detail["value"])] : [],
    );
    if (quiet || rec?.["kind"] === "attribute") {
      namedOnly.add(event.widget);
    }
    const computed = saidFacts(depends, reading, passages, namedOnly);
    for (const id of namedOnly) {
      if (id === event.widget || Object.hasOwn(computed.names, id)) continue;
      const words = passages.said(id);
      if (words.length > 0) {
        computed.names[id] = excerptWords(words, SECTION_EXCERPT_CHARS);
      }
    }
    facts = computed;
    if (
      tag === SUGGESTION &&
      event.meaning.scope === "page" &&
      retiredSlot(event.detail["outcome"]) !== undefined
    ) {
      facts["change"] = changeFacts(
        event.widget,
        event.detail["outcome"],
        reading,
        projection,
      );
    }
  }

  // Only the agent can put back what a save left out, so such a save is sent.
  if (quiet && event.detail["unmerged"] === undefined) facts["sent"] = false;
  return facts;
};

export const actionSummary = (event: EventMap["action"]): ServedActionWords => {
  const called = actionNames(event);
  const rec = event.meaning.state?.record;
  const chosen = (ids: ReadonlyArray<string>): Array<string> =>
    ids.map((id) => called.get(id) ?? id);

  if (rec?.["kind"] === "attribute") {
    return {
      form: "choice",
      chosen: [
        ...chosen(pickedMembers(event)),
        ...Object.values(removedPicks(event)),
        ...ownWords(event),
      ],
    };
  }
  if (rec?.["kind"] === "position") {
    const unit = chosen([event.meaning.unit])[0]!;
    if (event.detail["value"] === event.widget) {
      return { form: "move", unit };
    }
    const to = chosen([String(event.detail["value"])])[0]!;
    return { form: "move", unit, to };
  }
  if (rec?.["kind"] === "body") return { form: "edit" };
  if (rec?.["kind"] === "value") return { form: "set", value: event.detail["value"] };
  return { form: "verb", verb: event.verb };
};

// --- Anchor context ---

const placingMessage = (
  thread: FoldedThread,
  element: string,
): FoldedMessage | null => {
  for (let i = thread.msgs.length - 1; i >= 0; i--) {
    const msg = thread.msgs[i]!;
    if (msg.anchor?.element === element) return msg;
  }
  return null;
};

const placedElement = (message: FoldedMessage): DescribedElement | null =>
  message.facts?.element ?? null;

export const anchoredElement = (
  anchor: ServedAnchor | null | undefined,
): string | null => {
  if (
    anchor === null ||
    anchor === undefined ||
    Object.hasOwn(anchor, "quote") ||
    Object.hasOwn(anchor, "item")
  ) {
    return null;
  }
  return Predicate.isString(anchor.element) && anchor.element.length > 0
    ? anchor.element
    : null;
};

const currentAnchor = (thread: FoldedThread): ServedAnchor | null =>
  thread.anchor ?? thread.root.anchor ?? null;

export const aboutElement = (thread: FoldedThread): string | null =>
  anchoredElement(currentAnchor(thread));

export const threadElement = (thread: FoldedThread): DescribedElement | null => {
  const named = aboutElement(thread);
  if (named === null) return null;
  const placing = placingMessage(thread, named);
  return placing !== null ? placedElement(placing) : null;
};

export const anchorContext = (
  thread: FoldedThread,
): Readonly<Record<string, string>> | null => {
  const about = currentAnchor(thread);
  if (about === null || !namesWhole(about)) return null;
  const named = about.element;
  if (!Predicate.isString(named) || named.length === 0) return null;
  const placing = placingMessage(thread, named);
  if (placing === null || placing.drawing?.excerpt) return null;
  const element = placedElement(placing);
  if (element === null) return null;
  const result: Record<string, string> = {};
  const { name, excerpt } = element;
  if (name.length > 0) result["name"] = name;
  const body = excerptWords(
    name.length > 0 && excerpt.startsWith(name) ? excerpt.slice(name.length) : excerpt,
    SECTION_EXCERPT_CHARS,
  );
  if (body.length > 0) result["excerpt"] = body;
  return Object.keys(result).length > 0 ? result : null;
};

// --- Shared event facts ---

/** What the log keeps of an event for Leaf's own readers. */
const KEPT_FOR_LEAF: ReadonlySet<string> = new Set([
  "attempt",
  "attention",
  "facts",
  "meaning",
  "summary",
]);

const eventSubject = (
  event: EventRecord | WidgetEvent | FoldedMessage,
  threads: ReadonlyArray<string>,
  byId: ReadonlyMap<string, EventRecord>,
): Readonly<Record<string, unknown>> => {
  if (event.kind === "action") {
    return { kind: "widget", id: event.widget };
  }
  if (event.kind === "undo") {
    const original = byId.get(event.undoes);
    if (original !== undefined) return eventSubject(original, threads, byId);
  }
  if (threads.length > 0) return { kind: "thread", id: threads[0] };
  return { kind: "page" };
};

const isTruthyFact = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false || value === "") {
    return false;
  }
  if (Array.isArray(value)) return value.length > 0;
  if (Predicate.isObject(value)) return Object.keys(value).length > 0;
  return true;
};

export const eventFacts = (
  work: {
    readonly events: ReadonlyArray<EventRecord>;
    readonly memberships: ReadonlyMap<string, ReadonlyArray<string>>;
  },
  inputs: ReadonlyArray<EventRecord | WidgetEvent | FoldedMessage>,
): Map<string, Record<string, unknown>> => {
  const byId = new Map<string, EventRecord>();
  for (const e of work.events) byId.set(e.id, e);
  const found = new Map<string, Record<string, unknown>>();

  for (const event of inputs) {
    const threads = work.memberships.get(event.id) ?? [];
    const facts: Record<string, unknown> = {
      subject: eventSubject(event, threads, byId),
      threads: [...threads],
    };
    const acted = event.kind === "undo" ? (byId.get(event.undoes) ?? event) : event;
    if (acted.kind === "action") {
      facts["excerpts"] = acted.facts?.excerpts;
      facts["names"] = Object.fromEntries(actionNames(acted));
      facts["words"] =
        Predicate.isObject(event.detail) && Object.hasOwn(event.detail, "words")
          ? null
          : ownWords(acted);
      if (rewrite(event) !== null) {
        facts["words"] = event.facts?.words;
      }
    } else {
      facts["names"] = event.facts?.names;
    }
    if (acted !== event) {
      const withdrawn: Record<string, unknown> = {};
      for (const [key, field] of Object.entries(acted)) {
        if (!KEPT_FOR_LEAF.has(key)) withdrawn[key] = field;
      }
      facts["withdrawn"] = withdrawn;
      // A revision may have taken the suggestion, and so its words, off the page.
      const change = acted.kind === "action" ? acted.facts?.change : undefined;
      if (change) facts["change"] = { old: change.old, new: change.new };
    }
    if (event.kind === "edit" && event.author !== "agent") {
      facts["was"] = event.base !== undefined ? byId.get(event.base)?.text : undefined;
      facts["suggestion"] = byId.get(event.message)?.suggestion;
    }
    if (unsent(acted as EventRecord)) facts["sent"] = false;

    const filtered: Record<string, unknown> = {};
    for (const [key, fact] of Object.entries(facts)) {
      if (
        isTruthyFact(fact) ||
        key === "subject" ||
        key === "threads" ||
        key === "was" ||
        key === "sent"
      ) {
        filtered[key] = fact;
      }
    }
    found.set(event.id, filtered);
  }
  return found;
};

// --- History rows ---

const HISTORY_LIMIT = 50;

const SHOWN_HISTORY_KINDS: ReadonlySet<string> = new Set([
  "reply",
  "edit",
  "resolve",
  "reopen",
  "comment",
  "action",
  "version",
]);

export const history = (
  events: ReadonlyArray<EventRecord>,
  threads: ReadonlyMap<string, FoldedThread>,
  names: ReadonlyMap<string, string>,
  widgets: ReadonlyMap<string, string>,
): Array<ServedHistoryRow> => {
  const withdrawn = withdrawnIds(events);
  const threadOf = (event: EventRecord): { readonly id: string } | null => {
    const threadId = eventThreads(event, names, widgets)[0];
    return threadId !== undefined && threads.has(threadId) ? { id: threadId } : null;
  };

  const rows: Array<ServedHistoryRow> = [];
  for (let i = events.length - 1; i >= 0; i--) {
    if (rows.length === HISTORY_LIMIT) break;
    const event = events[i]!;
    if (!SHOWN_HISTORY_KINDS.has(event.kind)) continue;
    if (event.kind === "reply" && event.no_reply) continue;

    const row: Record<string, unknown> = {
      id: event.id,
      ts: event.ts,
      kind: event.kind,
      author: event.author,
      agent: agentName(event),
      withdrawn: withdrawn.has(event.id),
    };
    if (event.kind === "comment" || event.kind === "reply") {
      row["thread"] = threadOf(event);
      if (event.emoji) {
        row["emoji"] = event.emoji;
      } else {
        row["excerpt"] = event.text ?? null;
      }
    }
    if (event.kind === "comment") {
      row["anchor"] = event.anchor ?? null;
      row["about"] = event.about ?? null;
      row["holds"] = event.holds ?? null;
      row["drawing"] = Boolean(event.drawing);
    } else if (
      event.kind === "edit" ||
      event.kind === "resolve" ||
      event.kind === "reopen"
    ) {
      row["thread"] = threadOf(event);
    } else if (event.kind === "action") {
      row["widget"] = event.widget;
      row["action"] = actionSummary(event);
    } else if (event.kind === "version") {
      row["version"] = event.version;
      row["excerpt"] = event.text;
    }
    rows.push(row as ServedHistoryRow);
  }
  return rows;
};
