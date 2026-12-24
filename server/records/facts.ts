/**
 * Recorded event facts, action words, anchor context, history rows, and
 * constructed thread-markup content (`src/leaf/log/action_words.py`,
 * `src/leaf/records/event_facts.py`, `src/leaf/log/history.py`,
 * `src/leaf/log/construction.py`).
 *
 * Uses `diffArrays` from `diff` for paragraph diffing in `widgetFacts`.
 * Pure TypeScript functions with zero I/O or global caches.
 */
import { diffArrays } from "diff";
import { Predicate } from "effect";
import type { AuthoringElement, AuthoringNode, SourceDocument } from "../source/html";
import { type Passages, elementName, fitted } from "../source/passages";
import type { SourceReading } from "../source/reading";
import {
  type RegistryObject,
  type VerbSpec,
  recorded,
  stateSpecs,
  upgraded,
  verbWriters,
} from "../source/registry";
import { type EventRecord, agentName } from "./events";
import {
  AuthoredOrders,
  type StateProjection,
  attributeMarks,
  foldedPositions,
  loggedWords,
  markupValue,
  recordMembers,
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
): Record<string, AuthoringElement> => {
  const wanted = new Set(ids);
  const all: Array<AuthoringElement> = [];
  walkAuthoringElements(reading.document.authoring.content, all);
  const found: Record<string, AuthoringElement> = {};
  for (const node of all) {
    const id = node.attrs.id;
    if (id !== undefined && wanted.has(id)) {
      found[id] = node;
    }
  }
  return found;
};

export const elementNames = (
  reading: SourceReading,
  ids: Iterable<string>,
): Record<string, string> => {
  const names: Record<string, string> = {};
  for (const [identity, node] of Object.entries(namedNodes(reading, ids))) {
    const name = elementName(node, reading.registry);
    if (name.length > 0) names[identity] = name;
  }
  return names;
};

const passagesInForce = (
  reading: SourceReading,
  projection: StateProjection,
  actedOn?: string,
): Passages => {
  const logged = loggedWords(projection);
  const decided = { ...logged.decided };
  if (actedOn !== undefined) {
    delete decided[actedOn];
  }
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
  const node = namedNodes(reading, [identity])[identity];
  if (node === undefined || !Object.hasOwn(reading.spoken, identity)) {
    return null;
  }
  const name = elementName(node, reading.registry);
  return {
    tag: node.tag,
    name,
    says: fitted(
      passagesInForce(reading, projection).said(identity),
      name.length + 1 + SECTION_EXCERPT_CHARS,
    ),
  };
};

const splitParagraphs = (text: string): Array<string> => text.trim().split(/\n\s*\n/);

const changedParagraphs = (was: string, now: string): Array<string> => {
  const oldParas = splitParagraphs(was);
  const newParas = splitParagraphs(now);
  const changes = diffArrays(oldParas, newParas);
  const out: Array<string> = [];
  for (const change of changes) {
    if (change.added) {
      for (const p of change.value) out.push(p);
    }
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
    const around = passages.enclosing[id] ?? [];
    for (let i = 0; i < around.length - 1; i++) {
      namedOnly.add(around[i]!);
    }
  }
  const says: Record<string, string> = {};
  for (const id of ids) {
    if (namedOnly.has(id)) continue;
    const words = passages.said(id);
    if (words.length > 0) {
      says[id] = fitted(words, SECTION_EXCERPT_CHARS);
    }
  }
  const names: Record<string, string> = {};
  for (const [id, name] of Object.entries(elementNames(reading, ids))) {
    if (name !== says[id]) {
      names[id] = name;
    }
  }
  return { says, names };
};

export const rewrite = (event: Readonly<Record<string, unknown>>): string | null => {
  const meaning = Predicate.isObject(event["meaning"])
    ? (event["meaning"] as Readonly<Record<string, unknown>>)
    : undefined;
  const state =
    meaning !== undefined && Predicate.isObject(meaning["state"])
      ? (meaning["state"] as Readonly<Record<string, unknown>>)
      : undefined;
  const rec =
    state !== undefined && Predicate.isObject(state["record"])
      ? (state["record"] as Readonly<Record<string, unknown>>)
      : undefined;
  if (rec?.["kind"] !== "body") return null;
  const detail = event["detail"] as Readonly<Record<string, unknown>>;
  return Predicate.isString(detail["value"]) ? detail["value"] : null;
};

