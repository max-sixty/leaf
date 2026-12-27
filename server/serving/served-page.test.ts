/**
 * Unit tests for `server/serving/served-page.ts` (`neededRevisions`,
 * `buildServedReading`, `buildBrowserState`, `browserDocument`, `servedEvent`,
 * `tabEvents`).
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Result, Schema, type Scope } from "effect";
import { describe, expect, it } from "vitest";
import { LiveAgentsLayer } from "../agents/live-layer";
import { activateSource } from "../records/activation";
import { workState } from "../records/activity";
import { admitEvents, createMemoryPageView } from "../records/admission";
import { composeDefaultLayer } from "../records/contract-test-helpers";
import { type EventRecord, toEventRecord } from "../records/events";
import { pageReading } from "../records/projection";
import { UNCLAIMED } from "../records/test-helpers";
import { sampleEvents } from "../records/threads";
import { withPageTransaction } from "../records/transaction";
import { parseSourceDocument } from "../source/html";
import { createSourceReading } from "../source/reading";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  KERNEL_PROTOCOL,
} from "../source/registry";
import { type LoadedRevision, RevisionCache } from "../source/revisions";
import { canonicalPath } from "../storage/files";
import { makeLivePageSource } from "./page-source";
import { ServingRuntime } from "./runtime";
import {
  browserDocument,
  buildBrowserState,
  buildServedReading,
  neededRevisions,
  servedEvent,
  tabEvents,
} from "./served-page";
import {
  ServedEvent,
  ServedLivePage,
  ServedMessage,
  ServedReading,
  ServedWorkflow,
} from "./served-state";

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

const OPTIONS_REGISTRY: ComposedRegistry = {
  ...EMPTY_COMPOSED_REGISTRY,
  "lf-options": {
    content: "members",
    attributes: { type: "object", properties: { id: { type: "string" } } },
    awaits: { value: "choose" },
    verbs: {
      choose: {
        unit: "widget",
        record: { kind: "attribute", attr: "selected" },
        detail: {
          type: "object",
          properties: { value: { type: "array", items: { type: "string" } } },
          required: ["value"],
          additionalProperties: false,
        },
      },
    },
  },
  "lf-option": {
    owners: ["lf-options"],
    content: "prose",
    attributes: { type: "object", properties: { id: { type: "string" } } },
  },
};
const page = (alpha: string, rest = "") =>
  parseSourceDocument(`<main>${alpha}<p id="gamma">Gamma</p>${rest}</main>`);
const ALPHA = '<p id="alpha">Alpha</p>';
const BETA = '<p id="alpha">Beta</p>';

const live = (revision: number): EventRecord => ({
  kind: "activation",
  id: `act${revision}`,
  seq: revision,
  ts: NOW,
  author: "page",
  attention: false,
  revision,
  activation: `r${revision}-0123456789abcdef`,
});

/** The log of `documents`, each live in turn, and a drawing sent from `revision`. */
const drawnFrom = (
  documents: ReadonlyArray<ReturnType<typeof page>>,
  revision: number,
  element = "alpha",
): ReadonlyArray<EventRecord> => {
  const activations = documents.map((_, at) => live(at + 1));
  const admitted = admitEvents(
    createMemoryPageView({
      revisions: new Map(
        documents.map((document, at) => [
          at + 1,
          createSourceReading(document, CHOICE_REGISTRY),
        ]),
      ),
    }),
    activations,
    [
      {
        kind: "comment",
        id: "d1",
        author: "user",
        revision,
        anchor: { element },
        drawing: {
          strokes: [
            [
              [0, 0],
              [40, 0],
            ],
          ],
          box: [200, 20],
          viewport: [1200, 800],
          scheme: "light",
        },
      },
    ],
    { now: NOW },
  );
  if (Result.isFailure(admitted)) throw admitted.failure;
  return [...activations, ...admitted.success];
};

/** What each view of `documents` serves as the drawing's `drawn_on`. */
const drawnOnEach = (
  documents: ReadonlyArray<ReturnType<typeof page>>,
  events: ReadonlyArray<EventRecord>,
) => {
  const revisions = new Map(
    documents.map((document, at) => [
      at + 1,
      {
        reading: createSourceReading(document, CHOICE_REGISTRY),
        artifact: { resources: new Map() },
      },
    ]),
  );
  const newest = documents.length;
  const work = workState(
    "/tmp/page",
    events,
    revisions.get(newest)!.reading,
    newest,
    UNCLAIMED,
    NOW,
  );
  const { views } = buildBrowserState(
    revisions,
    events,
    newest,
    new Set(revisions.keys()),
    work,
  );
  return Object.values(views).map((view) => view.thread.threads[0]?.drawn_on);
};

