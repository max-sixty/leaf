/**
 * How an answer, an undo, a resolve, or new words settle or reopen a thread,
 * read the same by every fold and its membership (`server/records/threads.ts`,
 * `server/records/admission.ts`, `server/records/projection.ts`,
 * `server/agents/thread.ts`, `server/serving/page-server.ts`).
 */
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, FileSystem, Layer, Path, Result } from "effect";
import { beforeAll, describe, expect, test } from "vitest";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Presence } from "../agents/presence";
import { Thread } from "../agents/thread";
import { cmdInit } from "../pages/vendoring";
import { startPageServer } from "../serving/page-server";
import { ServingRuntime } from "../serving/runtime";
import { HandoverRunner, WakeNotifier } from "../serving/services";
import { parseSourceDocument } from "../source/html";
import { readPageCandidate } from "../source/layer";
import { enclosingIds, enclosingOf } from "../source/passages";
import { createSourceReading } from "../source/reading";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  kernelEventKinds,
} from "../source/registry";
import { latestRevision } from "../source/revisions";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import { admitEvent, createMemoryPageView } from "./admission";
import { type EventRecord, readEvents, toEventRecord } from "./events";
import {
  FOLD_NOW,
  foldReading,
  leafPage,
  modelLayer,
  servedThreads,
} from "./fold-test-helpers";
import { pageReading } from "./projection";
import { cmdStamp } from "./stamping";
import {
  buildThreads,
  coordinateKey,
  restatedUnder,
  threadMemberships,
  updatesToAnswer,
} from "./threads";

const PAGE = `<!doctype html>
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
    <lf-options id="plan-choice" settled>
      <lf-option id="flag-first" label="Flag first">Flag first</lf-option>
      <lf-option id="backfill-first" label="Backfill first">Backfill first</lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main>
</body>
</html>
`;

const FLOW_PAGE = PAGE.replace(
  "</section>",
  `  <lf-diagram id="flow"><pre>
graph LR
  A --> B
  </pre></lf-diagram>
</section>`,
);

const COMMENT: Readonly<Record<string, unknown>> = {
  kind: "comment",
  id: "c1",
  author: "user",
  text: "cameras are flaky",
};

const ACCEPT: Readonly<Record<string, unknown>> = {
  kind: "action",
  author: "user",
  revision: 1,
  widget: "sug-a",
  verb: "decide",
  detail: { outcome: "accept" },
  answered: true,
  meaning: {
    scope: "page",
    unit: "sug-a",
    depends: ["sug-a"],
    answer: "c1",
  },
};

const SETTLED = leafPage(
  "feeders",
  `<h1 id="feeders">Feeders</h1>
<lf-suggestion id="sug-a" resolves="e1">
  <lf-old><p id="a-old">Refill every feeder each morning.</p></lf-old>
  <lf-new><p id="a-new">Refill when the camera shows it half-empty.</p></lf-new>
</lf-suggestion>
<lf-suggestion id="sug-b" resolves="e1">
  <lf-old><p id="b-old">Check the cameras weekly.</p></lf-old>
  <lf-new><p id="b-new">Check the cameras each morning.</p></lf-new>
</lf-suggestion>`,
);

const ASKED = { kind: "comment", text: "cameras are flaky" } as const;

const PICKED = {
  kind: "action",
  widget: "sug-a",
  verb: "decide",
  detail: { outcome: "accept" },
  answered: true,
} as const;

const TURNED_DOWN = {
  kind: "action",
  widget: "sug-a",
  verb: "decide",
  detail: { outcome: "reject" },
  answered: true,
} as const;

const CLOSED = { kind: "resolve", thread: "e1" } as const;

const SUGGESTION_HOLDING_A_NAMESAKE = PAGE.replace(
  "</section>",
  '<lf-suggestion id="sug-a" resolves="c1"><lf-new><p id="c1">Poll every ' +
    "5 minutes.</p></lf-new></lf-suggestion>\n</section>",
);

const NoopWakeLayer = Layer.succeed(WakeNotifier, {
  wakePage: () => Effect.void,
  wakeInterrupted: () => Effect.void,
  wakeRetryAt: () => Effect.succeed(null),
  nameAdmittedThread: () => Effect.void,
  titleUntitledThreads: () => Effect.succeed(false),
});

const UnreadHandoverLayer = Layer.succeed(HandoverRunner, {
  runRenderPass: () =>
    Effect.succeed({
      outcome: "unread",
      dataVersion: null,
      findings: [],
      visuals: {},
      findingCodes: [],
    }),
});