export const ownWords = (event: Readonly<Record<string, unknown>>): Array<string> => {
  const meaning = Predicate.isObject(event["meaning"])
    ? (event["meaning"] as Readonly<Record<string, unknown>>)
    : undefined;
  const state =
    meaning !== undefined && Predicate.isObject(meaning["state"])
      ? (meaning["state"] as Readonly<Record<string, unknown>>)
      : undefined;
  const hasRecord = state !== undefined && Boolean(state["record"]);
  const container = hasRecord ? event["detail"] : event["facts"];
  if (!Predicate.isObject(container) || !Array.isArray(container["words"])) {
    return [];
  }
  return [...(container["words"] as ReadonlyArray<string>)];
};

const actionNames = (
  event: Readonly<Record<string, unknown>>,
): Record<string, string> => {
  const facts = event["facts"] as Readonly<Record<string, unknown>>;
  const says = Predicate.isObject(facts["says"])
    ? (facts["says"] as Readonly<Record<string, string>>)
    : {};
  const names = Predicate.isObject(facts["names"])
    ? (facts["names"] as Readonly<Record<string, string>>)
    : {};
  return { ...says, ...names };
};

export const widgetFacts = (
  event: Readonly<Record<string, unknown>>,
  reading: SourceReading,
  projection: StateProjection,
  received: number,
): Record<string, unknown> => {
  const widget = String(event["widget"]);
  const verb = String(event["verb"]);
  const meaning = event["meaning"] as Readonly<Record<string, unknown>>;
  const byId = reading.document.byId;
  const entry = reading.registry[byId[widget]!.tag] as RegistryObject;
  const verbs = entry["verbs"] as Record<string, VerbSpec>;
  const acted = verbs[verb]!;
  const awaits = Predicate.isObject(entry["awaits"])
    ? (entry["awaits"] as Readonly<Record<string, unknown>>)
    : undefined;
  const valueVerb =
    awaits !== undefined && Predicate.isString(awaits["value"])
      ? awaits["value"]
      : undefined;
  const spec = valueVerb !== undefined ? verbs[valueVerb] : undefined;
  const depends = meaning["depends"] as ReadonlyArray<string>;

  let facts: Record<string, unknown>;
  if (
    Object.hasOwn(meaning, "answer") &&
    depends.length === 1 &&
    depends[0] === widget &&
    verb !== valueVerb &&
    spec !== undefined &&
    spec.unit === "widget" &&
    spec.record?.kind === "attribute"
  ) {
    const held = projection.actions.get(coordinateKey([widget, widget, valueVerb!]));
    let picked: Array<string>;
    let words: Array<string>;
    let said: {
      readonly says: Record<string, string>;
      readonly names: Record<string, string>;
    };
    if (held !== undefined) {
      const pick = held.event;
      const pickDetail = pick["detail"] as Readonly<Record<string, unknown>>;
      picked = [...(pickDetail["value"] as ReadonlyArray<string>)].sort();
      words = ownWords(pick);
      const pickedSet = new Set(picked);
      const pickFacts = pick["facts"] as Readonly<Record<string, unknown>>;
      const filter = (raw: unknown): Record<string, string> => {
        if (!Predicate.isObject(raw)) return {};
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(raw)) {
          if (pickedSet.has(k) && Predicate.isString(v)) out[k] = v;
        }
        return out;
      };
      said = {
        says: filter(pickFacts["says"]),
        names: filter(pickFacts["names"]),
      };
    } else {
      const marks = attributeMarks(byId, reading.spoken, reading.registry);
      picked = markupValue(widget, spec, byId, marks) as Array<string>;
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
      const unit = String(meaning["unit"]);
      const bodies = rewrittenBodies(projection.actions);
      const stood = bodies[unit]?.[1] ?? String(markupValue(unit, acted, byId, {}));
      let words = changedParagraphs(stood, nowText);
      const held = projection.actions.get(coordinateKey([widget, unit, verb]));
      if (held !== undefined && held.event.seq > received) {
        const prevFacts = held.event["facts"];
        const prevWords =
          Predicate.isObject(prevFacts) && Array.isArray(prevFacts["words"])
            ? (prevFacts["words"] as ReadonlyArray<string>)
            : [];
        const changed = new Set([...words, ...prevWords]);
        words = splitParagraphs(nowText).filter((p) => changed.has(p));
      }
      facts = {
        says: {},
        names: elementNames(reading, [widget]),
        words,
      };
    } else {
      const passages = passagesInForce(reading, projection, widget);
      const state = meaning["state"] as Readonly<Record<string, unknown>>;
      const rec = Predicate.isObject(state["record"])
        ? (state["record"] as Readonly<Record<string, unknown>>)
        : undefined;
      const detail = event["detail"] as Readonly<Record<string, unknown>>;
      const namedOnly = new Set<string>(
        rec?.["kind"] === "position" ? [String(detail["value"])] : [],
      );
      if (acted.unsent === true || rec?.["kind"] === "attribute") {
        namedOnly.add(widget);
      }
      const computed = saidFacts(depends, reading, passages, namedOnly);
      for (const id of namedOnly) {
        if (id === widget || Object.hasOwn(computed.names, id)) continue;
        const words = passages.said(id);
        if (words.length > 0) {
          computed.names[id] = fitted(words, SECTION_EXCERPT_CHARS);
        }
      }
      facts = computed;
    }
  }

  if (acted.unsent === true) {
    facts["sent"] = false;
  }
  return facts;
};

