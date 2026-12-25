/**
 * Recorded event facts, action words, anchor context, and history rows.
 *
 * Uses `diffArrays` from `diff` for paragraph diffing in `widgetFacts`.
 * Pure TypeScript functions with zero I/O or global caches.
 */
import { diffArrays } from "diff";
import { Predicate } from "effect";
import type { ServedHistoryRow } from "../../browser/types/contract";
import type { AuthoringElement, AuthoringNode } from "../source/html";
import { type Passages, elementName, fitted } from "../source/passages";
import type { SourceReading } from "../source/reading";
import { bindsInput, elementDeclaration, verbWriters } from "../source/registry";
import {
  type EventMap,
  type EventRecord,
  type FoldedMessage,
  type ServedActionWords,
  type ServedAnchor,
  agentName,
} from "./events";
import {
  type StateProjection,
  type WidgetEvent,
  attributeMarks,
  loggedWords,
  markupValue,
  rewrittenBodies,
} from "./projection";
import {
  type FoldedThread,
  contentVersion,
  coordinateKey,
  eventThreads,
  withdrawnIds,
} from "./threads";

const SECTION_EXCERPT_CHARS = 400;
const PY_WS_LEAD_RE = /^[\s\x1c-\x1f\x85]+/;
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
  readonly says: string;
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
    says: fitted(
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
  readonly says: Record<string, string>;
  readonly names: Record<string, string>;
} => {
  const namedOnly = new Set(namedOnlyInput);
  for (const id of ids) {
    const around = passages.enclosing.get(id) ?? [];
    for (let i = 0; i < around.length - 1; i++) namedOnly.add(around[i]!);
  }
  const says = new Map<string, string>();
  for (const id of ids) {
    if (namedOnly.has(id)) continue;
    const words = passages.said(id);
    if (words.length > 0) says.set(id, fitted(words, SECTION_EXCERPT_CHARS));
  }
  const names = new Map<string, string>();
  for (const [identity, node] of namedNodes(reading, ids)) {
    const name = elementName(node, reading.registry);
    if (name.length > 0 && name !== says.get(identity)) names.set(identity, name);
  }
  return {
    says: Object.fromEntries(says),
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

const actionNames = (event: WidgetEvent): Map<string, string> => {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(event.facts?.says ?? {})) out.set(k, v);
  for (const [k, v] of Object.entries(event.facts?.names ?? {})) out.set(k, v);
  return out;
};

export const widgetFacts = (
  event: WidgetEvent,
  reading: SourceReading,
  projection: StateProjection,
  received: number,
): Record<string, unknown> => {
  const byId = reading.document.byId;
  const entry = elementDeclaration(reading.registry, byId.get(event.widget)!.tag)!;
  const verbs = entry.verbs!;
  const acted = verbs[event.verb]!;
  const valueVerb = entry.awaits?.value;
  const spec = valueVerb !== undefined ? verbs[valueVerb] : undefined;
  const depends = event.meaning.depends;

  let facts: Record<string, unknown>;
  if (
    Object.hasOwn(event.meaning, "answer") &&
    depends.length === 1 &&
    depends[0] === event.widget &&
    event.verb !== valueVerb &&
    spec !== undefined &&
    spec.unit === "widget" &&
    spec.record?.kind === "attribute"
  ) {
    const held = projection.actions.get(
      coordinateKey([event.widget, event.widget, valueVerb!]),
    );
    let picked: Array<string>;
    let words: Array<string>;
    let said: {
      readonly says: Record<string, string>;
      readonly names: Record<string, string>;
    };
    if (held !== undefined) {
      const pick = held.event;
      picked = [...(pick.detail["value"] as ReadonlyArray<string>)].sort();
      words = ownWords(pick);
      const pickedSet = new Set(picked);
      const filter = (
        raw: Readonly<Record<string, string>> | undefined,
      ): Record<string, string> => {
        if (raw === undefined) return {};
        const out = new Map<string, string>();
        for (const [k, v] of Object.entries(raw)) {
          if (pickedSet.has(k)) out.set(k, v);
        }
        return Object.fromEntries(out);
      };
      said = {
        says: filter(pick.facts?.says),
        names: filter(pick.facts?.names),
      };
    } else {
      const marks = attributeMarks(byId, reading.spoken, reading.registry);
      picked = markupValue(event.widget, spec, byId, marks) as Array<string>;
      words = [];
      said = saidFacts(
        picked,
        reading,
        passagesInForce(reading, projection),
        new Set(),
      );
    }
    facts = {
      ...said,
      picked,
      ...(words.length > 0 ? { words } : {}),
    };
  } else {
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
        says: {},
        names: elementNames(reading, [event.widget]),
        words,
      };
    } else {
      const passages = passagesInForce(reading, projection, event.widget);
      const rec = event.meaning.state?.record;
      const namedOnly = new Set<string>(
        rec?.["kind"] === "position" ? [String(event.detail["value"])] : [],
      );
      // A widget that draws data shows the user that rather than the words its markup
      // holds, such as its loading line or a question it encloses.
      const { attrs } = byId.get(event.widget)!;
      const drawsData =
        entry.verbatim !== true &&
        Object.values(entry.inputs ?? {}).some((spec) => bindsInput(spec, attrs));
      if (acted.unsent === true || rec?.["kind"] === "attribute" || drawsData) {
        namedOnly.add(event.widget);
      }
      const computed = saidFacts(depends, reading, passages, namedOnly);
      for (const id of namedOnly) {
        if (id === event.widget || Object.hasOwn(computed.names, id)) continue;
        const words = passages.said(id);
        if (words.length > 0) {
          computed.names[id] = fitted(words, SECTION_EXCERPT_CHARS);
        }
      }
      facts = computed;
    }
  }

  if (acted.unsent === true) facts["sent"] = false;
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
        ...chosen(event.detail["value"] as ReadonlyArray<string>),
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
  if (event.facts?.picked !== undefined) {
    return {
      form: "answer",
      chosen: [...chosen(event.facts.picked), ...ownWords(event)],
    };
  }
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
    Object.hasOwn(anchor, "datum")
  ) {
    return null;
  }
  return Predicate.isString(anchor.element) && anchor.element.length > 0
    ? anchor.element
    : null;
};