const makeLiveLayer = (stateHome: string) => {
  const base = LiveAgentsLayer.pipe(
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromEnvRecord({
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "thread-resolution-session",
          LEAF_AGENT: "Tester",
        }),
      ),
    ),
    Layer.provideMerge(BunServices.layer),
  );
  return Layer.mergeAll(
    ServingRuntime.layer,
    NoopWakeLayer,
    UnreadHandoverLayer,
  ).pipe(Layer.provideMerge(base));
};

let defaultRegistry: ComposedRegistry;
let diagramRegistry: ComposedRegistry;

beforeAll(async () => {
  [defaultRegistry, diagramRegistry] = await Promise.all([
    modelLayer(),
    modelLayer("diagram"),
  ]);
});

const appendCarriedLogRecord = Effect.fnUntraced(function* (
  pageDir: string,
  raw: Readonly<Record<string, unknown>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const logPath = pathService.join(pageDir, EVENTS_FILE);
  const existing = yield* readEvents(pageDir);
  const kinds = kernelEventKinds();
  const kind = String(raw["kind"]);
  const contract = kinds[kind] as
    | {
        readonly record?: { readonly required?: ReadonlyArray<string> };
        readonly verb_writer?: string;
      }
    | undefined;
  const nextSeq = existing.length + 1;
  const record: Record<string, unknown> = {
    id: `seed-${nextSeq}`,
    seq: nextSeq,
    ts: FOLD_NOW,
    attention: true,
    ...raw,
  };
  if (contract?.record?.required?.includes("revision") && !("revision" in record)) {
    record["revision"] = 1;
  }
  if (contract?.verb_writer !== undefined && !("facts" in record)) {
    record["facts"] = { says: {}, names: {} };
  }
  const current = yield* fs.readFileString(logPath);
  yield* fs.writeFileString(logPath, `${current}${JSON.stringify(record)}\n`);
  return toEventRecord(record, nextSeq);
});

const setupPageDir = Effect.fnUntraced(function* (
  dir: string,
  options?: { readonly html?: string; readonly packages?: ReadonlyArray<string> },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageDir = pathService.join(dir, "page");
  yield* cmdInit(pageDir, { selected: options?.packages ?? ["default"] });
  yield* fs.writeFileString(
    pathService.join(pageDir, "index.html"),
    options?.html ?? PAGE,
  );
  return yield* canonicalPath(pageDir);
});

const settlement = (...events: ReadonlyArray<Readonly<Record<string, unknown>>>) =>
  servedThreads(foldReading(SETTLED, events, { registry: defaultRegistry }))["e1"]!
    .resolved;

