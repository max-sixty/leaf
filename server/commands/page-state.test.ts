/**
 * Behavioral and CLI contract tests for `leaf page state`.
 */
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { describe, expect, it } from "vitest";
import { Delivery } from "../agents/delivery";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Presence } from "../agents/presence";
import { Thread } from "../agents/thread";
import { activateSource } from "../records/activation";
import { readEvents, toEventRecord } from "../records/events";
import { writeVisuals } from "../records/render-reading";
import { checkSource } from "../records/source-checks";
import { cmdStamp } from "../records/stamping";
import { makeTestPage } from "../records/contract-test-helpers";
import { TEST_PAGE } from "../records/test-helpers";
import { withPageTransaction } from "../records/transaction";
import { buildServedReading, neededRevisions } from "../serving/served-page";
import { dataVersion, readData } from "../source/data";
import { excerptWords } from "../../browser/runtime/lib/words";
import { readPageCandidate } from "../source/layer";
import { KERNEL_PROTOCOL } from "../source/registry";
import {
  RevisionCache,
  listRevisions,
  loadRevision,
  revisionEvents,
} from "../source/revisions";
import { REVISIONS_DIR } from "../storage/files";
import { runMainCli } from "./cli-test-helpers";
import {
  type ThreadPageState,
  type WholePageState,
  type WidgetPageState,
  cmdPageState,
} from "./page-state";

const makeCmdLayer = (stateHome: string) => {
  const envLayer = ConfigProvider.layer(
    ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
  );
  return LiveAgentsLayer.pipe(
    Layer.provideMerge(envLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

const makeScopedPage = (
  html: string | null,
  options?: {
    readonly packages?: ReadonlyArray<string>;
    readonly protocol?: number;
    readonly initEvents?: boolean;
  },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "leaf-page-state-" }),
    );
    const pageDir = pathService.join(root, "page");
    const stateHome = pathService.join(root, "state");
    yield* fs.makeDirectory(pageDir, { recursive: true });
    yield* fs.makeDirectory(stateHome, { recursive: true });
    if (options?.packages !== undefined || options?.protocol !== undefined) {
      yield* fs.writeFileString(
        pathService.join(pageDir, "layer.json"),
        JSON.stringify({
          format: `leaf-layer/${options.protocol ?? KERNEL_PROTOCOL}`,
          packages: options.packages ?? ["default"],
        }),
      );
    }
    if (options?.initEvents ?? true) {
      yield* fs.writeFileString(pathService.join(pageDir, "events.jsonl"), "");
    }
    if (html !== null) {
      yield* fs.writeFileString(pathService.join(pageDir, "index.html"), html);
    }
    return { root, pageDir, stateHome };
  });

