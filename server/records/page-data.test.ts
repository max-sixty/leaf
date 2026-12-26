import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { revisionAdvice } from "../agents/advice";
import { Thread } from "../agents/thread";
import { type WholePageState, cmdPageState } from "../commands/page-state";
import {
  DATA_SOURCE_RECORD,
  declaredDataBindings,
  payloadError,
  readData,
  sourceFilePath,
  writeData,
} from "../source/data";
import { parseSourceDocument } from "../source/html";
import { readPageCandidate } from "../source/layer";
import { messageMarkup } from "../source/passages";
import {
  listRevisions,
  loadRevision,
  manifestPath,
  revisionEvents,
} from "../source/revisions";
import { activateSource } from "./activation";
import { readEvents } from "./events";
import { cmdDataClear, cmdDataSet } from "./page-data";
import { checkSource } from "./source-checks";
import { cmdStamp } from "./stamping";
import { TEST_PAGE, appendEvent, makeAgentsTestLayer, makeTestPage } from "./test-page";

const makeDataPage = (options: {
  readonly source: string;
  readonly schema: Record<string, unknown>;
  readonly contract?: string;
  readonly html?: string;
  readonly extraRegistry?: Record<string, unknown>;
  readonly packages?: ReadonlyArray<string>;
}) => {
  const contract = options.contract ?? "test-data";
  const pageRegistry: Record<string, unknown> = {
    $data: {
      contracts: {
        [contract]: { description: "Test data", schema: options.schema },
        ...((
          options.extraRegistry?.["$data"] as { contracts?: Record<string, unknown> }
        )?.contracts ?? {}),
      },
    },
    "lf-test-data": {
      description: "Test data consumer.",
      attributes: {
        properties: { source: { type: "string" } },
        required: ["id", "source"],
      },
      content: "empty",
      inputs: { data: { contract, source: "source" } },
    },
  };
  for (const [k, v] of Object.entries(options.extraRegistry ?? {})) {
    if (k !== "$data") pageRegistry[k] = v;
  }
  return makeTestPage({
    prefix: "leaf-page-data-",
    packages: options.packages ?? ["default"],
    pageRegistry,
    html:
      options.html ??
      TEST_PAGE.replace(
        "<h2>Plan</h2>",
        `<h2>Plan</h2><lf-test-data id="test-data" source="${options.source}"></lf-test-data>`,
      ),
  });
};