describe("records/thread-resolution (accept/reject/resolve/undo/membership contracts)", () => {
  test("new words reopen a thread without settling a newer user turn", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-tr-reopen-",
          });
          const stateHome = pathService.join(dir, "state");
          yield* fs.makeDirectory(stateHome, { recursive: true });

          yield* Effect.gen(function* () {
            const pageDir = yield* setupPageDir(dir);
            yield* cmdStamp(pageDir, "v1");
            const thread = yield* Thread;
            const presence = yield* Presence;

            yield* appendCarriedLogRecord(pageDir, {
              kind: "comment",
              id: "question",
              author: "user",
              text: "Why?",
            });
            yield* thread.cmdResolve(pageDir, "question");
            yield* appendCarriedLogRecord(pageDir, {
              kind: "reply",
              parent: "question",
              author: "agent",
              text: "Delivery failed",
              failure: "unavailable",
              responds: "question",
            });

            let threads = buildThreads(yield* readEvents(pageDir), new Map());
            expect(threads.get("question")!.resolved).not.toBeNull();

            const answer = yield* thread.postReply(
              pageDir,
              { parent: "question", responds: "question" },
              { text: "Here is the completed answer." },
            );
            expect(answer.kind === "reply" && answer.responds).toBe("question");

            const eventsAfterAnswer = yield* readEvents(pageDir);
            threads = buildThreads(eventsAfterAnswer, new Map());
            expect(threads.get("question")!.resolved).toBeNull();
            expect(updatesToAnswer(threads.get("question")!)).toEqual([]);
            const workAfterAnswer = yield* presence.readWork(
              pageDir,
              eventsAfterAnswer,
            );
            expect(workAfterAnswer.work.answerByInput.size).toBe(0);

            yield* thread.cmdResolve(pageDir, answer.id);
            yield* appendCarriedLogRecord(pageDir, {
              kind: "reply",
              id: "correction",
              author: "user",
              parent: answer.id,
              text: "Please address this correction too.",
            });

            const eventsAfterCorrection = yield* readEvents(pageDir);
            threads = buildThreads(eventsAfterCorrection, new Map());
            expect(threads.get("question")!.resolved).toBeNull();
            const workAfterCorrection = yield* presence.readWork(
              pageDir,
              eventsAfterCorrection,
            );
            expect(
              Object.fromEntries(workAfterCorrection.work.answerByInput),
            ).toEqual({
              correction: {
                kind: "reply",
                parent: "correction",
                responds: "correction",
              },
            });

            const closed = yield* thread.cmdResolve(pageDir, "question");
            threads = buildThreads(yield* readEvents(pageDir), new Map());
            expect(threads.get("question")!.resolved?.id).toBe(closed.id);
          }).pipe(Effect.provide(makeLiveLayer(stateHome)));
        }).pipe(Effect.provide(BunServices.layer)),
      ),
    );
  });

  test("a reaction leaves a closed thread closed and owing nothing", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-tr-reaction-",
          });
          const stateHome = pathService.join(dir, "state");
          yield* fs.makeDirectory(stateHome, { recursive: true });

          yield* Effect.gen(function* () {
            const pageDir = yield* setupPageDir(dir);
            yield* cmdStamp(pageDir, "v1");
            const thread = yield* Thread;

            yield* appendCarriedLogRecord(pageDir, {
              kind: "comment",
              id: "question",
              author: "user",
              text: "Why?",
            });
            const note = yield* thread.postReply(
              pageDir,
              { parent: "question" },
              { text: "The lede says." },
            );
            yield* thread.cmdResolve(pageDir, "question");
            yield* appendCarriedLogRecord(pageDir, {
              kind: "reply",
              parent: note.id,
              author: "user",
              emoji: "👍",
            });

            const threads = buildThreads(yield* readEvents(pageDir), new Map());
            expect(threads.get("question")!.resolved).not.toBeNull();
            expect(updatesToAnswer(threads.get("question")!)).toEqual([]);
          }).pipe(Effect.provide(makeLiveLayer(stateHome)));
        }).pipe(Effect.provide(BunServices.layer)),
      ),
    );
  });

  test("late answer to a thread widget reopens without repeating its question", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-tr-widget-",
          });
          const stateHome = pathService.join(dir, "state");
          yield* fs.makeDirectory(stateHome, { recursive: true });

          yield* Effect.gen(function* () {
            const pageDir = yield* setupPageDir(dir);
            yield* cmdStamp(pageDir, "v1");
            const thread = yield* Thread;
            const presence = yield* Presence;

            const question = yield* thread.cmdComment(
              pageDir,
              "Choose an option.\n\n" +
                '<lf-group id="thread-ask" label="Choose one">\n<h2 id="thread-ask-h">Choose one</h2>' +
                '<lf-options id="thread-picks"><lf-option id="thread-option">' +
                "Thread option</lf-option></lf-options></lf-group>",
              { title: "Choose" },
            );

            const server = yield* startPageServer({ mode: "live", pageDir });
            const cookieHeader = `${server.cookieName}=${server.token}`;
            const rev = latestRevision(yield* readEvents(pageDir));
            expect(rev).not.toBeNull();

            const res = yield* Effect.promise(() =>
              fetch(`${server.origin}${server.pageRoot}/api/event`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Cookie: cookieHeader,
                  Origin: server.origin,
                },
                body: JSON.stringify({
                  kind: "action",
                  revision: rev,
                  widget: "thread-picks",
                  verb: "choose",
                  detail: { value: ["thread-option"] },
                  answered: true,
                }),
              }),
            );
            const bodyText = yield* Effect.promise(() => res.text());
            expect(res.status, bodyText).toBe(200);
            const choice = (JSON.parse(bodyText) as { event: { id: string } }).event;

            const eventsBeforeResolve = yield* readEvents(pageDir);
            const workBeforeResolve = yield* presence.readWork(
              pageDir,
              eventsBeforeResolve,
            );
            expect(workBeforeResolve.work.answerByInput.has(choice.id)).toBe(true);

            yield* thread.cmdResolve(pageDir, question.id);
            const answer = yield* thread.postReply(
              pageDir,
              { parent: question.id, responds: choice.id },
              { text: "I applied your choice." },
            );
            expect(answer.kind === "reply" && answer.responds).toBe(choice.id);

            const eventsAfter = yield* readEvents(pageDir);
            const threads = buildThreads(eventsAfter, new Map());
            expect(threads.get(question.id)!.resolved).toBeNull();
            const workAfter = yield* presence.readWork(pageDir, eventsAfter);
            expect(workAfter.work.answerByInput.size).toBe(0);
          }).pipe(Effect.provide(makeLiveLayer(stateHome)));
        }).pipe(Effect.provide(BunServices.layer)),
      ),
    );
  });

  test("an accept carries its thread resolution and a reject closes nothing", () => {
    const threads = servedThreads(
      foldReading(
        SETTLED,
        [
          ASKED,
          { kind: "comment", text: "the other thing" },
          PICKED,
          { ...TURNED_DOWN, widget: "sug-b" },
        ],
        { registry: defaultRegistry },
      ),
    );
    const resolved = threads["e1"]!.resolved;
    expect(resolved?.kind).toBe("action");
    if (resolved?.kind === "action") {
      expect(resolved.widget).toBe("sug-a");
      expect(resolved.meaning.answer).toBe("e1");
    }
    expect(threads["e2"]!.resolved).toBeNull();
  });

  test("the answer that settles a thread acknowledges what it said", () => {
    const reply = {
      kind: "reply",
      author: "agent",
      agent: "Agent",
      session: "session-1",
      parent: "e1",
      text: "Try sug-a.",
    };
    const edit = {
      kind: "edit",
      author: "agent",
      agent: "Agent",
      session: "session-1",
      message: "e2",
    };

    const unread = (...events: ReadonlyArray<Readonly<Record<string, unknown>>>) => {
      const thread = servedThreads(
        foldReading(SETTLED, [ASKED, reply, ...events], {
          registry: defaultRegistry,
        }),
      )["e1"]!;
      return Object.values(thread.unread);
    };

    expect(unread()).toEqual(["e2"]);
    expect(unread(PICKED)).toEqual([]);
    expect(
      unread(PICKED, { kind: "undo", undoes: "e3", answered: false }),
    ).toEqual(["e2"]);
    expect(
      unread(PICKED, { ...edit, text: "Try sug-a first." }, TURNED_DOWN),
    ).toEqual(["e4"]);
  });

  test("an answer the user took back leaves its thread open", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-tr-undo-open-",
          });
          const stateHome = pathService.join(dir, "state");
          yield* fs.makeDirectory(stateHome, { recursive: true });

          yield* Effect.gen(function* () {
            const pageDir = yield* setupPageDir(dir);
            yield* appendCarriedLogRecord(pageDir, {
              kind: "comment",
              id: "c1",
              author: "user",
              text: "which mounts?",
            });
            yield* appendCarriedLogRecord(pageDir, {
              kind: "action",
              id: "a1",
              author: "user",
              revision: 1,
              widget: "picks",
              verb: "choose",
              detail: { value: ["flag-first"] },
              meaning: {
                scope: "page",
                unit: "picks",
                depends: ["flag-first", "picks"],
                answer: "c1",
              },
            });

            const html = yield* fs.readFileString(
              pathService.join(pageDir, "index.html"),
            );
            const candidate = yield* readPageCandidate(pageDir);
            const spk = createSourceReading(
              parseSourceDocument(html),
              candidate!.registry,
            ).spoken;
            let threads = buildThreads(
              yield* readEvents(pageDir),
              enclosingOf(spk),
            );
            expect(threads.get("c1")!.resolved?.id).toBe("a1");

            yield* appendCarriedLogRecord(pageDir, {
              kind: "undo",
              author: "user",
              undoes: "a1",
            });
            threads = buildThreads(yield* readEvents(pageDir), enclosingOf(spk));
            expect(threads.get("c1")!.resolved).toBeNull();
          }).pipe(Effect.provide(makeLiveLayer(stateHome)));
        }).pipe(Effect.provide(BunServices.layer)),
      ),
    );
  });

  test("a reject after an accept reopens the thread", () => {
    const first = settlement(ASKED, PICKED);
    expect(first?.kind === "action" ? first.detail : null).toEqual({
      outcome: "accept",
    });
    expect(settlement(ASKED, PICKED, TURNED_DOWN)).toBeNull();
  });

  test("an accept after a reject settles the thread", () => {
    expect(settlement(ASKED, TURNED_DOWN)).toBeNull();
    const settled = settlement(ASKED, TURNED_DOWN, PICKED);
    expect(settled?.kind === "action" ? settled.detail : null).toEqual({
      outcome: "accept",
    });
  });

  test("a resolve between two decisions outlives the second", () => {
    expect(settlement(ASKED, PICKED, CLOSED)?.kind).toBe("resolve");
    expect(settlement(ASKED, PICKED, CLOSED, TURNED_DOWN)?.kind).toBe("resolve");
  });

  test("taking back a reject lets the accept it superseded stand again", () => {
    expect(settlement(ASKED, PICKED, TURNED_DOWN)).toBeNull();
    const withdrawal = { kind: "undo", undoes: "e3", answered: true };
    const restored = settlement(ASKED, PICKED, TURNED_DOWN, withdrawal);
    expect(restored?.kind === "action" ? restored.detail : null).toEqual({
      outcome: "accept",
    });
  });

  test("another widget's answer holds a thread two widgets answered", () => {
    const held = settlement(
      ASKED,
      { ...PICKED, widget: "sug-b" },
      PICKED,
      TURNED_DOWN,
    );
    expect(held?.kind === "action" ? held.widget : null).toBe("sug-b");
  });

  test("containment reads the same with a vocabulary and without one", () => {
    const document = parseSourceDocument(FLOW_PAGE);
    const full = createSourceReading(document, diagramRegistry).spoken;
    expect(enclosingIds(document)).toEqual(enclosingOf(full));

    const bare = createSourceReading(document, EMPTY_COMPOSED_REGISTRY).spoken;
    expect(
      [...full.keys()].some((wid) => full.get(wid)!.words !== bare.get(wid)?.words),
    ).toBe(true);
  });

  test("a thread answer reads the same wherever it is folded, isolating namesake page ids", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-tr-namesake-",
          });
          const stateHome = pathService.join(dir, "state");
          yield* fs.makeDirectory(stateHome, { recursive: true });

          yield* Effect.gen(function* () {
            const pageDir = yield* setupPageDir(dir, {
              html: SUGGESTION_HOLDING_A_NAMESAKE,
            });
            const document = parseSourceDocument(SUGGESTION_HOLDING_A_NAMESAKE);
            yield* appendCarriedLogRecord(pageDir, COMMENT);
            yield* appendCarriedLogRecord(pageDir, ACCEPT);
            yield* appendCarriedLogRecord(pageDir, {
              kind: "version",
              author: "agent",
              version: 2,
              revision: 2,
              text: "reworded the poll interval",
              restated: ["c1"],
            });

            const spk = createSourceReading(document, defaultRegistry).spoken;
            // Control: the namesake paragraph `c1` really is inside `sug-a`.
            expect(spk.get("c1")!.within).toContain("sug-a");

            const folds = [enclosingOf(spk), enclosingIds(document)];
            let events = yield* readEvents(pageDir);
            for (const within of folds) {
              const resolved = buildThreads(events, within).get("c1")!.resolved;
              expect(resolved?.kind === "action" ? resolved.detail : null).toEqual({
                outcome: "accept",
              });
            }

            // Control: restating the widget itself retracts in every reading.
            yield* appendCarriedLogRecord(pageDir, {
              kind: "version",
              author: "agent",
              version: 3,
              revision: 3,
              text: "rewrote the suggestion",
              restated: ["sug-a"],
            });
            events = yield* readEvents(pageDir);
            for (const within of folds) {
              expect(buildThreads(events, within).get("c1")!.resolved).toBeNull();
            }
          }).pipe(Effect.provide(makeLiveLayer(stateHome)));
        }).pipe(Effect.provide(BunServices.layer)),
      ),
    );
  });

  test("independent state does not reopen an answer even after retirement", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-tr-retire-",
          });
          const stateHome = pathService.join(dir, "state");
          yield* fs.makeDirectory(stateHome, { recursive: true });

          yield* Effect.gen(function* () {
            const pageDir = yield* setupPageDir(dir);
            // Extend `lf-suggestion` with an independent `label` verb in page/registry.json.
            const sugDecl = structuredClone(
              defaultRegistry["lf-suggestion"] as Record<string, unknown>,
            );
            const sugVerbs = (sugDecl["verbs"] ?? {}) as Record<string, unknown>;
            sugVerbs["label"] = {
              detail: {
                properties: {
                  part: { type: "string" },
                  text: { type: "string" },
                },
                required: ["part", "text"],
              },
              unit: "part",
            };
            sugDecl["verbs"] = sugVerbs;
            yield* fs.makeDirectory(pathService.join(pageDir, "page"), {
              recursive: true,
            });
            yield* fs.writeFileString(
              pathService.join(pageDir, "page", "registry.json"),
              JSON.stringify({ "lf-suggestion": sugDecl }),
            );

            const snippet =
              '<lf-suggestion id="proposal" resolves="c1"><lf-new>' +
              '<p id="proposed">Ship after validation.</p><p id="dates">In May.</p>' +
              "</lf-new></lf-suggestion>";
            const source = PAGE.replace("<h2>Plan</h2>", `<h2>Plan</h2>${snippet}`);
            yield* fs.writeFileString(
              pathService.join(pageDir, "index.html"),
              source,
            );
            yield* appendCarriedLogRecord(pageDir, COMMENT);
            yield* cmdStamp(pageDir, "v1");

            const revision = latestRevision(yield* readEvents(pageDir));
            expect(revision).not.toBeNull();

            const server = yield* startPageServer({ mode: "live", pageDir });
            const cookieHeader = `${server.cookieName}=${server.token}`;

            const send = (
              verb: string,
              detail: Record<string, unknown>,
              attempt: string,
            ) =>
              Effect.gen(function* () {
                const res = yield* Effect.promise(() =>
                  fetch(`${server.origin}${server.pageRoot}/api/event`, {
                    method: "POST",
                    headers: {
                      "Content-Type": "application/json",
                      Cookie: cookieHeader,
                      Origin: server.origin,
                    },
                    body: JSON.stringify({
                      kind: "action",
                      revision,
                      widget: "proposal",
                      verb,
                      detail,
                      answered: true,
                      attempt,
                    }),
                  }),
                );
                const text = yield* Effect.promise(() => res.text());
                expect(res.status, text).toBe(200);
                return toEventRecord(
                  (JSON.parse(text) as { event: Record<string, unknown> }).event,
                );
              });

            const accepted = yield* send(
              "decide",
              { outcome: "accept" },
              "accepted-proposal",
            );
            const labeled = yield* send(
              "label",
              { part: "dates", text: "proposed" },
              "labelled-proposal",
            );
            expect(accepted.kind).toBe("action");
            expect(labeled.kind).toBe("action");
            if (accepted.kind === "action" && labeled.kind === "action") {
              expect(accepted.meaning.answer).toBe("c1");
              expect("answer" in labeled.meaning).toBe(false);
              expect(labeled.meaning.depends).toEqual(["dates", "proposal"]);
              // Literal text matching an id is not a dependency.
              expect(
                restatedUnder(
                  labeled,
                  new Map([["proposed", revision! + 1]]),
                  new Map([["proposal", new Set(["proposed"])]]),
                ),
              ).toEqual([]);
            }

            let result = buildThreads(
              yield* readEvents(pageDir),
              enclosingIds(parseSourceDocument(source)),
            );
            expect(result.get("c1")!.resolved?.id).toBe(accepted.id);

            const retired = source.replace(
              snippet,
              '<p id="proposed">Ship after validation.</p>',
            );
            yield* fs.writeFileString(
              pathService.join(pageDir, "index.html"),
              retired,
            );
            yield* cmdStamp(pageDir, "v2");

            result = buildThreads(
              yield* readEvents(pageDir),
              enclosingIds(parseSourceDocument(retired)),
            );
            expect(result.get("c1")!.resolved?.id).toBe(accepted.id);

            // The immutable old command document still admits a reject, reopening the thread.
            const rejected = yield* send(
              "decide",
              { outcome: "reject" },
              "rejected-proposal",
            );
            expect(rejected.kind === "action" && rejected.meaning.answer).toBeNull();
            result = buildThreads(
              yield* readEvents(pageDir),
              enclosingIds(parseSourceDocument(retired)),
            );
            expect(result.get("c1")!.resolved).toBeNull();
          }).pipe(Effect.provide(makeLiveLayer(stateHome)));
        }).pipe(Effect.provide(BunServices.layer)),
      ),
    );
  });

  test("an independent verb leaves a decision's thread resolved and membership empty", () => {
    const registry = structuredClone(defaultRegistry);
    const sug = registry["lf-suggestion"] as Record<string, unknown>;
    const verbs = sug["verbs"] as Record<string, unknown>;
    verbs["label"] = { detail: { type: "object" }, unit: "widget" };

    const html =
      '<lf-suggestion id="sug-a" resolves="c1"><lf-new><p>Proposed</p></lf-new></lf-suggestion>';
    const doc = parseSourceDocument(html);
    const view = createMemoryPageView({ document: doc, registry });

    const events: Array<EventRecord> = [
      toEventRecord({ ...COMMENT, seq: 1, ts: FOLD_NOW, revision: 1 }),
    ];
    const { meaning: _omit, ...acceptCmd } = ACCEPT;
    const admittedAccept = admitEvent(view, events, acceptCmd, { now: FOLD_NOW });
    expect(Result.isSuccess(admittedAccept)).toBe(true);
    if (Result.isFailure(admittedAccept)) return;
    events.push({ ...admittedAccept.success, id: "accept1", seq: 2 });

    const admittedLabel = admitEvent(
      view,
      events,
      {
        kind: "action",
        id: "label1",
        seq: 3,
        author: "user",
        revision: 1,
        widget: "sug-a",
        verb: "label",
        detail: {},
        answered: true,
      },
      { now: FOLD_NOW },
    );
    expect(Result.isSuccess(admittedLabel)).toBe(true);
    if (Result.isFailure(admittedLabel)) return;
    events.push(admittedLabel.success);

    const page = pageReading(createSourceReading(doc, registry), events, 1);
    const winner = page.projection.actions.get(
      coordinateKey(["sug-a", "sug-a", "decide"]),
    );
    expect(winner?.event.id).toBe("accept1");

    const threads = buildThreads(events, page.within);
    expect(threads.get("c1")!.resolved?.id).toBe("accept1");

    const memberships = threadMemberships(
      events,
      new Map([["c1", "c1"]]),
      new Map(),
      new Map(),
    );
    expect(memberships.get("label1")).toEqual([]);
  });

  test("a gesture at a coordinate reaches only the answers still in force there", () => {
    const seqEvents = (
      items: ReadonlyArray<Readonly<Record<string, unknown>>>,
    ): ReadonlyArray<EventRecord> =>
      items.map((item, idx) => toEventRecord({ ts: FOLD_NOW, ...item }, idx + 1));

    const decide = (
      id: string,
      outcome: string,
      answer: string | null,
      revision = 1,
      depends: ReadonlyArray<string> = ["sug-a"],
    ): Record<string, unknown> => ({
      kind: "action",
      id,
      revision,
      widget: "sug-a",
      verb: "decide",
      detail: { outcome },
      meaning: { scope: "page", unit: "sug-a", depends: [...depends], answer },
      facts: {},
    });

    const comments: ReadonlyArray<Record<string, unknown>> = [
      { kind: "comment", id: "c1" },
      { kind: "comment", id: "c2" },
    ];
    const names = new Map([
      ["c1", "c1"],
      ["c2", "c2"],
    ]);

    const replaced = threadMemberships(
      seqEvents([
        ...comments,
        decide("accept", "accept", "c1"),
        decide("reject", "reject", null),
        { kind: "undo", id: "unreject", undoes: "reject" },
      ]),
      names,
      new Map(),
      new Map(),
    );
    expect([replaced.get("reject"), replaced.get("unreject")]).toEqual([
      ["c1"],
      ["c1"],
    ]);

    const withdrawn = threadMemberships(
      seqEvents([
        ...comments,
        decide("accept", "accept", "c1"),
        { kind: "undo", id: "unaccept", undoes: "accept" },
        decide("reject", "reject", null),
      ]),
      names,
      new Map(),
      new Map(),
    );
    expect([withdrawn.get("unaccept"), withdrawn.get("reject")]).toEqual([
      ["c1"],
      [],
    ]);

    const restated = threadMemberships(
      seqEvents([
        ...comments,
        decide("accept", "accept", "c1"),
        {
          kind: "version",
          id: "v2",
          revision: 2,
          restated: ["sug-a"],
        },
        decide("again", "accept", "c2", 2),
      ]),
      names,
      new Map(),
      new Map(),
    );
    expect([restated.get("v2"), restated.get("again")]).toEqual([["c1"], ["c2"]]);

    const late = threadMemberships(
      seqEvents([
        ...comments,
        {
          kind: "version",
          id: "v2",
          revision: 2,
          restated: ["sug-a"],
        },
        decide("stale", "accept", "c1"),
        decide("again", "accept", "c2", 2),
      ]),
      names,
      new Map(),
      new Map(),
    );
    expect([late.get("stale"), late.get("again")]).toEqual([["c1"], ["c2"]]);

    // A version retracting only the superseding action restores the prior answer.
    const restored = threadMemberships(
      seqEvents([
        ...comments,
        decide("accept", "accept", "c1"),
        decide("reject", "reject", null, 1, ["sug-a", "sug-note"]),
        {
          kind: "version",
          id: "v2",
          revision: 2,
          restated: ["sug-note"],
        },
      ]),
      names,
      new Map(),
      new Map([["sug-note", ["sug-a", "sug-note"]]]),
    );
    expect([restored.get("reject"), restored.get("v2")]).toEqual([["c1"], ["c1"]]);

    // Undoing an already-superseded answer moves no winner, affecting only its own thread.
    const behind = threadMemberships(
      seqEvents([
        ...comments,
        decide("accept", "accept", "c1"),
        decide("again", "accept", "c2"),
        { kind: "undo", id: "unaccept", undoes: "accept" },
      ]),
      names,
      new Map(),
      new Map(),
    );
    expect(behind.get("unaccept")).toEqual(["c1"]);
  });

  test("every change to a thread's resolution reaches its membership across all 3-step histories", () => {
    const within = new Map<string, ReadonlyArray<string>>([
      ["x", ["w", "x"]],
      ["y", ["w", "y"]],
    ]);
    const comments: ReadonlyArray<EventRecord> = ["c1", "c2"].map((thread, idx) =>
      toEventRecord({
        kind: "comment",
        id: thread,
        seq: idx + 1,
        author: "user",
        ts: "t",
        text: thread,
      }),
    );

    type Step =
      | {
          readonly kind: "act";
          readonly answer: string | null;
          readonly depends: ReadonlyArray<string>;
        }
      | { readonly kind: "undo" }
      | { readonly kind: "version"; readonly restated: string };

    const steps: Array<Step> = [];
    for (const answer of ["c1", "c2", null] as const) {
      for (const depends of [[], ["x"], ["y"]] as const) {
        steps.push({ kind: "act", answer, depends });
      }
    }
    steps.push(
      { kind: "undo" },
      { kind: "version", restated: "x" },
      { kind: "version", restated: "y" },
    );

    const resolved = (events: ReadonlyArray<EventRecord>) => {
      const folded = buildThreads(events, within);
      return new Map(
        [...folded.entries()].map(([tid, thread]) => [
          tid,
          thread.resolved?.id ?? null,
        ]),
      );
    };

    const names = new Map([
      ["c1", "c1"],
      ["c2", "c2"],
    ]);

    for (const s0 of steps) {
      for (const s1 of steps) {
        for (const s2 of steps) {
          const history = [s0, s1, s2];
          const events: Array<EventRecord> = [...comments];
          let revision = 1;
          const inForce: Array<string> = [];

          for (let index = 0; index < history.length; index++) {
            const step = history[index]!;
            const seq = events.length + 1;
            if (step.kind === "act") {
              const id = `a${index}`;
              events.push(
                toEventRecord({
                  kind: "action",
                  id,
                  seq,
                  revision,
                  widget: "w",
                  verb: "decide",
                  detail: {},
                  meaning: {
                    scope: "page",
                    unit: "w",
                    depends: [...step.depends],
                    answer: step.answer,
                  },
                  facts: {},
                }),
              );
              inForce.push(id);
            } else if (step.kind === "undo") {
              const target = inForce.pop();
              if (target === undefined) break;
              events.push(
                toEventRecord({
                  kind: "undo",
                  id: `u${index}`,
                  seq,
                  undoes: target,
                }),
              );
            } else {
              revision += 1;
              events.push(
                toEventRecord({
                  kind: "version",
                  id: `n${index}`,
                  seq,
                  revision,
                  restated: [step.restated],
                }),
              );
            }
          }

          const memberships = threadMemberships(events, names, new Map(), within);
          for (let at = comments.length; at < events.length; at++) {
            const before = resolved(events.slice(0, at));
            const after = resolved(events.slice(0, at + 1));
            const changed: Array<string> = [];
            for (const [tid, afterId] of after) {
              if (before.get(tid) !== afterId) changed.push(tid);
            }
            const reached = new Set(memberships.get(events[at]!.id) ?? []);
            for (const tid of changed) {
              expect(
                reached.has(tid),
                `history=${JSON.stringify(history)} at=${at} missing=${tid}`,
              ).toBe(true);
            }
          }
        }
      }
    }
  });
});
