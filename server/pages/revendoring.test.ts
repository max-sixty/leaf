/** Re-vendoring contracts over logged pages, previews, thread widgets, and worker reports. */
import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, FileSystem, Layer, Path } from "effect";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Thread } from "../agents/thread";
import { cmdPageState } from "../commands/page-state";
import { FileLock } from "../platform/file-lock";
import { activateSource } from "../records/activation";
import { type EventRecord, readEvents, toEventRecord } from "../records/events";
import { cmdReport } from "../records/reports";
import { cmdStamp } from "../records/stamping";
import { withPageTransaction } from "../records/transaction";
import { startPageServer } from "../serving/page-server";
import { ServingRuntime } from "../serving/runtime";
import { HandoverRunner, WakeNotifier } from "../serving/services";
import { parseSourceDocument } from "../source/html";
import { readLayerRecord, readPageCandidate } from "../source/layer";
import { latestRevision } from "../source/revisions";
import { EVENTS_FILE, canonicalPath, pluginRoot } from "../storage/files";
import { capturePageSnapshot } from "./snapshot";
import { cmdInit } from "./vendoring";

const NOW = "2026-06-01T12:00:00+00:00";

const PAGE = `<!doctype html>
<html lang="en">
<head><title>t</title></head>
<body>
<main>
<section id="plan">
  <h2>Plan</h2>
  <p>Initial plan text.</p>
</section>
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

const tasksHtml = (status: string): string =>
  PAGE.replace(
    "<h2>Plan</h2>",
    `<h2>Plan</h2><lf-test-tasks id="tree"><lf-test-task id="t-parser" status="${status}"><strong>Parser</strong></lf-test-task></lf-test-tasks>`,
  );

const AgentsLayer = LiveAgentsLayer.pipe(Layer.provideMerge(BunServices.layer));

const ServingLayer = Layer.mergeAll(
  ServingRuntime.layer,
  Layer.succeed(WakeNotifier, {
    wakePage: () => Effect.void,
    wakeInterrupted: () => Effect.void,
    wakeRetryAt: () => Effect.succeed(null),
    nameAdmittedThread: () => Effect.void,
    titleUntitledThreads: () => Effect.succeed(false),
  }),
  Layer.succeed(HandoverRunner, {
    runRenderPass: () =>
      Effect.succeed({
        outcome: "unread",
        dataVersion: null,
        findings: [],
        visuals: {},
        findingCodes: [],
      }),
  }),
).pipe(Layer.provideMerge(AgentsLayer));

const relPackageSelector = (pathService: Path.Path, absPath: string): string => {
  const rel = pathService.relative(process.cwd(), absPath).replaceAll("\\", "/");
  return rel.startsWith(".") ? rel : `./${rel}`;
};

const elementDeclaration = (tag: string, upgrade = false): Record<string, unknown> => {
  const name = tag.replace(/^lf-/, "");
  return {
    description:
      `A dedicated block for ${name.replaceAll("-", " ")} content. Use ` +
      "it to keep one technical point with its supporting evidence or rationale. " +
      "Give the block a stable id.",
    attributes: {
      type: "object",
      properties: {},
      required: ["id"],
      additionalProperties: false,
    },
    ...(upgrade ? { verbatim: true } : {}),
    example: `<${tag} id="${name}"><p>The retry budget is three attempts before manual review.</p></${tag}>`,
    content: "markup",
  };
};

const setupStatefulPageDeclaration = Effect.fnUntraced(function* (
  pageDir: string,
  tag = "lf-local",
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const declaration = elementDeclaration(tag, true) as {
    attributes: { properties: Record<string, Record<string, unknown>> };
    verbs?: Record<string, unknown>;
  };
  const widgetsDir = pathService.join(pageDir, "page", "widgets");
  yield* fs.makeDirectory(widgetsDir, { recursive: true });
  yield* fs.writeFileString(
    pathService.join(widgetsDir, `${tag}.js`),
    "export function upgrade() {}\n",
  );
  declaration.attributes.properties["value"] = { type: "string" };
  declaration.verbs = {
    first: { unit: "widget", record: { kind: "value", attr: "value" } },
  };
  return declaration;
});

const setupPage = Effect.fnUntraced(function* (html = PAGE) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const repoRoot = yield* pluginRoot();
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "leaf-revendor-" }),
  );
  const pageDir = pathService.join(root, "page");
  const workPkg = relPackageSelector(
    pathService,
    pathService.join(repoRoot, "tests", "fixtures", "packages", "work"),
  );
  const pagePackages = ["reading", workPkg, "diagram", "diff"] as const;
  yield* cmdInit(pageDir, { selected: [...pagePackages] });
  yield* fs.writeFileString(pathService.join(pageDir, "index.html"), html);
  return { root, pageDir, pagePackages };
});

const makeOverlay = Effect.fnUntraced(function* (
  root: string,
  registry: Record<string, unknown>,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const overlayDir = pathService.join(root, ".leaf");
  yield* fs.makeDirectory(overlayDir, { recursive: true });
  yield* fs.writeFileString(
    pathService.join(overlayDir, "registry.json"),
    JSON.stringify(registry),
  );
  return relPackageSelector(pathService, overlayDir);
});

const readPageVocabulary = Effect.fnUntraced(function* (pageDir: string) {
  const candidate = yield* readPageCandidate(pageDir);
  expect(candidate).not.toBeNull();
  const cloned = JSON.parse(JSON.stringify(candidate!.registry)) as Record<
    string,
    Record<string, unknown>
  >;
  delete cloned["$layer"];
  return cloned;
});

const appendCarried = Effect.fnUntraced(function* (
  pageDir: string,
  event: Record<string, unknown>,
) {
  const record = toEventRecord({
    id: `carried-${Math.random().toString(16).slice(2, 10)}`,
    seq: 0,
    ts: NOW,
    revision: 1,
    attention: event["author"] !== "agent",
    ...(event["kind"] === "action" || event["kind"] === "report"
      ? { facts: { says: {}, names: {} } }
      : {}),
    ...event,
  });
  const [written] = yield* withPageTransaction(pageDir, {}, (tx) =>
    tx.appendRecords([record]),
  );
  return written!;
});

describe("server/pages/revendoring", () => {
  it.live("allows a log whose user verb the incoming layer no longer speaks", () =>
    Effect.gen(function* () {
      const { root, pageDir, pagePackages } = yield* setupPage(
        PAGE.replace(
          "<h2>Plan</h2>",
          '<h2>Plan</h2><lf-draft id="d1"><pre>A decision.</pre></lf-draft>',
        ),
      );
      yield* cmdStamp(pageDir, "stamped");
      yield* appendCarried(pageDir, {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "d1",
        verb: "decide",
        detail: { decision: "approved" },
        meaning: { scope: "page", unit: "d1", depends: ["d1"], answer: null },
      });
      const overlay = yield* makeOverlay(root, {});
      yield* cmdInit(pageDir, { selected: [...pagePackages, overlay] });
      const events = yield* readEvents(pageDir);
      expect(events.some((e) => e.kind === "action" && e.verb === "decide")).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(AgentsLayer)),
  );

  it.live(
    "re-vendors over a historical record shape the running contract would not admit",
    () =>
      Effect.gen(function* () {
        const { root, pageDir, pagePackages } = yield* setupPage();
        yield* cmdStamp(pageDir, "stamped");
        const comment = yield* appendCarried(pageDir, {
          kind: "comment",
          author: "agent",
          agent: "Codex",
          mood: "uncertain",
          revision: 1,
          text: "Does this still mean anything?",
        });

        yield* cmdInit(pageDir);
        const overlay = yield* makeOverlay(root, {});
        yield* cmdInit(pageDir, { selected: [...pagePackages, overlay] });

        const after = yield* cmdPageState(pageDir, comment.id);
        expect(JSON.stringify(after)).toContain("Does this still mean anything?");
      }).pipe(Effect.scoped, Effect.provide(AgentsLayer)),
  );

  it.live(
    "allows a destination schema that rejects previously recorded action values",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const { root, pageDir, pagePackages } = yield* setupPage();
        const declaration = yield* setupStatefulPageDeclaration(pageDir);
        const authored = pathService.join(pageDir, "page", "registry.json");
        yield* fs.writeFileString(
          authored,
          JSON.stringify({ "lf-local": declaration }),
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          PAGE.replace(
            "</section>",
            '<lf-local id="local-choice" value="a">Local</lf-local></section>',
          ),
        );
        yield* cmdStamp(pageDir, "stamped");

        const rev = latestRevision(yield* readEvents(pageDir))!;
        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "action",
            author: "user",
            revision: rev,
            widget: "local-choice",
            verb: "first",
            detail: { value: "first" },
          }),
        );

        declaration.attributes.properties["value"]!["maxLength"] = 1;
        yield* fs.writeFileString(
          authored,
          JSON.stringify({ "lf-local": declaration }),
        );

        yield* cmdInit(pageDir);
        const overlay = yield* makeOverlay(root, {});
        yield* cmdInit(pageDir, { selected: [...pagePackages, overlay] });

        const events = yield* readEvents(pageDir);
        expect(
          events.some(
            (e) =>
              e.kind === "action" && e.widget === "local-choice" && e.verb === "first",
          ),
        ).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(AgentsLayer)),
  );

  it.live(
    "allows a logged report whose agent verb the incoming layer no longer speaks",
    () =>
      Effect.gen(function* () {
        const { root, pageDir, pagePackages } = yield* setupPage(
          PAGE.replace(
            "</section>",
            '<lf-test-tasks id="tree"><lf-test-task id="t1" status="active">' +
              "<strong>Parse</strong></lf-test-task></lf-test-tasks></section>",
          ),
        );
        yield* cmdStamp(pageDir, "stamped");
        yield* cmdReport(pageDir, "t1", "status", ["value=done"]);

        const registry = yield* readPageVocabulary(pageDir);
        const task = { ...registry["lf-test-task"]! };
        delete task["verbs"];
        const overlay = yield* makeOverlay(root, { "lf-test-task": task });

        yield* cmdInit(pageDir, { selected: [...pagePackages, overlay] });
        const events = yield* readEvents(pageDir);
        expect(
          events.some(
            (e) => e.kind === "report" && e.widget === "t1" && e.verb === "status",
          ),
        ).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(AgentsLayer)),
  );

  it.live(
    "allows orphaning a logged visual anchor when the incoming layer removes visual",
    () =>
      Effect.gen(function* () {
        const { root, pageDir, pagePackages } = yield* setupPage(FLOW_PAGE);
        yield* cmdStamp(pageDir, "stamped");
        yield* appendCarried(pageDir, {
          kind: "comment",
          author: "user",
          revision: 1,
          anchor: { element: "flow", part: "node:A" },
          text: "keep this target",
        });

        const registry = yield* readPageVocabulary(pageDir);
        const diagram = { ...registry["lf-diagram"]! };
        delete diagram["visual"];
        const overlay = yield* makeOverlay(root, { "lf-diagram": diagram });

        yield* cmdInit(pageDir, { selected: [...pagePackages, overlay] });
        const events = yield* readEvents(pageDir);
        expect(
          events.some((e) => e.kind === "comment" && e.text === "keep this target"),
        ).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(AgentsLayer)),
  );

  it.live("keeps a preview server's contract frozen while re-vendoring completes", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const runtime = yield* ServingRuntime;
      const { pageDir, pagePackages } = yield* setupPage();
      const beforePackages = (yield* readLayerRecord(pageDir))!.packages;
      const before = (yield* runtime.layerMetadata(pageDir, beforePackages)).identity;

      const html = yield* fs.readFileString(pathService.join(pageDir, "index.html"));
      const snapshot = yield* capturePageSnapshot(
        pageDir,
        parseSourceDocument(html),
        1,
        { url: "/", process: false },
      );
      const preview = yield* startPageServer({
        mode: "preview",
        snapshot: snapshot.sourceInput,
      });

      const firstRes = yield* Effect.promise(() => fetch(preview.url));
      expect(firstRes.status).toBe(200);
      const captured = yield* Effect.promise(() => firstRes.text());

      yield* cmdInit(pageDir, { selected: pagePackages.slice(0, -1) });
      const afterPackages = (yield* readLayerRecord(pageDir))!.packages;
      expect((yield* runtime.layerMetadata(pageDir, afterPackages)).identity).not.toBe(
        before,
      );

      const secondRes = yield* Effect.promise(() => fetch(preview.url));
      expect(secondRes.status).toBe(200);
      expect(yield* Effect.promise(() => secondRes.text())).toBe(captured);

      const layerMeta = snapshot.candidate.registry["$layer"] as {
        readonly identity: string;
      };
      expect(layerMeta.identity).toBe(before);
    }).pipe(Effect.scoped, Effect.provide(ServingLayer)),
  );

  it.live("serializes re-vendoring with a worker report entering the log", () =>
    Effect.gen(function* () {
      const pathService = yield* Path.Path;
      const realFileLock = yield* FileLock;
      const { root, pageDir, pagePackages } = yield* setupPage(tasksHtml("active"));
      yield* cmdStamp(pageDir, "stamped");

      const registry = yield* readPageVocabulary(pageDir);
      const task = { ...registry["lf-test-task"]! };
      delete task["verbs"];
      const overlay = yield* makeOverlay(root, { "lf-test-task": task });

      const canonicalDir = yield* canonicalPath(pageDir);
      const eventsPath = pathService.join(canonicalDir, EVENTS_FILE);
      const writerHolding = yield* Deferred.make<void>();
      const releaseWriter = yield* Deferred.make<void>();
      const initBlocked = yield* Deferred.make<void>();
      const heldPaths = new Set<string>();
      let writerPaused = false;

      const trackedFileLock: typeof realFileLock = {
        ...realFileLock,
        withLock: (filePath, use, options) =>
          Effect.gen(function* () {
            if (heldPaths.has(filePath)) {
              yield* Deferred.succeed(initBlocked, undefined).pipe(Effect.ignore);
            }
            return yield* realFileLock.withLock(
              filePath,
              (lock) =>
                Effect.gen(function* () {
                  heldPaths.add(filePath);
                  if (filePath === eventsPath && !writerPaused) {
                    writerPaused = true;
                    yield* Deferred.succeed(writerHolding, undefined).pipe(
                      Effect.ignore,
                    );
                    yield* Deferred.await(releaseWriter);
                  }
                  return yield* use(lock);
                }).pipe(
                  Effect.ensuring(
                    Effect.sync(() => {
                      heldPaths.delete(filePath);
                    }),
                  ),
                ),
              options,
            );
          }),
      };

      const runTracked = Effect.provideService(FileLock, trackedFileLock);

      const reportFiber = yield* cmdReport(pageDir, "t-parser", "status", [
        "value=review",
      ]).pipe(runTracked, Effect.forkScoped);

      yield* Deferred.await(writerHolding);

      const initFiber = yield* cmdInit(pageDir, {
        selected: [...pagePackages, overlay],
      }).pipe(runTracked, Effect.forkScoped);

      const outcome = yield* Effect.race(
        Deferred.await(initBlocked).pipe(Effect.as("waited" as const)),
        Fiber.join(initFiber).pipe(Effect.as("passed" as const)),
      ).pipe(
        Effect.ensuring(Deferred.succeed(releaseWriter, undefined).pipe(Effect.ignore)),
      );

      expect(outcome).toBe("waited");
      const reportEvent: EventRecord = yield* Fiber.join(reportFiber);
      expect(reportEvent.kind).toBe("report");
      yield* Fiber.join(initFiber);

      const events = yield* readEvents(pageDir);
      expect(events.slice(-2).map((e) => e.kind)).toEqual(["report", "activation"]);
      const afterVocab = yield* readPageVocabulary(pageDir);
      expect(Object.hasOwn(afterVocab["lf-test-task"]!, "verbs")).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(AgentsLayer)),
  );

  for (const inSample of [false, true] as const) {
    it.live(
      `admits message markup against the current layer (inSample=${String(inSample)})`,
      () =>
        Effect.gen(function* () {
          const thread = yield* Thread;
          const { root, pageDir, pagePackages } = yield* setupPage();
          yield* cmdStamp(pageDir, "stamped");
          const overlay = yield* makeOverlay(root, {
            "lf-local-thread": elementDeclaration("lf-local-thread"),
          });
          yield* cmdInit(pageDir, { selected: [...pagePackages, overlay] });
          yield* cmdStamp(pageDir, "stamped");

          let markup = '<lf-local-thread id="local">Choose locally.</lf-local-thread>';
          if (inSample) {
            markup = `<template id="practice" data-sample>${markup}</template>`;
          }
          yield* thread.cmdComment(pageDir, `Try it:\n\n${markup}`);
          const last = (yield* readEvents(pageDir)).at(-1)!;
          expect(last.kind).toBe("comment");
          if (last.kind === "comment") {
            expect(last.text).toContain(markup);
          }
        }).pipe(Effect.scoped, Effect.provide(AgentsLayer)),
    );
  }

  it.live(
    "can change a thread widget's vocabulary while preserving history and undo",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const thread = yield* Thread;
        const { root, pageDir, pagePackages } = yield* setupPage();
        const activated = yield* activateSource(pageDir);
        expect(activated.error).toBeNull();
        expect(activated.revision).toBe(1);

        yield* appendCarried(pageDir, {
          kind: "comment",
          id: "c1",
          author: "user",
          text: "choose",
        });
        const markup =
          '<lf-group id="thread-choice-decision" label="Which option?">\n' +
          '<h3 id="thread-choice-decision-h">Which option?</h3>' +
          '<lf-options id="thread-choice">' +
          '<lf-option id="thread-a">A</lf-option>' +
          "</lf-options></lf-group>";
        yield* thread.postReply(
          pageDir,
          { parent: "c1", responds: "c1" },
          { text: `Pick one:\n\n${markup}` },
        );

        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "action",
            author: "user",
            revision: 1,
            widget: "thread-choice",
            verb: "choose",
            detail: { value: [], words: ["**My** answer"] },
            answered: true,
          }),
        );

        const registry = yield* readPageVocabulary(pageDir);
        const options = JSON.parse(JSON.stringify(registry["lf-options"])) as {
          verbs: Record<string, unknown>;
        };
        options.verbs["decide"] = {
          decides: true,
          detail: {
            properties: { outcome: { enum: ["keep"] } },
            required: ["outcome"],
          },
          unit: "widget",
        };
        const option = { ...registry["lf-option"]!, "retired-when": "keep" };
        const overlay = yield* makeOverlay(root, {
          "lf-options": options,
          "lf-option": option,
        });
        yield* cmdInit(pageDir, { selected: [...pagePackages, overlay] });

        const html = yield* fs.readFileString(pathService.join(pageDir, "index.html"));
        const rev = latestRevision(yield* readEvents(pageDir))!;
        const browser = (yield* capturePageSnapshot(
          pageDir,
          parseSourceDocument(html),
          rev,
          {
            url: "/",
            process: false,
          },
        )).state.browser!;
        const choice = { form: "choice", chosen: ["**My** answer"] };
        const views = Object.values(browser.views);
        expect(views).toHaveLength(1);
        expect(views[0]!.undo[0]?.action).toEqual(choice);
        expect(
          browser.history.filter((r) => r.kind === "action").map((r) => r.action),
        ).toEqual([choice]);
      }).pipe(Effect.scoped, Effect.provide(ServingLayer)),
  );

  it.live("checks the effective page-owned vocabulary during re-vendoring", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const { root, pageDir, pagePackages } = yield* setupPage();
      const declaration = yield* setupStatefulPageDeclaration(pageDir);
      yield* fs.writeFileString(
        pathService.join(pageDir, "page", "registry.json"),
        JSON.stringify({ "lf-local": declaration }),
      );
      yield* fs.writeFileString(
        pathService.join(pageDir, "index.html"),
        PAGE.replace(
          "</section>",
          '<lf-local id="local-choice" value="author">Local</lf-local></section>',
        ),
      );
      yield* cmdStamp(pageDir, "stamped");

      const rev = latestRevision(yield* readEvents(pageDir))!;
      yield* withPageTransaction(pageDir, {}, (tx) =>
        tx.appendAdmitted({
          kind: "action",
          author: "user",
          revision: rev,
          widget: "local-choice",
          verb: "first",
          detail: { value: "user" },
        }),
      );

      yield* cmdInit(pageDir);
      const overlay = yield* makeOverlay(root, {});
      yield* cmdInit(pageDir, { selected: [...pagePackages, overlay] });
      expect(latestRevision(yield* readEvents(pageDir))).toBeGreaterThan(rev);
    }).pipe(Effect.scoped, Effect.provide(AgentsLayer)),
  );
});
