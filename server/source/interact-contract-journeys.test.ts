/**
 * Contract, authored-markup, revendoring, vocabulary, media, CSS tokenization,
 * and live-sample journey tests.
 */
import { Deferred, Effect, Fiber, Layer, Ref, type Scope } from "effect";
import { describe, expect, it, vi } from "vitest";
import { Claims } from "../agents/claims";
import { Delivery } from "../agents/delivery";
import { TEST_PAGE, TEST_PAGE_GROUP, appendRawRecord } from "../records/test-helpers";
import { Thread } from "../agents/thread";
import { checkPageStatic } from "../pages/page-check";
import { cmdInit } from "../pages/vendoring";
import { FileLock, type HeldLock } from "../platform/file-lock";
import type { RefusedError } from "../platform/refusals";
import { activateSource } from "../records/activation";
import { makeServingTestLayer } from "../records/contract-test-helpers";
import { cmdDataClear, cmdDataSet } from "../records/page-data";
import { cmdStamp } from "../records/stamping";
import { startPageServer } from "../serving/page-server";
import * as cssModule from "../source/css";
import { payloadError, readData, readSource } from "../source/data";
import { annotationMode, parseSourceDocument } from "../source/html";
import { loadRevision } from "../source/revisions";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import * as J from "./journey-test-helpers";

const valueVerb = (attr: string) => ({
  unit: "widget",
  record: { kind: "value", attr },
});
// Valid 200x100 solid-white PNG fixture for `<lf-shot>` schema tests.
const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAMgAAABkCAIAAABM5OhcAAAAwElEQVR4nO3SMQ0AMAgAMPybBgsckCyj1dBIWCAWYiEWYoFYiIVYIBZiIRaIhViIBWPEQizEQiwQC7EQC8RCLMQCsRALsUAsxEIsEAuxEAvEQizEArEQC7FALMTiCLEQC7EQC8RCLMQCsRALsUAsxEIsEIu3iYVYiIVYIBZiIRaIhViIBWIhFmKBWB8QC8RCLMQCsRALsUAsxEIsEAuxEAs6xEIsxEIsEAuxEAvEQizEArEQC7FALMRCLBALsbimACYcg0hPDJiaAAAAAElFTkSuQmCC";
const PNG_200X100 = Uint8Array.from(atob(PNG_B64), (c) => c.charCodeAt(0));

type LockOpts = Parameters<FileLock["Service"]["withLock"]>[2];
type WriterFn<W, E> = () => Effect.Effect<W, E, J.JourneyLayerEnv>;
type RaceSetup<W, E> = (
  p: string,
  ov: string,
) => Effect.Effect<WriterFn<W, E>, unknown, J.JourneyLayerEnv | Scope.Scope>;

/** Hold an in-flight writer's real `flock(2)` on `events.jsonl` and prove `cmdInit` serializes behind it. */
const runRevendorRace = <W, E>(prefix: string, setup: RaceSetup<W, E>) =>
  J.withTempDir(prefix, (c) =>
    Effect.gen(function* () {
      const real = yield* FileLock;
      const phase = yield* Ref.make<"idle" | "writer" | "revendor">("idle");
      const validated = yield* Deferred.make<void>();
      const contended = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const withLock = <A, LE, R>(
        p: string,
        use: (l: HeldLock) => Effect.Effect<A, LE, R>,
        o?: LockOpts,
      ) =>
        Effect.gen(function* () {
          if (!p.endsWith(EVENTS_FILE)) return yield* real.withLock(p, use, o);
          const role = yield* Ref.modify(phase, (s) =>
            s === "writer" ? (["writer", "revendor"] as const) : ([s, s] as const),
          );
          if (role === "idle") return yield* real.withLock(p, use, o);
          if (role === "revendor") {
            yield* Deferred.succeed(contended, undefined);
            return yield* real.withLock(p, use, o);
          }
          const held = (l: HeldLock) =>
            Effect.gen(function* () {
              const res = yield* use(l);
              yield* Deferred.succeed(validated, undefined);
              yield* Deferred.await(release);
              return res;
            });
          return yield* real.withLock(p, held, o);
        });
      const base = Layer.merge(
        makeServingTestLayer(c.stateHome),
        Layer.succeed(FileLock, { ...real, withLock }),
      );
      const raced = Layer.fresh(Thread.layer).pipe(Layer.provideMerge(base));
      return yield* Effect.gen(function* () {
        const p = `${c.dir}/page`;
        yield* cmdInit(p, { selected: J.pagePackages() });
        const canon = yield* canonicalPath(p);
        const ov = `${c.dir}/.leaf`;
        yield* J.writeFiles(canon, { "index.html": TEST_PAGE });
        yield* c.fs.makeDirectory(ov, { recursive: true });
        const makeWriter = yield* setup(canon, ov);
        const selected = [...J.pagePackages(), c.path.relative(process.cwd(), ov)];

        yield* Ref.set(phase, "writer");
        const mark = () => Deferred.succeed(validated, undefined).pipe(Effect.asVoid);
        const wf = yield* Effect.forkChild(makeWriter().pipe(Effect.onExit(mark)));
        yield* Deferred.await(validated);
        if ((yield* Ref.get(phase)) === "writer") {
          yield* Ref.set(phase, "idle");
          yield* Fiber.join(wf);
          return yield* Effect.die(new Error("writer never locked events.jsonl"));
        }
        const onRefuse = (e: RefusedError) => Effect.succeed(e.message);
        const revEff = cmdInit(canon, { selected }).pipe(
          Effect.as(null as string | null),
          Effect.catchTag("RefusedError", onRefuse),
        );
        const rf = yield* Effect.forkChild(revEff);
        const waited = Deferred.await(contended).pipe(Effect.as("waited"));
        const passed = Fiber.await(rf).pipe(Effect.as("passed"));
        const end = Deferred.succeed(release, undefined).pipe(
          Effect.andThen(Ref.set(phase, "idle")),
        );
        const done = yield* Effect.raceFirst(waited, passed).pipe(Effect.ensuring(end));
        return {
          passedWriter: done === "passed",
          written: yield* Fiber.join(wf),
          refusal: yield* Fiber.join(rf),
        };
      }).pipe(Effect.provide(raced));
    }),
  );