export const actionSummary = (
  event: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const meaning = event["meaning"] as Readonly<Record<string, unknown>>;
  const detail = event["detail"] as Readonly<Record<string, unknown>>;
  const called = actionNames(event);
  const spec = meaning["state"] as Readonly<Record<string, unknown>>;
  const rec = Predicate.isObject(spec["record"])
    ? (spec["record"] as Readonly<Record<string, unknown>>)
    : undefined;
  const chosen = (ids: ReadonlyArray<string>): Array<string> =>
    ids.map((id) => called[id] ?? id);

  if (rec?.["kind"] === "attribute") {
    return {
      form: "choice",
      chosen: [...chosen(detail["value"] as ReadonlyArray<string>), ...ownWords(event)],
    };
  }
  if (rec?.["kind"] === "position") {
    const unit = chosen([String(meaning["unit"])])[0]!;
    if (detail["value"] === event["widget"]) {
      return { form: "move", unit };
    }
    const to = chosen([String(detail["value"])])[0]!;
    return { form: "move", unit, to };
  }
  if (rec?.["kind"] === "body") {
    return { form: "edit" };
  }
  if (rec?.["kind"] === "value") {
    return { form: "set", value: detail["value"] };
  }
  const facts = event["facts"] as Readonly<Record<string, unknown>>;
  if (Array.isArray(facts["picked"])) {
    return {
      form: "answer",
      chosen: [...chosen(facts["picked"] as ReadonlyArray<string>), ...ownWords(event)],
    };
  }
  return { form: "verb", verb: event["verb"] };
};

// --- Anchor context (`action_words.py`) ---

const placingMessage = (thread: FoldedThread, element: string): EventRecord | null => {
  for (let i = thread.msgs.length - 1; i >= 0; i--) {
    const msg = thread.msgs[i]!;
    const anchor = Predicate.isObject(msg["anchor"])
      ? (msg["anchor"] as Readonly<Record<string, unknown>>)
      : undefined;
    if (anchor?.["element"] === element) return msg;
  }
  return null;
};

const placedElement = (message: EventRecord): DescribedElement | null => {
  const facts = Predicate.isObject(message["facts"])
    ? (message["facts"] as Readonly<Record<string, unknown>>)
    : undefined;
  const el = facts?.["element"];
  return Predicate.isObject(el) ? (el as unknown as DescribedElement) : null;
};

export const anchoredElement = (
  anchor: Readonly<Record<string, unknown>> | null | undefined,
): string | null => {
  if (
    anchor === null ||
    anchor === undefined ||
    Object.hasOwn(anchor, "quote") ||
    Object.hasOwn(anchor, "datum")
  ) {
    return null;
  }
  const el = anchor["element"];
  return Predicate.isString(el) && el.length > 0 ? el : null;
};