describe("commands/page-state — behavioral contract & CLI", () => {
  it("prints RESULT / TYPES Effect Schema in `leaf page state --help`", async () => {
    const res = await Effect.runPromise(
      Effect.scoped(runMainCli(["page", "state", "--help"])).pipe(
        Effect.provide(BunServices.layer),
      ),
    );
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("RESULT");
    expect(res.stdout).toContain("WholePageState | WidgetPageState | ThreadPageState");
    expect(res.stdout).toContain("TYPES");
    expect(res.stdout).toContain("WholePageState: object");
    expect(res.stdout).toContain("WidgetPageState: object");
    expect(res.stdout).toContain("ThreadPageState: object");
    expect(res.stdout).toContain("WidgetAction: object");
    expect(res.stdout).toContain("WidgetReport: object");
    expect(res.stdout).toContain("WorkRecord: object");
    expect(res.stdout).toContain("Workflow: object");
    expect(res.stdout).toContain("ThreadMessage: object");
    expect(res.stdout).toContain("omitted?: OmittedCounts");
  });

  it("reads a question asked in a message by the message's words, and counts it ended once its thread closes", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir, stateHome } = yield* makeScopedPage(
            "<!doctype html><html><head><title>Figs</title></head><body><p>Figs.</p></body></html>",
            { packages: ["default"] },
          );
          const layer = makeCmdLayer(stateHome);
          const state = (options?: Parameters<typeof cmdPageState>[2]) =>
            cmdPageState(pageDir, undefined, options).pipe(
              Effect.map((read) => read as WholePageState),
              Effect.provide(layer),
            );
          const post = (event: Record<string, unknown>) =>
            withPageTransaction(pageDir, {}, (tx) => tx.appendAdmitted(event)).pipe(
              Effect.map(({ record }) => record.id),
              Effect.provide(layer),
            );
          yield* state();

          const text =
            'Which fig do you mean?\n\n<lf-options id="fig">' +
            '<lf-option id="left" label="Left">Left</lf-option>' +
            '<lf-option id="right" label="Right">Right</lf-option></lf-options>' +
            '<lf-options id="old" settled><lf-option id="was" label="Was">Was</lf-option>' +
            "</lf-options>";
          const thread = yield* post({
            kind: "comment",
            author: "agent",
            agent: "Claude",
            revision: 1,
            text,
          });
          const asked = (yield* state()).questions;
          expect(asked.map(({ prompt }) => prompt)).toEqual([
            { text: "Which fig do you mean?", target: "fig" },
          ]);

          // It waits on nobody, so an agent reads it only among the ended ones.
          yield* post({ kind: "resolve", author: "user", thread });
          const closed = yield* state();
          expect(closed.questions).toEqual([]);
          expect(closed.omitted).toEqual({ ended_questions: 1, resolved_threads: 1 });
          const all = (yield* state({ includeFinished: true })).questions;
          expect(all).toMatchObject([
            { id: "widget:fig", state: "waiting", answer: null, next_actor: null },
          ]);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("renders full refusal text in source.error for missing CSS, broken page/registry.json, and missing media", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;

          // Missing CSS
          const cssCase = yield* makeScopedPage(
            '<!doctype html><html><head><title>CSS</title><link rel="stylesheet" href="page/missing.css"></head><body><section id="s1"><p>hi</p></section></body></html>',
            { packages: ["default"] },
          );
          const cssState = (yield* cmdPageState(cssCase.pageDir).pipe(
            Effect.provide(makeCmdLayer(cssCase.stateHome)),
          )) as WholePageState;
          expect(cssState.source.live).toBe(false);
          expect(cssState.source.error).toContain("/page/missing.css");
          expect(cssState.source.error).toContain("cannot capture dependency");

          // Missing media
          const mediaCase = yield* makeScopedPage(
            '<!doctype html><html><head><title>Media</title></head><body><section id="s1"><img src="/media/0123456789abcdef.png" alt="x"></section></body></html>',
            { packages: ["default"] },
          );
          const mediaState = (yield* cmdPageState(mediaCase.pageDir).pipe(
            Effect.provide(makeCmdLayer(mediaCase.stateHome)),
          )) as WholePageState;
          expect(mediaState.source.live).toBe(false);
          expect(mediaState.source.error).toBe(
            "/media/0123456789abcdef.png isn't in the page directory; `leaf page media` puts it there (refused so that the user sees what the agent wrote)",
          );

          // Broken page/registry.json
          const regCase = yield* makeScopedPage(
            '<!doctype html><html><head><title>Reg</title></head><body><section id="s1"><p>hi</p></section></body></html>',
            { packages: ["default"] },
          );
          yield* fs.makeDirectory(pathService.join(regCase.pageDir, "page"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(regCase.pageDir, "page", "registry.json"),
            '{"lf-bad": 42}',
          );
          const regState = (yield* cmdPageState(regCase.pageDir).pipe(
            Effect.provide(makeCmdLayer(regCase.stateHome)),
          )) as WholePageState;
          expect(regState.source.live).toBe(false);
          expect(regState.source.error).toContain("must be objects");
          expect(regState.source.error).not.toBe("declaration-not-object");
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("refuses invalid flag combinations, unknown targets with loggedId hints, and protocol mismatches", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir, stateHome } = yield* makeScopedPage(
            [
              "<!doctype html>",
              "<html><head><title>Refusals</title></head><body>",
              '  <lf-group id="s1"><h2>Choose</h2><lf-options id="c1"><lf-option id="a" label="A">A</lf-option></lf-options></lf-group>',
              "</body></html>",
            ].join("\n"),
            { packages: ["default"] },
          );
          const layer = makeCmdLayer(stateHome);

          const noTargetErr = yield* cmdPageState(pageDir, undefined, {
            after: 0,
          }).pipe(Effect.flip, Effect.provide(layer));
          expect(noTargetErr._tag).toBe("RefusedError");
          expect(noTargetErr.message).toBe(
            "--after and --limit choose among one thread's messages, so also give the id of a message in it",
          );

          const allWithTargetErr = yield* cmdPageState(pageDir, "c1", {
            includeFinished: true,
          }).pipe(Effect.flip, Effect.provide(layer));
          expect(allWithTargetErr._tag).toBe("RefusedError");
          expect(allWithTargetErr.message).toBe(
            "--all applies only to whole-page state; omit it when naming a thread or widget",
          );

          const pageWidgetErr = yield* cmdPageState(pageDir, "c1", {
            limit: 5,
          }).pipe(Effect.flip, Effect.provide(layer));
          expect(pageWidgetErr._tag).toBe("RefusedError");
          expect(pageWidgetErr.message).toBe(
            "'c1' is a widget; --after and --limit choose among a thread's messages",
          );

          const activationEventId = yield* withPageTransaction(pageDir, {}, (tx) =>
            Effect.succeed(tx.events[0]!.id),
          ).pipe(Effect.provide(layer));
          const unknownTargetErr = yield* cmdPageState(pageDir, activationEventId).pipe(
            Effect.flip,
            Effect.provide(layer),
          );
          expect(unknownTargetErr._tag).toBe("RefusedError");
          expect(unknownTargetErr.message).toContain(
            "is an activation in this page's log",
          );

          const older = yield* makeScopedPage(
            "<!doctype html><html><head><title>Old</title></head><body><section id='s'><h2>Plan</h2><p>hi</p></section></body></html>",
            { packages: ["default"], protocol: KERNEL_PROTOCOL },
          );
          const olderLayer = makeCmdLayer(older.stateHome);
          yield* cmdPageState(older.pageDir).pipe(Effect.provide(olderLayer));
          const revsBefore = listRevisions(yield* readEvents(older.pageDir));
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          yield* fs.writeFileString(
            pathService.join(older.pageDir, "layer.json"),
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL - 1}`,
              packages: ["default"],
            }),
          );
          yield* fs.writeFileString(
            pathService.join(older.pageDir, "index.html"),
            "<!doctype html><html><head><title>Old</title></head><body><section id='s'><h2>Plans</h2><p>hi</p></section></body></html>",
          );
          const olderErr = yield* cmdPageState(older.pageDir).pipe(
            Effect.flip,
            Effect.provide(olderLayer),
          );
          expect(olderErr._tag).toBe("RefusedError");
          expect(olderErr.message).toContain("page protocol");
          expect(olderErr.message).toContain(`leaf page init ${older.pageDir}`);
          expect(listRevisions(yield* readEvents(older.pageDir))).toEqual(revsBefore);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("handles --all/omitted, thread paging with --after/--limit, summaries, and source-not-activated", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { pageDir, stateHome } = yield* makeScopedPage(
            [
              "<!doctype html>",
              "<html><head><title>Rich</title></head><body>",
              '  <lf-group id="sec"><h2>Decision</h2><p>Pick an option below.</p><lf-options id="pick"><lf-option id="o1" label="One">One</lf-option><lf-option id="o2" label="Two">Two</lf-option></lf-options></lf-group>',
              "</body></html>",
            ].join("\n"),
            { packages: ["default"] },
          );
          const layer = makeCmdLayer(stateHome);

          yield* cmdPageState(pageDir).pipe(Effect.provide(layer));

          const ids = yield* withPageTransaction(pageDir, {}, (tx) =>
            Effect.gen(function* () {
              yield* tx.appendAdmitted({
                kind: "action",
                author: "user",
                widget: "pick",
                verb: "choose",
                revision: 1,
                answered: true,
                detail: { value: ["o1"] },
              });
              const { record: tResolved } = yield* tx.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Old resolved note",
                anchor: { element: "sec" },
              });
              yield* tx.appendAdmitted({
                kind: "reply",
                author: "agent",
                agent: "Claude",
                parent: tResolved.id,
                responds: tResolved.id,
                revision: 1,
                text: "Addressed.",
              });
              yield* tx.appendAdmitted({
                kind: "resolve",
                author: "user",
                thread: tResolved.id,
              });
              const { record: tOpen } = yield* tx.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "First msg",
                anchor: { element: "sec" },
              });
              const { record: r1 } = yield* tx.appendAdmitted({
                kind: "reply",
                author: "agent",
                agent: "Claude",
                parent: tOpen.id,
                responds: tOpen.id,
                revision: 1,
                text: 'Checking now.\n\n<lf-options id="t-pick"><lf-option id="ta" label="Yes">Yes</lf-option></lf-options>',
              });
              const { record: r2 } = yield* tx.appendAdmitted({
                kind: "reply",
                author: "user",
                parent: tOpen.id,
                revision: 1,
                text: "Follow up",
              });
              yield* tx.appendAdmitted({
                kind: "summary",
                author: "agent",
                agent: "Claude",
                session: "sess-1",
                thread: tOpen.id,
                from: tOpen.id,
                through: r1.id,
                text: "Summary of opening exchange",
              });
              const { record: task } = yield* tx.appendAdmitted({
                kind: "task",
                author: "agent",
                subject: { kind: "page" },
                title: "Finished check",
              });
              yield* tx.appendAdmitted({
                kind: "task_status",
                author: "agent",
                item: task.id,
                state: "done",
                detail: "Completed",
              });
              return {
                tResolved: tResolved.id,
                tOpen: tOpen.id,
                r1: r1.id,
                r2: r2.id,
              };
            }),
          ).pipe(Effect.provide(layer));

          const compact = (yield* cmdPageState(pageDir).pipe(
            Effect.provide(layer),
          )) as WholePageState;
          expect(compact.omitted).toEqual({
            ended_questions: 1,
            ended_tasks: 3,
            resolved_threads: 1,
          });
          expect(compact.threads.map((t) => t.id)).toEqual([ids.tOpen]);

          const full = (yield* cmdPageState(pageDir, undefined, {
            includeFinished: true,
          }).pipe(Effect.provide(layer))) as WholePageState;
          expect(full.omitted).toBeUndefined();
          expect(full.threads).toHaveLength(2);
          expect(full.questions.some((q) => q["id"] === "widget:pick")).toBe(true);
          expect(full.tasks.some((t) => t["state"] === "ended")).toBe(true);

          const page1 = (yield* cmdPageState(pageDir, ids.tOpen, {
            limit: 2,
          }).pipe(Effect.provide(layer))) as ThreadPageState;
          expect(page1.thread.summaries).toHaveLength(1);
          expect(page1.thread.about?.["name"]).toBe("Decision");
          expect(page1.content).toHaveLength(2);
          expect(page1.history.next_after).not.toBeNull();

          const page2 = (yield* cmdPageState(pageDir, ids.tOpen, {
            after: page1.history.next_after!,
            limit: 2,
          }).pipe(Effect.provide(layer))) as ThreadPageState;
          expect(page2.content).toHaveLength(1);
          expect(page2.content[0]?.["message"]).toBe(ids.r2);
          expect(page2.history.next_after).toBeNull();

          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            "<!doctype html><html><head><title>Bad</title></head><body><lf-nope id='bad'></lf-nope></body></html>",
          );
          const broken = (yield* cmdPageState(pageDir).pipe(
            Effect.provide(layer),
          )) as WholePageState;
          expect(broken.active?.revision).toBe(1);
          expect(broken.source.live).toBe(false);
          expect(broken.source.error).toContain("unknown widget");
          // The command's note, which a session's hooks give its agent apart from the
          // output it may filter
          expect(broken.findings).toBeUndefined();
          const printed = yield* runMainCli(["page", "state", pageDir], {
            env: { XDG_STATE_HOME: stateHome },
          });
          expect(JSON.parse(printed.stdout).findings).toMatchObject([
            {
              code: "source-not-activated",
              severity: "advice",
              text: expect.stringContaining("unknown widget"),
            },
          ]);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("lists cached drawn-visuals@75 parts and items and calls the drawVisuals seam when uncached", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir, stateHome } = yield* makeScopedPage(
            [
              "<!doctype html>",
              "<html><head><title>Chart</title></head><body>",
              '  <section id="s1"><lf-chart id="ch1"><pre>{ariaLabel: "Bar", marks: []}</pre></lf-chart></section>',
              "</body></html>",
            ].join("\n"),
            { packages: ["default"] },
          );
          const layer = makeCmdLayer(stateHome);

          yield* cmdPageState(pageDir).pipe(Effect.provide(layer));

          let seamCalls = 0;
          const viaSeam = (yield* cmdPageState(pageDir, "ch1", {
            drawVisuals: (_dir, rev) => {
              seamCalls += 1;
              expect(rev).toBe(1);
              return Effect.succeed({
                ch1: {
                  parts: [{ id: "bar:A", label: "Bar A" }],
                  whole: false,
                  items: Array.from({ length: 204 }, (_, line) => ({
                    id: `a.py:+${line}`,
                    label: `line ${line}`,
                    anchor: { element: "ch1", datum: `a.py:+${line}` },
                  })),
                },
              });
            },
          }).pipe(Effect.provide(layer))) as WidgetPageState;
          expect(seamCalls).toBe(1);
          expect(viaSeam.widget.parts).toHaveLength(200);
          expect(viaSeam.widget.parts?.slice(0, 2)).toEqual([
            { id: "bar:A", label: "Bar A" },
            { id: "a.py:+0", label: "line 0" },
          ]);
          expect(viaSeam.omitted).toEqual({ parts: 5 });

          yield* Effect.gen(function* () {
            const events = yield* withPageTransaction(pageDir, {}, (tx) =>
              Effect.succeed(tx.events),
            );
            const loaded = yield* loadRevision(pageDir, 1, events);
            yield* writeVisuals(pageDir, loaded.artifact.digest, dataVersion({}), {
              ch1: {
                parts: [{ id: "bar:cached", label: "Cached A" }],
                whole: false,
              },
            });
          }).pipe(Effect.provide(layer));

          const viaCache = (yield* cmdPageState(pageDir, "ch1", {
            drawVisuals: () => {
              seamCalls += 1;
              return Effect.succeed({});
            },
          }).pipe(Effect.provide(layer))) as WidgetPageState;
          expect(seamCalls).toBe(1);
          expect(viaCache.widget.parts).toEqual([
            { id: "bar:cached", label: "Cached A" },
          ]);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("populates pre-revision-1 page-scoped tasks coherently across tasks, work_lists.tasks, and activity.state", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir, stateHome } = yield* makeScopedPage(null, {
            packages: ["default"],
          });
          const layer = makeCmdLayer(stateHome);

          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "task",
              author: "agent",
              subject: { kind: "page" },
              title: "Prepare initial draft",
            }),
          ).pipe(Effect.provide(layer));

          const state = (yield* cmdPageState(pageDir).pipe(
            Effect.provide(layer),
          )) as WholePageState;
          expect(state.active).toBeNull();
          expect(state.activity.state).toBe("waiting");
          expect(state.tasks).toHaveLength(1);
          expect(state.work_lists.tasks).toHaveLength(1);
          expect(state.work_lists.tasks[0]?.id).toBe(state.tasks[0]?.["id"]);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("auto-activates r1 and post-edit r2 end-to-end via the `page state` CLI", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { pageDir, stateHome } = yield* makeScopedPage(
            [
              "<!doctype html>",
              "<html><head><title>Draft v1</title></head><body>",
              '  <section id="intro"><p>Initial content.</p></section>',
              "</body></html>",
            ].join("\n"),
            { packages: ["default"] },
          );

          const r1Cli = yield* runMainCli(["page", "state", pageDir], {
            env: { XDG_STATE_HOME: stateHome },
          });
          expect(r1Cli.exitCode).toBe(0);
          const r1 = JSON.parse(r1Cli.stdout) as WholePageState;
          expect(r1.active?.revision).toBe(1);
          expect(r1.title).toBe("Draft v1");
          expect(r1.source.live).toBe(true);

          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            [
              "<!doctype html>",
              "<html><head><title>Draft v2</title></head><body>",
              '  <section id="intro"><p>Revised content.</p></section>',
              '  <section id="added"><p>New section.</p></section>',
              "</body></html>",
            ].join("\n"),
          );

          const r2Cli = yield* runMainCli(["page", "state", pageDir], {
            env: { XDG_STATE_HOME: stateHome },
          });
          expect(r2Cli.exitCode).toBe(0);
          const r2 = JSON.parse(r2Cli.stdout) as WholePageState;
          expect(r2.active?.revision).toBe(2);
          expect(r2.title).toBe("Draft v2");
          expect(r2.source.live).toBe(true);
          expect(r2.source.digest).not.toBe(r1.source.digest);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("reports a terminal failure workflow's exact reply source and handed_back state", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir, stateHome } = yield* makeScopedPage(
            '<!doctype html><html><head><title>Failure</title></head><body><main><section id="plan"><h2>Plan</h2><p>Body.</p></section></main></body></html>',
            { packages: ["default"] },
          );
          const layer = makeCmdLayer(stateHome);

          yield* Effect.gen(function* () {
            const thread = yield* Thread;
            yield* cmdStamp(pageDir, "v1");
            const [source] = yield* withPageTransaction(pageDir, {}, (tx) =>
              tx.appendRecords([
                toEventRecord({
                  kind: "comment",
                  id: "user-input",
                  seq: 0,
                  author: "user",
                  revision: 1,
                  text: "A",
                  ts: "2026-06-01T12:00:00+00:00",
                  attention: true,
                }),
              ]),
            );
            const failure = yield* thread.failAnswer(
              pageDir,
              source!.id,
              "turn_failed",
              "The agent turn ended.",
              { attempt: "response-attempt" },
            );
            expect(failure).not.toBeNull();

            const state = (yield* cmdPageState(pageDir)) as WholePageState;
            expect(state.workflows).toHaveLength(1);
            const [workflow] = state.workflows;
            expect([workflow!.state, workflow!.reason]).toEqual([
              "waiting",
              "handed_back",
            ]);
            expect(workflow!.failure).toEqual({
              id: failure!.id,
              attempt: "response-attempt",
            });
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("points fresh page state only to readable authorities and offers page init for a missing directory", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.realPath(
            yield* fs.makeTempDirectoryScoped({ prefix: "leaf-fresh-state-" }),
          );
          const env = {
            XDG_STATE_HOME: pathService.join(root, "state"),
            LEAF_STDERR_APART: "0",
          };

          // Missing page directory offers `leaf page list` and `leaf page init <directory>`.
          const missing = pathService.join(root, "missing");
          const missingRes = yield* runMainCli(["page", "state", missing], { env });
          expect(missingRes.exitCode).toBe(1);
          expect(JSON.parse(missingRes.stdout)).toEqual({
            error: `no page at ${missing}; name the page's whole directory, which \`leaf page list\` prints, or make one with \`leaf page init <directory>\``,
            findings: [],
          });

          // Fresh `page init` (no index.html) points only to readable authorities.
          const page = pathService.join(root, "fresh");
          const initRes = yield* runMainCli(["page", "init", page], { env });
          expect(initRes.exitCode).toBe(0);
          const stateRes = yield* runMainCli(["page", "state", page], { env });
          expect(stateRes.exitCode).toBe(0);
          const state = JSON.parse(stateRes.stdout) as WholePageState;
          expect(state.active).toBeNull();
          expect(state.source.file).toBe("index.html");
          expect(state.source.live).toBe(false);
          expect(state.source.error).toContain("write index.html first");
          expect(state.event_seq).toBe(0);
          expect(state.data).toEqual({ dir: "data", errors: [] });

          const candidate = yield* readPageCandidate(page);
          expect(candidate).not.toBeNull();
          const data = yield* readData(page, candidate!.registry);
          expect(data.sources).toEqual({});
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  // --- Shared helpers for page-state behavioral contracts ---
  const optionsHtml = (
    a = "",
    b = "",
    shim = "Fastest to ship.",
    stage = "Table by table.",
  ) =>
    '<lf-group id="g1-decision" label="Which migration should lead?">' +
    '<h2 id="g1-decision-h">Which migration should lead?</h2><lf-options id="g1">' +
    `<lf-option id="o-shim" label="Shim it"${a}><strong>Shim it</strong> ${shim}</lf-option>` +
    `<lf-option id="o-stage" label="Migrate in stages"${b}><strong>Migrate in stages</strong> ${stage}</lf-option>` +
    "</lf-options></lf-group>";

  const userQuestions = (state: WholePageState) =>
    state.questions
      .filter((q) => q["next_actor"] === "user")
      .map((q) => {
        const src = q["source"] as Record<string, unknown>;
        return {
          id: q["id"],
          tag: src["tag"],
          widget: src["id"],
          widget_tag: src["tag"],
          thread: q["thread"] ?? null,
        };
      });

  const qEntry = (
    widget: string,
    tag = "lf-options",
    thread: string | null = null,
  ) => ({
    id: `widget:${widget}`,
    tag,
    widget,
    widget_tag: tag,
    thread,
  });

  const openPage = (
    html: string,
    options?: {
      readonly packages?: ReadonlyArray<string>;
      readonly sessionId?: string;
    },
  ) =>
    Effect.gen(function* () {
      const { pageDir, stateHome, writeHtml } = yield* makeTestPage({
        html,
        packages: options?.packages ?? ["default"],
        prefix: "leaf-page-state-",
      });
      const layer = makeCmdLayer(stateHome);
      const env = {
        XDG_STATE_HOME: stateHome,
        ...(options?.sessionId !== undefined
          ? {
              CLAUDE_CODE_SESSION_ID: options.sessionId,
              CLAUDE_PID: String(process.pid),
            }
          : {}),
      };
      const provide = <A, E>(eff: Effect.Effect<A, E, Layer.Success<typeof layer>>) =>
        eff.pipe(Effect.provide(layer));
      const state = <T = WholePageState>(
        target?: string,
        opts?: Parameters<typeof cmdPageState>[2],
      ) => provide(cmdPageState(pageDir, target, opts)) as Effect.Effect<T, unknown>;
      const post = (event: Readonly<Record<string, unknown>>) =>
        provide(
          withPageTransaction(pageDir, {}, (tx) => tx.appendAdmitted(event)),
        ).pipe(Effect.map(({ record }) => record));
      const act = (
        widget: string,
        verb: string,
        detail: Readonly<Record<string, unknown>>,
        answered?: boolean,
        revision = 1,
      ) =>
        post({
          kind: "action",
          author: "user",
          revision,
          widget,
          verb,
          detail,
          ...(answered === undefined ? {} : { answered }),
        });
      const stamp = (text = "v1") => provide(cmdStamp(pageDir, text));
      const cli = (...args: ReadonlyArray<string>) => runMainCli(args, { env });
      return {
        pageDir,
        stateHome,
        layer,
        env,
        provide,
        state,
        post,
        act,
        stamp,
        write: writeHtml,
        cli,
      };
    });

  const runScoped = <A, E>(
    eff: Effect.Effect<
      A,
      E,
      Layer.Success<typeof BunServices.layer> | import("effect").Scope.Scope
    >,
  ) => Effect.runPromise(Effect.scoped(eff).pipe(Effect.provide(BunServices.layer)));

  it("lists user moves over active HTML, preserves moves across edits, and keeps active revision/registry on rejection", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const cardX = '<lf-card id="card-x">X</lf-card>';
        const cardY = '<lf-card id="card-y">Y</lf-card>';
        const board = (todo: ReadonlyArray<string>, done: ReadonlyArray<string>) =>
          `<lf-board id="b1"><lf-column id="c-todo" label="Todo">${todo.join("")}</lf-column>` +
          `<lf-column id="c-done" label="Done">${done.join("")}</lf-column></lf-board>`;
        const markup = TEST_PAGE.replace(
          "</main>",
          optionsHtml(" selected", "", "Keep the shim.", "Stage it.") +
            '<lf-draft id="summary"><pre>Ship on Friday.</pre></lf-draft>' +
            board([cardX, cardY], []) +
            '<p id="explanation"><strong>Keep</strong> <em>spaces</em>.</p></main>',
        );
        const p = yield* openPage(markup);
        yield* p.stamp("v1");
        const actions = [
          ["g1", "choose", { value: [], words: ["Try a canary."] }, true],
          [
            "summary",
            "edit",
            { value: "  Ship after migration.\n\nKeep  two spaces.\n" },
            true,
          ],
          ["b1", "move", { unit: "card-y", value: "c-done", rank: "i" }, undefined],
          ["b1", "move", { unit: "card-x", value: "c-done", rank: "9" }, undefined],
        ] as const;
        for (const [w, v, d, ans] of actions) yield* p.act(w, v, d, ans);
        const s1 = yield* p.state();
        expect("content" in s1).toBe(false);
        expect(
          yield* fs.readFileString(pathService.join(p.pageDir, s1.active!.file)),
        ).toBe(markup);
        expect(
          s1.state.map((e) => [e.widget, e.verb, JSON.stringify(e.detail)]).sort(),
        ).toEqual(actions.map(([w, v, d]) => [w, v, JSON.stringify(d)]).sort());
        const boardEl = s1.elements.find((e) => e.id === "b1" && e.thread === null)!;
        expect(
          (boardEl["order"] as Record<string, Record<string, ReadonlyArray<string>>>)[
            "move"
          ]!["c-done"],
        ).toEqual(["card-x", "card-y"]);

        yield* p.write(
          markup
            .replace("<strong>Keep</strong>", "<strong>Preserve</strong>")
            .replace(board([cardX, cardY], []), board([], [cardX, cardY])),
        );
        const revised = yield* p.state();
        expect(revised.source.live).toBe(true);
        expect(
          yield* fs.readFileString(pathService.join(p.pageDir, revised.active!.file)),
        ).toContain("<strong>Preserve</strong>");
        const revisedVerbs = new Set(revised.state.map((e) => `${e.widget}:${e.verb}`));
        expect(revisedVerbs.has("g1:choose") && revisedVerbs.has("summary:edit")).toBe(
          true,
        );

        yield* p.write(`\n\n${markup.replace('id="explanation"', 'id="summary"')}`);
        const rejected = yield* p.state();
        expect([
          rejected.source.live,
          Boolean(rejected.source.error),
          rejected.active,
        ]).toEqual([false, true, revised.active]);

        // Accepted page/registry.json survives invalid edits and recovers on repair.
        const regCase = yield* openPage(TEST_PAGE);
        const regPath = pathService.join(regCase.pageDir, "page", "registry.json");
        yield* fs.makeDirectory(pathService.dirname(regPath), { recursive: true });
        const invalid = { "lf-run-plan": { space: "own" } };
        yield* fs.writeFileString(regPath, JSON.stringify(invalid));
        const initBad = yield* regCase.state();
        expect([
          initBad.active,
          initBad.source.live,
          Boolean(initBad.source.error),
          initBad.data_bindings,
        ]).toEqual([null, false, true, {}]);
        expect(
          (yield* regCase.cli("page", "check", regCase.pageDir)).exitCode,
        ).not.toBe(0);

        const decl = {
          description: "Initial plan",
          example: "<lf-run-plan>Plan</lf-run-plan>",
        };
        yield* fs.writeFileString(regPath, JSON.stringify({ "lf-run-plan": decl }));
        const accepted = yield* regCase.state();
        expect(accepted.source.error).toBeNull();
        const rev = accepted.active!.revision;
        const loadDesc = (r: number) =>
          readEvents(regCase.pageDir).pipe(
            Effect.flatMap((evs) =>
              regCase.provide(loadRevision(regCase.pageDir, r, evs)),
            ),
            Effect.map(
              (l) =>
                (l.reading.registry["lf-run-plan"] as Record<string, unknown>)[
                  "description"
                ],
            ),
          );
        expect(yield* loadDesc(rev)).toBe("Initial plan");

        yield* fs.writeFileString(regPath, JSON.stringify(invalid));
        const badAgain = yield* regCase.state();
        expect([
          badAgain.active,
          badAgain.source.live,
          badAgain.questions,
          badAgain.tasks,
        ]).toEqual([accepted.active, false, accepted.questions, accepted.tasks]);
        expect(
          (yield* regCase.cli("page", "check", regCase.pageDir)).exitCode,
        ).not.toBe(0);

        yield* fs.writeFileString(
          regPath,
          JSON.stringify({ "lf-run-plan": { ...decl, description: "Revised plan" } }),
        );
        const recovered = yield* regCase.state();
        expect(recovered.source.error).toBeNull();
        expect(recovered.active!.revision).toBeGreaterThan(rev);
        expect(yield* loadDesc(recovered.active!.revision)).toBe("Revised plan");
      }),
    );
  });

  it(
    "reads a thread's picks and drawings, and resolves every widget/event/task id consistently",
    { tags: ["integration"] },
    async () => {
      await runScoped(
        Effect.gen(function* () {
          const p = yield* openPage(
            TEST_PAGE.replace(
              "<h2>Plan</h2>",
              "<h2>Plan</h2>" + optionsHtml("", "", "Keep the old API.", "Two."),
            ),
            { sessionId: "state-subject-1" },
          );
          yield* p.stamp("v1");
          const root = yield* p.post({
            kind: "comment",
            author: "agent",
            revision: 1,
            text: 'Choose a route.\n\n<lf-options id="route"><lf-option id="first">First</lf-option><lf-option id="second">Second</lf-option></lf-options>',
          });
          yield* p.act("route", "choose", { value: ["second"] }, true);
          const drawing = {
            strokes: [
              [
                [-20, 74],
                [50, 10],
                [120, 74],
              ],
            ],
            box: [640.5, 96],
            viewport: [1200, 900],
            scheme: "light",
          };
          const drawn = yield* p.post({
            kind: "comment",
            author: "user",
            revision: 1,
            anchor: { element: "plan-choice-decision" },
            drawing,
          });
          const pick = yield* p.act("g1", "choose", { value: ["o-shim"] }, true);

          const readRoute = yield* p.state<ThreadPageState>(root.id);
          expect(readRoute.thread.id).toBe(root.id);
          const msg0 = readRoute.content[0]!;
          expect(
            String(msg0["text"]).startsWith("Choose a route.\n\n<lf-options"),
          ).toBe(true);
          expect(readRoute.state.map((r) => [r.widget, r.verb, r.detail])).toEqual([
            ["route", "choose", { value: ["second"] }],
          ]);
          expect((msg0["source"] as Record<string, unknown>)["event"]).toBe(root.id);

          const readDrawn = yield* p.state<ThreadPageState>(drawn.id);
          expect("text" in readDrawn.content[0]!).toBe(false);
          expect(readDrawn.content[0]!["drawing"]).toEqual(drawing);

          const missing = yield* p.cli("page", "state", p.pageDir, "missing");
          expect(missing.exitCode).not.toBe(0);
          expect(missing.stdout).toContain("names no thread or widget");

          for (const name of ["g1", pick.id]) {
            const narrowed = yield* p.state<WidgetPageState>(name);
            expect([
              narrowed.widget.id,
              narrowed.state.map((r) => [r.widget, r.verb]),
            ]).toEqual(["g1", [["g1", "choose"]]]);
          }

          const cliJson = <T>(...args: ReadonlyArray<string>) =>
            p.cli(...args).pipe(
              Effect.map((res) => {
                expect(res.exitCode, res.stderr || res.stdout).toBe(0);
                return JSON.parse(res.stdout) as T;
              }),
            );
          const create = (text: string, title: string) =>
            cliJson<{ id: string }>(
              "thread",
              "create",
              p.pageDir,
              "--text",
              text,
              "--title",
              title,
            );
          const reply = (
            target: string,
            text: string,
            ...extra: ReadonlyArray<string>
          ) =>
            cliJson<{ id: string }>(
              "thread",
              "reply",
              p.pageDir,
              target,
              "--text",
              text,
              ...extra,
            );

          const opened = yield* create(
            'Which store?\n\n<lf-group id="t-ask" label="Store?">\n<h3 id="t-ask-h">Store?</h3>\n' +
              '<lf-options id="t-store"><lf-option id="t-sqlite" label="sqlite"><strong>sqlite</strong></lf-option></lf-options></lf-group>',
            "Agent thread",
          );
          const renamed = (yield* cliJson<{ records: ReadonlyArray<{ id: string }> }>(
            "thread",
            "edit",
            p.pageDir,
            "t-store",
            "--title",
            "Store",
          )).records[0]!;
          const picked = yield* p.act(
            "t-store",
            "choose",
            { value: ["t-sqlite"] },
            true,
          );
          const undone = yield* p.post({
            kind: "undo",
            author: "user",
            undoes: picked.id,
            answered: false,
          });
          for (const name of ["t-store", opened.id, renamed.id, picked.id, undone.id]) {
            expect((yield* p.state<ThreadPageState>(name)).thread.id).toBe(opened.id);
          }

          const taskedId = (yield* reply("t-store", "Weighing it.", "--task", "Weigh"))
            .id;
          const ownTasks = (yield* p.state()).tasks.filter(
            (t) =>
              t["state"] !== "ended" &&
              (t["source"] as Record<string, unknown>)["kind"] === "task",
          );
          expect(ownTasks).toHaveLength(1);
          expect([
            ownTasks[0]!["id"],
            (ownTasks[0]!["source"] as Record<string, unknown>)["subject"],
          ]).toEqual([taskedId, { kind: "thread", id: opened.id }]);

          for (const subject of ["g1", opened.id]) {
            const madeId = (yield* cliJson<{ id: string }>(
              "task",
              "create",
              p.pageDir,
              subject,
              "--title",
              "Compare them",
            )).id;
            const read = yield* p.state<Record<string, { id: string }>>(madeId);
            expect(read["widget" in read ? "widget" : "thread"]!.id).toBe(subject);
          }

          const notThread = yield* p.cli("thread", "resolve", p.pageDir, "g1");
          expect(notThread.exitCode).not.toBe(0);
          expect(JSON.parse(notThread.stdout).findings[0]?.code).toBe(
            "unknown-comment",
          );
          const closed = yield* cliJson<{ kind: string; thread: string }>(
            "thread",
            "resolve",
            p.pageDir,
            "t-store",
          );
          expect([closed.kind, closed.thread]).toEqual(["resolve", opened.id]);

          yield* p.write(TEST_PAGE.replace('id="flag-first"', `id="${opened.id}"`));
          const dupCheck = yield* p.cli("page", "check", p.pageDir);
          expect(dupCheck.exitCode).not.toBe(0);
          expect(dupCheck.stdout).toContain(
            "ids the page's log already gives its events",
          );
        }),
      );
    },
  );

  it("folds log onto published page, handles pre-stamp draft, wrappers/settled, flat threads, suggestions, multiple/until, and interactive samples", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;

        // Pre-stamp draft
        const pre = yield* openPage(TEST_PAGE);
        const preState = yield* pre.state();
        const [firstEv] = yield* readEvents(pre.pageDir);
        expect([
          firstEv!.kind,
          firstEv!.revision,
          firstEv!.ts,
          preState.versions,
          preState.active!.revision,
          preState.active!.version,
          preState.active!.label,
          preState.title,
          userQuestions(preState),
        ]).toEqual([
          "activation",
          1,
          preState.active!.activated_at,
          [],
          1,
          null,
          "Draft",
          "t",
          [],
        ]);
        expect(preState.elements.length).toBeGreaterThan(0);

        // Log folded onto published page
        const f = yield* openPage(
          TEST_PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + optionsHtml()),
        );
        yield* f.stamp("v1");
        const s1 = yield* f.state();
        expect(s1.versions).toEqual([
          { version: 1, revision: 1, url: "versions/v1.html" },
        ]);
        expect([s1.active!.revision, s1.active!.version]).toEqual([1, 1]);
        expect(
          yield* fs.readFile(pathService.join(f.pageDir, s1.active!.file)),
        ).toEqual(
          (yield* loadRevision(f.pageDir, 1).pipe(Effect.provide(RevisionCache.layer)))
            .artifact.html,
        );
        expect(s1.source).toMatchObject({
          file: "index.html",
          live: true,
          error: null,
        });
        expect(s1.data).toEqual({ dir: "data", errors: [] });
        expect(s1.event_seq).toBe((yield* readEvents(f.pageDir)).at(-1)!.seq);
        expect(userQuestions(s1)).toEqual([qEntry("g1")]);
        expect(s1.elements.map((e) => e.id)).toEqual(
          expect.arrayContaining(["g1", "o-shim", "o-stage"]),
        );
        expect(s1.state).toEqual([]);

        yield* f.act("g1", "choose", { value: ["o-shim"] }, true);
        const s2 = yield* f.state();
        expect(userQuestions(s2)).toEqual([]);
        expect(s2.state).toEqual([
          {
            widget: "g1",
            unit: "g1",
            verb: "choose",
            detail: { value: ["o-shim"] },
            revision: 1,
            seq: 2,
            thread: null,
            subject: { kind: "widget", id: "g1" },
            threads: [],
            says: { "o-shim": "Shim it Fastest to ship." },
            names: { "o-shim": "Shim it" },
          },
        ]);
        expect([s2.user_unacknowledged, s2.unacknowledged]).toEqual([1, 1]);

        yield* f.act("g1", "answer", {}, true);
        expect((yield* f.state()).state.map((item) => item.verb)).toEqual([
          "answer",
          "choose",
        ]);

        // Question region wrapper keeps answer state on the nested widget, and markup `selected` still asks until `settled`
        const regionOpts =
          '<lf-options id="g1"><lf-option id="o-shim" label="Shim it" selected><strong>Shim it</strong> s.</lf-option>' +
          '<lf-option id="o-stage" label="Migrate in stages"><strong>Migrate in stages</strong> t.</lf-option></lf-options>';
        const reg = yield* openPage(
          TEST_PAGE.replace(
            "<h2>Plan</h2>",
            `<section id="plan-decision"><h2>Plan</h2><p>Frame.</p>${regionOpts}</section>`,
          ),
        );
        yield* reg.stamp("v1");
        expect(userQuestions(yield* reg.state())).toEqual([qEntry("g1")]);
        yield* reg.act("g1", "choose", { value: ["o-shim"] }, true);
        const regAnswered = yield* reg.state();
        expect(userQuestions(regAnswered)).toEqual([]);
        expect(regAnswered.state[0]?.widget).toBe("g1");

        const markupPick = yield* openPage(
          TEST_PAGE.replace("<h2>Plan</h2>", `<h2>Plan</h2>${regionOpts}`),
        );
        yield* markupPick.stamp("v1");
        expect(userQuestions(yield* markupPick.state())).toEqual([qEntry("g1")]);
        yield* markupPick.write(
          TEST_PAGE.replace(
            "<h2>Plan</h2>",
            `<h2>Plan</h2>${regionOpts.replace('<lf-options id="g1"', '<lf-options id="g1" settled')}`,
          ),
        );
        yield* markupPick.stamp("v2");
        expect(userQuestions(yield* markupPick.state())).toEqual([]);

        // Flat threads + --after + suggestion across edit + thread multiple/until
        const th = yield* openPage(TEST_PAGE);
        yield* th.stamp("v1");
        const opened = yield* th.post({
          kind: "comment",
          author: "user",
          revision: 1,
          text: "cameras are flaky",
          anchor: { element: "s-1", quote: "Ship dark" },
        });
        const answered = yield* th.post({
          kind: "reply",
          author: "agent",
          agent: "Indexer",
          parent: opened.id,
          text: "two of them share a power rail",
        });
        const suggestion = yield* th.post({
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Ship dark behind the importer flag.",
          anchor: { element: "plan", quote: "Ship dark" },
          suggestion: true,
        });
        const multRoot = yield* th.post({
          kind: "comment",
          author: "agent",
          revision: 1,
          text:
            'Which mitigations?\n\n<lf-group id="gm-decision" label="Which mitigations?">' +
            '<h2 id="gm-decision-h">Which mitigations?</h2><lf-options id="gm" multiple>' +
            '<lf-option id="m-cap" label="Cap retries"><strong>Cap retries</strong></lf-option>' +
            '<lf-option id="m-alert" label="Alert"><strong>Alert</strong></lf-option></lf-options></lf-group>',
        });

        const tWhole = yield* th.state();
        expect(tWhole.threads.find((t) => t.id === opened.id)).toEqual({
          id: opened.id,
          anchor: { element: "s-1", quote: "Ship dark" },
          title: null,
          resolved: null,
          unread: [answered.id],
          leading: opened.id,
        });
        expect(
          (yield* th.state<ThreadPageState>(opened.id)).content.map(
            (m) => m["message"],
          ),
        ).toEqual([opened.id, answered.id]);
        expect(
          (yield* th.state<ThreadPageState>(opened.id, {
            after: opened.seq,
          })).content.map((m) => m["message"]),
        ).toEqual([answered.id]);

        expect(
          (yield* th.state<ThreadPageState>(suggestion.id)).content[0]!["suggestion"],
        ).toBe(true);
        yield* th.post({
          kind: "edit",
          author: "user",
          message: suggestion.id,
          base: suggestion.id,
          text: "Ship dark behind the flag.",
        });
        expect(
          (yield* th.state<ThreadPageState>(suggestion.id)).content[0]!["suggestion"],
        ).toBe(true);

        const wantMultQ = [qEntry("gm", "lf-options", multRoot.id)];
        expect(userQuestions(tWhole)).toEqual(wantMultQ);
        yield* th.act("gm", "choose", { value: ["m-cap"] }, false);
        expect(userQuestions(yield* th.state())).toEqual(wantMultQ);
        yield* th.act("gm", "answer", {}, true);
        expect(userQuestions(yield* th.state())).toEqual([]);

        // Interactive sample records pick with attention: false and never asks
        const sample = yield* openPage(
          TEST_PAGE.replace(
            "</section>",
            '<lf-sample id="practice" interactive><lf-group id="practice-ask" label="Which queue policy?">' +
              '<h3 id="practice-ask-h">Which queue policy?</h3><lf-options id="practice-policy">' +
              '<lf-option id="practice-a">A</lf-option><lf-option id="practice-b">B</lf-option>' +
              "</lf-options></lf-group></lf-sample></section>",
          ),
        );
        yield* sample.stamp("v1");
        expect((yield* sample.state()).questions).toEqual([]);
        const samplePick = yield* sample.act(
          "practice-policy",
          "choose",
          { value: ["practice-a"] },
          true,
        );
        expect(samplePick.attention).toBe(false);
        expect((yield* sample.state()).questions).toEqual([]);
      }),
    );
  });

  it("handles work-fixture task rollups, report settlement & clock-tie ordering, quoted samples, and conditional draft edits", async () => {
    await runScoped(
      Effect.gen(function* () {
        const workPkgs = ["default", "./tests/fixtures/packages/work"];

        // 1. Task rollups
        const tasksHtml =
          '<lf-test-tasks id="work">' +
          '<lf-test-task id="vendor" status="blocked"><strong>Vendor fix</strong></lf-test-task>' +
          '<lf-test-task id="copy" status="review"><strong>Copy review</strong></lf-test-task>' +
          '<lf-test-task id="future" status="active"><strong>Future review</strong>' +
          '<lf-group id="future-decision" label="Review it now?"><h3 id="future-decision-h">Review it now?</h3>' +
          '<lf-options id="future-review"><lf-option id="future-yes">Yes</lf-option><lf-option id="future-no">No</lf-option></lf-options></lf-group></lf-test-task>' +
          '<lf-test-task id="decision" status="blocked"><strong>User decision</strong>' +
          '<lf-group id="decision-decision" label="Which way out?"><h3 id="decision-decision-h">Which way out?</h3>' +
          '<lf-options id="decision-options"><lf-option id="decision-a">A</lf-option><lf-option id="decision-b">B</lf-option></lf-options></lf-group></lf-test-task>' +
          '<lf-test-task id="release" status="review"><strong>Release review</strong>' +
          '<lf-test-task id="release-build" status="done"><strong>Build release</strong></lf-test-task></lf-test-task></lf-test-tasks>';
        const rollup = yield* openPage(
          TEST_PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + tasksHtml),
          { packages: workPkgs },
        );
        yield* rollup.stamp("v1");
        expect(userQuestions(yield* rollup.state())).toEqual([
          qEntry("future-review"),
          qEntry("decision-options"),
        ]);

        // 2. Report lifecycle & clock-tie causal ordering
        const oneTask =
          '<lf-test-tasks id="work"><lf-test-task id="t-parser" status="review">' +
          "<strong>Parser</strong> Ready for eyes.</lf-test-task></lf-test-tasks>";
        const rep = yield* openPage(
          TEST_PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + oneTask),
          { packages: workPkgs },
        );
        yield* rep.stamp("v1");
        const tiedTs = "2026-08-24T12:00:00-07:00";
        const reportBody = {
          kind: "report",
          author: "agent",
          agent: "worker",
          ts: tiedTs,
          revision: 1,
          widget: "t-parser",
          verb: "status",
          detail: { value: "done" },
        };
        const rep1 = yield* rep.post(reportBody);
        const repS0 = yield* rep.state();
        expect(userQuestions(repS0)).toEqual([]);
        expect(repS0.reports).toEqual([
          {
            id: rep1.id,
            target: { kind: "widget", id: "t-parser" },
            source: "report",
            verb: "status",
            detail: { value: "done" },
            text: null,
            ts: tiedTs,
            revision: 1,
            seq: 2,
            agent: "worker",
            session: null,
            disposition: "effective",
          },
        ]);
        const rep2 = yield* rep.post(reportBody);
        expect((yield* rep.state()).reports.map((r) => [r.source, r.id])).toEqual([
          ["report", rep1.id],
          ["report", rep2.id],
        ]);
        yield* rep.write(
          TEST_PAGE.replace(
            "<h2>Plan</h2>",
            "<h2>Plan</h2>" + oneTask.replace('"review"', '"done"'),
          ),
        );
        yield* rep.stamp("absorbed");
        const repS2 = yield* rep.state();
        expect([repS2.reports.map((r) => r.disposition), userQuestions(repS2)]).toEqual(
          [["settled", "settled"], []],
        );

        // 3. Quoted sample doesn't hide real sibling question
        const quoted = yield* openPage(
          TEST_PAGE.replace(
            "</section>",
            '<lf-test-plan id="hub"><lf-test-task id="goal" status="blocked"><strong>Blocked goal</strong>' +
              '<lf-sample id="sample"><lf-options id="example"><lf-option id="example-a" label="Example only"><strong>Example only</strong></lf-option></lf-options></lf-sample>' +
              '<lf-group id="real-decision" label="What next?"><h3 id="real-decision-h">What next?</h3>' +
              '<lf-options id="real"><lf-option id="real-a">A</lf-option><lf-option id="real-b">B</lf-option></lf-options></lf-group>' +
              "</lf-test-task></lf-test-plan></section>",
          ),
          { packages: workPkgs },
        );
        yield* quoted.stamp("v1");
        expect(userQuestions(yield* quoted.state())).toEqual([qEntry("real")]);

        // 4. Conditional edit decision on `<lf-draft required>`
        const draftGoal = (required: boolean, body: string) =>
          '<lf-test-plan id="hub"><lf-test-task id="goal" status="active"><strong>Import</strong>' +
          `<lf-draft id="cargo"${required ? " required" : ""}><pre>\n${body}\n</pre></lf-draft></lf-test-task></lf-test-plan>`;
        const cond = yield* openPage(
          TEST_PAGE.replace("</section>", draftGoal(true, "paste") + "</section>"),
          { packages: workPkgs },
        );
        yield* cond.stamp("v1");
        expect(userQuestions(yield* cond.state())).toEqual([
          qEntry("cargo", "lf-draft"),
        ]);
        yield* cond.act("cargo", "edit", { value: "ledger_id,amount\n7,42" }, true);
        expect(userQuestions(yield* cond.state())).toEqual([]);
        yield* cond.write(
          TEST_PAGE.replace(
            "</section>",
            draftGoal(false, "ledger_id,amount\n7,42") + "</section>",
          ),
        );
        yield* cond.stamp("v2");
        expect(userQuestions(yield* cond.state())).toEqual([]);
      }),
    );
  });

  it("keeps admitted action readings identical after r1 deletion, preserves Markdown whitespace, and handles retraction/anchor transitions", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const readServed = (pageDir: string, stateHome: string, rev: number) =>
          Effect.gen(function* () {
            const presence = yield* Presence;
            const revCache = yield* RevisionCache;
            const events = yield* readEvents(pageDir);
            const wr = yield* presence.readWork(pageDir, events);
            const revsMap = new Map<
              number,
              Effect.Success<ReturnType<typeof loadRevision>>
            >();
            for (const r of neededRevisions(events, rev)) {
              revsMap.set(r, yield* revCache.load(pageDir, r, events));
            }
            return buildServedReading({
              now: "2026-08-24T12:00:00Z",
              taken: 0,
              activeRevision: rev,
              events,
              allRevisions: new Set(listRevisions(events)),
              revisions: revsMap,
              work: wr.work,
              data: yield* readData(pageDir, revsMap.get(rev)!.reading.registry),
              files: {},
              presence: yield* presence.presence(pageDir, events),
              viewRevision: rev,
            });
          }).pipe(Effect.provide(makeCmdLayer(stateHome)));

        // 1. Act reads the same once its revision file is deleted
        const longText = Array.from({ length: 200 }, (_, n) => `reason${n}`).join(" ");
        const asked =
          '<lf-group id="q" label="Which steps?"><h2>Which steps?</h2><lf-options id="steps" multiple>' +
          '<lf-option id="flag" label="Flag first">Ship dark.</lf-option>' +
          `<lf-option id="long">${longText}</lf-option></lf-options></lf-group>`;
        const wrapHtml = (title: string, body: string) =>
          `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main>${body}</main></body></html>`;
        const gone = yield* openPage(wrapHtml("First", asked));
        const act1 = yield* gone.provide(activateSource(gone.pageDir));
        expect([act1.error, act1.revision]).toEqual([null, 1]);
        const own = `My *own* step, ${longText}`;
        yield* gone.act(
          "steps",
          "choose",
          { value: ["flag", "long"], words: [own] },
          false,
        );
        const commentEv = yield* gone.post({
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Why this one?",
          anchor: { element: "flag" },
        });
        const doneEv = yield* gone.act("steps", "answer", {}, true);
        yield* gone.write(
          wrapHtml(
            "Second",
            asked
              .replace("Flag first", "Reworded")
              .replace("Ship dark.", "Changed.")
              .replace(longText, "Cut."),
          ),
        );
        const act2 = yield* gone.provide(activateSource(gone.pageDir));
        expect([act2.error, act2.revision]).toEqual([null, 2]);

        const readAll = () =>
          Effect.gen(function* () {
            const served = yield* readServed(gone.pageDir, gone.stateHome, 2);
            expect(JSON.stringify(served)).not.toContain('"facts"');
            const batch = yield* Effect.gen(function* () {
              const delivery = yield* Delivery;
              return yield* withPageTransaction(gone.pageDir, {}, (tx) =>
                delivery.batchData(
                  gone.pageDir,
                  tx,
                  tx.events.filter((e) => e.author === "user"),
                ),
              );
            }).pipe(Effect.provide(makeCmdLayer(gone.stateHome)));
            return {
              history: served.browser!.history,
              delivered: batch,
              state: (yield* gone.state()).state,
              thread: (yield* gone.state<ThreadPageState>(commentEv.id)).thread,
            };
          });

        const before = yield* readAll();
        const excerpt = excerptWords(longText, 400);
        const words = { flag: "Ship dark.", long: excerpt };
        const deliveredDone = before.delivered.events.find(
          (e) => e["id"] === doneEv.id,
        )!;
        expect([
          deliveredDone["says"],
          deliveredDone["names"],
          deliveredDone["words"],
        ]).toEqual([words, { ...words, flag: "Flag first" }, [own]]);
        const expectedAnswer = { form: "answer", chosen: ["Flag first", excerpt, own] };
        expect(before.history[0]!.action).toEqual(expectedAnswer);
        expect(
          Object.fromEntries(
            before.state.map((e) => [e.verb, [e.says, e.words ?? null, e.detail]]),
          ),
        ).toEqual({
          choose: [words, null, { value: ["flag", "long"], words: [own] }],
          answer: [words, [own], {}],
        });

        const evs = yield* readEvents(gone.pageDir);
        const actName1 = revisionEvents(evs).get(1)!.activation!;
        expect(actName1).not.toBe(revisionEvents(evs).get(2)!.activation!);
        yield* fs.remove(
          pathService.join(
            gone.pageDir,
            REVISIONS_DIR,
            `${actName1.slice(actName1.indexOf("-") + 1)}.json`,
          ),
        );
        expect(yield* readAll()).toEqual(before);

        // 2. Exact Markdown body retains saved whitespace across revision
        for (const wsSource of ["    code", "A ", "A\n", "A  \nB", "\nA"]) {
          const ws = yield* openPage(TEST_PAGE);
          const writePre = (body: string) =>
            ws.write(
              TEST_PAGE.replace(
                "<h2>Plan</h2>",
                `<h2>Plan</h2><lf-draft id="exact"><pre>${body.startsWith("\n") ? `\n${body}` : body}</pre></lf-draft>`,
              ),
            );
          yield* writePre("Original.");
          yield* ws.stamp("v1");
          yield* ws.act("exact", "edit", { value: wsSource }, Boolean(wsSource));
          yield* writePre(wsSource);
          expect(
            (yield* ws.provide(checkSource(ws.pageDir, yield* readEvents(ws.pageDir))))
              .errors,
          ).toEqual([]);
          yield* ws.stamp("take in exact Markdown source");
          expect(
            (yield* ws.state()).state
              .filter((i) => i.verb === "edit")
              .map((e) => e.detail),
          ).toEqual([{ value: wsSource }]);
        }

        // 3. Decision wording/defaults revisions and retiring an answered question
        const live = optionsHtml("", "", "Fastest to ship.", "Two.");
        const rev = yield* openPage(
          TEST_PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + live),
        );
        yield* rev.stamp("v1");
        const picked = yield* rev.act("g1", "choose", { value: ["o-shim"] }, true);
        yield* rev.write(
          TEST_PAGE.replace(
            "<h2>Plan</h2>",
            "<h2>Plan</h2>" +
              live
                .replace(
                  "Fastest to ship.",
                  'A revised recommendation. <small class="lf-tag">Recommended</small>',
                )
                .replace('id="o-stage"', 'id="o-stage" selected'),
          ),
        );
        yield* rev.stamp("revise recommendation");
        expect(
          (yield* rev.state()).state.find((i) => i.verb === "choose")?.detail,
        ).toEqual({ value: ["o-shim"] });

        yield* rev.write(TEST_PAGE);
        yield* rev.stamp("retire answered question");
        const afterRetire = yield* readEvents(rev.pageDir);
        expect([
          afterRetire.some((e) => e.id === picked.id),
          afterRetire.some((e) => Boolean(e["restated"])),
        ]).toEqual([true, false]);

        // 4. Draft edits survive revisions until `restated`; stale `restated` takes back user words once
        const d = yield* openPage(TEST_PAGE);
        const writeDraft = (words: string, attrs = "") =>
          d.write(
            TEST_PAGE.replace(
              "<h2>Plan</h2>",
              `<h2>Plan</h2><lf-draft id="d1"${attrs}><pre>${words}</pre></lf-draft>`,
            ),
          );
        const draftEdits = () =>
          d
            .state()
            .pipe(
              Effect.map((s) =>
                s.state.filter((i) => i.verb === "edit").map((i) => i.detail["value"]),
              ),
            );
        const tell = (id: string) =>
          d.post({
            kind: "pickup",
            author: "page",
            events: [id],
            phase: "opened",
            session: null,
            turn: null,
          });
        const waiting = () => d.state().pipe(Effect.map((s) => s.unacknowledged));
        yield* writeDraft("Ship the flag dark, then backfill.");
        yield* d.stamp("v1");
        const cut = yield* d.act(
          "d1",
          "edit",
          { value: "Cut the flag; backfill first." },
          true,
        );
        yield* tell(cut.id);
        yield* writeDraft("A new authored draft.");
        yield* d.stamp("revise draft");
        expect(yield* draftEdits()).toEqual(["Cut the flag; backfill first."]);
        yield* writeDraft("Ship it to everyone.", " restated");
        expect(yield* draftEdits()).toEqual([]);
        const monday = yield* d.act(
          "d1",
          "edit",
          { value: "Ship it on Monday." },
          true,
          3,
        );
        yield* tell(monday.id);
        for (const [words, attrs, standing] of [
          ["Ship it to a tenth.", " restated", ["Ship it on Monday."]],
          ["Ship it to a tenth.", "", ["Ship it on Monday."]],
          ["Ship it to a tenth.", " restated", []],
        ] as const) {
          yield* writeDraft(words, attrs);
          expect(yield* draftEdits()).toEqual([...standing]);
        }

        // An edit saved while the agent writes stands over its rewrite, marked or not,
        // until it has been told; its next version then takes effect.
        for (const [mark, words] of [
          [" restated", "Ship it in June."],
          ["", "Ship it in July."],
        ] as const) {
          yield* writeDraft(`${words} Then rest.`);
          const { revision } = (yield* d.state()).active!;
          const value = `${words} My own.`;
          const saved = yield* d.act("d1", "edit", { value }, true, revision);
          expect(yield* waiting()).toBe(0);
          yield* writeDraft(`${words} Rest then.`, mark);
          yield* writeDraft(`${words} Rest, then.`, " restated");
          expect(yield* draftEdits()).toEqual([value]);
          expect(yield* waiting()).toBe(1);
          yield* tell(saved.id);
          expect(yield* waiting()).toBe(0);
          yield* writeDraft(`${words} Rest. My own.`, " restated");
          expect(yield* draftEdits()).toEqual([]);
        }

        // Telling it of the edit the user saved in that one's place is enough, unless they
        // undo it, which brings back the one it hasn't been told of.
        yield* writeDraft("Ship it in August.");
        const august = (yield* d.state()).active!.revision;
        yield* d.act("d1", "edit", { value: "Ship it in August, late." }, true, august);
        yield* writeDraft("Ship it by the end of August.", " restated");
        const again = yield* d.act(
          "d1",
          "edit",
          { value: "Ship it in August, early." },
          true,
          (yield* d.state()).active!.revision,
        );
        expect(yield* waiting()).toBe(1);
        yield* tell(again.id);
        expect(yield* waiting()).toBe(0);
        yield* d.post({
          kind: "undo",
          author: "user",
          undoes: again.id,
          answered: false,
        });
        expect(yield* draftEdits()).toEqual(["Ship it in August, late."]);
        expect(yield* waiting()).toBe(1);

        // Undoing such an edit leaves the draft as the agent wrote it, not the older edit
        // that the agent had been told of and wrote over, and the agent hears of the undo.
        yield* writeDraft("Ship it in May, late.");
        const { revision } = (yield* d.state()).active!;
        const edit = (value: string) => d.act("d1", "edit", { value }, true, revision);
        yield* tell((yield* edit("Ship it in May.")).id);
        const late = yield* edit("Ship it in May, early.");
        yield* writeDraft("Ship it by the end of May.", " restated");
        expect(yield* draftEdits()).toEqual(["Ship it in May, early."]);
        yield* d.post({
          kind: "undo",
          author: "user",
          undoes: late.id,
          answered: false,
        });
        expect(yield* draftEdits()).toEqual([]);
        expect(yield* waiting()).toBe(1);

        // 5. Revisions drop lost visual part, then drop anchor when element disappears
        const flowHtml = TEST_PAGE.replace(
          "</section>",
          '  <lf-diagram id="flow"><pre>\ngraph LR\n  A --> B\n  </pre></lf-diagram>\n</section>',
        );
        const flow = yield* openPage(flowHtml, { packages: ["default", "diagram"] });
        yield* flow.stamp("v1");
        const flowRoot = yield* flow.post({
          kind: "comment",
          author: "user",
          revision: 1,
          anchor: { element: "flow", part: "node:A" },
          text: "Explain this node.",
        });
        yield* flow.write(
          flowHtml.replace(
            '<lf-diagram id="flow"><pre>\ngraph LR\n  A --> B\n  </pre></lf-diagram>',
            '<figure id="flow"><figcaption>A, then B</figcaption></figure>',
          ),
        );
        yield* flow.stamp("revise drawing");
        expect((yield* flow.state()).threads.map((t) => t.anchor)).toEqual([
          { element: "flow" },
        ]);
        yield* flow.write(flowHtml.replace('id="flow"', 'id="new-flow"'));
        yield* flow.stamp("replace drawing");
        expect((yield* flow.state()).threads.map((t) => t.anchor)).toEqual([null]);
        expect(
          (yield* readEvents(flow.pageDir)).some((e) => e.id === flowRoot.id),
        ).toBe(true);
      }),
    );
  });
});
