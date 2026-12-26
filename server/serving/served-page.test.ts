/**
 * Unit tests for `server/serving/served-page.ts` (`neededRevisions`,
 * `buildServedReading`, `buildBrowserState`, `browserDocument`, `servedEvent`,
 * `tabEvents`).
 */
import { Result } from "effect";
import { describe, expect, it } from "vitest";
import type { PagePresence } from "../agents/presence";
import { workState } from "../records/activity";
import { admitEvents, createMemoryPageView } from "../records/admission";
import { composeDefaultLayer } from "../records/contract-test-helpers";
import { type EventRecord, toEventRecord } from "../records/events";
import { pageReading } from "../records/projection";
import { parseSourceDocument } from "../source/html";
import { createSourceReading } from "../source/reading";
import { type ComposedRegistry, EMPTY_COMPOSED_REGISTRY } from "../source/registry";
import type { LoadedRevision } from "../source/revisions";
import {
  browserDocument,
  buildBrowserState,
  buildServedReading,
  neededRevisions,
  servedEvent,
  tabEvents,
} from "./served-page";

const NOW = "2026-06-01T12:00:00+00:00";

const CHOICE_REGISTRY: ComposedRegistry = {
  ...EMPTY_COMPOSED_REGISTRY,
  "lf-choice": {
    content: "empty",
    attributes: {
      type: "object",
      properties: {
        id: { type: "string" },
        label: { type: "string" },
        picked: { type: "string", enum: ["a", "b"] },
      },
    },
    awaits: { value: "pick" },
    verbs: {
      pick: {
        unit: "widget",
        record: { kind: "value", attr: "picked" },
      },
    },
  },
};

const IDLE_PRESENCE: PagePresence = {
  handover: {},
  listening: false,
  unanswered_wake: null,
  session_alive: null,
  live_turn: null,
  session_name: null,
  input_wakes: false,
  cursor: 0,
  user_unacknowledged: 0,
  agent: "Agent",
  claim_session: null,
  turn: null,
  turn_closed: null,
  turn_opened: null,
  session_began: null,
  claimed_at: null,
  turn_takes_input: false,
  session_cwd: null,
};