const standingAnchor = (
  thread: FoldedThread,
): Readonly<Record<string, unknown>> | null => {
  if (thread.anchor !== null) return thread.anchor;
  const rootAnchor = thread.root["anchor"];
  return Predicate.isObject(rootAnchor)
    ? (rootAnchor as Readonly<Record<string, unknown>>)
    : null;
};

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
  const named = about["element"];
  if (!Predicate.isString(named) || named.length === 0) return null;
  const placing = placingMessage(thread, named);
  if (placing === null) return null;
  const drawing = Predicate.isObject(placing["drawing"])
    ? (placing["drawing"] as Readonly<Record<string, unknown>>)
    : undefined;
  if (drawing?.["says"]) return null;
  const element = placedElement(placing);
  if (element === null) return null;
  const result: Record<string, string> = {};
  const { name, says } = element;
  if (name.length > 0) result["name"] = name;
  const body =
    name.length > 0 && says.startsWith(name)
      ? says.slice(name.length).trimStart()
      : says;
  if (body.length > 0) {
    result["excerpt"] = fitted(body, SECTION_EXCERPT_CHARS);
  }
  return Object.keys(result).length > 0 ? result : null;
};

// --- Shared event facts (`src/leaf/records/event_facts.py`) ---

const eventSubject = (
  event: Readonly<Record<string, unknown>>,
  threads: ReadonlyArray<string>,
  byId: ReadonlyMap<string, EventRecord>,
): Readonly<Record<string, unknown>> => {
  const kind = String(event["kind"]);
  if (Object.hasOwn(verbWriters(), kind)) {
    return { kind: "widget", id: event["widget"] };
  }
  if (kind === "undo") {
    const original = byId.get(String(event["undoes"]));
    if (original !== undefined) {
      return eventSubject(original, threads, byId);
    }
  }
  if (threads.length > 0) {
    return { kind: "thread", id: threads[0] };
  }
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
    readonly memberships: Readonly<Record<string, ReadonlyArray<string>>>;
  },
  inputs: ReadonlyArray<EventRecord>,
): Record<string, Record<string, unknown>> => {
  const byId = new Map<string, EventRecord>();
  for (const e of work.events) {
    if (Predicate.isString(e["id"])) byId.set(e["id"], e);
  }
  const writers = verbWriters();
  const found: Record<string, Record<string, unknown>> = {};

  for (const event of inputs) {
    const id = String(event["id"]);
    const threads = work.memberships[id] ?? [];
    const facts: Record<string, unknown> = {
      subject: eventSubject(event, threads, byId),
      threads: [...threads],
    };
    const acted =
      event["kind"] === "undo" ? (byId.get(String(event["undoes"])) ?? event) : event;
    if (Object.hasOwn(writers, String(acted["kind"]))) {
      const actedFacts = acted["facts"] as Readonly<Record<string, unknown>>;
      const detail = Predicate.isObject(event["detail"])
        ? (event["detail"] as Readonly<Record<string, unknown>>)
        : {};
      facts["says"] = actedFacts["says"];
      facts["names"] = actionNames(acted);
      facts["words"] = Object.hasOwn(detail, "words") ? null : ownWords(acted);
      if (rewrite(event) !== null) {
        const ownFacts = Predicate.isObject(event["facts"])
          ? (event["facts"] as Readonly<Record<string, unknown>>)
          : {};
        facts["words"] = ownFacts["words"];
      }
    } else {
      const ownFacts = Predicate.isObject(event["facts"])
        ? (event["facts"] as Readonly<Record<string, unknown>>)
        : undefined;
      facts["names"] = ownFacts?.["names"];
    }
    if (event["kind"] === "edit" && event["author"] !== "agent") {
      facts["was"] = byId.get(String(event["base"]))?.["text"];
      facts["suggestion"] = byId.get(String(event["message"]))?.["suggestion"];
    }
    const version = byId.get(contentVersion(event));
    const versionFacts =
      version !== undefined && Predicate.isObject(version["facts"])
        ? (version["facts"] as Readonly<Record<string, unknown>>)
        : undefined;
    facts["unsent"] = versionFacts?.["unsent"];

    const filtered: Record<string, unknown> = {};
    for (const [key, fact] of Object.entries(facts)) {
      if (
        isTruthyFact(fact) ||
        key === "subject" ||
        key === "threads" ||
        key === "was"
      ) {
        filtered[key] = fact;
      }
    }
    found[id] = filtered;
  }
  return found;
};

