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
import type { EventRecord } from "../records/events";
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
      revisions: new Map([[1, { document: doc, registry: CHOICE_REGISTRY }]]),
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
});
