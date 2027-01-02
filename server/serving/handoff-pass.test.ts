/**
 * Handoff render-pass contracts (complementing `serving-units.test.ts`
 * and `commands/page-state.test.ts`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it, vi } from "@effect/vitest";
import {
  Clock,
  ConfigProvider,
  DateTime,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Stream,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { Delivery, inlineDelivery } from "../agents/delivery";
import type { HarnessName } from "../agents/harnesses/types";
import { Hooks } from "../agents/hooks";
import { Presence } from "../agents/presence";
import { Sessions } from "../agents/sessions";
import {
  claimPage,
  eventually,
  hookContext,
  type Obj,
  withDir,
} from "../agents/test-helpers";
import { Thread } from "../agents/thread";
import { cmdWait, watchBetweenTurns } from "../agents/watch";
import { runMainCli } from "../commands/cli-test-helpers";
import {
  cmdPageState,
  type WholePageState,
  type WidgetPageState,
} from "../commands/page-state";
import { LiveLayer } from "../live-layer";
import { cmdClose } from "../pages/hosting";
import { overranPass, READ_DEADLINE } from "../pages/page-check";
import { cmdInit } from "../pages/vendoring";
import { parseRfc3339DateTime } from "../platform/rfc3339";
import { activateSource } from "../records/activation";
import { handoff, sourceHandedOff } from "../records/activity";
import { acknowledged, readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { cmdDataSet } from "../records/page-data";
import { appendComment, appendEvent } from "../records/test-helpers";
import {
  type DrawnVisual,
  readRenderReading,
  writeRenderReading,
  writeVisuals,
} from "../records/render-reading";
import { checkSource } from "../records/source-checks";
import { withPageTransaction } from "../records/transaction";
import { makeFinding } from "../render/findings";
import { formatRenderFinding } from "../render/format-finding";
import { readData } from "../source/data";
import { LAYER_FILE, readPageCandidate } from "../source/layer";
import { latestRevision, loadRevision, RevisionCache } from "../source/revisions";
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  drawing,
  readAndTell,
  type RenderPass,
  startHandoffPass,
  untold,
} from "./handoff";
import { startListingPublisher } from "./listing-publisher";
import { makeLivePageSource } from "./page-source";
import { ServingRuntime } from "./runtime";
import { PageServices } from "./service-record";
import { noopWakeLayer } from "./serving-test-helpers";
import type { WakeNotifierService } from "./services";

const FLOW =
  "<!doctype html><html><head><title>F</title></head><body><section id='plan'>" +
  "<lf-diagram id='flow'><pre>graph LR\n  A --> B\n</pre></lf-diagram>" +
  "<lf-text-document id='doc' source='builds'></lf-text-document></section></body></html>";
const FAILURE = {
  code: "past-column",
  severity: "error",
  at: "<div id=wide>",
  widths: [360, 900],
  values: { by: 40 },
  text: "at 360–900px wide, <div id=wide> is set 40px past the column",
} as const;
const ADVICE = {
  code: "shrunk-labels",
  severity: "warning",
  at: "<svg>",
  text: "<svg> draws labels below 10px",
} as const;
const DRAWN: Readonly<Record<string, DrawnVisual>> = {
  flow: {
    parts: [
      { id: "node:A", label: "A" },
      { id: "node:B", label: "B" },
    ],
    whole: false,
  },
};
const EMPTY: RenderPass = {
  outcome: "read",
  dataVersion: null,
  findings: [],
  visuals: {},
  findingCodes: [],
};
type Draw = (page: string) => Effect.Effect<RenderPass>;
const found = (findings: RenderPass["findings"]) =>
  Effect.succeed<RenderPass>({
    ...EMPTY,
    findings,
    findingCodes: findings.map((f) => String(f["code"])),
  });

/** Answers `leaf page _read PAGE` by taking the pass here with `draw`, and runs every
 *  other command. */
const readHere = (draw: Draw) =>
  Layer.effect(
    ChildProcessSpawner.ChildProcessSpawner,
    Effect.gen(function* () {
      const real = yield* ChildProcessSpawner.ChildProcessSpawner;
      const deps =
        yield* Effect.context<Effect.Services<ReturnType<typeof readAndTell<never>>>>();
      return ChildProcessSpawner.make((command) => {
        const args = command._tag === "StandardCommand" ? command.args.map(String) : [];
        const [page, verb] = args.toReversed();
        if (verb !== "_read") return real.spawn(command);
        return readAndTell(page!, draw(page!)).pipe(
          Effect.provideContext(deps),
          Effect.orDie,
          Effect.as({
            exitStatus: Effect.succeed({
              _tag: "Exited",
              code: ChildProcessSpawner.ExitCode(0),
            }),
          } as Partial<ChildProcessSpawner.ChildProcessHandle> as ChildProcessSpawner.ChildProcessHandle),
        );
      });
    }),
  );