describe("records/page-data — bindings, corruption, reply HTML, schemas, and unique keys", () => {
  it.live(
    "indexes bound sources, surfaces corrupt publications in page state and advice, copies cleanly, and clears contracts",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { root, pageDir, stateHome } = yield* makeDataPage({
            source: "deployments",
            contract: "deployment-rows",
            schema: { type: "array", items: { type: "string" } },
          });

          yield* Effect.gen(function* () {
            assert.isNull((yield* activateSource(pageDir)).error);
            yield* cmdDataSet(pageDir, "deployments", ["api", "worker"]);

            const state = (yield* cmdPageState(pageDir)) as WholePageState;
            assert.deepStrictEqual(state.data, { dir: "data", errors: [] });
            assert.deepStrictEqual(state.data_bindings, {
              deployments: {
                contract: "deployment-rows",
                consumers: [
                  { widget: "test-data", input: "data", document: "revision r1" },
                ],
              },
            });
            const reg = (yield* readPageCandidate(pageDir))!.registry;
            const first = yield* readData(pageDir, reg);
            assert.deepStrictEqual(
              Object.fromEntries(
                Object.entries(first.sources).map(([k, v]) => [k, v.contract]),
              ),
              { deployments: "deployment-rows" },
            );

            for (const bad of [{ api: "ready" }, null, true, [false]] as const) {
              const err = yield* cmdDataSet(pageDir, "deployments", bad).pipe(
                Effect.flip,
              );
              assert.strictEqual(err._tag, "RefusedError");
              if (err._tag === "RefusedError") {
                assert.include(err.reason, "source 'deployments' value is invalid");
              }
              assert.deepStrictEqual(yield* readData(pageDir, reg), first);
            }

            const pubFile = DATA_SOURCE_RECORD.file(
              sourceFilePath(pageDir, "deployments", pathService),
              pathService,
            );
            const storedJson = JSON.parse(yield* fs.readFileString(pubFile)) as Record<
              string,
              unknown
            >;
            yield* fs.writeFileString(
              pubFile,
              JSON.stringify({ ...storedJson, value: ["passing", 3] }),
            );
            const corruptState = (yield* cmdPageState(pageDir)) as WholePageState;
            assert.strictEqual(corruptState.data.errors.length, 1);
            assert.include(corruptState.data.errors[0]!, "deployments");
            const broken = (yield* readData(pageDir, reg)).sources["deployments"]!;
            assert.strictEqual(broken.error, corruptState.data.errors[0]);
            assert.isUndefined(broken.value);

            const events = yield* readEvents(pageDir);
            const checked = yield* checkSource(pageDir, events);
            const advice = yield* revisionAdvice(pageDir, checked, {
              events,
              activation: null,
              after: 0,
            });
            assert.isTrue(
              advice.some(
                (f) =>
                  f.code === "unreadable-data" &&
                  f.text.includes(corruptState.data.errors[0]!),
              ),
            );

            yield* cmdDataSet(pageDir, "deployments", ["api", "worker"]);
            const again = yield* readData(pageDir, reg);
            assert.strictEqual(
              again.sources["deployments"]!.revision,
              first.sources["deployments"]!.revision,
            );
            assert.notStrictEqual(
              again.sources["deployments"]!.run,
              first.sources["deployments"]!.run,
            );
            const copied = pathService.join(root, "copied-page");
            yield* fs.copy(pageDir, copied);
            assert.deepStrictEqual(yield* readData(copied, reg), again);

            yield* cmdDataClear(pageDir, "deployments");
            assert.isFalse(yield* fs.exists(pubFile));
            assert.deepStrictEqual(
              ((yield* cmdPageState(pageDir)) as WholePageState).data,
              { dir: "data", errors: [] },
            );
            assert.deepStrictEqual((yield* readData(pageDir, reg)).sources, {});
          }).pipe(Effect.provide(makeAgentsTestLayer(stateHome)));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "indexes sample templates under parent sources and allows changing contracts once cleared with no revision left",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;

          // Sample templates bind parent producer sources.
          const sample = yield* makeDataPage({
            source: "builds",
            schema: { type: "array" },
            html: TEST_PAGE.replace(
              "<h2>Plan</h2>",
              '<h2>Plan</h2><lf-sample id="live-builds" window><template id="builds-page" data-sample>' +
                '<lf-test-data id="child-builds" source="builds"></lf-test-data></template></lf-sample>',
            ),
          });
          yield* Effect.gen(function* () {
            yield* cmdStamp(sample.pageDir, "v1");
            yield* cmdDataSet(sample.pageDir, "builds", ["passing"]);
            const state = (yield* cmdPageState(sample.pageDir)) as WholePageState;
            const reg = (yield* readPageCandidate(sample.pageDir))!.registry;
            assert.deepStrictEqual(
              (yield* readData(sample.pageDir, reg)).sources["builds"]?.value,
              ["passing"],
            );
            assert.deepStrictEqual(state.data_bindings?.["builds"], {
              contract: "test-data",
              consumers: [
                {
                  widget: "child-builds",
                  input: "data",
                  document: "revision r1 sample 'builds-page'",
                },
              ],
            });
          }).pipe(Effect.provide(makeAgentsTestLayer(sample.stateHome)));

          // Contract can change after clear when no immutable revision remains.
          const chg = yield* makeDataPage({
            source: "project-feed",
            contract: "rows",
            schema: { type: "array" },
          });
          yield* Effect.gen(function* () {
            yield* cmdDataSet(chg.pageDir, "project-feed", []);
            yield* cmdDataClear(chg.pageDir, "project-feed");
            const events = yield* readEvents(chg.pageDir);
            const byRev = revisionEvents(events);
            for (const rev of listRevisions(events)) {
              yield* fs.remove(
                manifestPath(chg.pageDir, byRev.get(rev)!.activation!, pathService),
              );
            }
            const raw = JSON.parse(yield* chg.readText("page/registry.json")) as {
              $data: { contracts: Record<string, unknown> };
              "lf-test-data": { inputs: { data: { contract: string } } };
            };
            raw.$data.contracts["other-rows"] = {
              description: "Another meaning.",
              schema: { type: "array" },
            };
            raw["lf-test-data"].inputs.data.contract = "other-rows";
            yield* chg.write("page/registry.json", JSON.stringify(raw));

            yield* cmdDataSet(chg.pageDir, "project-feed", []);
            const reg = (yield* readPageCandidate(chg.pageDir))!.registry;
            assert.strictEqual(
              (yield* readData(chg.pageDir, reg)).sources["project-feed"]?.contract,
              "other-rows",
            );
            assert.isTrue(
              yield* fs.exists(
                DATA_SOURCE_RECORD.file(
                  sourceFilePath(chg.pageDir, "project-feed", pathService),
                  pathService,
                ),
              ),
            );
          }).pipe(Effect.provide(makeAgentsTestLayer(chg.stateHome)));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "binds sources referenced only in reply HTML and keeps page contracts separate from conflicting thread bindings",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          // 1. Source bound only by agent reply HTML
          const replyOnly = yield* makeDataPage({
            source: "reply-feed",
            contract: "rows",
            schema: { type: "array" },
            html: TEST_PAGE,
          });
          yield* Effect.gen(function* () {
            const threads = yield* Thread;
            yield* cmdStamp(replyOnly.pageDir, "v1");
            yield* appendEvent(replyOnly.pageDir, {
              kind: "comment",
              id: "data-question",
              author: "user",
              revision: 1,
              text: "Show the feed here.",
            });
            const reply = yield* threads.postReply(
              replyOnly.pageDir,
              { parent: "data-question", responds: "data-question" },
              {
                text: 'Here it is.\n\n<lf-test-data id="reply-data" source="reply-feed"></lf-test-data>',
              },
            );
            assert.strictEqual(reply.revision, 1);
            yield* cmdDataSet(replyOnly.pageDir, "reply-feed", []);
            const state = (yield* cmdPageState(replyOnly.pageDir)) as WholePageState;
            assert.deepStrictEqual(state.data, { dir: "data", errors: [] });
            assert.deepStrictEqual(state.data_bindings?.["reply-feed"]?.consumers, [
              {
                widget: "reply-data",
                input: "data",
                document: `event '${reply.id}' markup`,
              },
            ]);
          }).pipe(Effect.provide(makeAgentsTestLayer(replyOnly.stateHome)));

          // 2. Conflicting thread binding does not hijack the page's contract.
          const conflict = yield* makeDataPage({
            source: "project-feed",
            contract: "rows",
            schema: { type: "array" },
            extraRegistry: {
              $data: {
                contracts: {
                  "other-rows": { description: "Other", schema: { type: "object" } },
                },
              },
              "lf-other-data": {
                description: "Differently typed consumer.",
                attributes: {
                  properties: { source: { type: "string" } },
                  required: ["id", "source"],
                },
                content: "empty",
                inputs: { data: { contract: "other-rows", source: "source" } },
              },
            },
          });
          yield* Effect.gen(function* () {
            const threads = yield* Thread;
            yield* cmdStamp(conflict.pageDir, "v1");
            yield* appendEvent(conflict.pageDir, {
              kind: "comment",
              id: "data-question",
              author: "user",
              revision: 1,
              text: "Show another feed here.",
            });
            const reply = yield* threads.postReply(
              conflict.pageDir,
              { parent: "data-question", responds: "data-question" },
              {
                text: 'Here it is.\n\n<lf-other-data id="reply-data" source="project-feed"></lf-other-data>',
              },
            );
            assert.include(
              reply.text ?? "",
              '<lf-other-data id="reply-data" source="project-feed"></lf-other-data>',
            );
            const state = (yield* cmdPageState(conflict.pageDir)) as WholePageState;
            assert.deepStrictEqual(state.data_bindings?.["project-feed"], {
              contract: "rows",
              consumers: [
                { widget: "test-data", input: "data", document: "revision r1" },
              ],
            });

            yield* cmdDataSet(conflict.pageDir, "project-feed", ["active page"]);
            const reg = (yield* readPageCandidate(conflict.pageDir))!.registry;
            const active = (yield* readData(conflict.pageDir, reg)).sources[
              "project-feed"
            ]!;
            assert.strictEqual(active.contract, "rows");
            assert.deepStrictEqual(active.value, ["active page"]);

            const capturedReg = (yield* loadRevision(conflict.pageDir, reply.revision!))
              .reading.registry;
            const threadBindings = declaredDataBindings(
              parseSourceDocument(messageMarkup(reply.text ?? "")).lfElements,
              capturedReg,
            );
            assert.deepStrictEqual(threadBindings.conflicts, []);
            assert.strictEqual(
              threadBindings.bindings.get("project-feed"),
              "other-rows",
            );
            assert.isNotNull(
              payloadError(
                "source 'project-feed'",
                "other-rows",
                active.value,
                capturedReg,
              ),
            );

            const wrongErr = yield* cmdDataSet(conflict.pageDir, "project-feed", {
              thread: "wrong producer",
            }).pipe(Effect.flip);
            assert.strictEqual(wrongErr._tag, "RefusedError");
            if (wrongErr._tag === "RefusedError")
              assert.include(wrongErr.reason, "value is invalid");
            assert.deepStrictEqual(
              (yield* readData(conflict.pageDir, reg)).sources["project-feed"],
              active,
            );
          }).pipe(Effect.provide(makeAgentsTestLayer(conflict.stateHome)));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "enforces propertyNames, wraps unproductive recursive schemas, and refuses duplicate diff manifest keys",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          // 1. propertyNames validation
          const prop = yield* makeDataPage({
            source: "builds",
            contract: "build-map",
            schema: { type: "object", propertyNames: { pattern: "^[a-z]+$" } },
          });
          yield* Effect.gen(function* () {
            const err = yield* cmdDataSet(prop.pageDir, "builds", {
              1: "passing",
            }).pipe(Effect.flip);
            assert.strictEqual(err._tag, "RefusedError");
            if (err._tag === "RefusedError")
              assert.include(err.reason, "value is invalid");
            const reg = (yield* readPageCandidate(prop.pageDir))!.registry;
            assert.deepStrictEqual((yield* readData(prop.pageDir, reg)).sources, {});
          }).pipe(Effect.provide(makeAgentsTestLayer(prop.stateHome)));

          // 2. Unproductive recursive schema on write and read
          const loop = yield* makeDataPage({
            source: "loop",
            contract: "loop",
            schema: {
              $id: "https://example.invalid/loop",
              $ref: "https://example.invalid/loop",
            },
          });
          yield* Effect.gen(function* () {
            const writeErr = yield* cmdDataSet(loop.pageDir, "loop", {}).pipe(
              Effect.flip,
            );
            assert.strictEqual(writeErr._tag, "RefusedError");
            if (writeErr._tag === "RefusedError") {
              assert.include(writeErr.reason, "recursive reference did not terminate");
            }
            yield* writeData(loop.pageDir, {
              loop: {
                contract: "loop",
                run: "1".repeat(32),
                updated: "2026-01-01T00:00:00Z",
                value: {},
              },
            });
            const reg = (yield* readPageCandidate(loop.pageDir))!.registry;
            assert.strictEqual(
              (yield* readData(loop.pageDir, reg)).sources["loop"]?.error,
              "source 'loop' contract 'loop' could not validate its value: a recursive reference did not terminate",
            );
          }).pipe(Effect.provide(makeAgentsTestLayer(loop.stateHome)));

          // 3. Duplicate record keys in diff manifest named sorted once each
          const diff = yield* makeDataPage({
            source: "unused",
            schema: { type: "array" },
            packages: ["default", "diff"],
            html: TEST_PAGE.replace(
              "<h2>Plan</h2>",
              '<h2>Plan</h2><lf-diff id="reading-diff" source="reading-patch"></lf-diff>',
            ),
          });
          yield* Effect.gen(function* () {
            const patch = "--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-before\n+after\n";
            const dupErr = yield* cmdDataSet(diff.pageDir, "reading-patch", {
              files: ["a,b", "a", "b", "a,b", "a", "b"].map((path) => ({
                path,
                patch,
              })),
            }).pipe(Effect.flip);
            assert.strictEqual(dupErr._tag, "RefusedError");
            if (dupErr._tag === "RefusedError") {
              assert.include(
                dupErr.reason,
                'record keys must be unique; repeated ["a","a,b","b"]',
              );
            }
          }).pipe(Effect.provide(makeAgentsTestLayer(diff.stateHome)));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );
});