describe("a thread's drawing", () => {
  it("shows on each version that writes its element as it was", () => {
    const documents = [
      page(BETA),
      page(ALPHA),
      page("", ALPHA),
      page(BETA),
      page(""),
      page(ALPHA),
    ];
    const seen = { url: "/revisions/r2-0123456789abcdef.html", version: null };
    expect(drawnOnEach(documents, drawnFrom(documents, 2))).toEqual([
      ...[seen, null, null],
      ...[seen, seen, null],
    ]);
  });

  it("shows on a version that only lays its element's source out again", () => {
    const documents = [
      page('<ul id="alpha"><li>One  <b>two</b></li><li>Three</li></ul>'),
      page(
        '<ul id="alpha">\n  <li>\n    One\n    <b>two</b>\n  </li>\n  <li>Three</li>\n</ul>',
      ),
      page('<ul id="alpha"><li>One <b>two</b></li><li>Four</li></ul>'),
    ];
    expect(drawnOnEach(documents, drawnFrom(documents, 1))).toEqual([
      null,
      null,
      { url: "/revisions/r1-0123456789abcdef.html", version: null },
    ]);
  });

  it("goes from a code block once a line in it moves", () => {
    const code = (body: string) =>
      page(`<figure id="alpha">\n  <pre>${body}</pre>\n</figure>`);
    const documents = [
      code("a\n  b"),
      page('<figure id="alpha"><pre>a\n  b</pre></figure>'),
      code("a\n\n  b"),
      code("a\nb"),
    ];
    const gone = { url: "/revisions/r1-0123456789abcdef.html", version: null };
    expect(drawnOnEach(documents, drawnFrom(documents, 1))).toEqual([
      null,
      null,
      gone,
      gone,
    ]);
  });

  it("sent after its element changed shows only where it was drawn", () => {
    const documents = [page(ALPHA), page(BETA)];
    expect(drawnOnEach(documents, drawnFrom(documents, 1))).toEqual([
      null,
      { url: "/revisions/r1-0123456789abcdef.html", version: null },
    ]);
  });

  it("stays on an element the page doesn't author", () => {
    const documents = [page(ALPHA), page(BETA)];
    const events = drawnFrom(documents, 1, "made-by-a-script");
    expect(drawnOnEach(documents, events)).toEqual([null, null]);
  });

  it("copied into a sample shows only on the element it was drawn on", () => {
    const parent = page(ALPHA);
    const copied = sampleEvents(parent, drawnFrom([parent], 1), new Set(["d1"]));
    const events = [live(1), ...copied.map((event) => toEventRecord(event, 2))];
    expect(drawnOnEach([page(ALPHA)], events)).toEqual([null]);
    expect(drawnOnEach([page(BETA)], events)).not.toEqual([null]);
  });
});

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
          says: "Picked “a”",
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

    const work = workState("/tmp/page", events, r1Reading, 1, UNCLAIMED, NOW);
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
      presence: UNCLAIMED,
    });

    expect(state.active?.revision).toBe(1);
    expect(state.seen?.revision).toBe(1);
    expect(state.last_visit).toBeNull();
    expect(state.files).toEqual({ doc: { label: "doc.md" } });
    expect(state.browser).not.toBeNull();

    const r1View = state.browser!.views["1"]!;
    expect(r1View.basis).toEqual({ revision: 1, through_seq: 4 });
    expect(r1View.document.projection.desired).toEqual(["a1"]);
    expect(r1View.questions).toHaveLength(1);
    expect(r1View.questions[0]?.answered).toBe(true);
    expect(r1View.thread.threads).toHaveLength(1);
    expect(r1View.thread.threads[0]?.id).toBe("c1");
    expect(r1View.undo[0]?.newest).toBe(true);
    expect(r1View.undo[0]?.event.id).toBe("c1");
    expect(r1View.undo.find((u) => u.event.id === "a1")?.event).toMatchObject({
      says: "Picked “a”",
    });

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
      new Map([[1, r1Loaded]]),
      events,
      1,
      new Set([1]),
      work,
    );
    expect(directBrowser).toEqual(state.browser);
  });

  it.each([[["felt"]], [["cedar", "felt"]]])(
    "leaves Undo nothing of picks %j once a revision restates the last",
    (picks) => {
      const roof = (felt = "", steel = "") =>
        parseSourceDocument(
          `<main><lf-options id="roof"><lf-option id="felt"${felt}>Felt</lf-option><lf-option id="cedar">Cedar</lf-option><lf-option id="steel"${steel}>Steel</lf-option></lf-options></main>`,
        );
      const documents = [roof(), roof(" restated", " selected")];
      const view = createMemoryPageView({
        revisions: new Map(
          documents.map((document, at) => [
            at + 1,
            createSourceReading(document, OPTIONS_REGISTRY),
          ]),
        ),
      });
      const reading = createSourceReading(documents[1]!, OPTIONS_REGISTRY);
      const activation = (revision: number, seq: number): EventRecord => ({
        kind: "activation",
        id: `r${revision}`,
        seq,
        ts: NOW,
        author: "page",
        attention: false,
        revision,
        activation: `r${revision}-0123456789abcdef`,
        ...(revision === 2 ? { restated: ["felt"] } : {}),
      });
      const log: Array<EventRecord> = [activation(1, 1)];
      const user = (event: Readonly<Record<string, unknown>>) => {
        const admitted = admitEvents(
          view,
          log,
          [{ author: "user", answered: true, ...event }],
          { now: NOW },
        );
        if (Result.isFailure(admitted)) throw admitted.failure;
        log.push(...admitted.success);
      };
      const pick = (value: string, revision: number, id = value) =>
        user({
          kind: "action",
          id,
          revision,
          widget: "roof",
          verb: "choose",
          detail: { value: [value] },
        });
      const reads = () => {
        const work = workState("/tmp/page", log, reading, 2, UNCLAIMED, NOW);
        const { views } = buildBrowserState(
          new Map([[2, { reading, artifact: { resources: new Map() } }]]),
          log,
          2,
          new Set([2]),
          work,
        );
        const { document, undo, questions } = views["2"]!;
        return {
          standing: document.projection.desired,
          undo: undo.map(({ event }) => event.id),
          answer: questions[0]?.answer?.value,
        };
      };

      for (const value of picks) pick(value, 1);
      log.push(activation(2, log.length + 1));
      const markup = { standing: [], undo: [], answer: ["steel"] };
      expect(reads()).toEqual(markup);
      // An undo sent from a tab that hadn't seen the revision.
      user({ kind: "undo", id: "crossing", undoes: "felt" });
      expect(reads()).toEqual(markup);

      pick("cedar", 2, "later");
      expect(reads()).toEqual({
        standing: ["later"],
        undo: ["later"],
        answer: ["cedar"],
      });
      user({ kind: "undo", id: "back", undoes: "later" });
      expect(reads()).toEqual(markup);
    },
  );

  it("handles pre-revision-1 pages cleanly with browser: null", () => {
    expect(neededRevisions([], null)).toEqual([]);
    const work = workState("/tmp/empty", [], null, null, UNCLAIMED, NOW);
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
      presence: UNCLAIMED,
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
    const readings = new Map([
      [1, { reading: emptyReading, artifact: { resources: new Map() } }],
    ]);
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
      UNCLAIMED,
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
      const work = workState("/tmp/page", log, emptyReading, 1, UNCLAIMED, NOW);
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
    const servedRevisions = new Map(
      [...readings].map(([rev, reading]) => [
        rev,
        { reading, artifact: { resources: new Map() } },
      ]),
    );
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
    const work = workState("/tmp/page", events, readings.get(2)!, 2, UNCLAIMED, NOW);
    const views = buildBrowserState(
      servedRevisions,
      events,
      2,
      new Set([1, 2]),
      work,
    ).views;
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

const FLAG =
  '<lf-option id="flag-first" label="Flag first"><small class="lf-tag">effort: low</small> <strong>Flag first</strong> Ship dark.</lf-option>';
const FLAG_FIRST = {
  tag: "lf-option",
  name: "Flag first",
  says: "effort: low Flag first Ship dark.",
};
const planPage = (flag: string) =>
  `<!doctype html><html lang="en"><head><title>t</title></head><body><main>
<lf-group id="plan" label="Plan"><h2>Which plan should lead?</h2>
<lf-options id="plan-choice" multiple>${flag}<lf-option id="backfill-first" label="Backfill first"><strong>Backfill first</strong></lf-option></lf-options></lf-group>
<lf-board id="b1"><lf-column id="c-todo" label="Todo"><lf-card id="a" label="a">a</lf-card></lf-column><lf-column id="c-done" label="Done"></lf-column></lf-board>
</main></body></html>`;
const ABOUT_FLAG = {
  kind: "comment",
  revision: 1,
  anchor: { element: "flag-first" },
  text: "Why lead with this?",
};

/** A page as its live server reads it, with the number of each revision it loads. */
const livePage = Effect.fnUntraced(function* (html: string) {
  const fs = yield* FileSystem.FileSystem;
  const dir = yield* canonicalPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "leaf-served-" }),
  );
  const write = (name: string, text: string) =>
    fs.writeFileString(`${dir}/${name}`, text);
  yield* write(
    "layer.json",
    JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages: [] }),
  );
  yield* write("events.jsonl", "");
  const save = (saved: string) =>
    write("index.html", saved).pipe(Effect.andThen(activateSource(dir)));
  yield* save(html);
  const post = (event: Readonly<Record<string, unknown>>) =>
    withPageTransaction(dir, {}, (tx) =>
      tx.appendAdmitted({ author: "user", ...event }),
    ).pipe(Effect.map(({ record }) => record));
  const loads: Array<number> = [];
  const cache = yield* RevisionCache;
  const source = yield* makeLivePageSource(dir).pipe(
    Effect.provideService(RevisionCache, {
      ...cache,
      load: (page, revision, events) => {
        loads.push(revision);
        return cache.load(page, revision, events);
      },
    }),
  );
  const thread = (view = 2) =>
    source
      .stateFor(view)
      .pipe(Effect.map(({ browser }) => browser!.views[view]!.thread.threads[0]!));
  return { save, post, thread, loads };
});