const makeLive = (
  env: Record<string, string | undefined>,
  draw: Draw = () => Effect.succeed(EMPTY),
  wake: Partial<WakeNotifierService> = {},
) =>
  readHere(draw).pipe(
    Layer.provideMerge(ServingRuntime.layer),
    Layer.provideMerge(
      noopWakeLayer({ titleUntitledThreads: () => Effect.succeed(true), ...wake }),
    ),
    Layer.provideMerge(LiveLayer),
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(BunServices.layer),
  );

const rendersOf = (page: string) =>
  readEvents(page).pipe(Effect.map((es) => es.filter((e) => e.kind === "render")));
const passOf = (pageDir: string, quietMs = 0) => startHandoffPass({ pageDir, quietMs });
const writeUnread = Effect.fnUntraced(function* (page: string, words: string) {
  const fs = yield* FileSystem.FileSystem;
  const f = (yield* Path.Path).join(page, "index.html");
  yield* fs.writeFileString(
    f,
    (yield* fs.readFileString(f)).replace("</section>", `<p>${words}</p></section>`),
  );
});
const save = Effect.fnUntraced(function* (page: string, words: string) {
  yield* writeUnread(page, words);
  assert.isNull((yield* activateSource(page)).error);
});
const readDigest = Effect.fnUntraced(function* (page: string) {
  const es = yield* readEvents(page);
  return (yield* loadRevision(page, latestRevision(es)!, es)).artifact.digest;
});
const dataVer = Effect.fnUntraced(function* (page: string) {
  return (yield* readData(page, (yield* readPageCandidate(page))!.registry)).version;
});
const setupClaimed = Effect.fnUntraced(function* (
  pageDir: string,
  sid = "s1",
  harness: HarnessName = "claude-code",
  agent = "Claude",
) {
  const [fs, p] = [yield* FileSystem.FileSystem, yield* Path.Path];
  yield* cmdInit(pageDir, { selected: ["default", "diagram"] });
  yield* fs.writeFileString(p.join(pageDir, "index.html"), FLOW);
  yield* activateSource(pageDir);
  return yield* claimPage(pageDir, sid, harness, agent);
});
const writeDisabledSvc = (page: string) =>
  PageServices.use((s) =>
    s.writeService(page, {
      host: "127.0.0.1",
      bind: "127.0.0.1",
      port: 1,
      enabled: false,
      lifetime: "session",
      runtime: {},
      serverId: "srv-1",
    }),
  );

