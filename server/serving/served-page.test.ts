/**
 * Unit tests for `server/serving/served-page.ts` (`neededRevisions`,
 * `buildServedReading`, `buildBrowserState`, `browserDocument`, `servedEvent`,
 * `tabEvents`).
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Path, Result } from "effect";
import { describe, expect, it } from "vitest";
import type { PagePresence } from "../agents/presence";
import { FileLock } from "../platform/file-lock";
import { activateSource } from "../records/activation";
import { workState } from "../records/activity";
import { admitEvents, createMemoryPageView } from "../records/admission";
import { type EventRecord, readEvents } from "../records/events";
import { pageReading } from "../records/projection";
import { withPageTransaction } from "../records/transaction";
import { parseSourceDocument } from "../source/html";
import { createSourceReading } from "../source/reading";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  KERNEL_PROTOCOL,
} from "../source/registry";
import {
  type LoadedRevision,
  RevisionCache,
  latestRevision,
  loadRevision,
} from "../source/revisions";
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

const PAGE_GROUP = '<lf-options id="plan-choice" settled>';
const ANCHOR_PAGE = `<!doctype html>
<html lang="en">
<head>
<title>t</title>
</head>
<body>
<main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <p>The cutoff lives in <a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>.</p>
  <lf-group id="plan-choice-decision" label="Which plan should lead?">
    <h3 id="plan-choice-question">Which plan should lead?</h3>
    ${PAGE_GROUP}
      <lf-option id="flag-first" label="Flag first"><small class="lf-tag">effort: low</small><small class="lf-tag">risk: med</small> <strong>Flag first</strong>
        Ship dark.
      </lf-option>
      <lf-option id="backfill-first" label="Backfill first"><small class="lf-tag">effort: med</small><small class="lf-tag">risk: low</small> <strong>Backfill first</strong>
        Verify, then flip. <em>My take: do this first.</em>
      </lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main>
</body>
</html>
`;

const withoutFlagFirst = (page: string): string => {
  const start = page.indexOf('<lf-option id="flag-first"');
  const end = page.indexOf("</lf-option>", start) + "</lf-option>".length;
  return page.slice(0, start) + page.slice(end);
};

const FLAG_FIRST = {
  tag: "lf-option",
  name: "Flag first",
  says: "effort: low risk: med Flag first Ship dark.",
};

const PageFsLayer = FileLock.layer.pipe(
  Layer.provideMerge(RevisionCache.layer),
  Layer.provideMerge(BunServices.layer),
);

const makePageDir = (html: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "leaf-served-anchors-" }),
    );
    yield* fs.writeFileString(
      pathService.join(dir, "layer.json"),
      JSON.stringify({
        format: `leaf-layer/${KERNEL_PROTOCOL}`,
        packages: ["reading"],
      }),
    );
    yield* fs.writeFileString(pathService.join(dir, "events.jsonl"), "");
    yield* fs.writeFileString(pathService.join(dir, "index.html"), html);
    return dir;
  });

const readServedFor = (pageDir: string, viewRevision?: number) =>
  Effect.gen(function* () {
    const events = yield* readEvents(pageDir);
    const activeRev = latestRevision(events);
    expect(activeRev).not.toBeNull();
    const wanted = neededRevisions(events, activeRev, { viewRevision });
    const revisions = new Map<number, LoadedRevision>();
    for (const rev of wanted) {
      revisions.set(rev, yield* loadRevision(pageDir, rev, events));
    }
    const activeLoaded = revisions.get(activeRev!)!;
    const work = workState(
      pageDir,
      events,
      activeLoaded.reading,
      activeRev,
      IDLE_PRESENCE,
      NOW,
    );
    return buildServedReading({
      now: NOW,
      taken: 1780315200,
      activeRevision: activeRev,
      events,
      allRevisions: new Set(wanted),
      revisions,
      work,
      data: { version: "empty", sources: {} },
      files: {},
      presence: IDLE_PRESENCE,
      viewRevision,
    });
  });

describe("removed-element descriptions (gone_element) and warm revision reading", () => {
  it.each([false, true])(
    "names a removed element as its version did (resolved=%s)",
    async (resolved) => {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            const pageDir = yield* makePageDir(ANCHOR_PAGE);
            expect((yield* activateSource(pageDir)).created).toBe(true);

            const root = yield* withPageTransaction(pageDir, {}, (tx) =>
              Effect.gen(function* () {
                const { record } = yield* tx.appendAdmitted({
                  kind: "comment",
                  author: "user",
                  revision: 1,
                  anchor: { element: "flag-first" },
                  text: "Why lead with this?",
                });
                if (resolved) {
                  yield* tx.appendAdmitted({
                    kind: "resolve",
                    author: "user",
                    thread: record.id,
                  });
                }
                return record;
              }),
            );

            yield* fs.writeFileString(
              pathService.join(pageDir, "index.html"),
              withoutFlagFirst(ANCHOR_PAGE),
            );
            expect((yield* activateSource(pageDir)).created).toBe(true);
            if (resolved) {
              yield* withPageTransaction(pageDir, {}, (tx) =>
                tx.appendAdmitted({
                  kind: "reopen",
                  author: "user",
                  thread: root.id,
                }),
              );
            }

            const served = yield* readServedFor(pageDir);
            const [thread] = served.browser!.views["2"]!.thread.threads;
            expect(thread?.id).toBe(root.id);
            expect(thread?.anchor).toEqual(resolved ? { element: "flag-first" } : null);
            expect(thread?.gone_element).toEqual(FLAG_FIRST);
          }),
        ).pipe(Effect.provide(PageFsLayer)),
      );
    },
  );

  it("names a removed element for a thread placed from an earlier version", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const pageDir = yield* makePageDir(ANCHOR_PAGE);
          expect((yield* activateSource(pageDir)).created).toBe(true);
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            withoutFlagFirst(ANCHOR_PAGE),
          );
          expect((yield* activateSource(pageDir)).created).toBe(true);

          const { record: root } = yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              anchor: { element: "flag-first" },
              text: "Why lead with this?",
            }),
          );
          expect(root.facts?.element).toEqual(FLAG_FIRST);

          const served = yield* readServedFor(pageDir);
          const [thread] = served.browser!.views["2"]!.thread.threads;
          expect(thread?.gone_element).toEqual(FLAG_FIRST);
        }),
      ).pipe(Effect.provide(PageFsLayer)),
    );
  });

  it("reads active revision state with r1 gestures without loading or reparsing earlier revisions", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const board =
            '<lf-board id="b1"><lf-column id="c-todo" label="Todo">' +
            '<lf-card id="a" label="a">a</lf-card></lf-column>' +
            '<lf-column id="c-done" label="Done"></lf-column></lf-board></main>';
          const source = ANCHOR_PAGE.replace(
            PAGE_GROUP,
            '<lf-options id="plan-choice" multiple>',
          ).replace("</main>", board);
          const pageDir = yield* makePageDir(source);
          expect((yield* activateSource(pageDir)).created).toBe(true);

          yield* withPageTransaction(pageDir, {}, (tx) =>
            Effect.gen(function* () {
              for (const gesture of [
                {
                  kind: "comment",
                  anchor: { element: "flag-first" },
                  text: "Why lead with this?",
                },
                {
                  kind: "action",
                  widget: "plan-choice",
                  verb: "choose",
                  detail: { value: ["backfill-first"] },
                  answered: false,
                },
                {
                  kind: "action",
                  widget: "plan-choice",
                  verb: "answer",
                  detail: {},
                  answered: true,
                },
                {
                  kind: "action",
                  widget: "b1",
                  verb: "move",
                  detail: { unit: "a", value: "c-done", rank: "0i" },
                },
              ]) {
                yield* tx.appendAdmitted({
                  author: "user",
                  revision: 1,
                  ...gesture,
                });
              }
            }),
          );

          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            withoutFlagFirst(source),
          );
          expect((yield* activateSource(pageDir)).created).toBe(true);

          const events = yield* readEvents(pageDir);
          expect(neededRevisions(events, 2)).toEqual([2]);

          // Build served reading with ONLY r2 loaded (no r1 entry in `revisions` map),
          // proving r1 is never loaded or parsed to resolve history or `gone_element`.
          const r2First = yield* loadRevision(pageDir, 2, events);
          const r2Second = yield* loadRevision(pageDir, 2, events);
          expect(r2Second).toBe(r2First);

          const work = workState(
            pageDir,
            events,
            r2First.reading,
            2,
            IDLE_PRESENCE,
            NOW,
          );
          const served = buildServedReading({
            now: NOW,
            taken: 1780315200,
            activeRevision: 2,
            events,
            allRevisions: new Set([1, 2]),
            revisions: new Map([[2, r2First]]),
            work,
            data: { version: "empty", sources: {} },
            files: {},
            presence: IDLE_PRESENCE,
          });
          const [thread] = served.browser!.views["2"]!.thread.threads;
          expect(thread?.gone_element).toEqual(FLAG_FIRST);
          expect(served.browser!.history).toHaveLength(4);
        }),
      ).pipe(Effect.provide(PageFsLayer)),
    );
  });

  it("does not call a later version's element gone when viewing an earlier version", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const pageDir = yield* makePageDir(withoutFlagFirst(ANCHOR_PAGE));
          expect((yield* activateSource(pageDir)).created).toBe(true);
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            ANCHOR_PAGE,
          );
          expect((yield* activateSource(pageDir)).created).toBe(true);
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 2,
              anchor: { element: "flag-first" },
              text: "Why lead with this?",
            }),
          );

          const served = yield* readServedFor(pageDir, 1);
          const [thread] = served.browser!.views["1"]!.thread.threads;
          expect(thread?.gone_element).toBeNull();
        }),
      ).pipe(Effect.provide(PageFsLayer)),
    );
  });
});