const standingAnchor = (thread: FoldedThread): ServedAnchor | null =>
  thread.anchor ?? thread.root.anchor ?? null;

export const aboutElement = (thread: FoldedThread): string | null =>
  anchoredElement(standingAnchor(thread));

export const threadElement = (thread: FoldedThread): DescribedElement | null => {
  const named = aboutElement(thread);
  if (named === null) return null;
  const placing = placingMessage(thread, named);
  return placing !== null ? placedElement(placing) : null;
};

export const anchorContext = (
  thread: FoldedThread,
): Readonly<Record<string, string>> | null => {
  const about = standingAnchor(thread);
  if (
    about === null ||
    ["quote", "datum", "part", "name"].some((key) => Object.hasOwn(about, key))
  ) {
    return null;
  }
  const named = about.element;
  if (!Predicate.isString(named) || named.length === 0) return null;
  const placing = placingMessage(thread, named);
  if (placing === null || placing.drawing?.says) return null;
  const element = placedElement(placing);
  if (element === null) return null;
  const result: Record<string, string> = {};
  const { name, says } = element;
  if (name.length > 0) result["name"] = name;
  const body =
    name.length > 0 && says.startsWith(name)
      ? says.slice(name.length).replace(PY_WS_LEAD_RE, "")
      : says;
  if (body.length > 0) result["excerpt"] = fitted(body, SECTION_EXCERPT_CHARS);
  return Object.keys(result).length > 0 ? result : null;
};

// --- Shared event facts ---

/** What the log keeps of an event for Leaf's own readers. */
const KEPT_FOR_LEAF: ReadonlySet<string> = new Set([
  "attempt",
  "attention",
  "facts",
  "meaning",
  "says",
]);

const eventSubject = (
  event: EventRecord | WidgetEvent | FoldedMessage,
  threads: ReadonlyArray<string>,
  byId: ReadonlyMap<string, EventRecord>,
): Readonly<Record<string, unknown>> => {
  if (event.kind === "action" || event.kind === "report") {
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
  const writers = verbWriters();
  const found = new Map<string, Record<string, unknown>>();

  for (const event of inputs) {
    const threads = work.memberships.get(event.id) ?? [];
    const facts: Record<string, unknown> = {
      subject: eventSubject(event, threads, byId),
      threads: [...threads],
    };
    const acted = event.kind === "undo" ? (byId.get(event.undoes) ?? event) : event;
    if (
      Object.hasOwn(writers, acted.kind) &&
      (acted.kind === "action" || acted.kind === "report")
    ) {
      facts["says"] = acted.facts?.says;
      facts["names"] = Object.fromEntries(actionNames(acted));
      facts["words"] =
        Predicate.isObject(event.detail) && Object.hasOwn(event.detail, "words")
          ? null
          : ownWords(acted);
      if (rewrite(event) !== null) {
        facts["words"] = event.facts?.words;
      }
      if (acted.facts !== undefined && Object.hasOwn(acted.facts, "picked")) {
        facts["picked"] = acted.facts.picked;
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
    }
    if (event.kind === "edit" && event.author !== "agent") {
      facts["was"] = event.base !== undefined ? byId.get(event.base)?.text : undefined;
      facts["suggestion"] = byId.get(event.message)?.suggestion;
    }
    const version = byId.get(contentVersion(event));
    facts["unsent"] = version?.facts?.unsent;

    const filtered: Record<string, unknown> = {};
    for (const [key, fact] of Object.entries(facts)) {
      if (
        isTruthyFact(fact) ||
        key === "subject" ||
        key === "threads" ||
        key === "was" ||
        key === "picked"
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
  "report",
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
    } else if (event.kind === "report") {
      const value = event.detail["value"];
      row["widget"] = event.widget;
      row["value"] = value !== null && value !== undefined ? value : event.verb;
      row["excerpt"] = event.detail["text"] ?? null;
    } else if (event.kind === "version") {
      row["version"] = event.version;
      row["excerpt"] = event.text;
    }
    rows.push(row as ServedHistoryRow);
  }
  return rows;
};