// --- History rows (`src/leaf/log/history.py`) ---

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
  threads: Readonly<Record<string, FoldedThread>>,
  names: Readonly<Record<string, string>>,
  widgets: Readonly<Record<string, string>>,
): Array<Record<string, unknown>> => {
  const withdrawn = withdrawnIds(events);
  const threadOf = (event: EventRecord): { readonly id: string } | null => {
    const threadId = eventThreads(event, names, widgets)[0];
    return threadId !== undefined && Object.hasOwn(threads, threadId)
      ? { id: threadId }
      : null;
  };

  const rows: Array<Record<string, unknown>> = [];
  for (let i = events.length - 1; i >= 0; i--) {
    if (rows.length === HISTORY_LIMIT) break;
    const event = events[i]!;
    const kind = String(event["kind"]);
    if (!SHOWN_HISTORY_KINDS.has(kind)) continue;
    if (kind === "reply" && event["no_reply"]) continue;

    const id = String(event["id"]);
    const row: Record<string, unknown> = {
      id,
      ts: event["ts"],
      kind,
      author: event["author"],
      agent: agentName(event),
      withdrawn: withdrawn.has(id),
    };
    if (kind === "comment" || kind === "reply") {
      row["thread"] = threadOf(event);
      if (event["emoji"]) {
        row["emoji"] = event["emoji"];
      } else {
        row["excerpt"] = event["text"] ?? null;
      }
    }
    if (kind === "comment") {
      row["anchor"] = event["anchor"] ?? null;
      row["about"] = event["about"] ?? null;
      row["holds"] = event["holds"] ?? null;
      row["drawing"] = Boolean(event["drawing"]);
    } else if (kind === "edit" || kind === "resolve" || kind === "reopen") {
      row["thread"] = threadOf(event);
    } else if (kind === "action") {
      row["widget"] = event["widget"];
      row["action"] = actionSummary(event);
    } else if (kind === "report") {
      const detail = event["detail"] as Readonly<Record<string, unknown>>;
      const value = detail["value"];
      row["widget"] = event["widget"];
      row["value"] = value !== null && value !== undefined ? value : event["verb"];
      row["excerpt"] = detail["text"] ?? null;
    } else if (kind === "version") {
      row["version"] = event["version"];
      row["excerpt"] = event["text"];
    }
    rows.push(row);
  }
  return rows;
};

// --- Constructed thread markup (`src/leaf/log/construction.py`) ---

export const eventOrigin = (event: EventRecord) => ({
  kind: event["kind"],
  event: event["id"],
  seq: event.seq,
  author: event["author"],
  revision: event["revision"],
});