const LiveServer = ServingRuntime.layer.pipe(
  Layer.provideMerge(LiveAgentsLayer),
  Layer.provideMerge(BunServices.layer),
);

const runLive = <A, E>(
  effect: Effect.Effect<A, E, Layer.Success<typeof LiveServer> | Scope.Scope>,
) => Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(LiveServer)));

describe("a thread on an element its version no longer holds", () => {
  it.each([false, true])(
    "names the element as the comment's version did (resolved=%s)",
    (resolved) =>
      runLive(
        Effect.gen(function* () {
          const { save, post, thread } = yield* livePage(planPage(FLAG));
          const { id } = yield* post(ABOUT_FLAG);
          if (resolved) yield* post({ kind: "resolve", thread: id });
          yield* save(planPage(""));
          if (resolved) yield* post({ kind: "reopen", thread: id });
          expect(yield* thread()).toMatchObject({
            id,
            anchor: resolved ? { element: "flag-first" } : null,
            gone_element: FLAG_FIRST,
          });
        }),
      ),
  );

  it("names it for a comment made on a view of an earlier version", () =>
    runLive(
      Effect.gen(function* () {
        const { save, post, thread } = yield* livePage(planPage(FLAG));
        yield* save(planPage(""));
        expect((yield* post(ABOUT_FLAG)).facts?.element).toEqual(FLAG_FIRST);
        expect((yield* thread()).gone_element).toEqual(FLAG_FIRST);
      }),
    ));

  it("loads no earlier version to name it, whatever the user did there", () =>
    runLive(
      Effect.gen(function* () {
        const { save, post, thread, loads } = yield* livePage(planPage(FLAG));
        for (const gesture of [
          ABOUT_FLAG,
          {
            widget: "plan-choice",
            verb: "choose",
            detail: { value: ["backfill-first"] },
            answered: false,
          },
          { widget: "plan-choice", verb: "answer", detail: {}, answered: true },
          {
            widget: "b1",
            verb: "move",
            detail: { unit: "a", value: "c-done", rank: "0i" },
          },
        ]) {
          yield* post({ kind: "action", revision: 1, ...gesture });
        }
        yield* save(planPage(""));
        yield* thread();
        loads.length = 0;
        expect((yield* thread()).gone_element).toEqual(FLAG_FIRST);
        expect(loads).toContain(2);
        expect(loads).not.toContain(1);
      }),
    ));

  it("calls no element gone that a later version adds", () =>
    runLive(
      Effect.gen(function* () {
        const { save, post, thread } = yield* livePage(planPage(""));
        yield* save(planPage(FLAG));
        yield* post({ ...ABOUT_FLAG, revision: 2 });
        expect((yield* thread(1)).gone_element).toBeNull();
      }),
    ));
});

