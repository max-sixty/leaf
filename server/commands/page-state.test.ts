/**
 * Behavioral and CLI contract tests for `leaf page state`.
 */
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { describe, expect, it } from "vitest";
import { LiveAgentsLayer } from "../agents/live-layer";
import { readEvents } from "../records/events";
import { writeVisuals } from "../records/render-reading";
import { withPageTransaction } from "../records/transaction";
import { dataVersion, readData } from "../source/data";
import { readPageCandidate } from "../source/layer";
import { KERNEL_PROTOCOL } from "../source/registry";
import { listRevisions, loadRevision } from "../source/revisions";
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
            "--after and --limit page a thread; name one as ID",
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
            "'c1' is a widget; --after and --limit page a thread",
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

  it("handles --all/omitted, thread paging with --after/--limit, summaries, constructed thread markup, and source-not-activated", async () => {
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
          expect(
            (page1.content[1]?.["content"] as ReadonlyArray<unknown>).length,
          ).toBeGreaterThan(0);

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

  it("reads cached drawn-visuals@74 parts and calls the drawVisuals seam when uncached", async () => {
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
                },
              });
            },
          }).pipe(Effect.provide(layer))) as WidgetPageState;
          expect(seamCalls).toBe(1);
          expect(viaSeam.widget.parts).toEqual([{ id: "bar:A", label: "Bar A" }]);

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
});