describe("Authored markup journeys", () => {
  it("takes stated widget heights in whole CSS pixels and refuses unit suffixes", () =>
    J.withJourneyPage("leaf-height-", (c) =>
      Effect.gen(function* () {
        const ch = (h: string | number) =>
          J.inPlan(
            `<lf-chart id="c" data-height="${h}"><pre>{ariaLabel: "x", marks: []}</pre></lf-chart>`,
          );
        expect((yield* c.chk(ch(240))).status).toBe(0);
        const bad = yield* c.chk(ch("240px"));
        const f = { keyword: "pattern", path: ["data-height"] };
        expect(bad.status).toBe(1);
        expect(J.found(bad.findings, "attribute-schema", "<lf-chart>", f).length).toBe(
          1,
        );
      }),
    ));

  it("advises allocations Leaf ignores where they stand while keeping valid ones quiet", () =>
    J.withJourneyPage("leaf-alloc-", (c) =>
      Effect.gen(function* () {
        const tab = (id: string, fl: string) =>
          `<lf-tabs id="${id}"${fl} data-width="wide"><lf-tab id="${id}-1" label="One"><p>One.</p></lf-tab></lf-tabs>`;
        const tabs = `</section>${tab("page-tabs", ' flow="page"')}${tab("boxed-tabs", "")}`;
        const tbl =
          '</lf-options>\n<table id="kept" data-width="wide"><tr><td>A</td></tr></table>\n  </lf-group>';
        let html = TEST_PAGE.replace("<main>", '<main data-width="wide">');
        html = html
          .replace("</section>", tabs)
          .replace(TEST_PAGE_GROUP, '<lf-options id="plan-choice">');
        const res = yield* c.chk(html.replace("</lf-options>\n  </lf-group>", tbl));
        const rows = J.found(res.findings, "inert-allocation").map(
          (f) => `${f.at}|${f.values["attr"]}|${f.values["holds"]}|${f.severity}`,
        );
        expect(res.status).toBe(0);
        expect(rows).toEqual([
          "<main>|data-width|content|advice",
          "<lf-tabs id=page-tabs>|data-width|flow|advice",
        ]);
      }),
    ));

  it("refuses an id the log already gives an event in both page markup and a message", () =>
    J.withJourneyPage("leaf-evid-", (c) =>
      Effect.gen(function* () {
        const taken = J.inMain('<section id="6d1d57ac"><h2>Shaped</h2></section>');
        expect((yield* c.chk(taken)).status).toBe(0);
        yield* appendRawRecord(c.pageDir, {
          kind: "comment",
          id: "6d1d57ac",
          author: "user",
          revision: 1,
          attention: true,
          text: "Q",
        });
        const bad = yield* c.check();
        const want = [["ids-taken-by-events", { ids: ["6d1d57ac"] }]];
        expect(bad.status).toBe(1);
        expect(bad.findings.map((f) => [f.code, f.values])).toEqual(want);
        yield* c.writeHtml(TEST_PAGE);
        yield* c.stamp("first");
        const msg =
          'See:\n\n<lf-code id="6d1d57ac">\n<pre><code>1</code></pre></lf-code>';
        const err = yield* (yield* Thread)
          .cmdComment(c.pageDir, msg, { title: "T" })
          .pipe(Effect.flip);
        const fs =
          err._tag === "RefusedError"
            ? (err.findings ?? []).map((f) => [f.code, f.values])
            : [];
        expect(fs).toEqual(want);
      }),
    ));

  it("validates bundled package ergonomic attribute schemas while refusing incomplete or legacy forms", () =>
    J.withJourneyPage(
      "leaf-ergonomics-",
      (c) =>
        Effect.gen(function* () {
          const pic = "/media/0000000000000001.png";
          yield* J.writeFiles(c.pageDir, { "media/0000000000000001.png": PNG_200X100 });
          const valid =
            '<lf-trace id="run" source="journey"><lf-trace-bookmark label="Ask" group="enter-ask"></lf-trace-bookmark><lf-trace-bookmark label="Before" group="enter-ask" phase="before"></lf-trace-bookmark></lf-trace>' +
            '<lf-worktree-diffs id="wts"><lf-worktree id="wt-a" label="Changed" path="/repo/a" status="changed"><lf-diff id="wt-diff"><pre>diff --git a/a.py b/a.py\n--- a/a.py\n+++ a/a.py\n@@ -1 +1 @@\n-old\n+new\n</pre></lf-diff></lf-worktree><lf-worktree id="wt-b" label="Clean" path="/repo/b" status="clean"><p>Clean</p></lf-worktree></lf-worktree-diffs>' +
            `<lf-motion id="clip" label="Clip"><video muted playsinline width="160" height="90" aria-label="Clip"></video></lf-motion><lf-shot id="shot" alt="V" before="${pic}" after="${pic}" before-label="Current" after-label="Proposed" focus="10 20 100 50"></lf-shot>`;
          expect((yield* c.chk(J.inMain(valid))).status).toBe(0);

          const inv =
            `<lf-trace id="run" source="journey"><lf-trace-bookmark label="Missing"></lf-trace-bookmark></lf-trace><lf-shot id="bad-focus" alt="V" before="${pic}" after="${pic}" focus="10 20 100"></lf-shot>` +
            `<lf-shot id="legacy" alt="V" before="${pic}" after="${pic}" focus-x="10"></lf-shot><lf-shot id="empty" alt="V" before="${pic}" after="${pic}" before-label="" after-label="   "></lf-shot>`;
          const bad = yield* c.chk(J.inMain(inv));
          expect(bad.status).toBe(1);
          expect(
            J.found(bad.findings, "attribute-schema", "<lf-trace-bookmark>").length,
          ).toBeGreaterThan(0);
          expect(J.found(bad.findings, "attribute-schema", "<lf-shot>").length).toBe(4);
        }),
      { packages: ["diff", "motion", "playwright"] },
    ));
});