describe("server/serving/served-page", () => {
  it("computes neededRevisions and builds a complete ServedReading with zero unsafe casts", () => {
    const html =
      '<main><p id="p1">Intro text</p><lf-choice id="q1" label="Pick one"></lf-choice></main>';
    const doc = parseSourceDocument(html);
    const r1Reading = createSourceReading(doc, CHOICE_REGISTRY);
    const view = createMemoryPageView({
      revisions: new Map([[1, createSourceReading(doc, CHOICE_REGISTRY)]]),
    });

    const activation: EventRecord = {
      kind: "activation",
      id: "act1",
      seq: 1,
      ts: NOW,
      author: "page",
      attention: false,
      revision: 1,
      activation: "r1-0123456789abcdef",
    };

    const admitted = admitEvents(
      view,
      [activation],
      [
        {
          kind: "action",
          id: "a1",
          author: "user",
          revision: 1,
          widget: "q1",
          verb: "pick",
          detail: { value: "a" },
          answered: true,
          attempt: "attempt-000000000001",
        },
        {
          kind: "comment",
          id: "c1",
          author: "user",
          revision: 1,
          text: "Looks good",
          anchor: { element: "p1" },
          attempt: "attempt-000000000002",
        },
        {
          kind: "seen",
          id: "s1",
          author: "user",
          revision: 1,
        },
      ],
      { now: NOW },
    );
    expect(Result.isSuccess(admitted)).toBe(true);
    const events = [
      activation,
      ...(Result.isSuccess(admitted) ? admitted.success : []),
    ];

    expect(neededRevisions(events, 1)).toEqual([1]);

    const work = workState("/tmp/page", events, r1Reading, 1, IDLE_PRESENCE, NOW);
    const r1Loaded: LoadedRevision = {
      revision: 1,
      name: "r1-0123456789abcdef",
      activatedAt: NOW,
      htmlRelPath: "revisions/r1.html",
      executable: "r1-exec",
      artifact: {
        html: new TextEncoder().encode(html),
        resources: new Map(),
        packages: ["default"],
        hasLayerPackages: true,
        manifestBytes: new Uint8Array(),
        digest: "sha256:0123456789abcdef",
      },
      reading: r1Reading,
    };

    const state = buildServedReading({
      now: NOW,
      taken: 1780315200,
      activeRevision: 1,
      events,
      allRevisions: new Set([1]),
      revisions: new Map([[1, r1Loaded]]),
      work,
      data: { version: "empty", sources: {} },
      files: { doc: { path: "/tmp/doc.md", label: "doc.md" } },
      presence: IDLE_PRESENCE,
    });

    expect(state.active?.revision).toBe(1);
    expect(state.seen?.revision).toBe(1);
    expect(state.last_visit).toBeNull();
    expect(state.files).toEqual({ doc: { label: "doc.md" } });
    expect(state.browser).not.toBeNull();

    const r1View = state.browser!.views["1"]!;
    expect(r1View.basis).toEqual({ revision: 1, through_seq: 4 });
    expect(r1View.document.projection.actions).toEqual(["a1"]);
    expect(r1View.questions).toHaveLength(1);
    expect(r1View.questions[0]?.answered).toBe(true);
    expect(r1View.thread.threads).toHaveLength(1);
    expect(r1View.thread.threads[0]?.id).toBe("c1");
    expect(r1View.undo[0]?.newest).toBe(true);
    expect(r1View.undo[0]?.event.id).toBe("c1");
    expect(r1View.undo.some((u) => u.event.id === "a1")).toBe(true);

    // History includes comment + action (newest first), excluding activation + seen.
    expect(state.browser!.history.map((h) => h.id)).toEqual(["c1", "a1"]);

    // tabEvents strips facts and keeps widget actions + user attempts.
    const tab = tabEvents(events);
    expect(tab.map((e) => e.id)).toEqual(["a1", "c1"]);
    expect("facts" in servedEvent(events[1]!)).toBe(false);

    // browserDocument and buildBrowserState project revision views directly.
    const docView = browserDocument(pageReading(r1Reading, events, 1));
    expect(docView).toEqual(r1View.document);
    const directBrowser = buildBrowserState(
      new Map([[1, r1Reading]]),
      events,
      1,
      new Set([1]),
      work,
    );
    expect(directBrowser).toEqual(state.browser);
  });

  it("handles pre-revision-1 pages cleanly with browser: null", () => {
    expect(neededRevisions([], null)).toEqual([]);
    const work = workState("/tmp/empty", [], null, null, IDLE_PRESENCE, NOW);
    const state = buildServedReading({
      now: NOW,
      taken: 1780315200,
      activeRevision: null,
      events: [],
      allRevisions: new Set(),
      revisions: new Map(),
      work,
      data: { version: "empty", sources: {} },
      files: {},
      presence: IDLE_PRESENCE,
    });

    expect(state.browser).toBeNull();
    expect(state.active).toBeNull();
    expect(state.events).toEqual([]);
  });

  it("keeps only user gestures in force on undo lists and stops the newest walk at unpainted gestures", () => {
    const emptyReading = createSourceReading(
      parseSourceDocument("<main></main>"),
      EMPTY_COMPOSED_REGISTRY,
    );
    const readings = new Map([[1, emptyReading]]);
    const ev = (record: Record<string, unknown>, seq: number): EventRecord =>
      toEventRecord({ ts: NOW, author: "user", attention: false, ...record }, seq);

    // Resolved, undone-resolve, re-resolved, and reactions (including an agent-answered reaction).
    const speechEvents: Array<EventRecord> = [
      ev({ id: "c1", kind: "comment", revision: 1, text: "question" }, 1),
      ev({ id: "r1", kind: "resolve", thread: "c1" }, 2),
      ev({ id: "u1", kind: "undo", undoes: "r1" }, 3),
      ev({ id: "r2", kind: "resolve", thread: "c1" }, 4),
      ev({ id: "rx1", kind: "comment", revision: 1, emoji: "👍" }, 5),
      ev({ id: "rx2", kind: "comment", revision: 1, emoji: "👍" }, 6),
      ev(
        {
          id: "reply",
          kind: "reply",
          author: "agent",
          parent: "rx2",
          revision: 1,
          text: "answered",
        },
        7,
      ),
    ];
    const speechWork = workState(
      "/tmp/page",
      speechEvents,
      emptyReading,
      1,
      IDLE_PRESENCE,
      NOW,
    );
    const speechUndo = buildBrowserState(
      readings,
      speechEvents,
      1,
      new Set([1]),
      speechWork,
    ).views["1"]!.undo;
    expect(speechUndo.map((c) => [c.event.id, c.newest ?? false])).toEqual([
      ["rx2", true],
      ["rx1", false],
      ["r2", false],
    ]);

    // Bookkeeping and withdrawn gestures do not end the walk; an unpainted action does.
    const walkEvents: Array<EventRecord> = [
      ev({ id: "c1", kind: "comment", revision: 1, text: "question" }, 1),
      ev({ id: "r1", kind: "resolve", thread: "c1" }, 2),
      ev({ id: "read", kind: "read", messages: ["c1"] }, 3),
      ev({ id: "c2", kind: "comment", revision: 1, text: "another" }, 4),
      ev({ id: "r2", kind: "resolve", thread: "c2" }, 5),
      ev({ id: "u2", kind: "undo", undoes: "r2" }, 6),
      ev(
        {
          id: "a1",
          kind: "action",
          revision: 1,
          widget: "gone",
          verb: "choose",
          detail: {},
          meaning: { scope: "page", state: null, depends: [] },
        },
        7,
      ),
    ];
    const walk = (log: ReadonlyArray<EventRecord>) => {
      const work = workState("/tmp/page", log, emptyReading, 1, IDLE_PRESENCE, NOW);
      return buildBrowserState(readings, log, 1, new Set([1]), work).views[
        "1"
      ]!.undo.map((item) => [item.event.id, item.newest ?? false]);
    };
    expect(walk(walkEvents)).toEqual([["r1", false]]);
    expect(walk(walkEvents.slice(0, -1))).toEqual([
      ["c2", true],
      ["r1", false],
    ]);
    expect(walk(walkEvents.slice(0, -1).filter((e) => e.id !== "c2"))).toEqual([
      ["r1", true],
    ]);
  });

  it("offers each revision view only the gestures it paints (including restated groups, excluding dropped widgets)", () => {
    const registry = composeDefaultLayer();
    const oldHtml =
      '<main><section id="plan">' +
      '<lf-group id="plan-choice-decision" label="Plan"><h3 id="plan-h">Plan</h3>' +
      '<lf-options id="picks"><lf-option id="flag-first">Flag first</lf-option></lf-options></lf-group>' +
      '<lf-group id="kept-decision" label="Kept"><h3 id="kept-h">Kept</h3>' +
      '<lf-options id="kept"><lf-option id="kept-one">One</lf-option></lf-options></lf-group>' +
      '<lf-group id="gone-decision" label="Gone"><h3 id="gone-h">Gone</h3>' +
      '<lf-options id="gone"><lf-option id="gone-one">One</lf-option></lf-options></lf-group>' +
      "</section></main>";
    const newHtml = oldHtml.replace(
      /<lf-group id="gone-decision"[\s\S]*?<\/lf-group>/,
      "",
    );
    const readings = new Map([
      [1, createSourceReading(parseSourceDocument(oldHtml), registry)],
      [2, createSourceReading(parseSourceDocument(newHtml), registry)],
    ]);
    const view = createMemoryPageView({ revisions: readings });
    const admitted = admitEvents(
      view,
      [],
      [
        {
          kind: "action",
          id: "kept-ev",
          author: "user",
          revision: 1,
          widget: "kept",
          verb: "choose",
          detail: { value: ["kept-one"] },
          answered: true,
        },
        {
          kind: "action",
          id: "gone-ev",
          author: "user",
          revision: 1,
          widget: "gone",
          verb: "choose",
          detail: { value: ["gone-one"] },
          answered: true,
        },
        {
          kind: "action",
          id: "restated-ev",
          author: "user",
          revision: 1,
          widget: "picks",
          verb: "choose",
          detail: { value: ["flag-first"] },
          answered: true,
        },
      ],
      { now: NOW },
    );
    expect(Result.isSuccess(admitted)).toBe(true);
    const events: Array<EventRecord> = [
      ...(Result.isSuccess(admitted) ? admitted.success : []),
      toEventRecord(
        {
          kind: "version",
          id: "v2",
          seq: 4,
          ts: NOW,
          author: "agent",
          attention: false,
          version: 2,
          revision: 2,
          text: "Rewrote the plan choice.",
          restated: ["picks"],
        },
        4,
      ),
    ];
    const work = workState(
      "/tmp/page",
      events,
      readings.get(2)!,
      2,
      IDLE_PRESENCE,
      NOW,
    );
    const views = buildBrowserState(readings, events, 2, new Set([1, 2]), work).views;
    expect(views["1"]!.undo.map((item) => item.event.id)).toEqual([
      "restated-ev",
      "gone-ev",
      "kept-ev",
    ]);
    expect(views["2"]!.undo.map((item) => item.event.id)).toEqual([
      "restated-ev",
      "kept-ev",
    ]);
  });
});