export interface StoredDataSnapshot {
  readonly sources: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

export const inputReadings = (
  attrs: Readonly<Record<string, string>>,
  entry: Readonly<Record<string, unknown>>,
  stored: StoredDataSnapshot,
  pageDir: string,
  files: Readonly<Record<string, string>>,
  sourceFilePath?: (source: string) => string,
): Record<string, Record<string, unknown>> => {
  const inputs: Record<string, Record<string, unknown>> = {};
  const declaredInputs = Predicate.isObject(entry["inputs"])
    ? (entry["inputs"] as Readonly<Record<string, unknown>>)
    : {};
  for (const [name, rawSpec] of Object.entries(declaredInputs)) {
    if (!Predicate.isObject(rawSpec)) continue;
    const sourceAttr = rawSpec["source"];
    const contract = rawSpec["contract"];
    if (!Predicate.isString(sourceAttr) || !Predicate.isString(contract)) continue;
    const source = attrs[sourceAttr];
    if (source === undefined) continue;
    const reading = stored.sources[source] ?? {};
    const bound = files[source];
    const drawn = Object.hasOwn(reading, "value") && reading["contract"] === contract;
    const dataFile =
      bound ??
      (sourceFilePath !== undefined
        ? sourceFilePath(source)
        : `${pageDir}/data/${source}@16.json`);
    const item: Record<string, unknown> = {
      origin: {
        input: name,
        source,
        contract,
        revision: reading["revision"] ?? null,
        path: [],
      },
      available: drawn,
      edit: {
        kind: bound === undefined ? "data" : "file",
        page: pageDir,
        source,
        file: dataFile,
        binding_attribute: sourceAttr,
      },
    };
    if (Object.hasOwn(reading, "error")) {
      item["error"] = reading["error"];
    } else if (Object.hasOwn(reading, "value") && !drawn) {
      item["error"] =
        `source '${source}' holds a '${String(reading["contract"])}', and this input reads '${contract}'`;
    }
    if (drawn) {
      item["value"] = reading["value"];
      item["updated"] = reading["updated"];
    }
    inputs[name] = item;
  }
  return inputs;
};

interface MutableConstructedNode {
  tag: string;
  attrs: Record<string, string | null>;
  content: Array<MutableConstructedNode | string>;
  source: { readonly line: number; readonly column: number };
  edit: { readonly kind: "thread"; readonly thread: string };
  vocabulary?: string;
  inputs?: Record<string, Record<string, unknown>>;
  state?: Array<Record<string, unknown>>;
  authored?: Record<string, unknown>;
  authority?: ReturnType<typeof eventOrigin>;
  markup?: string;
}

export const constructedContent = (params: {
  readonly document: SourceDocument;
  readonly projection: StateProjection;
  readonly spoken: Readonly<Record<string, import("../source/passages").Spoken>>;
  readonly registry: RegistryObject;
  readonly stored: StoredDataSnapshot;
  readonly pageDir: string;
  readonly files: Readonly<Record<string, string>>;
  readonly outcomes: Readonly<Record<string, string>>;
  readonly retired: ReadonlySet<string>;
  readonly thread: string;
  readonly sourceFilePath?: (source: string) => string;
}): Array<Record<string, unknown> | string> => {
  const {
    document,
    projection,
    spoken,
    registry,
    stored,
    pageDir,
    files,
    outcomes,
    retired,
    thread,
    sourceFilePath,
  } = params;

  const byId: Record<string, MutableConstructedNode> = {};
  const parents: Record<string, string | null> = {};

  const clonePrepare = (
    items: ReadonlyArray<AuthoringNode>,
    parent: string | null = null,
  ): Array<MutableConstructedNode | string> => {
    const out: Array<MutableConstructedNode | string> = [];
    for (const item of items) {
      if (typeof item === "string") {
        out.push(item);
        continue;
      }
      const attrs: Record<string, string | null> = { ...item.attrs };
      const identity = item.attrs.id;
      const node: MutableConstructedNode = {
        tag: item.tag,
        attrs,
        content: [],
        source: { line: item.line, column: item.column },
        edit: { kind: "thread", thread },
        ...(item.markup !== undefined ? { markup: item.markup } : {}),
      };
      if (identity !== undefined && identity.length > 0) {
        byId[identity] = node;
        parents[identity] = parent;
      }
      const entry = Predicate.isObject(registry[item.tag])
        ? (registry[item.tag] as RegistryObject)
        : {};
      if (upgraded(registry, item.tag)) {
        node.vocabulary = item.tag;
      }
      const inputs = inputReadings(
        item.attrs,
        entry,
        stored,
        pageDir,
        files,
        sourceFilePath,
      );
      if (Object.keys(inputs).length > 0) {
        node.inputs = inputs;
      }
      node.content = clonePrepare(
        item.content,
        identity !== undefined && identity.length > 0 ? identity : parent,
      );
      out.push(node);
    }
    return out;
  };

  const roots = clonePrepare(document.authoring.content);
  const members = document.byId;
  const placed = new Map<
    string,
    {
      readonly widget: string;
      readonly verb: string;
      readonly record: import("../source/registry").RecordSpec;
    }
  >();

  const ordered: Array<{
    readonly unit: string;
    readonly entry: import("./projection").ProjectedEntry;
  }> = [];
  for (const unit of Object.keys(byId)) {
    for (const entry of projection.desiredByUnit.get(unit) ?? []) {
      ordered.push({ unit, entry });
    }
  }
  ordered.sort((a, b) => a.entry.event.seq - b.entry.event.seq);

  for (const { unit, entry } of ordered) {
    const owner = byId[unit]!;
    const { event, spec } = entry;
    const widget = String(event["widget"]);
    const authority = eventOrigin(event);
    const reading: Record<string, unknown> = {
      verb: event["verb"],
      detail: event["detail"],
      origin: authority,
    };
    const rec = recorded(spec as unknown as Readonly<Record<string, unknown>>);
    if (rec !== null) {
      reading["construction"] = rec;
    }
    (owner.state ??= []).push(reading);
    if (rec === null) continue;

    const detail = event["detail"] as Readonly<Record<string, unknown>>;
    const value = detail["value"];
    if (rec.kind === "body") {
      const authored = (owner.authored ??= {});
      if (!Object.hasOwn(authored, "content")) authored["content"] = owner.content;
      owner.content = [String(value ?? "")];
    } else if (rec.kind === "value" && rec.attr !== undefined) {
      const authored = (owner.authored ??= {});
      if (!Object.hasOwn(authored, "attrs")) authored["attrs"] = { ...owner.attrs };
      if (value === null || value === undefined) {
        delete owner.attrs[rec.attr];
      } else {
        owner.attrs[rec.attr] = String(value);
      }
    } else if (rec.kind === "position") {
      const authored = (owner.authored ??= {});
      authored["placement"] = { parent: parents[unit] ?? null };
      placed.set(`${widget}\0${String(event["verb"])}`, {
        widget,
        verb: String(event["verb"]),
        record: rec,
      });
    }
  }

  const marks = attributeMarks(members, spoken, registry);
  const named = new Map<string, Record<string, Set<string>>>();
  for (const [widget, rec] of Object.entries(members)) {
    const regEntry = registry[rec.tag];
    if (!Predicate.isObject(regEntry)) continue;
    for (const [verb, spec] of stateSpecs(regEntry as RegistryObject)) {
      if (spec.record?.kind !== "attribute" || spec.record.attr === undefined) {
        continue;
      }
      const attr = spec.record.attr;
      const held = projection.desired.get(coordinateKey([widget, widget, verb]));
      const value = new Set<string>(
        held !== undefined
          ? ((held.event["detail"] as Readonly<Record<string, unknown>>)[
              "value"
            ] as ReadonlyArray<string>)
          : (markupValue(widget, spec, members, marks) as ReadonlyArray<string>),
      );
      if (!named.has(attr)) {
        named.set(attr, recordMembers(spec.record, projection, members, registry));
      }
      for (const identity of named.get(attr)![widget] ?? []) {
        const node = byId[identity];
        if (node === undefined) continue;
        if (Object.hasOwn(node.attrs, attr) === value.has(identity)) continue;
        const authored = (node.authored ??= {});
        if (!Object.hasOwn(authored, "attrs")) authored["attrs"] = { ...node.attrs };
        if (value.has(identity)) {
          node.attrs[attr] = null;
        } else {
          delete node.attrs[attr];
        }
        if (held !== undefined) {
          node.authority = eventOrigin(held.event);
        }
      }
    }
  }

  const orders = new AuthoredOrders(members, registry);
  for (const { widget, verb, record: rec } of placed.values()) {
    const order = foldedPositions(widget, verb, rec, orders, projection);
    const units = new Set<string>();
    for (const listed of Object.values(order)) {
      for (const u of listed) units.add(u);
    }
    for (const [container, listed] of Object.entries(order)) {
      const containerNode = byId[container];
      if (containerNode === undefined) continue;
      const content = containerNode.content;
      const slots: Array<number> = [];
      for (let i = 0; i < content.length; i++) {
        const item = content[i]!;
        if (
          typeof item !== "string" &&
          item.attrs.id !== undefined &&
          item.attrs.id !== null &&
          units.has(item.attrs.id)
        ) {
          slots.push(i);
        }
      }
      const nodes = listed.map((u) => byId[u]!);
      const count = Math.min(slots.length, nodes.length);
      for (let i = 0; i < count; i++) {
        content[slots[i]!] = nodes[i]!;
      }
      if (nodes.length > slots.length) {
        content.push(...nodes.slice(slots.length));
      }
      for (let i = slots.length - 1; i >= nodes.length; i--) {
        content.splice(slots[i]!, 1);
      }
    }
  }

  const visible = (
    items: ReadonlyArray<MutableConstructedNode | string>,
    parent: MutableConstructedNode | null = null,
  ): Array<Record<string, unknown> | string> => {
    const result: Array<Record<string, unknown> | string> = [];
    for (const node of items) {
      if (typeof node === "string") {
        result.push(node);
        continue;
      }
      const id = node.attrs.id;
      if (id !== undefined && id !== null && retired.has(id)) continue;
      const entry = Predicate.isObject(registry[node.tag])
        ? (registry[node.tag] as RegistryObject)
        : {};
      const retiredWhen = entry["retired-when"];
      const owners = Array.isArray(entry["owners"])
        ? (entry["owners"] as ReadonlyArray<string>)
        : [];
      const parentId = parent?.attrs.id;
      if (
        parent !== null &&
        Predicate.isString(retiredWhen) &&
        owners.includes(parent.tag) &&
        parentId !== undefined &&
        parentId !== null &&
        outcomes[parentId] === retiredWhen
      ) {
        continue;
      }
      const nextContent = visible(node.content, node);
      result.push({
        ...node,
        content: nextContent,
      });
    }
    return result;
  };

  return visible(roots);
};