describe("Revendoring & vocabulary journeys", () => {
  it("allows re-init when the log holds a reaction dropped by the incoming layer", () =>
    J.withJourneyPage("leaf-drop-react-", (c) =>
      Effect.gen(function* () {
        yield* c.stamp();
        yield* appendRawRecord(c.pageDir, {
          kind: "comment",
          author: "user",
          revision: 1,
          attention: true,
          emoji: "✂️",
        });
        yield* c.ok(["page", "init", c.pageDir]);
        const r = { $reactions: { emoji: ["👍", "❌", "🤔", "🔎", "🎯"] } };
        yield* J.writeFiles(c.dir, { ".leaf/registry.json": JSON.stringify(r) });
        const flags = J.pkgFlags([...J.pagePackages(c.dir), "./.leaf"]);
        yield* c.ok(["page", "init", ...flags, c.pageDir], { cwd: c.dir });
        expect((yield* c.events()).length).toBeGreaterThan(0);
      }),
    ));

  it("activates current delivery handling on revendoring only for valid source", async () => {
    const env = {
      CLAUDE_CODE_SESSION_ID: "revendor-s1",
      CLAUDE_PID: String(process.pid),
    };
    for (const valid of [true, false]) {
      await J.withJourneyPage(
        `leaf-revendor-${valid}-`,
        (c) =>
          Effect.gen(function* () {
            const pkgH = "Keep the package's authored comment instructions.";
            const init = (ps: string[]) =>
              c.ok(["page", "init", ...J.pkgFlags(ps), c.pageDir], { cwd: c.dir });
            const r1 = { $events: { handling: { comment: [{ text: pkgH }] } } };
            yield* J.writeFiles(c.dir, { ".leaf/registry.json": JSON.stringify(r1) });
            yield* init([...J.pagePackages(c.dir), "./.leaf"]);

            const reg: any = yield* J.candidateReg(c.pageDir);
            const reply = reg.$events.answering.reply;
            const older = String(reply[0].text);
            const cur = "Answer with the newer package's leaf thread reply command.";
            const rNext = {
              $events: {
                answering: { reply: [{ ...reply[0], text: cur }, ...reply.slice(1)] },
              },
            };
            yield* J.writeFiles(c.dir, {
              ".revised/registry.json": JSON.stringify(rNext),
            });
            expect((yield* activateSource(c.pageDir)).error).toBeNull();

            const src = `${c.pageDir}/index.html`;
            if (!valid)
              yield* c.writeHtml(
                J.inMain('<p id="plan">Dup</p>', yield* c.fs.readFileString(src)),
              );
            const unchanged = Array.from(yield* c.fs.readFile(src));
            const r2 = yield* init([...J.pagePackages(c.dir), "./.leaf", "./.revised"]);
            expect(Array.from(yield* c.fs.readFile(src))).toEqual(unchanged);
            expect(`${r2.stdout}${r2.stderr}`.includes("unready-reinit")).toBe(!valid);

            const ev = yield* appendRawRecord(c.pageDir, {
              kind: "comment",
              author: "user",
              revision: 1,
              attention: true,
              text: "Please answer",
            });
            const claims = yield* Claims;
            const h = {
              name: "claude-code" as const,
              session: "revendor-s1",
              agent: "Claude",
            };
            yield* claims.publish(
              c.pageDir,
              yield* claims.prepare(h, c.pageDir, c.dir),
            );
            yield* startPageServer({ pageDir: c.pageDir });
            const tx = { pageDir: c.pageDir, events: yield* c.events(), cursor: 0 };
            const clauses = Object.values(
              (yield* (yield* Delivery).batchData(c.pageDir, tx, [ev])).handling,
            );
            expect(clauses).toContain(pkgH);
            expect(clauses).toContain(valid ? cur : older);
            expect(clauses).not.toContain(valid ? older : cur);
          }),
        { env },
      );
    }
  });

  it("serializes revendoring behind browser actions entering the log", async () => {
    const act = await runRevendorRace("leaf-race-action-", (p, ov) =>
      Effect.gen(function* () {
        const reg: any = yield* J.candidateReg(p);
        const board = structuredClone(reg["lf-board"]);
        yield* J.writeFiles(p, {
          "index.html": TEST_PAGE.replace("</section>", `${board.example}\n</section>`),
        });
        yield* cmdStamp(p, "stamped");
        board.verbs.move.record.within = "lf-options";
        yield* J.writeFiles(ov, {
          "registry.json": JSON.stringify({ "lf-board": board }),
        });
        const srv = yield* startPageServer({ pageDir: p });
        const detail = { unit: "card-baffle", value: "col-doing", rank: "0i" };
        const body = {
          kind: "action",
          revision: 1,
          widget: "feeder-board",
          verb: "move",
          detail,
        };
        return () => J.apiReq(srv, "/api/event", body);
      }),
    );
    expect(act.passedWriter).toBe(false);
    expect(act.written.status).toBe(200);
    expect(act.refusal).toBeNull();
  });

  it("serializes revendoring behind thread replies entering the log", async () => {
    const rep = await runRevendorRace("leaf-race-reply-", (p) =>
      Effect.gen(function* () {
        yield* J.patchPageReg(p, () => ({
          "lf-local-thread": J.elementDecl("lf-local-thread"),
        }));
        yield* cmdStamp(p, "stamped");
        yield* appendRawRecord(p, {
          kind: "comment",
          id: "c1",
          author: "user",
          revision: 1,
          attention: true,
          text: "choose",
        });
        const thread = yield* Thread;
        const text =
          'Pick:\n\n<lf-local-thread id="thread-local">Choose locally.</lf-local-thread>';
        return () =>
          thread.postReply(p, { parent: "c1", responds: "c1" }, { text, done: true });
      }),
    );
    expect(rep.passedWriter).toBe(false);
    expect(rep.refusal).toBeNull();
  });

  it("allows candidate vocabulary to change after thread widget actions", () =>
    J.withJourneyPage("leaf-thread-vocab-", (c) =>
      Effect.gen(function* () {
        const decl = J.elementDecl("lf-thread-local", true);
        decl.attributes.properties.value = { type: "string" };
        decl.verbs = { first: valueVerb("value") };
        const regFile = () => ({
          "page/registry.json": JSON.stringify({ "lf-thread-local": decl }),
        });
        const js = "export function upgrade() {}\n";
        yield* J.writeFiles(c.pageDir, {
          "page/widgets/lf-thread-local.js": js,
          ...regFile(),
        });
        yield* c.stamp();
        const rev = (yield* c.latestRev())!;
        yield* appendRawRecord(c.pageDir, {
          kind: "comment",
          id: "c1",
          author: "user",
          revision: 1,
          attention: true,
          text: "Choose.",
        });
        const text =
          'Use:\n\n<lf-thread-local id="thread-choice" value="author">Local</lf-thread-local>';
        const thread = yield* Thread;
        yield* thread.postReply(
          c.pageDir,
          { parent: "c1", responds: "c1" },
          { text, done: true },
        );
        yield* c.act("thread-choice", "first", { value: "user" }, { revision: rev });
        decl.verbs = { second: decl.verbs.first };
        yield* J.writeFiles(c.pageDir, regFile());
        const act = yield* activateSource(c.pageDir);
        expect([act.error, act.created, act.revision]).toEqual([null, true, rev + 1]);
      }),
    ));
});

