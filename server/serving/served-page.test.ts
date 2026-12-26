/**
 * Unit tests for `server/serving/served-page.ts` (`neededRevisions`,
 * `buildServedReading`, `buildBrowserState`, `browserDocument`, `servedEvent`,
 * `tabEvents`).
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Result, type Scope } from "effect";
import { describe, expect, it } from "vitest";
import { LiveAgentsLayer } from "../agents/live-layer";
import type { PagePresence } from "../agents/presence";
import { activateSource } from "../records/activation";
import { workState } from "../records/activity";
import { admitEvents, createMemoryPageView } from "../records/admission";
import type { EventRecord } from "../records/events";
import { pageReading } from "../records/projection";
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

const live = <A, E>(
  effect: Effect.Effect<A, E, Layer.Success<typeof LiveServer> | Scope.Scope>,
) => Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(LiveServer)));

describe("a thread on an element its version no longer holds", () => {
  it.each([false, true])(
    "names the element as the comment's version did (resolved=%s)",
    (resolved) =>
      live(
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
    live(
      Effect.gen(function* () {
        const { save, post, thread } = yield* livePage(planPage(FLAG));
        yield* save(planPage(""));
        expect((yield* post(ABOUT_FLAG)).facts?.element).toEqual(FLAG_FIRST);
        expect((yield* thread()).gone_element).toEqual(FLAG_FIRST);
      }),
    ));

  it("loads no earlier version to name it, whatever the user did there", () =>
    live(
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
        expect(loads).not.toContain(1);
      }),
    ));

  it("calls no element gone that a later version adds", () =>
    live(
      Effect.gen(function* () {
        const { save, post, thread } = yield* livePage(planPage(""));
        yield* save(planPage(FLAG));
        yield* post({ ...ABOUT_FLAG, revision: 2 });
        expect((yield* thread(1)).gone_element).toBeNull();
      }),
    ));
});