describe("serving/handoff-pass contracts", () => {
  it.live("draws one page at a time, and none whose new turn is still open", () =>
    withDir("leaf-hp-turns-", (dir, _fs, p) =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const drawn: Array<string> = [];
        const layer = makeLive(
          {
            XDG_STATE_HOME: p.join(dir, "state"),
            CLAUDE_CODE_SESSION_ID: "s1",
            CLAUDE_PID: String(process.pid),
            LEAF_RENDER_PASS: "off",
          },
          (page) =>
            Effect.gen(function* () {
              drawn.push(p.basename(page));
              yield* Deferred.succeed(started, undefined);
              yield* Deferred.await(release);
              return EMPTY;
            }),
        );
        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          yield* sessions.promptTurn("s1");
          const one = yield* setupClaimed(p.join(dir, "one"));
          const two = yield* setupClaimed(p.join(dir, "two"));
          yield* save(one, "handed over");
          yield* save(two, "handed over");
          yield* sessions.closeTurn("s1");

          const first = yield* passOf(one);
          const drawingOne = yield* Effect.forkChild(first.look);
          yield* Deferred.await(started);
          const waiting = yield* Deferred.make<void>();
          const { withPermit } = drawing;
          const turn = vi
            .spyOn(drawing, "withPermit")
            .mockImplementation((look) =>
              Deferred.succeed(waiting, undefined).pipe(
                Effect.andThen(withPermit(look)),
              ),
            );
          yield* Effect.addFinalizer(() => Effect.sync(() => turn.mockRestore()));
          const second = yield* passOf(two);
          const queued = yield* Effect.forkChild(second.look);
          yield* Deferred.await(waiting);
          yield* sessions.promptTurn("s1");
          yield* save(two, "unfinished");
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(drawingOne);
          yield* Fiber.join(queued);
          assert.deepStrictEqual(drawn, ["one"]);

          yield* sessions.closeTurn("s1");
          yield* second.look;
          assert.deepStrictEqual(drawn, ["one", "two"]);
        }).pipe(Effect.provide(layer));
      }),
    ),
  );

  it.live(
    "turn coalescing, tab-free activation, persistence, quiet window, unclaimed/closed, wait handoff, data updates, and same-ms tie",
    () =>
      withDir("leaf-hp-gate-", (dir, fs, p) => {
        let reads = 0;
        const layer = makeLive(
          {
            XDG_STATE_HOME: p.join(dir, "state"),
            CLAUDE_CODE_SESSION_ID: "s1",
            CLAUDE_PID: String(process.pid),
            LEAF_RENDER_PASS: "off",
          },
          () => Effect.sync(() => ((reads += 1), EMPTY)),
        );
        return Effect.gen(function* () {
          const [sessions, presence] = [yield* Sessions, yield* Presence];
          const pg = yield* setupClaimed(p.join(dir, "pg"));
          const pass = yield* passOf(pg);

          // 1. Multiple saves in one turn coalesce into 1 read at close; 2nd turn reads again.
          yield* sessions.promptTurn("s1");
          yield* save(pg, "one");
          yield* save(pg, "two");
          yield* pass.look;
          assert.strictEqual(reads, 0);
          yield* sessions.closeTurn("s1");
          yield* pass.look;
          yield* pass.look;
          assert.strictEqual(reads, 1);
          yield* sessions.promptTurn("s1");
          yield* save(pg, "three");
          yield* pass.look;
          yield* sessions.closeTurn("s1");
          yield* pass.look;
          assert.strictEqual(reads, 2);

          // 2. Tab-free save activates only once reading is due.
          const made = latestRevision(yield* readEvents(pg)) ?? 0;
          yield* sessions.promptTurn("s1");
          yield* writeUnread(pg, "unread");
          yield* pass.look;
          assert.strictEqual(latestRevision(yield* readEvents(pg)), made);
          yield* sessions.closeTurn("s1");
          yield* pass.look;
          assert.strictEqual(latestRevision(yield* readEvents(pg)), made + 1);
          assert.strictEqual(reads, 3);

          // 3. Cross-server reading persistence & 4. Quiet window coalescing.
          yield* save(pg, "read before");
          yield* writeRenderReading(
            pg,
            yield* readDigest(pg),
            yield* dataVer(pg),
            [],
            {},
          );
          yield* (yield* passOf(pg)).look;
          assert.strictEqual(reads, 3);

          yield* save(pg, "from a build");
          assert.isAbove((yield* (yield* passOf(pg, 3_600_000)).look) ?? 0, 0);
          assert.strictEqual(reads, 3);
          yield* (yield* passOf(pg)).look;
          assert.strictEqual(reads, 4);

          // 5. Unclaimed waits for reclaim.
          yield* save(pg, "after session");
          yield* sessions.endSession("s1");
          yield* pass.look;
          assert.strictEqual(reads, 4);
          yield* claimPage(pg, "s1");
          yield* sessions.closeTurn("s1");
          yield* pass.look;
          assert.strictEqual(reads, 5);

          // 6. `leaf wait` hands over in-turn work.
          yield* sessions.promptTurn("s1");
          const t = yield* appendEvent(pg, {
            kind: "task",
            author: "agent",
            agent: "Claude",
            session: "s1",
            subject: { kind: "page" },
            title: "editing",
            state: "running",
            detail: "editing",
          });
          yield* save(pg, "handed over");
          yield* pass.look;
          assert.strictEqual(reads, 5);
          yield* writeDisabledSvc(pg);
          yield* cmdWait(pg, { maxPasses: 1 });
          const ev7 = yield* readEvents(pg);
          assert.isDefined(handoff(ev7).ts);
          assert.notStrictEqual(
            (yield* presence.readWork(pg, ev7)).work.activity.state,
            "running",
          );
          yield* pass.look;
          assert.strictEqual(reads, 6);

          // 7. Post-declaration data update keeps handoff on an unread save.
          yield* sessions.promptTurn("s1");
          yield* save(pg, "before data");
          yield* appendEvent(pg, {
            kind: "handoff",
            author: "agent",
            agent: "Claude",
            session: "s1",
          });
          yield* cmdDataSet(pg, "builds", {
            key: "builds",
            name: "b.md",
            text: "ok",
            revision: "1",
          });
          yield* pass.look;
          assert.strictEqual(reads, 7);

          // 8. Same-ms tie hands over.
          yield* sessions.promptTurn("s1");
          yield* save(pg, "same ms");
          const ho = yield* appendEvent(pg, {
            kind: "handoff",
            author: "agent",
            agent: "Claude",
            session: "s1",
          });
          const ms = DateTime.toEpochMillis(
            Option.getOrThrow(parseRfc3339DateTime(ho.ts)),
          );
          const [present, turn] = yield* presence.claimantReading(
            pg,
            yield* readEvents(pg),
          );
          assert.isTrue(
            sourceHandedOff(present, turn, BigInt(ms) * 1_000_000n + 999_999n),
          );
          assert.isFalse(
            sourceHandedOff(present, turn, BigInt(ms) * 1_000_000n + 1_000_000n),
          );
          yield* fs.utimes(
            p.join(pg, "index.html"),
            ms / 1000 + 0.0005,
            ms / 1000 + 0.0005,
          );
          yield* pass.look;
          assert.strictEqual(reads, 8);

          // 9. Closed page never reads.
          yield* appendEvent(pg, {
            kind: "task_status",
            author: "agent",
            item: t.id,
            state: "done",
            detail: "done",
          });
          yield* save(pg, "last words");
          yield* sessions.closeTurn("s1");
          yield* cmdClose(pg);
          yield* pass.look;
          assert.strictEqual(reads, 8);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "listing publisher wakes pass on handoff and survives handoff-during-listing race",
    () =>
      withDir("leaf-hp-pub-", (dir, _fs, p) =>
        Effect.gen(function* () {
          const [firstRead, raceRead] = [
            yield* Deferred.make<void>(),
            yield* Deferred.make<void>(),
          ];
          let mode: "wait" | "race" = "wait";
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const p1 = yield* setupClaimed(p.join(dir, "p1"));
            yield* sessions.promptTurn("s1");
            yield* writeUnread(p1, "Said");
            const [pass1, src1] = [
              yield* passOf(p1, 50),
              yield* makeLivePageSource(p1),
            ];
            yield* startListingPublisher({
              pageDir: p1,
              serverId: "srv-1",
              url: "http://127.0.0.1:9999/",
              readListing: src1.pageListing,
              onMoved: pass1.notifyMoved,
              onFileChange: Effect.succeed(Stream.never),
            });
            yield* sessions.closeTurn("s1");
            yield* Deferred.await(firstRead);

            mode = "race";
            const p2 = yield* setupClaimed(p.join(dir, "p2"));
            yield* sessions.promptTurn("s1");
            yield* save(p2, "in race");
            const [pass2, src2] = [yield* passOf(p2), yield* makeLivePageSource(p2)];
            let closed = false;
            yield* startListingPublisher({
              pageDir: p2,
              serverId: "srv-2",
              url: "http://127.0.0.1:9998/",
              readListing: Effect.gen(function* () {
                if (!closed) {
                  closed = true;
                  yield* sessions.closeTurn("s1");
                }
                return yield* src2.pageListing;
              }),
              onMoved: pass2.notifyMoved,
              onFileChange: Effect.succeed(Stream.never),
            });
            yield* Deferred.await(raceRead);
          }).pipe(
            Effect.provide(
              makeLive({ XDG_STATE_HOME: p.join(dir, "state") }, () =>
                Deferred.succeed(
                  mode === "wait" ? firstRead : raceRead,
                  undefined,
                ).pipe(Effect.as(EMPTY)),
              ),
            ),
          );
        }),
      ),
  );

  it.live("a look that fails is retried without a move", () =>
    withDir("leaf-hp-retry-", (dir, fs, p) =>
      Effect.gen(function* () {
        const read = yield* Deferred.make<void>();
        const firstFailed = yield* Deferred.make<void>();
        const base = makeLive({ XDG_STATE_HOME: p.join(dir, "state") }, () =>
          Deferred.succeed(read, undefined).pipe(Effect.as(EMPTY)),
        );
        const tracked = Layer.effect(
          Presence,
          Effect.map(Presence, (real) =>
            Presence.of({
              ...real,
              claimantReading: (pageDir, events) =>
                real
                  .claimantReading(pageDir, events)
                  .pipe(
                    Effect.tapError(() =>
                      Deferred.succeed(firstFailed, undefined).pipe(Effect.asVoid),
                    ),
                  ),
            }),
          ),
        ).pipe(Layer.provideMerge(base));
        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const pg = yield* setupClaimed(p.join(dir, "pg"));
          yield* sessions.promptTurn("s1");
          yield* save(pg, "handed over while unreadable");
          yield* sessions.closeTurn("s1");
          const claimFile = (yield* StateHome).claimPath(yield* canonicalPath(pg));
          yield* fs.chmod(claimFile, 0o000);
          yield* Effect.gen(function* () {
            yield* passOf(pg);
            yield* Deferred.await(firstFailed);
            yield* fs.chmod(claimFile, 0o600);
            yield* Deferred.await(read);
          }).pipe(Effect.ensuring(fs.chmod(claimFile, 0o600).pipe(Effect.ignore)));
        }).pipe(Effect.provide(tracked));
      }),
    ),
  );

  it.live(
    "concurrent reading dedup, alarm timeout once per version, and unread browser errors",
    () =>
      withDir("leaf-hp-race-", (dir, _fs, p) =>
        Effect.gen(function* () {
          const env = { XDG_STATE_HOME: p.join(dir, "state"), LEAF_RENDER_PASS: "off" };
          yield* Effect.gen(function* () {
            const p1 = yield* setupClaimed(p.join(dir, "p1"));
            yield* save(p1, "read twice");
            const beside = readAndTell(p1, found([FAILURE])).pipe(Effect.orDie);
            yield* readAndTell(p1, Effect.andThen(beside, found([ADVICE])));
            const renders = yield* rendersOf(p1);
            assert.strictEqual(renders.length, 1);
            assert.deepStrictEqual(
              renders[0]!.findings.map((f) => f.text),
              [FAILURE.text],
            );
          }).pipe(Effect.provide(makeLive(env)));

          let alarmCalls = 0;
          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const p2 = yield* setupClaimed(p.join(dir, "p2"));
            yield* sessions.promptTurn("s1");
            yield* save(p2, "loops");
            yield* sessions.closeTurn("s1");
            yield* (yield* passOf(p2)).look;
            yield* (yield* passOf(p2)).look;
            assert.strictEqual(alarmCalls, 1);
            const [obs] = yield* readObservations(p2, { types: ["render_pass"] });
            assert.strictEqual(obs!["outcome"], "timed-out");
            assert.deepStrictEqual(obs!["findingCodes"], ["reading-overran"]);
            assert.strictEqual(obs!["told"], 1);
            assert.include(
              (yield* rendersOf(p2))[0]!.findings[0]!.text,
              "after 30 minutes",
            );

            yield* sessions.promptTurn("s1");
            yield* save(p2, "fixed");
            yield* sessions.closeTurn("s1");
            yield* (yield* passOf(p2)).look;
            assert.strictEqual(alarmCalls, 2);
          }).pipe(
            Effect.provide(
              makeLive(env, () =>
                Effect.sync(() => {
                  alarmCalls += 1;
                  return overranPass(READ_DEADLINE);
                }),
              ),
            ),
          );

          for (const [code, error] of [
            ["browser-error", "Target closed"],
            ["no-browser", "no browser launched: none found"],
          ] as const) {
            assert.isTrue(
              formatRenderFinding(makeFinding(code, { values: { error } })).unread,
            );
            yield* Effect.gen(function* () {
              const page = yield* setupClaimed(p.join(dir, `u-${code}`));
              yield* readAndTell(
                page,
                Effect.succeed({ ...EMPTY, outcome: "unread", findingCodes: [code] }),
              );
              const [run] = yield* readObservations(page, { types: ["render_pass"] });
              assert.strictEqual(run!["outcome"], "unread");
              assert.deepStrictEqual(run!["findingCodes"], [code]);
              assert.strictEqual(run!["told"], 0);
              assert.isNull(yield* readRenderReading(page));
            }).pipe(Effect.provide(makeLive(env)));
          }
        }),
      ),
  );

  it.live(
    "failure wakes while advice-only rides with next delivery and wakes via no route",
    () =>
      withDir("leaf-hp-wake-", (dir, _fs, p) => {
        const woke: Array<string> = [];
        const layer = makeLive(
          {
            XDG_STATE_HOME: p.join(dir, "state"),
            CLAUDE_CODE_SESSION_ID: "s1",
            CLAUDE_PID: String(process.pid),
          },
          undefined,
          { wakePage: (_d, ev) => Effect.sync(() => void woke.push(ev.id)) },
        );

        return Effect.gen(function* () {
          const [delivery, sessions, hooks] = [
            yield* Delivery,
            yield* Sessions,
            yield* Hooks,
          ];
          const delIds = (page: string) =>
            withPageTransaction(page, {}, (tx) =>
              delivery.deliverable(tx).pipe(Effect.map((es) => es.map((e) => e.id))),
            );
          const tell = (page: string, findings: ReadonlyArray<Readonly<Obj>>) =>
            Effect.gen(function* () {
              yield* save(page, "v1");
              yield* readAndTell(page, found(findings));
              return (yield* rendersOf(page))[0]!;
            });
          const batch0 = (d: Obj) => (d["batches"] as Array<Obj>)[0]!;

          // 1. Failure wakes and reaches cmdWait without `values` and with handling clause.
          const pFail = yield* setupClaimed(p.join(dir, "fail"));
          yield* writeDisabledSvc(pFail);
          const failEv = yield* tell(pFail, [FAILURE, ADVICE]);
          assert.strictEqual(failEv.attention, true);
          assert.deepStrictEqual(woke, [failEv.id]);
          assert.deepStrictEqual(yield* delIds(pFail), [failEv.id]);
          const wFail = yield* cmdWait(pFail, { maxPasses: 1 });
          const [shown] = batch0(wFail.delivery!)["events"] as Array<Obj>;
          const shownF = shown!["findings"] as Array<Obj>;
          assert.deepStrictEqual(
            shownF.map((f) => f["text"]),
            [FAILURE.text, ADVICE.text],
          );
          assert.isTrue(shownF.every((f) => !("values" in f)));
          const clause =
            wFail.delivery!.handling[(shown!["handling"] as Array<string>)[0]!]!;
          assert.include(clause, "Fix each failure");
          assert.include(clause, "Weigh each warning");
          assert.isFalse("answer" in shown!);

          // 2. Advice alone never wakes, rides with next comment, and acks cleanly once.
          woke.length = 0;
          const pAdv = yield* setupClaimed(p.join(dir, "adv"));
          yield* writeDisabledSvc(pAdv);
          const advEv = yield* tell(pAdv, [ADVICE]);
          assert.strictEqual(advEv.attention, false);
          assert.deepStrictEqual(woke, []);
          assert.deepStrictEqual(yield* delIds(pAdv), []);
          const c = yield* appendComment(pAdv, "looks good");
          const wAdv = yield* cmdWait(pAdv, { maxPasses: 1 });
          const advShown = batch0(wAdv.delivery!)["events"] as Array<Obj>;
          assert.deepStrictEqual(
            advShown.map((e) => e["id"]),
            [advEv.id, c.id],
          );
          assert.isTrue(
            wAdv.delivery!.handling[
              (advShown[0]!["handling"] as Array<string>)[0]!
            ]!.startsWith("Leaf's render check"),
          );
          yield* delivery.cmdDeliveryAck(String(wAdv.delivery!["id"]));
          assert.notInclude(yield* delIds(pAdv), advEv.id);
          assert.deepStrictEqual(
            ((yield* cmdPageState(pAdv)) as WholePageState).workflows.map(
              (w) => w["input"],
            ),
            [c.id],
          );

          // 3. Advice + answered comment doesn't wake a watch between turns.
          const pAns = yield* setupClaimed(p.join(dir, "ans"), "s-ans");
          const advAns = yield* tell(pAns, [ADVICE]);
          const cAns = yield* appendComment(pAns, "looks good");
          yield* (yield* Thread).postReply(
            pAns,
            { parent: cAns.id, responds: cAns.id },
            { text: "Thanks." },
          );
          assert.deepStrictEqual(yield* delIds(pAns), [advAns.id, cAns.id]);
          yield* sessions.recordHookSeen("s-ans");
          yield* sessions.closeTurn("s-ans");
          assert.isNull(
            yield* watchBetweenTurns(
              { name: "claude-code", session: "s-ans", agent: "Claude" },
              { hook_event_name: "Stop", session_id: "s-ans" },
              { maxPasses: 1 },
            ),
          );

          // 4. Pi Stop hook: advice holds no turn; rides inline with comment and confirms ack.
          const pPi = yield* setupClaimed(p.join(dir, "pi"), "s-pi", "pi", "Pi");
          const advPi = yield* tell(pPi, [ADVICE]);
          const piStop = {
            hook_event_name: "Stop",
            session_id: "s-pi",
            stop_hook_active: true,
          };
          const piOut: Array<string> = [];
          const runPi = () =>
            hooks.cmdHook("pi", piStop, {
              emit: (l) => Effect.sync(() => void piOut.push(l)),
            });
          yield* runPi();
          assert.deepStrictEqual(piOut, []);
          const piC = yield* appendComment(pPi, "readable?");
          yield* sessions.promptTurn("s-pi");
          yield* runPi();
          const piCtx = hookContext(piOut[0]!);
          const [piBatch] = inlineDelivery(piCtx)![0]["batches"] as Array<{
            events: Array<{ id: string }>;
          }>;
          assert.deepStrictEqual(
            piBatch!.events.map((e) => e.id),
            [advPi.id, piC.id],
          );
          assert.isAtLeast(acknowledged(yield* readEvents(pPi)), piC.seq);
          assert.notInclude(yield* delIds(pPi), advPi.id);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "finding place dedup, save-during-check ordering, and visual parts invalidation",
    () =>
      withDir("leaf-hp-dedup-vis-", (dir, _fs, p) => {
        const scrolls = {
          code: "page-scrolls",
          severity: "error",
          widths: [360, 480],
          values: { past: 206 },
          text: "scrolls",
        };
        const ce = (text: string) => ({
          code: "console-error",
          severity: "error",
          text: `c:${text}`,
          values: { text },
        });
        const up = (thread: string) => ({
          code: "undrawn-part",
          severity: "error",
          text: `t:${thread}`,
          values: { thread, element: "flow", part: "node:C", drew: [] },
        });
        const prior = (findings: ReadonlyArray<Readonly<Obj>>) => ({
          page: "/p",
          digest: "sha256:0",
          data: null,
          findings,
          visuals: {},
        });
        assert.deepStrictEqual(
          untold(prior([scrolls]), [{ ...scrolls, values: { past: 190 } }]),
          [],
        );
        assert.deepStrictEqual(
          untold(prior([ce("a")]), [ce("a"), ce("b")]).map((f) => f["text"]),
          ["c:b"],
        );
        assert.deepStrictEqual(
          untold(prior([up("t1")]), [up("t1"), up("t2")]).map((f) => f["text"]),
          ["t:t2"],
        );

        const stateHome = p.join(dir, "state");
        const layer = makeLive({ XDG_STATE_HOME: stateHome });

        return Effect.gen(function* () {
          const tell = (
            page: string,
            tag: string,
            findings: ReadonlyArray<Readonly<Obj>>,
          ) =>
            Effect.gen(function* () {
              yield* save(page, tag);
              yield* readAndTell(page, found(findings));
              return (yield* rendersOf(page)).length;
            });

          // Reintroduced finding is told again once cleared between readings.
          const moved = { ...FAILURE, widths: [360, 700], text: "moved" };
          const p1 = yield* setupClaimed(p.join(dir, "p1"));
          assert.strictEqual(yield* tell(p1, "v0", [FAILURE]), 1);
          assert.strictEqual(yield* tell(p1, "v1", [moved]), 1);
          assert.strictEqual(yield* tell(p1, "v2", []), 1);
          assert.strictEqual(yield* tell(p1, "v3", [moved]), 2);

          // Save before check freezes source -> activated & told; save past freeze -> stale dropped.
          const failRes = (digest: string) => ({
            ...EMPTY,
            digest,
            findings: [FAILURE],
            findingCodes: ["past-column"],
          });
          const p5 = yield* setupClaimed(p.join(dir, "p5"));
          yield* readAndTell(
            p5,
            Effect.gen(function* () {
              yield* writeUnread(p5, "saved as check began");
              const checked = yield* checkSource(p5, yield* readEvents(p5));
              return failRes(checked.artifact!.digest);
            }).pipe(Effect.orDie),
          );
          assert.strictEqual(
            (yield* rendersOf(p5))[0]!["revision"],
            latestRevision(yield* readEvents(p5)),
          );
          assert.strictEqual(
            (yield* readRenderReading(p5))?.digest,
            yield* readDigest(p5),
          );

          const p6 = yield* setupClaimed(p.join(dir, "p6"));
          const stale = yield* readDigest(p6);
          yield* readAndTell(
            p6,
            save(p6, "moved on").pipe(Effect.orDie, Effect.as(failRes(stale))),
          );
          assert.deepStrictEqual(yield* rendersOf(p6), []);
          assert.strictEqual(yield* tell(p6, "next", [FAILURE]), 1);
          assert.strictEqual(
            (yield* rendersOf(p6))[0]!["revision"],
            latestRevision(yield* readEvents(p6)),
          );

          // Visual parts: cleared on revision/data update; targeted draw skips full reading.
          const flowParts = (page: string) =>
            cmdPageState(page).pipe(
              Effect.map(
                (st) =>
                  (st as WholePageState).elements.find((e) => e.id === "flow")!.parts,
              ),
            );
          const pv = yield* setupClaimed(p.join(dir, "pv"));
          const writeDrawn = () =>
            Effect.gen(function* () {
              yield* writeRenderReading(
                pv,
                yield* readDigest(pv),
                yield* dataVer(pv),
                [],
                DRAWN,
              );
            });
          yield* readAndTell(
            pv,
            dataVer(pv).pipe(
              Effect.orDie,
              Effect.map((dv) => ({ ...EMPTY, dataVersion: dv, visuals: DRAWN })),
            ),
          );
          assert.deepStrictEqual(yield* flowParts(pv), DRAWN["flow"]!.parts);
          yield* save(pv, "later");
          assert.isUndefined(yield* flowParts(pv));
          yield* writeDrawn();
          assert.deepStrictEqual(yield* flowParts(pv), DRAWN["flow"]!.parts);
          yield* cmdDataSet(pv, "builds", {
            key: "builds",
            name: "b.md",
            text: "ok",
            revision: "1",
          });
          assert.isUndefined(yield* flowParts(pv));
          yield* writeDrawn();
          assert.deepStrictEqual(yield* flowParts(pv), DRAWN["flow"]!.parts);

          const pvDraw = yield* setupClaimed(p.join(dir, "pv-draw"));
          const drawCtx = yield* Effect.context<
            FileSystem.FileSystem | Path.Path | RevisionCache
          >();
          let drawCalls = 0;
          const drawSeam = (page: string) =>
            Effect.gen(function* () {
              drawCalls += 1;
              yield* writeVisuals(
                page,
                yield* readDigest(page),
                yield* dataVer(page),
                DRAWN,
              );
              return DRAWN;
            }).pipe(Effect.provideContext(drawCtx));
          assert.isUndefined(
            (
              (yield* cmdPageState(pvDraw, undefined, {
                drawVisuals: drawSeam,
              })) as WholePageState
            ).elements.find((e) => e.id === "flow")!.parts,
          );
          assert.strictEqual(drawCalls, 0);
          assert.deepStrictEqual(
            (
              (yield* cmdPageState(pvDraw, "flow", {
                drawVisuals: drawSeam,
              })) as WidgetPageState
            ).widget.parts,
            DRAWN["flow"]!.parts,
          );
          assert.strictEqual(drawCalls, 1);
          assert.isNull(yield* readRenderReading(pvDraw));
          yield* save(pvDraw, "new version");
          yield* cmdPageState(pvDraw, "flow", { drawVisuals: drawSeam });
          assert.strictEqual(drawCalls, 2);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "hands a failing version over on a real server and records a clean reading after `page check --render`",
    () =>
      withDir("leaf-hp-real-", (dir, fs, p) => {
        const stateHome = p.join(dir, "state");
        const env: Record<string, string | undefined> = {
          XDG_STATE_HOME: stateHome,
          XDG_CONFIG_HOME: p.join(dir, "config"),
          CLAUDE_CODE_SESSION_ID: "s1",
          CLAUDE_PID: String(process.pid),
          LEAF_RENDER_PASS: undefined,
          LEAF_RENDER_VIEWPORT: "fixed",
        };
        const live = LiveLayer.pipe(
          Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
          Layer.provideMerge(BunServices.layer),
        );
        const unmarkable =
          "<!doctype html><html lang='en'><head><title>Unmarkable</title></head><body><main class='layout-column'>" +
          "<h1 id='h'>Unmarkable</h1>" +
          "<div id='veiled' style='display: contents'><p id='seen'>Words in a box of their own.</p></div>" +
          "<div id='ghost' style='display: contents'>Words in no box at all.</div>" +
          "</main></body></html>";
        const clean =
          "<!doctype html><html lang='en' style='font-family: sans-serif'><head><title>Clean</title></head><body><main class='layout-column'>" +
          "<h1 id='h'>Clean</h1><p id='body'>Plain words that render cleanly.</p>" +
          "</main></body></html>";

        return Effect.gen(function* () {
          const sessions = yield* Sessions;
          const pg = yield* setupClaimed(p.join(dir, "pg"));
          const runLeafCmd = (args: ReadonlyArray<string>) => runMainCli(args, { env });

          yield* sessions.promptTurn("s1");
          yield* fs.writeFileString(p.join(pg, "index.html"), unmarkable);
          // Backdate source mtimes past QUIET_MS (10s) so handoff fires as soon as the turn closes.
          const pastSec = (yield* Clock.currentTimeMillis) / 1000 - 15;
          yield* fs.utimes(p.join(pg, "index.html"), pastSec, pastSec);
          yield* fs.utimes(p.join(pg, LAYER_FILE), pastSec, pastSec);

          const started = yield* runLeafCmd(["server", "start", pg]);
          assert.strictEqual(started.exitCode, 0, started.stdout + started.stderr);

          yield* Effect.gen(function* () {
            yield* sessions.closeTurn("s1");
            const told = yield* eventually(
              rendersOf(pg).pipe(Effect.map((rs) => rs[0])),
            );
            assert.strictEqual(told.attention, true);
            assert.strictEqual(told.revision, latestRevision(yield* readEvents(pg)));
            const failed = told.findings.filter(
              (f) =>
                f.severity === "error" &&
                (f as Readonly<Obj>)["at"] === "<div id=ghost>",
            );
            assert.isAbove(failed.length, 0, JSON.stringify(told));

            // The agent's own `page check --render` of its fix leaves the clean reading on disk.
            yield* fs.writeFileString(p.join(pg, "index.html"), clean);
            const checked = yield* runLeafCmd(["page", "check", pg, "--render"]);
            assert.strictEqual(checked.exitCode, 0, checked.stdout + checked.stderr);
            const reading = yield* readRenderReading(pg);
            assert.isNotNull(reading);
            assert.deepStrictEqual(reading!.findings, []);
          }).pipe(
            Effect.ensuring(runLeafCmd(["server", "stop", pg]).pipe(Effect.ignore)),
          );
        }).pipe(Effect.provide(live));
      }),
    { tags: ["integration"] },
  );
});