describe("Event, registry, replay-contract, CSS, media, and sample journeys", () => {
  it("allows literal $ref values, resolved local $defs, boolean attribute subschemas, and local physical record slots", () =>
    J.withJourneyPage("leaf-reg-contracts-", (c) =>
      Effect.gen(function* () {
        const schemas = [
          { const: { $ref: "https://example.invalid/literal-value" } },
          {
            $defs: { row: { type: "string" } },
            type: "array",
            items: { $ref: "#/$defs/row" },
          },
        ];
        for (const schema of schemas) {
          yield* c.patchReg(() => ({
            $data: { contracts: { builds: { description: "Builds.", schema } } },
          }));
          expect((yield* c.check()).status).toBe(0);
        }
        yield* c.patchReg((r) => {
          const t = r["lf-test-task"];
          t.attributes.properties.owner = { type: "string" };
          (t.attributes.required ??= []).push("owner");
          t.verbs.owner = {
            ...structuredClone(t.verbs.status),
            record: { kind: "value", attr: "owner" },
          };
          return { "lf-test-task": t };
        });
        expect((yield* c.check()).status).toBe(0);

        yield* c.writeHtml(
          TEST_PAGE.replace(TEST_PAGE_GROUP, '<lf-options id="opts" pinned>'),
        );
        for (const sub of [true, false]) {
          yield* c.patchReg((r) => {
            r["lf-options"].attributes.properties.pinned = sub;
            return { "lf-options": r["lf-options"] };
          });
          const res = yield* c.check();
          expect(res.status).toBe(sub ? 0 : 1);
          if (!sub) {
            const text = res.findings.map((f) => f.text).join("\n");
            expect(text).toContain("not allowed");
            expect(text).not.toMatch(/\b(None|undefined)\b/);
          }
        }
      }),
    ));

  it("allows revendoring to drop a historical data binding while preserving old revision reading", () =>
    J.withJourneyPage("leaf-drop-binding-", (c) =>
      Effect.gen(function* () {
        const opts = { contract: "builds", activate: false };
        yield* J.declareDataInput(c.pageDir, "builds", { type: "array" }, opts);
        const pkg = `${c.dir}/.leaf`;
        yield* c.fs.makeDirectory(pkg, { recursive: true });
        yield* c.fs.rename(`${c.pageDir}/page/registry.json`, `${pkg}/registry.json`);
        const sel = [...J.pagePackages(), c.path.relative(process.cwd(), pkg)];
        yield* cmdInit(c.pageDir, { selected: sel });
        expect((yield* activateSource(c.pageDir)).error).toBeNull();
        yield* cmdDataSet(c.pageDir, "builds", []);
        yield* c.ok(["page", "init", ...J.pkgFlags(J.pagePackages()), c.pageDir]);

        const hist = (yield* loadRevision(c.pageDir, 1, yield* c.events())).reading
          .registry;
        expect((yield* readData(c.pageDir, hist)).sources["builds"]?.value).toEqual([]);
        const curReg = yield* J.candidateReg(c.pageDir);
        const cur = (yield* readData(c.pageDir, curReg)).sources["builds"]!;
        expect("error" in cur && !("value" in cur)).toBe(true);
        yield* cmdDataClear(c.pageDir, "builds");
        yield* c.ok(["page", "init", c.pageDir]);
      }),
    ));

  it("allows withdrawal to name an outcome retiring no slots and refuses unknown outcomes", () =>
    J.withTempDir("leaf-trial-withdraw-", (c) =>
      Effect.gen(function* () {
        const cache =
          '<lf-trial id="trial-cache"><lf-current id="cache-now"><p id="cache-daily">N.</p></lf-current><lf-proposed><p id="cache-hourly">H.</p></lf-proposed></lf-trial>';
        const log =
          '<lf-trial id="trial-log"><lf-current><p id="log-daily">M.</p></lf-current><lf-proposed><p id="log-hourly">H.</p></lf-proposed></lf-trial>';
        const purge =
          '<lf-pilot id="pilot-purge"><lf-proposed><p id="purge-weekly">W.</p></lf-proposed></lf-pilot>';
        const dv = (o: string[], ex = {}) => ({
          decides: true,
          detail: { properties: { outcome: { enum: o } }, required: ["outcome"] },
          unit: "widget",
          ...ex,
        });
        const noReq = { type: "object", properties: {}, additionalProperties: false };
        const slot = (owners: string[], rw: string) => ({
          description: "Slot.",
          attributes: noReq,
          content: "markup",
          owners,
          "retired-when": rw,
        });
        const tV = dv(["adopt", "shelve", "pause"], { withdraws: "shelve" });
        const decls = {
          "lf-trial": {
            ...J.elementDecl("lf-trial", true),
            content: "members",
            verbs: { decide: tV },
            example: cache,
          },
          "lf-pilot": {
            ...J.elementDecl("lf-pilot", true),
            content: "members",
            verbs: { decide: dv(["run", "shelve"]) },
            example: purge,
          },
          "lf-current": slot(["lf-trial"], "adopt"),
          "lf-proposed": slot(["lf-trial", "lf-pilot"], "shelve"),
        };
        const wrap = yield* c.fs.readFileString(
          `${J.WIDGET_FIXTURES}/authored-wrapper.js`,
        );
        const css =
          "lf-trial, lf-pilot { display: block; margin: var(--lf-sp-3) 0; padding: var(--lf-sp-3); border: 1px solid var(--lf-rule); border-radius: var(--lf-r); background: var(--lf-card); --lf-block-frame: 1; }\nlf-current, lf-proposed { display: block; }\nlf-current p, lf-proposed p { margin-block: 0; }\n";
        const pkg = `${c.dir}/.leaf`;
        const pFiles = {
          "registry.json": JSON.stringify(decls),
          "defaults.css": css,
          "widgets/lf-trial.js": wrap,
          "widgets/lf-pilot.js": wrap,
        };
        yield* J.writeFiles(pkg, pFiles);

        const p = `${c.dir}/page`;
        yield* cmdInit(p, { selected: [c.path.relative(process.cwd(), pkg)] });
        const canon = yield* canonicalPath(p);
        const body = [cache, log, purge, TEST_PAGE_GROUP].join("\n");
        yield* J.writeFiles(canon, {
          "index.html": TEST_PAGE.replace(TEST_PAGE_GROUP, body),
        });
        expect((yield* checkPageStatic(canon)).status).toBe(0);
        yield* cmdStamp(canon, "stamped");

        const setW = (o: string) =>
          J.patchPageReg(canon, (r) => {
            r["lf-trial"].verbs.decide.withdraws = o;
            return { "lf-trial": r["lf-trial"] };
          });
        yield* setW("pause");
        expect((yield* checkPageStatic(canon)).status).toBe(0);
        yield* setW("missing");
        const bad = yield* checkPageStatic(canon);
        const hit = J.found(bad.findings, "withdraws-outcome", "<lf-trial>", {
          outcome: "missing",
        });
        expect(bad.status).not.toBe(0);
        expect(hit.length).toBe(1);
      }),
    ));

  it("lets the widget recording a part's position place it alongside scalar card and column verbs", async () => {
    for (const arr of ["own-verb", "recording-column-value"] as const) {
      await J.withJourneyPage(`leaf-board-pos-${arr}-`, (c) =>
        Effect.gen(function* () {
          const recs: Record<string, readonly [string, Record<string, unknown>]> = {
            "lf-card": ["flag", { flag: valueVerb("flag") }],
          };
          if (arr === "recording-column-value")
            recs["lf-column"] = ["tint", { tint: valueVerb("tint") }];
          const js: Record<string, string> = {};
          for (const t of Object.keys(recs))
            js[`page/widgets/${t}.js`] = "export default class {}\n";
          yield* J.writeFiles(c.pageDir, js);
          yield* c.patchReg((r) => {
            r["lf-column"].attributes.properties.tint = { type: "string" };
            for (const [t, [attr, verbs]] of Object.entries(recs)) {
              r[t].attributes.properties[attr] = { type: "string" };
              r[t].verbs = verbs;
            }
            return { "lf-column": r["lf-column"], "lf-card": r["lf-card"] };
          });
          expect((yield* c.check()).status).toBe(0);
          const board =
            '<lf-board id="board"><lf-column id="todo" label="To do" tint="plain"><lf-card id="card" flag="no">Card</lf-card></lf-column><lf-column id="done" label="Done" tint="plain"></lf-column></lf-board>';
          yield* c.writeHtml(
            TEST_PAGE.replace(/<main>[\s\S]*?<\/main>/, `<main>${board}</main>`),
          );
          yield* c.stamp();
          const srv = yield* startPageServer({ pageDir: c.pageDir });
          const detail = { unit: "card", value: "done", rank: "0i" };
          const res = yield* J.apiReq(srv, "/api/event", {
            kind: "action",
            revision: 1,
            widget: "board",
            verb: "move",
            detail,
          });
          expect(res.status, res.text).toBe(200);
        }),
      );
    }
  });

  it("reports missing media refs in markup and ignores literal code strings", () =>
    J.withJourneyPage("leaf-missing-media-", (c) =>
      Effect.gen(function* () {
        const ref = "/media/deadbeefdeadbeef.png";
        const miss = yield* c.chk(J.inPlan(`<p><img alt="x" src="${ref}"></p>`));
        expect(miss.status).toBe(1);
        expect(J.found(miss.findings, "missing-media", null, { ref }).length).toBe(1);
        expect(
          (yield* c.chk(J.inPlan(`<p>Write <code>"${ref}"</code>.</p>`))).status,
        ).toBe(0);
      }),
    ));

  it("tokenizes only CSS during checks, never a 1 MB data URI", () =>
    J.withJourneyPage("leaf-css-data-uri-", (c) =>
      Effect.gen(function* () {
        const blob = "A".repeat(1_000_000);
        const analyzed: string[] = [];
        const extracted: string[] = [];
        const origAnalyze = cssModule.analyzeCss;
        const origExtract = cssModule.extractCssUrlSpans;
        const analyzeSpy = vi
          .spyOn(cssModule, "analyzeCss")
          .mockImplementation((css, sh, inl) => {
            analyzed.push(css);
            return origAnalyze(css, sh, inl);
          });
        const extractSpy = vi
          .spyOn(cssModule, "extractCssUrlSpans")
          .mockImplementation((css, decls) => {
            extracted.push(css);
            return origExtract(css, decls);
          });
        const img = `<p style="color: rebeccapurple"><img alt="s" src="data:image/png;base64,${blob}"></p>`;
        const res = yield* c.chk(J.inPlan(img)).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              analyzeSpy.mockRestore();
              extractSpy.mockRestore();
            }),
          ),
        );
        expect(res.status).toBe(0);
        expect(analyzed).toContain("color: rebeccapurple");
        expect(analyzed.filter((css) => css.includes(blob))).toEqual([]);
        expect(extracted.filter((css) => css.includes(blob))).toEqual([]);
      }),
    ));

  it("enforces sample annotation modes, id isolation, fixture anchors, and independent data contracts", () =>
    J.withJourneyPage("leaf-sample-contracts-", (c) =>
      Effect.gen(function* () {
        const decls: Array<readonly [string, boolean, string | null]> = [
          ['data-annotations="page" data-rail="none"', true, "page"],
          ["", true, "overlay"],
          ['data-annotations="unknown"', false, null],
        ];
        for (const [decl, valid, mode] of decls) {
          const src = J.inMain(
            `<template id="practice" data-sample ${decl}><h1>C</h1></template>`,
          );
          const doc = parseSourceDocument(src);
          const res = yield* c.chk(src);
          if (valid) {
            expect(res.status).toBe(0);
            expect(annotationMode(doc.samples[0]!.document)).toBe(mode);
            expect(annotationMode(doc)).toBe("overlay");
          } else {
            const got = res.findings.map((f) => [f.code, f.samples, f.values["value"]]);
            expect(got).toEqual([["allocation-value", ["practice"], "unknown"]]);
          }
        }

        const dupS =
          '<p id="shared">P</p><template id="f1" data-sample><h1 id="shared">1</h1></template><template id="f2" data-sample><h1 id="shared">2</h1></template>';
        expect((yield* c.chk(J.inMain(dupS))).status).toBe(0);

        const nFx = [
          {
            kind: "comment",
            id: "aabb0011",
            author: "agent",
            text: 'R:\n\n<table id="results"><tr><td>Ok</td></tr></table>',
          },
          {
            kind: "reply",
            parent: "aabb0011",
            author: "agent",
            revision: 1,
            text: 'L:\n\n<pre id="log">Ready\nDone</pre>',
          },
        ];
        const fx = `<script id="fx" type="application/json">${JSON.stringify(nFx)}</script><template id="practice" data-sample data-sample-events="fx"><h1 id="child">C</h1></template>`;
        expect((yield* c.chk(J.inMain(fx))).status).toBe(0);

        const msgW =
          'W\n\n<lf-group id="m-ask" label="R">\n<h2 id="m-ask-h">R</h2><lf-options id="message-widget"><lf-option id="m-opt">E</lf-option></lf-options></lf-group>';
        const aCases: Array<readonly [Record<string, string> | null, boolean, string]> =
          [
            [{ element: "outer-only" }, false, "no element id 'outer-only'"],
            [
              { element: "child", quote: "Words only in the parent" },
              true,
              "finds 'Words only in the parent' nowhere in #child",
            ],
            [{ element: "child", quote: "Child passage" }, true, ""],
            [{ element: "message-widget" }, true, ""],
            [null, true, ""],
          ];
        for (const [anchor, valid, complaint] of aCases) {
          const q = { kind: "comment", text: "Q", ...(anchor ? { anchor } : {}) };
          const hist = [{ kind: "comment", author: "agent", text: msgW }, q];
          const b = `<p id="outer-only">Words only in the parent</p><script id="fx" type="application/json">${JSON.stringify(hist)}</script><template id="practice" data-sample data-sample-events="fx"><h1>S</h1><p id="child">Child passage</p></template>`;
          const res = yield* c.chk(J.inMain(b));
          const text = res.findings.map((f) => f.text).join("\n");
          expect(res.status === 0, text).toBe(valid);
          if (!valid)
            expect(res.findings.some((f) => f.samples?.includes("practice"))).toBe(
              true,
            );
          if (complaint) expect(text).toContain(complaint);
        }

        yield* c.writeHtml(TEST_PAGE);
        const pOpts = { contract: "parent", tag: "lf-parent-data" };
        const cOpts = { contract: "child", tag: "lf-child-data", activate: false };
        yield* J.declareDataInput(c.pageDir, "shared", { type: "string" }, pOpts);
        const withParent = yield* c.fs.readFileString(`${c.pageDir}/index.html`);
        yield* J.declareDataInput(c.pageDir, "shared", { type: "number" }, cOpts);
        const childS =
          '<template id="practice" data-sample><lf-child-data id="test-data" source="shared"></lf-child-data></template>';
        expect((yield* c.chk(J.inMain(childS, withParent))).status).toBe(0);
        yield* cmdDataSet(c.pageDir, "shared", "parent value");
        expect((yield* c.check()).status).toBe(0);
        const reg = yield* J.candidateReg(c.pageDir);
        const src = yield* readSource(c.pageDir, "shared", reg);
        expect(src && payloadError("shared", "child", src.value, reg) !== null).toBe(
          true,
        );
        expect((yield* J.readContracts(c.pageDir))["shared"]).toBe("parent");
      }),
    ));

  it("limits sample thread resolution to seeded thread ids, including nested samples", async () => {
    for (const [seeded, avail, nested] of [
      [false, true, false],
      [true, false, false],
      [false, true, true],
      [true, false, true],
    ] as const) {
      await J.withJourneyPage(`leaf-sample-th-${seeded}-${nested}-`, (c) =>
        Effect.gen(function* () {
          if (avail)
            yield* appendRawRecord(c.pageDir, {
              kind: "comment",
              id: "aabb0011",
              author: "user",
              revision: 1,
              attention: true,
              text: "Q",
            });
          const sel = seeded ? ' data-sample-threads="aabb0011"' : "";
          let child =
            '<lf-suggestion id="answer" resolves="aabb0011"><lf-new>Answer</lf-new></lf-suggestion>';
          if (nested)
            child = `<template id="nested" data-sample${sel}>${child}</template>`;
          const res = yield* c.chk(
            J.inMain(`<template id="practice" data-sample${sel}>${child}</template>`),
          );
          expect(res.status).toBe(0);
          if (!seeded) {
            const sp = nested ? ["practice", "nested"] : ["practice"];
            expect(res.findings.map((f) => [f.code, f.samples])).toEqual([
              ["unknown-thread", sp],
            ]);
          }
        }),
      );
    }
  });
});