describe("served-state Effect schemas", () => {
  const decodeStrict = <S extends Schema.Codec<unknown, unknown, never, never>>(
    schema: S,
    value: unknown,
  ) => Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })(value);

  const BASE_COMMENT = {
    attention: true,
    id: "c1",
    ts: NOW,
    author: "user",
    kind: "comment",
    seq: 1,
    revision: 1,
    text: "Hello",
  };

  it("enforces kernel event schemas, served message relaxation, and excess-property closure", () => {
    expect(() => decodeStrict(ServedEvent, BASE_COMMENT)).not.toThrow();
    expect(() => decodeStrict(ServedEvent, { ...BASE_COMMENT, extra: 1 })).toThrow();
    expect(() => decodeStrict(ServedEvent, { ...BASE_COMMENT, seq: 0 })).toThrow();
    expect(() => decodeStrict(ServedEvent, { ...BASE_COMMENT, text: "" })).toThrow();

    // Served messages accept empty text (withdrawn or deleted) and reject unknown fields.
    const withdrawn = {
      ...BASE_COMMENT,
      text: "",
      content_version: "c1",
      withdrawn: { id: "u1", ts: NOW, was: "Hello" },
    };
    expect(() => decodeStrict(ServedMessage, withdrawn)).not.toThrow();
    expect(() => decodeStrict(ServedMessage, { ...withdrawn, bogus: true })).toThrow();
    expect(() =>
      decodeStrict(ServedMessage, {
        ...withdrawn,
        withdrawn: { ...withdrawn.withdrawn, bogus: 1 },
      }),
    ).toThrow();
  });

  it("enforces WorkflowLine pairing, DataSource mutual exclusion, and LivePage URI format", () => {
    const workflow = {
      id: "w1",
      input: "c1",
      message: "c1",
      seq: 1,
      revision: 1,
      subject: { kind: "widget", id: "opt" },
      coordinate: ["opt", "choose", "widget"],
      task: "c1",
      state: "running",
      reason: null,
      taken_in: true,
      ts: NOW,
      delivery_seq: 1,
      delivery_session: null,
      delivery_turn: null,
      handed_seq: null,
      detail: "Working",
      detail_seq: 2,
      agent: null,
      session: null,
      failure: null,
      started_by: [],
      thread: null,
    };
    expect(() => decodeStrict(ServedWorkflow, workflow)).not.toThrow();
    expect(() =>
      decodeStrict(ServedWorkflow, { ...workflow, detail_seq: null }),
    ).toThrow();
    expect(() =>
      decodeStrict(ServedWorkflow, { ...workflow, revision: null }),
    ).toThrow();

    const DataSources = ServedReading.fields.data;
    const meta = { contract: "c", revision: "r1", run: "run1", updated: NOW };
    expect(() =>
      decodeStrict(DataSources, {
        version: "v1",
        sources: { a: { ...meta, value: 1 } },
      }),
    ).not.toThrow();
    expect(() =>
      decodeStrict(DataSources, {
        version: "v1",
        sources: { a: { ...meta, value: 1, error: "both" } },
      }),
    ).toThrow();
    expect(() =>
      decodeStrict(DataSources, { version: "v1", sources: { a: meta } }),
    ).toThrow();

    const livePage = {
      page_key: "abc",
      url: "http://127.0.0.1:41234/page/",
      title: "Page",
      claim_session: null,
      session_name: null,
      session_cwd: null,
      agent: "Agent",
      activity: {
        presence: "away",
        state: "idle",
        reason: null,
        intervention: null,
        detail: "",
        observed: "",
        observed_kind: null,
        counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
        ts: null,
        next_transition_at: null,
      },
      questions: [],
      threads: { open: 0, unread: 0 },
      unread_threads: [],
    };
    expect(() => decodeStrict(ServedLivePage, livePage)).not.toThrow();
    expect(() =>
      decodeStrict(ServedLivePage, { ...livePage, url: "not a url" }),
    ).toThrow();
  });
});
