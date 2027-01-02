/**
 * Behavioral contract tests for Codex delivery, hooks, transcript confirmation,
 * embedded App Server turns, dialog tracking, and the `makeOffers`/`runAdapter`
 * state machine (`server/agents/codex.ts`, `codex-adapter.ts`, `codex-observer.ts`,
 * `codex-transcript.ts`, `hook-transport.ts`, `hooks.ts`, `delivery.ts`).
 *
 * Covers what `server/integration/codex-adapter.test.ts` and
 * `server/agents/hooks.test.ts` leave out. Runs deterministically with `TestClock`, fake
 * `ChildProcessSpawner`, and fake local Unix App Server.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Clock,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Schedule,
  Scope,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { prepareCodexDelivery } from "../../worker/server/agent";
import { startMockUnixAppServer } from "../../worker/server/test-fixtures";
import type { MockAppServerSocket } from "./app-server-test-helpers";
import { cmdClaim } from "../pages/hosting";
import { FileLock } from "../platform/file-lock";
import { isDarwin } from "../platform/fs-ops";
import { Leases, readLeaseRecord } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { readEnv } from "../platform/util";
import { withActivatedPage } from "../records/activation";
import { writeRefusal } from "../records/admission";
import { acknowledged, type EventRecord, readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { withPageTransaction } from "../records/transaction";
import { type RevisionCache } from "../source/revisions";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { tellAgent } from "./agent-queue";
import { Claims } from "./claims";
import { needsTurn, recordTaken } from "./codex";
import {
  ensureAdapter,
  makeOffers,
  type OffersHandle,
  runAdapter,
} from "./codex-adapter";
import {
  Delivery,
  type DeliveryPayload,
  deliveryPointerXml,
  inlineContext,
  inlineDelivery,
  pointerContext,
  pointedDeliveryId,
} from "./delivery";
import {
  runCodexHookWithOverrides,
  withCollectedFindings,
} from "./delivery-codex-test-helpers";
import { CODEX_SPEC } from "./harnesses/codex";
import { fitsHookContext, type HarnessInstance, Harnesses } from "./harnesses/index";
import { HookTransport } from "./hook-transport";
import { Hooks } from "./hooks";
import {
  checkoutProvenance,
  makeAgentTestLayer,
  makeMockSpawner,
  type MockCommandResult,
} from "./test-helpers";
import { Presence } from "./presence";
import { Reconnect } from "./reconnect";
import {
  LIFECYCLE_SUFFIX,
  SESSION_LIFECYCLE,
  SESSION_STATE,
  STATE_SUFFIX,
  type SessionOwner,
} from "./schemas";
import { isTurnClosed, isTurnOpen, Sessions } from "./sessions";
import { Thread } from "./thread";
import { Wake } from "./wake";
import { cmdWait } from "./watch";

type Rec = Readonly<Record<string, unknown>>;

const BASE_TIME_MS = 1_780_000_000_000;
const SESSION_ID = "codex-thread";
const CODEX_HARNESS: HarnessInstance = {
  name: "codex",
  session: SESSION_ID,
  agent: "Codex",
};
const LONG_INPUT = `Long input\n${"漢".repeat(4000)}`;
const utf8Encoder = new TextEncoder();

const PAGE = `<!doctype html>
<html lang="en"><head><title>t</title></head><body><main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <lf-group id="plan-choice-decision" label="Which plan?">
    <lf-options id="plan-choice" settled>
      <lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>
      <lf-option id="backfill-first" label="Backfill first"><strong>Backfill first</strong> Verify.</lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main></body></html>`;

const DRAFT_PAGE = PAGE.replace(
  "</section>",
  '<lf-draft id="letter"><pre>Pay by 8 January.</pre></lf-draft></section>',
);

const captureQueueSpawner = (ids: Array<string>, onCall?: () => void) =>
  makeMockSpawner((_cmd, args) =>
    Effect.sync(() => {
      if (args[0] === "queue" && args[1] === "--thread") {
        onCall?.();
        const id = pointedDeliveryId(args[4] ?? "");
        if (id !== undefined) ids.push(id);
      }
      return { exitCode: 0 };
    }),
  );

const makeCodexLayer = (
  env: Record<string, string | undefined>,
  options?: {
    readonly onSpawn?: (
      command: string,
      args: ReadonlyArray<string>,
    ) => Effect.Effect<MockCommandResult>;
    readonly codexAncestry?: boolean;
  },
) =>
  makeAgentTestLayer(env, {
    ...(options?.codexAncestry
      ? {
          proc: Layer.mock(ProcessInfo)({
            pidAlive: (pid) => Effect.succeed(pid === process.pid),
            processInfo: () => Effect.undefined,
            ancestry: () => Effect.succeed([{ pid: process.pid, name: "codex" }]),
            processArgv: () => Effect.succeed(["codex"]),
          }),
        }
      : {}),
    ...(options?.onSpawn !== undefined
      ? {
          spawner: Layer.effect(
            ChildProcessSpawner.ChildProcessSpawner,
            Effect.map(ChildProcessSpawner.ChildProcessSpawner, (real) =>
              makeMockSpawner(options.onSpawn!, real),
            ),
          ).pipe(Layer.provide(BunServices.layer)),
        }
      : {}),
  });

const hookPromptXml = (reason: string) =>
  `<hook_prompt hook_run_id="stop:0">${reason.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")}</hook_prompt>`;

const hookContext = (output: string): string => {
  const parsed = JSON.parse(output) as Rec;
  return "decision" in parsed
    ? String(parsed["reason"] ?? "")
    : String((parsed["hookSpecificOutput"] as Rec)["additionalContext"] ?? "");
};

const batchEvs = (b: Rec) => b["events"] as ReadonlyArray<Rec>;

const inlinedPayload = (ctx: string): Rec => {
  const found = inlineDelivery(ctx);
  assert.isDefined(found, `expected inline delivery in: ${ctx.slice(0, 200)}`);
  return found![0];
};

const inlinedIds = (output: string): ReadonlyArray<string> =>
  batchEvs(
    (inlinedPayload(hookContext(output))["batches"] as ReadonlyArray<Rec>)[0]!,
  ).map((e) => String(e["id"]));

const pointedId = (ctx: string): string => {
  const id = pointedDeliveryId(ctx);
  assert.isDefined(id, `expected delivery pointer in: ${ctx.slice(0, 200)}`);
  return id!;
};

const makeRollout = (path: string, session = SESSION_ID) => {
  const write = (kind: string, payload: Rec) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(
        path,
        `${JSON.stringify({ timestamp: DateTime.formatIso(yield* DateTime.now), type: kind, payload })}\n`,
        { flag: "a" },
      );
    });
  return {
    path,
    init: write("session_meta", { id: session }),
    write,
    started: (turn: string) =>
      write("event_msg", { type: "task_started", turn_id: turn }),
    completed: (turn: string) =>
      write("event_msg", { type: "task_complete", turn_id: turn }),
    aborted: (turn: string) =>
      write("event_msg", { type: "turn_aborted", turn_id: turn }),
    hooked: (output: string) => {
      const parsed = JSON.parse(output) as Rec;
      const stopped = "decision" in parsed;
      const text = stopped
        ? hookPromptXml(String(parsed["reason"]))
        : String((parsed["hookSpecificOutput"] as Rec)["additionalContext"]);
      return write("response_item", {
        type: "message",
        role: stopped ? "user" : "developer",
        content: [{ type: "input_text", text }],
      });
    },
    toolOutput: (turn: string, output: string) =>
      write("event_msg", {
        type: "item_completed",
        thread_id: session,
        turn_id: turn,
        item: {
          type: "FunctionCallOutput",
          id: `fco_${turn}`,
          name: "leaf_delivery",
          output,
        },
      }),
  };
};

const pickupsOf = (pageDir: string) =>
  readEvents(pageDir).pipe(
    Effect.map((events) =>
      events
        .filter((e) => e.kind === "delivery")
        .map(
          (e) =>
            [
              e["phase"],
              // A queued one names the turn before the one it waits for.
              e["phase"] === "queued" ? null : (e["turn"] ?? null),
              e["events"] as ReadonlyArray<string>,
            ] as const,
        ),
    ),
  );

const ackSeqOf = (pageDir: string) =>
  readEvents(pageDir).pipe(Effect.map(acknowledged));

const append = (pageDir: string, ev: Rec) =>
  withPageTransaction(pageDir, {}, (txn) => txn.appendAdmitted(ev)).pipe(
    Effect.map((r) => r.record),
  );

const embeddedHarness = (
  session = "hosted-thread",
  pid = process.pid,
): HarnessInstance => ({
  name: "embedded",
  session,
  agent: "Leaf guide",
  appServerPid: pid,
});

const prepareEmbeddedDelivery = (pageDir: string, harness: HarnessInstance) =>
  prepareCodexDelivery(pageDir, harness).pipe(Effect.map((r) => r.payload));

const deliveryOwedIds = (payload: DeliveryPayload) =>
  payload.batches.flatMap((b) =>
    b.events.filter((e) => "answer" in e).map((e) => String(e["id"])),
  );

const createPage = (pageDir: string, html = PAGE) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const canonical = yield* canonicalPath(pageDir);
    yield* fs.makeDirectory(canonical, { recursive: true });
    yield* fs.writeFileString(pathService.join(canonical, EVENTS_FILE), "");
    yield* fs.writeFileString(
      pathService.join(canonical, "layer.json"),
      JSON.stringify({
        format: `leaf-layer/${KERNEL_PROTOCOL}`,
        packages: ["default"],
      }),
    );
    yield* fs.writeFileString(pathService.join(canonical, "index.html"), html);
    yield* withActivatedPage(canonical, ({ activation }) =>
      Effect.sync(() => assert.isNull(activation.error)),
    );
    return canonical;
  });

interface TaskEnv {
  readonly dir: string;
  readonly pageDir: string;
  readonly stateHome: string;
  readonly rollout: ReturnType<typeof makeRollout>;
  readonly queued: Array<string>;
  readonly claimPage: (
    page: string,
    acq: string,
    session?: string,
  ) => Effect.Effect<void, unknown>;
  readonly comment: (
    text?: string,
    dir?: string,
  ) => Effect.Effect<EventRecord, unknown>;
  readonly saveDraft: (
    words: string,
    dir?: string,
  ) => Effect.Effect<EventRecord, unknown>;
  readonly hook: (
    event: string,
    turn?: string | null,
    extra?: Rec,
  ) => Effect.Effect<string, unknown>;
  readonly begin: (turn?: string, prompt?: string) => Effect.Effect<string, unknown>;
  readonly adapterStep: () => Effect.Effect<boolean, unknown>;
  readonly offers: () => OffersHandle;
  readonly restartAdapter: () => void;
  readonly stopAdapterLease: Effect.Effect<void>;
}

const withCodexTask = <A, E, R>(
  options: {
    readonly html?: string;
    readonly env?: Record<string, string | undefined>;
    readonly claim?: boolean;
    readonly owner?: SessionOwner;
    readonly onSpawn?: (
      command: string,
      args: ReadonlyArray<string>,
    ) => Effect.Effect<MockCommandResult>;
    readonly codexAncestry?: boolean;
  },
  use: (t: TaskEnv) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "leaf-cx-contract-" }),
    );
    const stateHome = pathService.join(dir, "state");
    const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
    const queued: Array<string> = [];

    const defaultOnSpawn = (command: string, args: ReadonlyArray<string>) =>
      Effect.sync(() => {
        if (command === "codex" && args[0] === "queue" && args[1] === "--thread") {
          const id = pointedDeliveryId(args[4] ?? "");
          if (id !== undefined) queued.push(id);
          return { exitCode: 0, stdout: "queued\n" };
        }
        return { exitCode: 0 };
      });

    const layer = makeCodexLayer(
      { XDG_STATE_HOME: stateHome, CODEX_THREAD_ID: SESSION_ID, ...options.env },
      {
        onSpawn: options.onSpawn ?? defaultOnSpawn,
        codexAncestry: options.codexAncestry ?? true,
      },
    );

    return yield* Effect.gen(function* () {
      const claims = yield* Claims;
      const sessions = yield* Sessions;
      const hooks = yield* Hooks;
      const presence = yield* Presence;
      const delivery = yield* Delivery;
      const leases = yield* Leases;
      const home = yield* StateHome;

      yield* createPage(pageDir, options.html ?? PAGE);
      const rollout = makeRollout(pathService.join(dir, "rollout.jsonl"));
      yield* rollout.init;

      const claimPage = (page: string, acq: string, session = SESSION_ID) =>
        Effect.gen(function* () {
          const cur = yield* sessions.readLifecycle(session);
          const lc =
            cur !== null && cur.endedAt === null && cur.owner.kind !== "unowned"
              ? cur
              : yield* sessions.ensure(session, { kind: "pid", pid: process.pid });
          yield* claims.publish(page, {
            page,
            ts: lc.beganAt,
            id: session,
            generation: lc.generation,
            acquisition: acq,
            harness: "codex",
            agent: "Codex",
            cwd: dir,
          });
        });

      const adapterScope = yield* Scope.fork(yield* Scope.Scope);
      if (options.claim !== false) {
        if (options.owner?.kind === "codex-chat") {
          yield* sessions.syncTranscriptTurn(SESSION_ID, rollout.path);
        }
        yield* sessions.ensure(
          SESSION_ID,
          options.owner ?? { kind: "pid", pid: process.pid },
        );
        yield* claimPage(pageDir, "acq-codex");
        yield* sessions.closeTurn(SESSION_ID);
        yield* sessions.syncTranscriptTurn(SESSION_ID, rollout.path);
        const provenance = yield* checkoutProvenance;
        yield* leases
          .supersede(home.sessionLeasePath(SESSION_ID, "wait"), {
            ...provenance,
            protocol: KERNEL_PROTOCOL,
          })
          .pipe(Scope.provide(adapterScope));
      }

      const provide = Effect.provideContext(
        yield* Effect.context<
          | FileSystem.FileSystem
          | Path.Path
          | FileLock
          | RevisionCache
          | Claims
          | Sessions
          | Harnesses
          | Presence
          | Delivery
          | Wake
          | ChildProcessSpawner.ChildProcessSpawner
        >(),
      );
      let offers = makeOffers("codex", CODEX_HARNESS);
      const restartAdapter = () => {
        offers = makeOffers("codex", CODEX_HARNESS);
      };
      const adapterStep = () =>
        provide(
          Effect.gen(function* () {
            let waits = false;
            const held = yield* claims.held(SESSION_ID);
            for (const { claim } of held) {
              const pageWaits = yield* withPageTransaction(claim.page, {}, (txn) =>
                Effect.gen(function* () {
                  const reading = yield* presence.readWork(txn.pageDir, txn.events);
                  return needsTurn(
                    txn.events,
                    yield* delivery.deliverable(txn, { reading }),
                    reading.work,
                    SESSION_ID,
                  );
                }),
              ).pipe(Effect.orElseSucceed(() => false));
              if (pageWaits) waits = true;
            }
            return yield* offers.step(
              waits,
              held.map(({ claim }) => claim.page),
            );
          }),
        );

      const comment = (text = "Use the shorter title", target = pageDir) =>
        provide(append(target, { kind: "comment", author: "user", revision: 1, text }));
      const saveDraft = (words: string, target = pageDir) =>
        provide(
          append(target, {
            kind: "action",
            author: "user",
            revision: 1,
            widget: "letter",
            verb: "edit",
            detail: { value: words },
          }),
        );
      const hook = (
        event: string,
        turn: string | null = "user-turn",
        extra: Rec = {},
      ) =>
        Effect.gen(function* () {
          const lc = yield* sessions.readLifecycle(SESSION_ID);
          const out: Array<string> = [];
          yield* hooks.cmdHook(
            "codex",
            {
              hook_event_name: event,
              session_id: SESSION_ID,
              ...(turn !== null ? { turn_id: turn } : {}),
              ...(lc?.transcriptPath !== undefined
                ? { transcript_path: lc.transcriptPath }
                : {}),
              ...extra,
            },
            { emit: (line) => Effect.sync(() => void out.push(line)) },
          );
          return out.join("\n");
        });
      const begin = (turn = "user-turn", prompt?: string) =>
        provide(rollout.started(turn)).pipe(
          Effect.andThen(hook("UserPromptSubmit", turn, prompt ? { prompt } : {})),
        );

      return yield* use({
        dir,
        pageDir,
        stateHome,
        rollout,
        queued,
        claimPage,
        comment,
        saveDraft,
        hook,
        begin,
        adapterStep,
        offers: () => offers,
        restartAdapter,
        stopAdapterLease: Scope.close(adapterScope, Exit.void),
      });
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

const nearCodexLimitText = (pageDir: string, headroom = 40) =>
  Effect.gen(function* () {
    const delivery = yield* Delivery;
    const limit = CODEX_SPEC.hookContextBytes!;
    return yield* withPageTransaction(pageDir, {}, (txn) =>
      Effect.gen(function* () {
        const probe: EventRecord = {
          id: "00000000",
          seq: (txn.events.at(-1)?.seq ?? 0) + 1,
          ts: "2026-11-30T12:00:00.000Z",
          kind: "comment",
          author: "user",
          attention: true,
          revision: 1,
          text: "",
        };
        const batch = yield* delivery.batchData(
          pageDir,
          { ...txn, events: [...txn.events, probe] },
          [probe],
        );
        const bytes = utf8Encoder.encode(
          inlineContext({ id: "0".repeat(16), batches: [batch] }),
        ).byteLength;
        return "x".repeat(Math.max(1, limit - bytes - headroom));
      }),
    );
  });

// ============================================================================
// 1. Saved drafts, embedded/hosted turns & delivery retirement
// ============================================================================

describe("codex adapter contracts — drafts, hosted/embedded turns & retirement", () => {
  it.live(
    "gates saved drafts on wakeable input, gives them no workflow, and preserves them across comments",
    () =>
      withCodexTask({ html: DRAFT_PAGE }, (t) =>
        Effect.gen(function* () {
          const delivery = yield* Delivery;
          const offered = () =>
            t
              .hook("PostToolUse")
              .pipe(Effect.map((out) => (out === "" ? [] : inlinedIds(out))));

          yield* t.saveDraft("Pay by 13 January.");
          const saved = yield* t.saveDraft("Pay by 15 January.");
          assert.isFalse(yield* t.adapterStep());
          assert.deepStrictEqual(t.queued, []);
          assert.deepStrictEqual(inlinedIds(yield* t.begin()), [saved.id]);
          assert.deepStrictEqual(yield* offered(), []);
          assert.deepStrictEqual(
            yield* withPageTransaction(t.pageDir, {}, (txn) =>
              delivery.deliverable(txn),
            ),
            [],
          );

          const asked1 = yield* t.comment("Please send it.");
          assert.deepStrictEqual(yield* offered(), [asked1.id]);
          const later = yield* t.saveDraft("Pay by 17 January.");
          assert.deepStrictEqual(yield* offered(), []);
          const asked2 = yield* t.comment("And this one.");
          assert.deepStrictEqual(yield* offered(), [later.id, asked2.id]);

          const host = embeddedHarness("hosted");
          yield* withPageTransaction(t.pageDir, {}, (txn) =>
            delivery.recordAck(txn, txn.events.at(-1)!.seq),
          );
          yield* t.saveDraft("Pay by 19 January.");
          assert.include(
            (yield* prepareEmbeddedDelivery(t.pageDir, host)).batches[0]!.events.map(
              (e) => String(e["id"]),
            ),
            asked2.id,
          );

          const page2 = yield* createPage(`${t.dir}/page2`, DRAFT_PAGE);
          const s2 = yield* t.saveDraft("Pay by 13 January.", page2);
          const a2 = yield* t.comment("Please send it.", page2);
          assert.deepStrictEqual(
            yield* recordTaken(
              yield* prepareEmbeddedDelivery(page2, host),
              "hosted",
              null,
            ),
            [page2],
          );
          assert.deepStrictEqual(yield* pickupsOf(page2), [
            ["queued", null, [s2.id, a2.id]],
          ]);
          const wf = (yield* (yield* Presence).readWork(
            page2,
            yield* readEvents(page2),
          )).work.durable.workflows.find((w) => w.input === s2.id);
          assert.isUndefined(wf);
          const again = yield* t.comment("Please send it.", page2);
          assert.deepStrictEqual(
            (yield* withPageTransaction(page2, {}, (txn) =>
              delivery.deliverable(txn),
            )).map((e) => e.id),
            [s2.id, a2.id, again.id],
          );
        }),
      ),
  );

  it.live(
    "handles hosted mid-run hooks, hook-vs-host transcript race, already-answered comments, and restarted App Server",
    () =>
      withCodexTask({ claim: false }, (t) =>
        Effect.gen(function* () {
          const sessions = yield* Sessions;
          const hooks = yield* Hooks;
          const host = embeddedHarness("hosted-thread");
          const hostHook = (event: string, extra: Rec = {}) =>
            Effect.gen(function* () {
              const out: Array<string> = [];
              yield* hooks.cmdHook(
                "codex",
                {
                  hook_event_name: event,
                  session_id: "hosted-thread",
                  turn_id: "app-turn",
                  ...extra,
                },
                { emit: (l) => Effect.sync(() => void out.push(l)) },
              );
              return out.join("\n");
            });

          // 1. Mid-run PostToolUse & Stop deliver later comment into running hosted turn.
          for (const h of ["PostToolUse", "Stop"] as const) {
            const p = yield* createPage(`${t.dir}/hosted-${h}`);
            yield* t.comment("make this editable", p);
            const prompt = yield* prepareEmbeddedDelivery(p, host);
            yield* sessions.promptTurn("hosted-thread", "app-turn");
            yield* recordTaken(prompt, "hosted-thread", "app-turn");
            const later = yield* t.comment("and keep the colors", p);
            assert.deepStrictEqual(inlinedIds(yield* hostHook(h)), [later.id]);
            yield* sessions.endSession("hosted-thread");
          }

          // 2. Hook beating host's recordTaken confirms via leaf_delivery tool output once.
          const pRace = yield* createPage(`${t.dir}/hosted-race`);
          const asked = yield* t.comment("make this editable", pRace);
          const started = yield* prepareEmbeddedDelivery(pRace, host);
          yield* sessions.promptTurn("hosted-thread", "app-turn");
          const rr = makeRollout(`${t.dir}/race.jsonl`, "hosted-thread");
          yield* rr.init;
          yield* rr.started("app-turn");
          yield* rr.toolOutput("app-turn", inlineContext(started));
          assert.strictEqual(
            yield* hostHook("PostToolUse", { transcript_path: rr.path }),
            "",
          );
          assert.deepStrictEqual(yield* pickupsOf(pRace), [
            ["opened", "app-turn", [asked.id]],
          ]);
          assert.strictEqual(yield* ackSeqOf(pRace), asked.seq);
          assert.deepStrictEqual(
            yield* recordTaken(started, "hosted-thread", "app-turn"),
            [pRace],
          );
          assert.deepStrictEqual(yield* pickupsOf(pRace), [
            ["opened", "app-turn", [asked.id]],
          ]);
          yield* sessions.endSession("hosted-thread");

          // 3. Hosted turn skips already-answered comment while keeping page error.
          const pAns = yield* createPage(`${t.dir}/hosted-answered`);
          yield* t.comment("make this editable", pAns);
          const p1 = yield* prepareEmbeddedDelivery(pAns, host);
          yield* sessions.promptTurn("hosted-thread", "app-turn");
          yield* recordTaken(p1, "hosted-thread", "app-turn");
          const pageErr = yield* append(pAns, {
            kind: "error",
            author: "page",
            revision: 1,
            text: "a widget threw",
          });
          const answered = yield* t.comment("and keep the colors", pAns);
          const unanswered = yield* t.comment("and the font", pAns);
          const ansBatch = (
            inlinedPayload(hookContext(yield* hostHook("PostToolUse")))[
              "batches"
            ] as ReadonlyArray<Rec>
          )[0]!;
          const ansRef = String(
            (batchEvs(ansBatch).find((e) => e["id"] === answered.id)!["answer"] as Rec)[
              "ref"
            ],
          );
          yield* (yield* Thread).postAnswer(ansRef, { text: "Done." });
          yield* sessions.closeTurn("hosted-thread");
          const newest = yield* t.comment("and the header", pAns);
          const following = yield* prepareEmbeddedDelivery(pAns, host);
          assert.deepStrictEqual(deliveryOwedIds(following), [
            unanswered.id,
            newest.id,
          ]);
          assert.include(
            following.batches[0]!.events.map((e) => String(e["id"])),
            pageErr.id,
          );

          // 4. Restarted App Server (previous owner dead pid) takes thread over with unread input.
          const pRestart = yield* createPage(`${t.dir}/hosted-restart`);
          yield* sessions.endSession("hosted-thread");
          yield* t.comment("make this editable", pRestart);
          const rp1 = yield* prepareEmbeddedDelivery(pRestart, host);
          yield* sessions.promptTurn("hosted-thread", "app-turn");
          yield* recordTaken(rp1, "hosted-thread", "app-turn");
          const unread = yield* t.comment("and keep the colors", pRestart);
          yield* hostHook("PostToolUse");
          yield* sessions.closeTurn("hosted-thread");
          const home = yield* StateHome;
          const lc = (yield* sessions.readLifecycle("hosted-thread"))!;
          yield* SESSION_LIFECYCLE.write(
            home.sessionFile("hosted-thread", LIFECYCLE_SUFFIX),
            { ...lc, owner: { kind: "app-server", pid: 999_999 } },
          );
          const newest2 = yield* t.comment("now the footer", pRestart);
          assert.deepStrictEqual(
            deliveryOwedIds(yield* prepareEmbeddedDelivery(pRestart, host)),
            [unread.id, newest2.id],
          );
          assert.isTrue(
            yield* (yield* Claims).isActive(yield* (yield* Claims).read(pRestart)),
          );
        }),
      ),
  );

  it.live(
    "preserves embedded durability, steered turn sharing, repeated starts, failed-start retries, and complete log-order batches",
    () =>
      withCodexTask({ claim: false }, (t) =>
        Effect.gen(function* () {
          const sessions = yield* Sessions;
          const delivery = yield* Delivery;
          const presence = yield* Presence;
          const threadSvc = yield* Thread;
          const host = embeddedHarness("hosted-thread");

          // 1. Durability & idempotent retry of recordTaken + steered turn sharing.
          const asked = yield* t.comment("make this editable");
          const prompt = yield* prepareEmbeddedDelivery(t.pageDir, host);
          yield* sessions.promptTurn("hosted-thread", "app-turn");
          const failing = Delivery.of({
            ...delivery,
            recordPickup: () =>
              Effect.fail(new RefusedError({ reason: "page storage unavailable" })),
          });
          assert.deepStrictEqual(
            yield* recordTaken(prompt, "hosted-thread", "app-turn").pipe(
              Effect.provideService(Delivery, failing),
            ),
            [],
          );
          assert.strictEqual(yield* ackSeqOf(t.pageDir), 0);
          for (let i = 0; i < 2; i += 1)
            assert.deepStrictEqual(
              yield* recordTaken(prompt, "hosted-thread", "app-turn"),
              [t.pageDir],
            );

          const claim = (yield* (yield* Claims).read(t.pageDir))!;
          assert.deepStrictEqual(
            [claim.claim.id, claim.claim.harness, claim.session?.owner],
            ["hosted-thread", "embedded", { kind: "app-server", pid: process.pid }],
          );
          assert.deepStrictEqual(yield* pickupsOf(t.pageDir), [
            ["opened", "app-turn", [asked.id]],
          ]);
          assert.strictEqual(yield* ackSeqOf(t.pageDir), asked.seq);
          const work1 = (yield* presence.readWork(
            t.pageDir,
            yield* readEvents(t.pageDir),
          )).work;
          assert.deepStrictEqual(
            [
              work1.activity.state,
              work1.activity.reason,
              work1.answers[0]?.handling,
              work1.answers[0]?.delivery_turn,
            ],
            ["running", null, true, "app-turn"],
          );

          const second = yield* t.comment("also change the title");
          yield* recordTaken(
            yield* prepareEmbeddedDelivery(t.pageDir, host),
            "hosted-thread",
            "app-turn",
          );
          const work2 = (yield* presence.readWork(
            t.pageDir,
            yield* readEvents(t.pageDir),
          )).work;
          assert.strictEqual(work2.activity.state, "running");
          assert.deepStrictEqual(work2.activity.counts, {
            running: 0,
            waiting: 2,
            stalled: 0,
            undelivered: 0,
          });
          for (const id of [asked.id, second.id]) {
            const wf = work2.workflows.find((w) => w.input === id)!;
            assert.deepStrictEqual(
              [wf.state, wf.reason, wf.delivered],
              ["waiting", null, true],
            );
          }

          // 2. Repeated start mints fresh id; failed start keeps file and retries cleanly.
          const pRep = yield* createPage(`${t.dir}/repeated`);
          const first = yield* t.comment("first", pRep);
          const d1 = yield* prepareEmbeddedDelivery(pRep, host);
          const d2 = yield* prepareEmbeddedDelivery(pRep, host);
          assert.notStrictEqual(d2.id, d1.id);
          assert.deepStrictEqual(
            d2.batches[0]!.events.map((e) => e["text"]),
            ["first"],
          );
          yield* threadSvc.postReply(
            pRep,
            { parent: first.id, responds: first.id },
            {
              text: "try again",
              identity: { agent: "Leaf guide", session: "website-agent" },
            },
          );
          const retryMsg = yield* t.comment("second", pRep);
          assert.deepStrictEqual(
            deliveryOwedIds(yield* prepareEmbeddedDelivery(pRep, host)),
            [retryMsg.id],
          );
          assert.isTrue(
            yield* (yield* FileSystem.FileSystem).exists(
              (yield* StateHome).deliveryPath(d1.id),
            ),
          );

          // 3. Complete batch in log order: action, settled comment, fresh comment, resolve.
          const pOrder = yield* createPage(
            `${t.dir}/log-order`,
            PAGE.replace(
              '<lf-options id="plan-choice" settled>',
              '<lf-options id="plan-choice" multiple>',
            ),
          );
          const actEv = yield* append(pOrder, {
            kind: "action",
            author: "user",
            revision: 1,
            widget: "plan-choice",
            verb: "choose",
            detail: { value: [] },
          });
          const settled = yield* t.comment("first", pOrder);
          yield* threadSvc.postReply(
            pOrder,
            { parent: settled.id, responds: settled.id },
            {
              text: "try again",
              identity: { agent: "Leaf guide", session: "website-agent" },
            },
          );
          const fresh = yield* t.comment("second", pOrder);
          const resolved: EventRecord = {
            seq: (yield* readEvents(pOrder)).length + 1,
            id: "res-0001",
            ts: "2026-06-01T12:00:00Z",
            kind: "resolve",
            author: "user",
            thread: settled.id,
            attention: true,
          };
          yield* withPageTransaction(pOrder, {}, (txn) =>
            txn.appendRecords([resolved]),
          );
          const evs = (yield* prepareEmbeddedDelivery(pOrder, host)).batches[0]!.events;
          assert.deepStrictEqual(
            evs.map((e) => e["id"]),
            [actEv.id, settled.id, fresh.id, resolved.id],
          );
          assert.isUndefined(evs[1]!["answer"]);
          assert.strictEqual((evs[2]!["answer"] as Rec)["responds"], fresh.id);
        }),
      ),
  );

  it.live(
    "retires deliveries only once their pages are gone, keeping foreign formats and pageless records",
    () =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const home = yield* StateHome;
          const gone = pathService.join(t.dir, "gone");
          const writeJson = (p: string, v: unknown) =>
            fs
              .makeDirectory(pathService.dirname(p), { recursive: true })
              .pipe(Effect.andThen(fs.writeFileString(p, JSON.stringify(v))));

          const keptPath = home.deliveryPath("000000000000000a");
          const retiredPath = home.deliveryPath("000000000000000b");
          const pagelessMissing = home.deliveryPath("0000000000000013");

          yield* writeJson(keptPath, {
            id: "000000000000000a",
            batches: [{ page: t.pageDir, events: [] }],
          });
          yield* writeJson(retiredPath, {
            id: "000000000000000b",
            batches: [{ page: gone, events: [] }],
          });
          yield* writeJson(pagelessMissing, { unexpected: true });

          assert.strictEqual(yield* (yield* Delivery).retireGoneDeliveries, 1);
          assert.isTrue(yield* fs.exists(keptPath));
          assert.isFalse(yield* fs.exists(retiredPath));
          assert.isTrue(yield* fs.exists(pagelessMissing));
        }),
      ),
  );
});

// ============================================================================
// 2. Ownership, `recordTaken`, adapter lifecycle & lease release
// ============================================================================

describe("codex adapter contracts — recordTaken ownership & adapter lifecycle", () => {
  it.live.each([
    ["restart", true, "took-it"],
    ["restart", true, null],
    ["transfer", false, "took-it"],
    ["transfer", false, null],
    ["end", false, "took-it"],
    ["end", false, null],
  ] as const)("recordTaken (%s, recorded=%s, turn=%s)", ([leaving, recorded, turn]) =>
    withCodexTask({}, (t) =>
      Effect.gen(function* () {
        const delivery = yield* Delivery;
        const sessions = yield* Sessions;
        const asked = yield* t.comment("Taken");
        const payload = yield* withPageTransaction(t.pageDir, {}, (txn) =>
          delivery
            .batchData(t.pageDir, txn, [asked])
            .pipe(Effect.flatMap((b) => delivery.recordDelivery([b]))),
        );
        if (leaving === "restart")
          yield* sessions.ensure(SESSION_ID, { kind: "pid", pid: process.ppid });
        else if (leaving === "transfer")
          yield* t.claimPage(t.pageDir, "acq-succ", "successor");
        else yield* sessions.endSession(SESSION_ID);

        assert.deepStrictEqual(
          yield* recordTaken(payload, SESSION_ID, turn),
          recorded ? [t.pageDir] : [],
        );
        assert.strictEqual(
          yield* ackSeqOf(t.pageDir),
          recorded && turn !== null ? asked.seq : 0,
        );
        assert.deepStrictEqual(
          yield* pickupsOf(t.pageDir),
          recorded ? [[turn !== null ? "opened" : "queued", turn, [asked.id]]] : [],
        );
      }),
    ),
  );

  it.live(
    "skips replaced pages in recordTaken, cleans up adapter log on exit, releases leases on unreachable queue, and preserves previous claim on failed cmdClaim",
    () =>
      withCodexTask({ claim: false }, (t) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const delivery = yield* Delivery;
          const fileLock = yield* FileLock;
          const home = yield* StateHome;

          // 1. Replaced page does not block sibling page in recordTaken.
          const replaced = yield* createPage(`${t.dir}/a-replaced`);
          const kept = yield* createPage(`${t.dir}/z-kept`);
          yield* sessions.ensure(SESSION_ID, { kind: "pid", pid: process.pid });
          const batches = [];
          let lastAsked!: EventRecord;
          for (const page of [replaced, kept]) {
            yield* t.claimPage(page, `acq-${pathService.basename(page)}`);
            lastAsked = yield* t.comment("Keep", page);
            batches.push(
              yield* withPageTransaction(page, {}, (txn) =>
                delivery.batchData(page, txn, [lastAsked]),
              ),
            );
          }
          const multi = yield* delivery.recordDelivery(batches);
          yield* fs.remove(replaced, { recursive: true });
          yield* createPage(replaced);
          yield* t.comment("new page", replaced);
          assert.deepStrictEqual(yield* recordTaken(multi, SESSION_ID, null), [kept]);
          assert.deepStrictEqual(yield* pickupsOf(replaced), []);
          assert.deepStrictEqual(yield* pickupsOf(kept), [
            ["queued", null, [lastAsked.id]],
          ]);

          // 2. Adapter retiring with no held pages removes codex.log and leaves unclaimed files.
          yield* claims.remove(replaced);
          yield* claims.remove(kept);
          const logPath = home.sessionCodexLogPath(SESSION_ID);
          yield* fs.makeDirectory(pathService.dirname(logPath), { recursive: true });
          yield* fs.writeFileString(logPath, "started\n");
          assert.strictEqual(yield* runAdapter(CODEX_HARNESS, "codex"), 0);
          assert.isFalse(yield* fs.exists(logPath));
          const entries = yield* fs.readDirectory(home.sessionsDir);
          assert.include(
            entries,
            pathService.basename(home.sessionLeasePath(SESSION_ID, "wait")),
          );
          for (const entry of entries)
            assert.isFalse(
              yield* fileLock.probeHeld(pathService.join(home.sessionsDir, entry)),
            );

          // 3. Unreachable queue refuses before taking .wait lease & failed `cmdClaim` preserves prior claim.
          yield* sessions.syncTranscriptTurn(SESSION_ID, t.rollout.path);
          yield* fs.makeDirectory(`${t.dir}/bin`, { recursive: true });
          yield* fs.writeFileString(
            `${t.dir}/bin/codex`,
            '#!/bin/sh\necho "queue unsupported" >&2\nexit 1\n',
            { mode: 0o755 },
          );
          const failLayer = makeCodexLayer(
            {
              XDG_STATE_HOME: t.stateHome,
              CODEX_THREAD_ID: SESSION_ID,
              PATH: `${t.dir}/bin`,
            },
            {
              codexAncestry: true,
              onSpawn: () =>
                Effect.succeed({ exitCode: 1, stderr: "queue unsupported\n" }),
            },
          );
          assert.include(
            (yield* ensureAdapter(CODEX_HARNESS, { publishClaim: Effect.void }).pipe(
              Effect.flip,
              Effect.provide(failLayer),
            )).message,
            "queue unsupported",
          );
          assert.isFalse(
            yield* fileLock.probeHeld(home.sessionLeasePath(SESSION_ID, "wait")),
          );

          const claimFailLayer = makeCodexLayer(
            {
              XDG_STATE_HOME: t.stateHome,
              CODEX_THREAD_ID: SESSION_ID,
              PATH: `${t.dir}/bin:${pathService.dirname(process.execPath)}:/usr/bin:/bin`,
            },
            { codexAncestry: true },
          );
          const prevLc = yield* sessions.ensure("previous", {
            kind: "pid",
            pid: process.pid,
          });
          yield* claims.publish(kept, {
            page: kept,
            ts: prevLc.beganAt,
            id: "previous",
            generation: prevLc.generation,
            acquisition: "acq-prev",
            harness: "claude-code",
            agent: "Claude",
            cwd: t.dir,
          });
          assert.include(
            (yield* cmdClaim(kept).pipe(Effect.flip, Effect.provide(claimFailLayer)))
              .message,
            "queue unsupported",
          );
          assert.strictEqual((yield* claims.read(kept))?.claim.id, "previous");
        }),
      ),
  );
});

// ============================================================================
// 3. Single-delivery tool hooks, crash/interrupt, Stop, pointers & races
// ============================================================================

describe("codex adapter contracts — hooks, crash/interrupt, pointers & races", () => {
  it.live.each(["UserPromptSubmit", "PostToolUse"] as const)(
    "hands input into the running turn once via %s and confirms from transcript",
    (deliveryHook) =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          if (deliveryHook !== "UserPromptSubmit") {
            yield* t.begin();
            assert.strictEqual(yield* t.hook("PostToolUse"), "");
          } else {
            yield* t.rollout.started("user-turn");
          }
          const asked = yield* t.comment("Keep the existing layout");
          assert.isFalse(yield* t.adapterStep());

          const out = yield* t.hook(deliveryHook);
          const env = inlinedPayload(hookContext(out));
          assert.strictEqual(env["ack"], "confirmed");
          assert.isNull(env["acknowledge"]);
          assert.deepStrictEqual(inlinedIds(out), [asked.id]);
          assert.deepStrictEqual(yield* pickupsOf(t.pageDir), [
            ["opened", "user-turn", [asked.id]],
          ]);
          assert.strictEqual(yield* ackSeqOf(t.pageDir), 0);

          assert.strictEqual(yield* t.hook("PostToolUse"), "");
          yield* t.rollout.hooked(out);
          assert.strictEqual(yield* t.hook("PostToolUse"), "");
          assert.strictEqual(yield* ackSeqOf(t.pageDir), asked.seq);
          yield* t.rollout.completed("user-turn");
          assert.isFalse(yield* t.adapterStep());
          assert.deepStrictEqual(t.queued, []);
        }),
      ),
  );

  it.effect.each([true, false])(
    "handles a turn left open by a crash after 20 minutes of silence (read=%s)",
    (read) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(BASE_TIME_MS);
        yield* withCodexTask({}, (t) =>
          Effect.gen(function* () {
            yield* t.begin();
            const asked = yield* t.comment();
            const out = yield* t.hook("PostToolUse");
            if (read) yield* t.rollout.hooked(out);
            assert.isFalse(yield* t.adapterStep());
            yield* TestClock.adjust("20 minutes");
            assert.strictEqual(yield* t.adapterStep(), !read);
            assert.strictEqual(yield* ackSeqOf(t.pageDir), read ? asked.seq : 0);
            assert.strictEqual(t.queued.length, read ? 0 : 1);
            assert.isFalse(yield* t.adapterStep());
          }),
        );
      }),
  );

  it.live.each([true, false])(
    "leaves only unread input to the user's prompt after an interrupted turn (read=%s)",
    (read) =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          yield* t.begin();
          const asked = yield* t.comment();
          const out = yield* t.hook("PostToolUse");
          if (read) yield* t.rollout.hooked(out);
          yield* t.rollout.aborted("user-turn");
          yield* t.hook("Interrupt");
          assert.isFalse(yield* t.adapterStep());
          assert.strictEqual(yield* ackSeqOf(t.pageDir), read ? asked.seq : 0);

          const presence = yield* Presence;
          const standing = readEvents(t.pageDir).pipe(
            Effect.flatMap((events) => presence.readWork(t.pageDir, events)),
            Effect.map(({ work }) => work.activity),
          );
          // Codex takes nothing until the user writes there, which the page asks for.
          const later = yield* t.comment("And the footer");
          assert.isFalse(yield* t.adapterStep());
          const held = yield* standing;
          assert.deepStrictEqual([held.presence, held.intervention], ["away", "nudge"]);

          assert.deepStrictEqual(inlinedIds(yield* t.begin("resumed")), [
            ...(read ? [] : [asked.id]),
            later.id,
          ]);
          assert.strictEqual((yield* standing).presence, "here");
        }),
      ),
  );

  it.live.each([true, false])(
    "reads from page whether an out-of-band answered comment still needs a turn (answered=%s)",
    (answered) =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          yield* t.begin();
          const asked = yield* t.comment();
          assert.isFalse(yield* t.adapterStep());
          if (answered)
            yield* (yield* Thread).postReply(
              t.pageDir,
              { parent: asked.id, responds: asked.id },
              { text: "Done." },
            );
          yield* t.rollout.completed("user-turn");
          yield* t.adapterStep();
          yield* t.adapterStep();
          assert.strictEqual(t.queued.length, answered ? 0 : 1);
          assert.deepStrictEqual(
            yield* pickupsOf(t.pageDir),
            answered ? [] : [["queued", null, [asked.id]]],
          );
        }),
      ),
  );

  it.live(
    "says on the page why Codex gave up on a turn, and wakes it for the next comment",
    () =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          const failed = (turn: string, message: string) =>
            t.rollout.write("event_msg", {
              type: "task_complete",
              turn_id: turn,
              error: { message, codex_error_info: "usage_limit_exceeded" },
            });
          const said = readEvents(t.pageDir).pipe(
            Effect.map((events) =>
              events
                .filter((e) => e.kind === "reply")
                .map((e) => [e.responds, e.failure, e.text]),
            ),
          );
          yield* t.begin();
          yield* t.rollout.completed("user-turn");

          // What a worker has in hand isn't the failing turn's.
          const inHand = yield* t.comment("Look into the footer");
          assert.isTrue(yield* t.adapterStep());
          yield* t.begin("worker-turn", deliveryPointerXml(t.queued.at(-1)!));
          yield* (yield* Delivery).cmdDeliveryRead(t.queued.at(-1)!);
          yield* append(t.pageDir, {
            kind: "task_status",
            author: "agent",
            agent: "Codex",
            session: SESSION_ID,
            item: inHand.id,
            state: "running",
            detail: "A worker is on it",
          });
          yield* t.rollout.completed("worker-turn");
          yield* t.adapterStep();

          // Codex gives up before it has read what its queue handed it.
          const first = yield* t.comment();
          assert.isTrue(yield* t.adapterStep());
          yield* t.begin("queued-turn", deliveryPointerXml(t.queued.at(-1)!));
          yield* failed("queued-turn", "Try again at 8 PM.");
          assert.isFalse(yield* t.adapterStep());
          const told = [
            first.id,
            "usage_limit_exceeded",
            "Codex couldn’t answer: Try again at 8 PM. Once that’s sorted, write again here.",
          ];
          assert.deepStrictEqual(yield* said, [told]);

          // The next comment wakes it. An adapter that restarts meanwhile reads the old
          // failure again, which isn't this comment's.
          const second = yield* t.comment("And now?");
          assert.isTrue(yield* t.adapterStep());
          t.restartAdapter();
          assert.isFalse(yield* t.adapterStep());
          assert.deepStrictEqual(yield* said, [told]);
          yield* t.begin("next-turn", deliveryPointerXml(t.queued.at(-1)!));
          yield* (yield* Delivery).cmdDeliveryRead(t.queued.at(-1)!);
          yield* t.hook("PostToolUse", "next-turn");
          yield* failed("next-turn", "403 Forbidden: <html><style>");
          assert.isFalse(yield* t.adapterStep());
          const [, again] = yield* said;
          assert.strictEqual(again?.[0], second.id);
          assert.include(
            String(again?.[2]),
            "403 Forbidden: &lt;html&gt;&lt;style&gt;",
          );
        }),
      ),
  );

  it.live("hands over again, to be answered, a pick that Codex gave up on", () =>
    withCodexTask({ html: PAGE.replace(" settled", "") }, (t) =>
      Effect.gen(function* () {
        const failed = (turn: string) =>
          t.rollout
            .write("event_msg", {
              type: "task_complete",
              turn_id: turn,
              error: { message: "Limit.", codex_error_info: "usage_limit_exceeded" },
            })
            .pipe(Effect.andThen(t.adapterStep()));
        const failures = pickupsOf(t.pageDir).pipe(
          Effect.map((all) => all.filter(([phase]) => phase === "failed").length),
        );
        const owed = Effect.gen(function* () {
          const events = yield* readEvents(t.pageDir);
          const { work } = yield* (yield* Presence).readWork(t.pageDir, events);
          return work.answers.map((e) => e.input);
        });
        const answerOf = (batch: Rec, id: string) =>
          (batchEvs(batch).find((e) => e["id"] === id)?.["answer"] as Rec)?.["kind"];

        const pick = yield* append(t.pageDir, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "plan-choice",
          verb: "choose",
          detail: { value: ["flag-first"] },
        });
        yield* t.adapterStep();
        yield* t.begin("one", deliveryPointerXml(t.queued.at(-1)!));
        yield* failed("one");
        assert.deepStrictEqual([yield* failures, yield* owed], [1, []]);

        // The user's prompt in the terminal carries it, and that turn fails too.
        const prompted = inlinedPayload(hookContext(yield* t.begin("two", "go on")));
        assert.strictEqual(
          answerOf((prompted["batches"] as ReadonlyArray<Rec>)[0]!, pick.id),
          "status",
        );
        assert.deepStrictEqual(yield* owed, [pick.id]);
        yield* failed("two");
        assert.deepStrictEqual([yield* failures, yield* owed], [2, []]);

        // So does their next comment.
        const comment = yield* t.comment();
        yield* t.adapterStep();
        yield* t.begin("three", deliveryPointerXml(t.queued.at(-1)!));
        const read = yield* (yield* Delivery).cmdDeliveryRead(t.queued.at(-1)!);
        assert.strictEqual(answerOf(read.batches[0]! as Rec, pick.id), "status");
        assert.sameMembers(yield* owed, [pick.id, comment.id]);

        // Esc on a prompt of their own isn't about the pick.
        yield* t.rollout.completed("three");
        yield* t.adapterStep();
        yield* t.begin("five", "something else");
        yield* t.rollout.aborted("five");
        yield* t.adapterStep();
        yield* t.begin("six", "and go on");
        yield* t.rollout.completed("six");
        assert.isFalse(yield* t.adapterStep());
      }),
    ),
  );

  it.live("says why Codex gave up before Leaf recorded what it queued", () =>
    Effect.gen(function* () {
      let giveUp: Effect.Effect<void> = Effect.void;
      yield* withCodexTask(
        {
          onSpawn: (_command, args) =>
            (args[1] === "--thread" ? giveUp : Effect.void).pipe(
              Effect.as({ exitCode: 0 }),
            ),
        },
        (t) =>
          Effect.gen(function* () {
            giveUp = t.rollout.started("fast-turn").pipe(
              Effect.andThen(
                t.rollout.write("event_msg", {
                  type: "task_complete",
                  turn_id: "fast-turn",
                  error: {
                    message: "Limit.",
                    codex_error_info: "usage_limit_exceeded",
                  },
                }),
              ),
              Effect.andThen(Effect.sleep("5 millis")),
              Effect.provide(BunServices.layer),
              Effect.orDie,
            );
            const asked = yield* t.comment();
            assert.isTrue(yield* t.adapterStep());
            assert.isFalse(yield* t.adapterStep());
            assert.deepStrictEqual(
              (yield* readEvents(t.pageDir)).flatMap((e) =>
                e.kind === "reply" ? [[e.responds, e.failure]] : [],
              ),
              [[asked.id, "usage_limit_exceeded"]],
            );
          }),
      );
    }),
  );

  it.live("follows a task's turns, past a rewind, where Codex runs no hooks", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-cx-hookless-" });
      const day = pathService.join(home, "sessions/2027/01/02");
      yield* fs.makeDirectory(day, { recursive: true });
      const rollout = (at: string, rest = "") =>
        makeRollout(pathService.join(day, `rollout-${at}-${SESSION_ID}${rest}.jsonl`));
      yield* withCodexTask({ claim: false, env: { CODEX_HOME: home } }, (t) =>
        Effect.gen(function* () {
          const turn = (yield* Sessions).readLifecycle(SESSION_ID);
          const first = rollout("2027-01-02T10-00-00");
          yield* first.init;
          yield* first.started("one");
          yield* t.claimPage(t.pageDir, "acq-hookless");
          yield* t.adapterStep();
          assert.isTrue(isTurnOpen(yield* turn));
          yield* first.aborted("one");
          yield* t.adapterStep();
          assert.isTrue(isTurnClosed(yield* turn, "one"));

          const rewound = rollout("2027-01-02T10-05-00", "_rewound");
          yield* rewound.init;
          yield* rewound.started("two");
          yield* rewound.completed("two");
          yield* t.adapterStep();
          assert.isTrue(isTurnClosed(yield* turn, "two"));
          yield* t.comment();
          assert.isTrue(yield* t.adapterStep());

          // Esc before Codex has read the comment, then a turn with no hook to hand it over.
          yield* rewound.started("three");
          yield* rewound.aborted("three");
          assert.isFalse(yield* t.adapterStep());
          yield* rewound.started("four");
          assert.isFalse(yield* t.adapterStep());
          yield* rewound.completed("four");
          assert.isTrue(yield* t.adapterStep());
          assert.isFalse(yield* t.adapterStep());
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "leaves late input to the turn after Stop, delivers queued command notes once, and keeps oversized inputs whole via pointer",
    () =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          const sessions = yield* Sessions;
          const threadSvc = yield* Thread;
          const delivery = yield* Delivery;

          // 1. Input that comes as the turn ends leaves its answer last and starts a turn.
          yield* t.begin();
          const asked = yield* t.comment("And the footer?");
          assert.strictEqual(yield* t.hook("Stop"), "");
          assert.isTrue(
            isTurnClosed(yield* sessions.readLifecycle(SESSION_ID), "user-turn"),
          );
          yield* t.rollout.completed("user-turn");
          assert.isTrue(yield* t.adapterStep());
          yield* t.begin("queued-turn", deliveryPointerXml(t.queued.at(-1)!));
          yield* delivery.cmdDeliveryRead(t.queued.at(-1)!);
          yield* threadSvc.postReply(
            t.pageDir,
            { parent: asked.id, responds: asked.id },
            { text: "Done." },
          );

          // 2. Command note queued via tellAgent reaches PostToolUse once.
          yield* t.begin("turn-notes");
          yield* sessions.recordHookSeen(SESSION_ID);
          assert.isTrue(
            yield* tellAgent("page state", {}, [
              {
                code: "invalid-source",
                severity: "warning",
                values: {},
                text: "saved index.html failed activation",
              },
            ]),
          );
          assert.include(
            hookContext(yield* t.hook("PostToolUse", "turn-notes")),
            "Leaf's note on `leaf page state`: saved index.html failed activation",
          );
          assert.strictEqual(yield* t.hook("PostToolUse", "turn-notes"), "");

          // 3. Oversized input points once on PostToolUse, read whole by cmdDeliveryRead.
          yield* t.begin("big");
          const big = yield* t.comment(LONG_INPUT);
          const ctx = hookContext(yield* t.hook("PostToolUse", "big"));
          const delivId = pointedId(ctx);
          assert.strictEqual(
            ctx,
            pointerContext(yield* delivery.readDelivery(delivId)),
          );
          assert.strictEqual(yield* t.hook("PostToolUse", "big"), "");
          const reading = yield* delivery.cmdDeliveryRead(delivId);
          assert.strictEqual(reading.ack, "confirmed");
          assert.strictEqual(batchEvs(reading.batches[0]!).at(-1)!["text"], LONG_INPUT);
          assert.strictEqual(yield* ackSeqOf(t.pageDir), big.seq);
        }),
      ),
  );

  it.live.each([
    ["inline", "readPlans", "Keep the layout"],
    ["inline", "recordDelivery", "Keep the layout"],
    ["pointer", "readPlans", LONG_INPUT],
    ["pointer", "recordDelivery", LONG_INPUT],
  ] as const)(
    "hands a comment over once when two PostToolUse hooks race (%s / %s)",
    ([_kind, beside, text]) =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          const delivery = yield* Delivery;
          yield* t.begin();
          const asked = yield* t.comment(text);
          const printed: Array<string> = [];
          let raced = false;
          const runOther = () =>
            Effect.gen(function* () {
              if (raced) return;
              raced = true;
              printed.push(yield* t.hook("PostToolUse"));
            }).pipe(Effect.orDie);

          const firstOut = yield* runCodexHookWithOverrides({
            sessionId: SESSION_ID,
            event: "PostToolUse",
            rolloutPath: t.rollout.path,
            ...(beside === "readPlans"
              ? {
                  presence: (base) => ({
                    ...base,
                    readWork: (pageDir, events, opts) =>
                      runOther().pipe(
                        Effect.andThen(base.readWork(pageDir, events, opts)),
                      ),
                  }),
                }
              : {
                  delivery: (base) => ({
                    ...base,
                    recordDelivery: (batches) =>
                      runOther().pipe(Effect.andThen(base.recordDelivery(batches))),
                  }),
                }),
          });
          printed.push(firstOut.join("\n"));
          assert.strictEqual(printed.length, 2);
          const nonEmpty = printed.filter((s) => s.length > 0);
          assert.strictEqual(nonEmpty.length, 1);
          const ctx = hookContext(nonEmpty[0]!);
          const inl = inlineDelivery(ctx);
          const evs = inl
            ? batchEvs((inl[0]["batches"] as ReadonlyArray<Rec>)[0]!)
            : (yield* delivery.readDelivery(pointedId(ctx))).batches[0]!.events;
          assert.deepStrictEqual(
            evs.map((e) => e["id"]),
            [asked.id],
          );
          assert.strictEqual(yield* t.hook("PostToolUse"), "");
        }),
      ),
  );

  it.live("confirms joined Stop reasons, and scopes transcripts by page", () =>
    withCodexTask({}, (t) =>
      Effect.gen(function* () {
        const delivery = yield* Delivery;
        const sessions = yield* Sessions;

        // 1. Joined multi-plugin Stop reasons (4 combos) with XML entities confirm entered.
        for (const [leafFirst, together] of [
          [false, true],
          [true, true],
          [false, false],
          [true, false],
        ] as const) {
          const turn = `join-${String(leafFirst)}-${String(together)}`;
          yield* t.begin(turn);
          const xmlComment = yield* t.comment("Is 3 < 4 & 5 > 4?");
          const reason = yield* withPageTransaction(t.pageDir, {}, (txn) =>
            delivery.batchData(t.pageDir, txn, [xmlComment]).pipe(
              Effect.flatMap((batch) => delivery.recordDelivery([batch])),
              Effect.map(inlineContext),
            ),
          );
          const other = "Another plugin asks for tests.";
          const parts = leafFirst ? [reason, other] : [other, reason];
          const text = together
            ? hookPromptXml(parts.join("\n\n"))
            : parts.map(hookPromptXml).join("");
          yield* t.rollout.write("response_item", {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text }],
          });
          yield* t.rollout.completed(turn);
          yield* delivery.confirmEntered(CODEX_HARNESS, {
            transcript_path: t.rollout.path,
          });
          assert.strictEqual(yield* ackSeqOf(t.pageDir), xmlComment.seq);
          yield* sessions.closeTurn(SESSION_ID);
        }

        // 2. Transcript confirms input ONLY on the page it came from, NOT a copied page.
        yield* t.begin("copy-turn");
        const beforeCopyAck = yield* ackSeqOf(t.pageDir);
        const beforeCopyPickups = yield* pickupsOf(t.pageDir);
        const origComment = yield* t.comment("Original only");
        const copyDir = yield* canonicalPath(`${t.dir}/copy-page`);
        yield* (yield* FileSystem.FileSystem).copy(t.pageDir, copyDir);
        const postOut = yield* t.hook("PostToolUse", "copy-turn");
        yield* t.claimPage(copyDir, "acq-copy");
        yield* t.rollout.hooked(postOut);
        yield* delivery.confirmEntered(CODEX_HARNESS, {
          transcript_path: t.rollout.path,
        });
        assert.strictEqual(yield* ackSeqOf(t.pageDir), origComment.seq);
        assert.strictEqual(yield* ackSeqOf(copyDir), beforeCopyAck);
        assert.deepStrictEqual(yield* pickupsOf(copyDir), beforeCopyPickups);
      }),
    ),
  );

  it.live("falls back an unread hook pointer to the idle queue after Stop", () =>
    withCodexTask({}, (t) =>
      Effect.gen(function* () {
        yield* t.begin();
        const asked = yield* t.comment(LONG_INPUT);
        assert.isString(pointedId(hookContext(yield* t.hook("PostToolUse"))));
        assert.isString(pointedId(hookContext(yield* t.hook("Stop"))));
        assert.strictEqual(yield* t.hook("PostToolUse"), "");
        assert.strictEqual(
          yield* t.hook("Stop", "user-turn", { stop_hook_active: true }),
          "",
        );
        assert.isTrue(isTurnClosed(yield* (yield* Sessions).readLifecycle(SESSION_ID)));
        assert.strictEqual(yield* t.hook("PostToolUse"), "");
        assert.isTrue(yield* t.adapterStep());
        assert.isFalse(yield* t.adapterStep());
        assert.deepStrictEqual(
          (yield* (yield* Delivery).readDelivery(t.queued[0]!)).batches[0]!.events.map(
            (e) => e["id"],
          ),
          [asked.id],
        );
        assert.deepStrictEqual(yield* pickupsOf(t.pageDir), [
          ["queued", null, [asked.id]],
        ]);
      }),
    ),
  );
});

// ============================================================================
// 4. Resume transcripts, mid-turn claims, quiet fast path & adapter races
// ============================================================================

describe("codex adapter contracts — resume, mid-turn claims, quiet path & races", () => {
  it.live.each([true, false])(
    "delivers on resumed turn without UserPromptSubmit (priorStep=%s)",
    (priorStep) =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const sessions = yield* Sessions;
          yield* t.begin("prior");
          if (!priorStep)
            yield* SESSION_STATE.remove(
              (yield* StateHome).sessionFile(SESSION_ID, STATE_SUFFIX),
            );
          yield* t.rollout.write("response_item", { output: "x".repeat(150_000) });
          yield* t.rollout.aborted("prior");
          yield* t.hook("Interrupt", "prior");
          const before = yield* sessions.readLifecycle(SESSION_ID);

          // Partial trailing line ignored until newline arrives.
          yield* fs.writeFileString(
            t.rollout.path,
            JSON.stringify({
              type: "event_msg",
              timestamp: DateTime.formatIso(yield* DateTime.now),
              payload: { type: "task_started", turn_id: "resumed" },
            }),
            { flag: "a" },
          );
          assert.deepStrictEqual(
            yield* sessions.syncTranscriptTurn(SESSION_ID),
            before,
          );
          yield* fs.writeFileString(t.rollout.path, "\n", { flag: "a" });

          const asked = yield* t.comment("Keep the earlier decision");
          if (priorStep) {
            assert.isFalse(yield* t.adapterStep());
            assert.isTrue(
              isTurnOpen(yield* sessions.readLifecycle(SESSION_ID), "resumed"),
            );
          }
          assert.strictEqual(yield* t.hook("PostToolUse", "prior"), "");
          const out = yield* t.hook("PostToolUse", "resumed");
          assert.deepStrictEqual(inlinedIds(out), [asked.id]);
          assert.isTrue(
            isTurnOpen(yield* sessions.readLifecycle(SESSION_ID), "resumed"),
          );
          assert.isFalse(yield* t.adapterStep());
          assert.deepStrictEqual(yield* pickupsOf(t.pageDir), [
            ["opened", "resumed", [asked.id]],
          ]);

          yield* t.rollout.hooked(out);
          yield* t.rollout.completed("prior");
          assert.isTrue(
            isTurnOpen(yield* sessions.syncTranscriptTurn(SESSION_ID), "resumed"),
          );
          yield* t.rollout.completed("resumed");
          const closed = yield* sessions.syncTranscriptTurn(SESSION_ID);
          assert.isTrue(isTurnClosed(closed, "resumed"));
          yield* t.hook("PostToolUse", "resumed");
          assert.deepStrictEqual(yield* sessions.readLifecycle(SESSION_ID), closed);
          assert.isFalse(yield* t.adapterStep());
          assert.deepStrictEqual(t.queued, []);

          // Newer prompt isn't rolled back by stale, foreign, or truncated transcripts.
          const newest = yield* sessions.promptTurn(SESSION_ID, "newest");
          assert.deepStrictEqual(
            yield* sessions.syncTranscriptTurn(SESSION_ID),
            newest,
          );
          const foreignPath = `${t.dir}/other.jsonl`;
          yield* fs.writeFileString(
            foreignPath,
            (yield* fs.readFileString(t.rollout.path)).replaceAll(
              `"${SESSION_ID}"`,
              '"other-session"',
            ),
          );
          assert.deepStrictEqual(
            yield* sessions.syncTranscriptTurn(SESSION_ID, foreignPath),
            newest,
          );
          yield* fs.writeFileString(
            t.rollout.path,
            `${(yield* fs.readFileString(t.rollout.path)).split("\n").slice(0, 2).join("\n")}\n`,
          );
          assert.deepStrictEqual(
            yield* sessions.syncTranscriptTurn(SESSION_ID),
            newest,
          );
        }),
      ),
  );

  it.live(
    "skips readPlans on a quiet page, handles mid-turn claims, preview endings, and ignores late old-turn hooks",
    () =>
      withCodexTask({ claim: false }, (t) =>
        Effect.gen(function* () {
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const hookTransport = yield* HookTransport;
          const fs = yield* FileSystem.FileSystem;

          yield* t.hook("UserPromptSubmit", "user-turn");
          yield* t.hook("PostToolUse", "user-turn");
          yield* t.claimPage(t.pageDir, "acq-mid");
          yield* sessions.syncTranscriptTurn(SESSION_ID, t.rollout.path);

          // Quiet-page fast path: `stepWaits` is false and PostToolUse returns without touching `Presence.readWork`.
          assert.isFalse(yield* hookTransport.stepWaits(SESSION_ID));
          let readWorkCalled = false;
          yield* runCodexHookWithOverrides({
            sessionId: SESSION_ID,
            event: "PostToolUse",
            rolloutPath: t.rollout.path,
            presence: (base) => ({
              ...base,
              readWork: (pageDir, events, opts) => {
                readWorkCalled = true;
                return base.readWork(pageDir, events, opts);
              },
            }),
          });
          assert.isFalse(readWorkCalled);

          const asked = yield* t.comment("Change this before finishing");
          assert.isTrue(yield* hookTransport.stepWaits(SESSION_ID));
          assert.isFalse(yield* t.adapterStep());
          const out = yield* t.hook("PostToolUse", "user-turn");
          assert.deepStrictEqual(inlinedIds(out), [asked.id]);
          assert.deepStrictEqual(t.queued, []);
          assert.deepStrictEqual(yield* pickupsOf(t.pageDir), [
            ["opened", "user-turn", [asked.id]],
          ]);
          yield* t.rollout.hooked(out);

          for (const ending of ["Stop", "Interrupt"] as const) {
            const pPrev = yield* createPage(`${t.dir}/prev-${ending}`);
            yield* fs.writeFileString(`${pPrev}/preview.json`, "{}");
            yield* sessions.endSession(SESSION_ID);
            yield* t.hook("UserPromptSubmit", "prev-turn");
            yield* t.claimPage(pPrev, `acq-${ending}`);
            assert.strictEqual(yield* t.hook(ending, "prev-turn"), "");
            assert.isTrue(
              isTurnClosed(yield* sessions.readLifecycle(SESSION_ID), "prev-turn"),
            );
            assert.strictEqual(yield* t.hook("PostToolUse", "prev-turn"), "");
            assert.isTrue(
              isTurnClosed(yield* sessions.readLifecycle(SESSION_ID), "prev-turn"),
            );
            yield* claims.remove(pPrev);
          }

          yield* t.begin("old-turn");
          yield* t.rollout.completed("old-turn");
          yield* t.hook("Stop", "old-turn");
          yield* t.begin("new-turn");
          yield* t.comment("For the new turn");
          assert.strictEqual(yield* t.hook("PostToolUse", "old-turn"), "");
          assert.strictEqual(yield* t.hook("Stop", "old-turn"), "");
          assert.isTrue(
            isTurnOpen(yield* sessions.readLifecycle(SESSION_ID), "new-turn"),
          );
        }),
      ),
  );

  it.live.each([
    ["prompt", "PostToolUse"],
    ["transcript", "PostToolUse"],
    ["transcript", "never"],
  ] as const)(
    "handles comment before a turn's first tool step (%s / %s)",
    ([observed, boundary]) =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          const sessions = yield* Sessions;
          if (observed === "prompt") {
            yield* t.begin();
          } else {
            yield* t.begin("earlier-turn");
            yield* t.rollout.completed("earlier-turn");
            yield* sessions.syncTranscriptTurn(SESSION_ID);
            yield* SESSION_STATE.remove(
              (yield* StateHome).sessionFile(SESSION_ID, STATE_SUFFIX),
            );
            yield* t.rollout.started("user-turn");
          }
          const asked = yield* t.comment("Rename the column");
          assert.isFalse(yield* t.adapterStep());
          assert.isTrue(
            isTurnOpen(yield* sessions.readLifecycle(SESSION_ID), "user-turn"),
          );

          if (boundary === "never") {
            yield* t.rollout.completed("user-turn");
            assert.isTrue(yield* t.adapterStep());
            assert.deepStrictEqual(yield* pickupsOf(t.pageDir), [
              ["queued", null, [asked.id]],
            ]);
          } else {
            yield* t.rollout.hooked(yield* t.hook(boundary));
            assert.isFalse(yield* t.adapterStep());
            assert.deepStrictEqual(yield* pickupsOf(t.pageDir), [
              ["opened", "user-turn", [asked.id]],
            ]);
          }
        }),
      ),
  );

  it.live.each(["prompt", "step"] as const)(
    "drops adapter offer when a %s moves the session while reading waitingDelivery",
    (newer) =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          const delivery = yield* Delivery;
          const presence = yield* Presence;
          yield* t.begin();
          if (newer === "prompt") yield* t.rollout.completed("user-turn");
          const asked = yield* t.comment("Before you finish");
          let hookedOut = "";
          let moved = false;
          const wrappedDelivery = Delivery.of({
            ...delivery,
            recordDelivery: (batches) =>
              Effect.gen(function* () {
                const res = yield* delivery.recordDelivery(batches);
                if (!moved) {
                  moved = true;
                  hookedOut = yield* (
                    newer === "prompt" ? t.begin("next-turn") : t.hook("PostToolUse")
                  ).pipe(Effect.orDie);
                }
                return res;
              }),
          });
          const stalePresence = Presence.of({
            ...presence,
            sessionTurnRunning: () => Effect.succeed(false),
          });
          assert.isFalse(
            yield* t
              .offers()
              .step(true, [])
              .pipe(
                Effect.provideService(Delivery, wrappedDelivery),
                newer === "step"
                  ? Effect.provideService(Presence, stalePresence)
                  : (e) => e,
              ),
          );
          assert.isDefined(inlineDelivery(hookContext(hookedOut)));
          assert.isFalse(yield* t.adapterStep());
          assert.deepStrictEqual(t.queued, []);
          assert.deepStrictEqual(yield* pickupsOf(t.pageDir), [
            ["opened", newer === "prompt" ? "next-turn" : "user-turn", [asked.id]],
          ]);
        }),
      ),
  );
});

// ============================================================================
// 5. Desktop wake, partial-ack findings, pointer windows, retries & repeats
// ============================================================================

describe("codex adapter contracts — desktop wake, partial ack, pointer windows & retries", () => {
  it.live.each(["desktop", "chatgpt", "failed", "ide", "terminal"] as const)(
    "desktop wake runs after queue pickup only for Codex Desktop codex-chat owners without resending (%s)",
    (mode) => {
      const opened: Array<ReadonlyArray<string>> = [];
      let pickupsAtOpen: ReadonlyArray<
        readonly [unknown, unknown, ReadonlyArray<string>]
      > = [];
      let pageRef = "";
      const shouldWake = mode === "desktop" || mode === "chatgpt" || mode === "failed";
      const originator =
        mode === "chatgpt" || mode === "failed"
          ? "Codex"
          : mode === "ide"
            ? "codex_vscode"
            : "Codex Desktop";
      return withCodexTask(
        {
          owner:
            mode === "terminal"
              ? { kind: "pid", pid: process.pid }
              : { kind: "codex-chat" },
          env: {
            CODEX_INTERNAL_ORIGINATOR_OVERRIDE: originator,
          },
          onSpawn: (command, args) =>
            Effect.gen(function* () {
              if (command === "open") {
                pickupsAtOpen = yield* pickupsOf(pageRef).pipe(
                  Effect.provide(BunServices.layer),
                  Effect.orDie,
                );
                opened.push([command, ...args]);
                return { exitCode: mode === "failed" ? 1 : 0 };
              }
              return { exitCode: 0, stdout: "queued\n" };
            }),
        },
        (t) =>
          Effect.gen(function* () {
            pageRef = t.pageDir;
            const asked = yield* t.comment("Wake the chat");
            assert.isTrue(yield* t.adapterStep());
            assert.isFalse(yield* t.adapterStep());
            assert.deepStrictEqual(yield* pickupsOf(t.pageDir), [
              ["queued", null, [asked.id]],
            ]);
            if (isDarwin && shouldWake) {
              assert.deepStrictEqual(opened, [
                ["open", "-g", `codex://threads/wake/${SESSION_ID}`],
              ]);
              assert.deepStrictEqual(pickupsAtOpen, [["queued", null, [asked.id]]]);
            } else {
              assert.deepStrictEqual(opened, []);
            }
          }),
      );
    },
  );

  it.live.each(["transfer", "remove"] as const)(
    "survives sibling page loss on cmdDeliveryAck and notes partial-ack + repeat on cmdDeliveryRead (%s)",
    (loss) =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          const delivery = yield* Delivery;
          const sibling = yield* createPage(`${t.dir}/sibling`);
          yield* t.claimPage(sibling, "acq-sib");
          yield* t.begin("turn-ack");
          const asked = yield* t.comment(LONG_INPUT);
          const beside = yield* t.comment("On the other page", sibling);
          const delivId = pointedId(
            hookContext(yield* t.hook("PostToolUse", "turn-ack")),
          );
          assert.strictEqual((yield* delivery.readDelivery(delivId)).batches.length, 2);

          if (loss === "transfer")
            yield* t.claimPage(t.pageDir, "acq-succ", "successor");
          else
            yield* (yield* FileSystem.FileSystem).remove(t.pageDir, {
              recursive: true,
            });

          assert.strictEqual(
            (yield* delivery.cmdDeliveryAck(delivId).pipe(Effect.flip))._tag,
            "PartlyReceivedError",
          );
          if (loss === "transfer") {
            assert.strictEqual(
              (yield* (yield* Claims).read(t.pageDir))?.claim.id,
              "successor",
            );
            assert.isBelow(yield* ackSeqOf(t.pageDir), asked.seq);
            assert.deepStrictEqual(yield* pickupsOf(t.pageDir), []);
          }
          assert.strictEqual(yield* ackSeqOf(sibling), beside.seq);
          assert.deepStrictEqual(yield* pickupsOf(sibling), [
            ["opened", "turn-ack", [beside.id]],
          ]);

          if (loss === "transfer") {
            yield* (yield* Sessions).promptTurn(SESSION_ID, "second-turn");
            const [reading, findings] = yield* withCollectedFindings(
              delivery.cmdDeliveryRead(delivId),
            );
            assert.strictEqual(reading.batches.length, 1);
            assert.strictEqual(reading.batches[0]!["page"], sibling);
            assert.include(
              findings.find((f) => f.code === "delivery-partly-acknowledged")!.text,
              t.pageDir,
            );
            assert.strictEqual(
              (
                findings.find((f) => f.code === "delivery-repeated")!.values[
                  "answers"
                ] as ReadonlyArray<string>
              ).length,
              1,
            );
          }
        }),
      ),
  );

  it.effect(
    "queues unread pointers once, shares waiting pointers, re-queues after POINTER_WINDOW_MS but not an interrupt, and handles wait/read on resume",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(BASE_TIME_MS);
        yield* withCodexTask({}, (t) =>
          Effect.gen(function* () {
            const delivery = yield* Delivery;
            const sessions = yield* Sessions;

            // 1. Queued pointer stays queued once; later comment within POINTER_WINDOW_MS shares its turn.
            const asked1 = yield* t.comment("First");
            assert.isTrue(yield* t.adapterStep());
            for (let i = 0; i < 3; i += 1) assert.isFalse(yield* t.adapterStep());
            assert.deepStrictEqual(yield* pickupsOf(t.pageDir), [
              ["queued", null, [asked1.id]],
            ]);
            assert.deepStrictEqual(
              (yield* (yield* Presence).readWork(
                t.pageDir,
                yield* readEvents(t.pageDir),
              )).work.answers.map((a) => [a.state, a.delivered]),
              [["waiting", false]],
            );

            const later1 = yield* t.comment("And the footer");
            assert.isFalse(yield* t.adapterStep());
            const q1 = t.queued[0]!;
            yield* t.begin("queued-turn", deliveryPointerXml(q1));
            yield* delivery.cmdDeliveryRead(q1);
            const postOut = yield* t.hook("PostToolUse", "queued-turn");
            assert.deepStrictEqual(inlinedIds(postOut), [later1.id]);
            yield* t.rollout.hooked(postOut);
            yield* t.rollout.completed("queued-turn");
            assert.isFalse(yield* t.adapterStep());
            assert.deepStrictEqual((yield* pickupsOf(t.pageDir)).slice(1), [
              ["opened", "queued-turn", [asked1.id]],
              ["opened", "queued-turn", [later1.id]],
            ]);

            // 2. Restarting adapter does not re-queue a pointer already recorded on disk.
            yield* sessions.closeTurn(SESSION_ID);
            yield* t.comment("Persists across restart");
            assert.isTrue(yield* t.adapterStep());
            const qRestart = t.queued.at(-1)!;
            t.restartAdapter();
            assert.isFalse(yield* t.adapterStep());
            yield* t.rollout.started("restart-turn");
            yield* delivery.cmdDeliveryRead(qRestart);
            yield* t.rollout.completed("restart-turn");

            // 3. Lost pointer: advancing TestClock past the pointer window queues [a2, l2].
            yield* sessions.closeTurn(SESSION_ID);
            const a2 = yield* t.comment("Lost pointer 1");
            assert.isTrue(yield* t.adapterStep());
            const l2 = yield* t.comment("Lost pointer 2");
            assert.isFalse(yield* t.adapterStep());
            yield* TestClock.adjust(Duration.minutes(2));
            assert.isTrue(yield* t.adapterStep());
            assert.isFalse(yield* t.adapterStep());
            assert.deepStrictEqual(
              (yield* delivery.readDelivery(t.queued.at(-1)!)).batches[0]!.events.map(
                (e) => e["id"],
              ),
              [a2.id, l2.id],
            );

            // 4. Interrupted queued turn queues nothing more until the user writes in Codex.
            const spent = t.queued.at(-1)!;
            yield* t.begin("interrupted-q", deliveryPointerXml(spent));
            assert.strictEqual(yield* t.hook("PostToolUse", "interrupted-q"), "");
            yield* t.rollout.aborted("interrupted-q");
            yield* t.hook("Interrupt", "interrupted-q");
            assert.isFalse(yield* t.adapterStep());

            // 5. Reading queued delivery / acking `cmdWait` while closed is refused; transcript `task_started` unlocks both.
            assert.include(
              (yield* delivery.cmdDeliveryRead(spent).pipe(Effect.flip)).message,
              "receiving provider turn has ended",
            );
            yield* t.rollout.started("resumed-read");
            yield* delivery.cmdDeliveryRead(spent);
            assert.deepStrictEqual((yield* pickupsOf(t.pageDir)).at(-1), [
              "opened",
              "resumed-read",
              [a2.id, l2.id],
            ]);

            yield* t.rollout.completed("resumed-read");
            yield* sessions.closeTurn(SESSION_ID);
            yield* t.stopAdapterLease;
            const wComment = yield* t.comment("Wait on resume");
            const waitId = String(
              (yield* cmdWait(t.pageDir, { maxPasses: 1 })).delivery!["id"],
            );
            assert.include(
              (yield* delivery.cmdDeliveryAck(waitId).pipe(Effect.flip)).message,
              "receiving provider turn has ended",
            );
            yield* t.rollout.started("resumed-wait");
            yield* delivery.cmdDeliveryAck(waitId);
            assert.deepStrictEqual((yield* pickupsOf(t.pageDir)).at(-1), [
              "opened",
              "resumed-wait",
              [wComment.id],
            ]);
          }),
        );
      }),
  );

  it.live.each([true, false])(
    "hands queued input to user's own typed turn and tells old pointer it repeats (answered=%s)",
    (answered) =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          const delivery = yield* Delivery;
          const asked = yield* t.comment();
          assert.isTrue(yield* t.adapterStep());
          const qId = t.queued[0]!;

          const promptOut = yield* t.begin("typed-turn");
          assert.deepStrictEqual(inlinedIds(promptOut), [asked.id]);
          yield* t.rollout.hooked(promptOut);
          yield* t.hook("PostToolUse", "typed-turn");
          if (answered)
            yield* (yield* Thread).postReply(
              t.pageDir,
              { parent: asked.id, responds: asked.id },
              { text: "Done." },
            );
          const stopOut = yield* t.hook("Stop", "typed-turn");
          if (!answered) {
            assert.include(stopOut, "1 acknowledged user update with no answer");
            assert.strictEqual(
              yield* t.hook("Stop", "typed-turn", { stop_hook_active: true }),
              "",
            );
          }
          yield* t.rollout.completed("typed-turn");
          assert.isFalse(yield* t.adapterStep());

          const qPromptOut = yield* t.begin("queued-turn", deliveryPointerXml(qId));
          if (answered) assert.strictEqual(qPromptOut, "");
          else if (qPromptOut.length > 0)
            assert.isUndefined(inlineDelivery(hookContext(qPromptOut)));
          const [, findings] = yield* withCollectedFindings(
            delivery.cmdDeliveryRead(qId),
          );
          const repeat = findings.find((f) => f.code === "delivery-repeated")!;
          assert.deepStrictEqual(repeat.values["turns"], ["typed-turn"]);
          assert.strictEqual(
            (repeat.values["answers"] as ReadonlyArray<string>).length,
            answered ? 0 : 1,
          );
          if (answered) assert.strictEqual(yield* t.hook("Stop", "queued-turn"), "");
          yield* t.rollout.completed("queued-turn");
          assert.isFalse(yield* t.adapterStep());
          assert.deepStrictEqual(t.queued, [qId]);
        }),
      ),
  );

  it.live(
    "hands an unread queued pointer again at Stop, retries queue failure, avoids duplicate queue across page write failures, and notes repeated queued turns",
    () =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          const delivery = yield* Delivery;
          const sessions = yield* Sessions;
          const claims = yield* Claims;

          // 1. Failed queue leaves pickups empty and retries cleanly; unread queued pointer lands inline at Stop.
          const asked = yield* t.comment("Retry me");
          const timeoutSpawner = makeMockSpawner(() => ({
            exitCode: 1,
            stderr: "Codex queue command timed out",
          }));
          assert.include(
            String(
              yield* t
                .offers()
                .step(true, [])
                .pipe(
                  Effect.provideService(
                    ChildProcessSpawner.ChildProcessSpawner,
                    timeoutSpawner,
                  ),
                  Effect.flip,
                ),
            ),
            "timed out",
          );
          assert.deepStrictEqual(yield* pickupsOf(t.pageDir), []);
          assert.isTrue(yield* t.adapterStep());
          assert.deepStrictEqual(yield* pickupsOf(t.pageDir), [
            ["queued", null, [asked.id]],
          ]);

          const q0 = t.queued[0]!;
          yield* t.begin("q-stop", deliveryPointerXml(q0));
          assert.strictEqual(yield* t.hook("PostToolUse", "q-stop"), "");
          assert.strictEqual(yield* t.hook("PostToolUse", "q-stop"), "");
          const again = pointedId(hookContext(yield* t.hook("Stop", "q-stop")));
          const reread = yield* delivery.cmdDeliveryRead(again);
          assert.deepStrictEqual(
            batchEvs(reread.batches[0]!).map((e) => e["id"]),
            [asked.id],
          );
          yield* (yield* Thread).postReply(
            t.pageDir,
            { parent: asked.id, responds: asked.id },
            { text: "Done." },
          );
          yield* t.rollout.completed("q-stop");
          yield* sessions.closeTurn(SESSION_ID);

          // 2. Page write failure after queue succeeds retries page write without calling `codex queue` again.
          const failingDelivery = Delivery.of({
            ...delivery,
            recordPickup: () =>
              Effect.fail({
                _tag: "PlatformError",
                reason: { _tag: "SystemError", message: "page storage unavailable" },
              } as never),
          });
          let queueCalls = 0;
          const diskFullPage = yield* createPage(`${t.dir}/disk-full`);
          yield* claims.remove(t.pageDir);
          yield* t.claimPage(diskFullPage, "acq-df");
          const dfComment = yield* t.comment("Name the release", diskFullPage);
          const countSpawner = captureQueueSpawner([], () => {
            queueCalls += 1;
          });
          const offers1 = makeOffers("codex", CODEX_HARNESS);
          for (let i = 0; i < 3; i += 1) {
            yield* offers1
              .step(true, [])
              .pipe(
                Effect.provideService(
                  ChildProcessSpawner.ChildProcessSpawner,
                  countSpawner,
                ),
                Effect.provideService(Delivery, failingDelivery),
                Effect.flip,
              );
          }
          assert.deepStrictEqual(yield* pickupsOf(diskFullPage), []);
          assert.strictEqual(queueCalls, 1);
          assert.isFalse(
            yield* offers1
              .step(true, [])
              .pipe(
                Effect.provideService(
                  ChildProcessSpawner.ChildProcessSpawner,
                  countSpawner,
                ),
              ),
          );
          assert.deepStrictEqual(yield* pickupsOf(diskFullPage), [
            ["queued", null, [dfComment.id]],
          ]);
          assert.strictEqual(queueCalls, 1);

          // 3. Adapter dying before page write -> successor queues second -> second turn sees delivery-repeated.
          const repPage = yield* createPage(`${t.dir}/repeat-q`);
          yield* claims.remove(diskFullPage);
          yield* t.claimPage(repPage, "acq-rep");
          yield* t.comment("Name the release", repPage);
          const repIds: Array<string> = [];
          const repSpawner = captureQueueSpawner(repIds);
          yield* makeOffers("codex", CODEX_HARNESS)
            .step(true, [])
            .pipe(
              Effect.provideService(
                ChildProcessSpawner.ChildProcessSpawner,
                repSpawner,
              ),
              Effect.provideService(Delivery, failingDelivery),
              Effect.flip,
            );
          assert.isTrue(
            yield* makeOffers("codex", CODEX_HARNESS)
              .step(true, [])
              .pipe(
                Effect.provideService(
                  ChildProcessSpawner.ChildProcessSpawner,
                  repSpawner,
                ),
              ),
          );
          assert.strictEqual(repIds.length, 2);

          yield* sessions.promptTurn(SESSION_ID, "first-queued-turn");
          yield* delivery.cmdDeliveryRead(repIds[0]!);
          yield* sessions.closeTurn(SESSION_ID, { turnId: "first-queued-turn" });
          yield* sessions.promptTurn(SESSION_ID, "second-queued-turn");
          const [, findings] = yield* withCollectedFindings(
            delivery.cmdDeliveryRead(repIds[1]!),
          );
          yield* sessions.closeTurn(SESSION_ID, { turnId: "second-queued-turn" });
          const repeat = findings.find((f) => f.code === "delivery-repeated")!;
          assert.deepStrictEqual(repeat.values["turns"], ["first-queued-turn"]);
          assert.strictEqual(
            (repeat.values["answers"] as ReadonlyArray<string>).length,
            1,
          );

          // 4. Turn reading first pointer before restart leaves nothing for restarted adapter to queue.
          const oncePage = yield* createPage(`${t.dir}/once-q`);
          yield* claims.remove(repPage);
          yield* t.claimPage(oncePage, "acq-once");
          const onceComment = yield* t.comment("Name it once", oncePage);
          const onceIds: Array<string> = [];
          const onceSpawner = captureQueueSpawner(onceIds);
          yield* makeOffers("codex", CODEX_HARNESS)
            .step(true, [])
            .pipe(
              Effect.provideService(
                ChildProcessSpawner.ChildProcessSpawner,
                onceSpawner,
              ),
              Effect.provideService(Delivery, failingDelivery),
              Effect.flip,
            );
          yield* sessions.promptTurn(SESSION_ID, "early-reader");
          yield* delivery.cmdDeliveryRead(onceIds[0]!);
          yield* sessions.closeTurn(SESSION_ID, { turnId: "early-reader" });
          assert.isFalse(
            yield* makeOffers("codex", CODEX_HARNESS)
              .step(true, [])
              .pipe(
                Effect.provideService(
                  ChildProcessSpawner.ChildProcessSpawner,
                  onceSpawner,
                ),
              ),
          );
          assert.strictEqual(onceIds.length, 1);
          assert.deepStrictEqual(yield* pickupsOf(oncePage), [
            ["opened", "early-reader", [onceComment.id]],
          ]);
        }),
      ),
  );
});

// ============================================================================
// 6. Terminal approval dialog, Stop policy race & reminder+inline sizing
// ============================================================================

describe("codex adapter contracts — approval wait, Stop policy race & reminder/context sizing", () => {
  it.live(
    "ends the session as Codex says it unloaded the thread, unless it is open again",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const sockRoot = yield* fs.makeTempDirectoryScoped({ prefix: "lf-cx-" });
        const controlDir = pathService.join(sockRoot, "app-server-control");
        yield* fs.makeDirectory(controlDir, { recursive: true });
        const connected = yield* Deferred.make<MockAppServerSocket>();
        yield* startMockUnixAppServer(
          pathService.join(controlDir, "app-server-control.sock"),
          (msg, sock) => {
            if ("id" in msg) sock.send({ id: msg["id"], result: {} });
            else Deferred.doneUnsafe(connected, Exit.succeed(sock));
          },
        );
        const lockPath = pathService.join(sockRoot, "thread.lock");

        yield* withCodexTask({ claim: false, env: { CODEX_HOME: sockRoot } }, (t) =>
          Effect.gen(function* () {
            const sessions = yield* Sessions;
            const lockScope = yield* Scope.make();
            yield* (yield* FileLock)
              .acquire(lockPath)
              .pipe(Effect.provideService(Scope.Scope, lockScope));
            yield* sessions.ensure(SESSION_ID, { kind: "codex-thread", lockPath });
            yield* t.claimPage(t.pageDir, "acq-unload");
            const adapter = yield* Effect.forkScoped(
              runAdapter(CODEX_HARNESS, "codex"),
            );
            const sock = yield* Deferred.await(connected);
            const unload = (threadId: string) =>
              Effect.sync(() => {
                sock.send({ method: "thread/closed", params: { threadId } });
              }).pipe(Effect.andThen(Effect.sleep(Duration.millis(200))));
            const ended = Effect.map(
              sessions.readLifecycle(SESSION_ID),
              (session) => session?.endedAt != null,
            );

            yield* unload(SESSION_ID);
            assert.isFalse(yield* ended);

            yield* Scope.close(lockScope, Exit.void);
            yield* unload("another-thread");
            assert.isFalse(yield* ended);

            yield* unload(SESSION_ID);
            assert.strictEqual(yield* Fiber.join(adapter), 0);
            assert.isTrue(yield* ended);
          }),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "tracks terminal approval/user-input dialogs through runAdapter and clears when answered or adapter exits",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const sockRoot = yield* fs.makeTempDirectoryScoped({ prefix: "lf-cx-" });
        const controlDir = pathService.join(sockRoot, "app-server-control");
        yield* fs.makeDirectory(controlDir, { recursive: true });
        const activeFlags: Array<string> = ["waitingOnApproval"];
        let type = "active";
        yield* startMockUnixAppServer(
          pathService.join(controlDir, "app-server-control.sock"),
          (msg, sock) => {
            if ("id" in msg) {
              sock.send({
                id: msg["id"],
                result: {
                  thread: { status: { type, activeFlags: [...activeFlags] } },
                },
              });
            }
          },
        );

        yield* withCodexTask({ claim: false, env: { CODEX_HOME: sockRoot } }, (t) =>
          Effect.gen(function* () {
            const sessions = yield* Sessions;
            const presence = yield* Presence;
            yield* sessions.ensure(SESSION_ID, { kind: "pid", pid: process.pid });
            yield* t.claimPage(t.pageDir, "acq-approval");
            yield* sessions.promptTurn(SESSION_ID, "user-turn");
            yield* t.comment("Say it shorter");

            const standing = () =>
              readEvents(t.pageDir).pipe(
                Effect.flatMap((evs) => presence.readWork(t.pageDir, evs)),
                Effect.map(
                  ({ work }) =>
                    [
                      work.activity.step?.kind ?? null,
                      work.answers[0]?.state,
                      work.answers[0]?.reason,
                    ] as const,
                ),
              );
            const waitForStanding = (expected: readonly [unknown, unknown, unknown]) =>
              standing().pipe(
                Effect.repeat({
                  until: (got) =>
                    got[0] === expected[0] &&
                    got[1] === expected[1] &&
                    got[2] === expected[2],
                  schedule: Schedule.spaced("50 millis"),
                }),
                Effect.asVoid,
              );

            const ready = yield* Deferred.make<void>();
            const adapterFiber = yield* Effect.forkScoped(
              runAdapter(CODEX_HARNESS, "codex", {
                onReady: () => Deferred.succeed(ready, undefined).pipe(Effect.asVoid),
              }),
            );
            yield* Deferred.await(ready);

            yield* waitForStanding(["awaiting_user", "waiting", "awaiting_user"]);

            // A tool hook renewing the turn preserves the prompt approval wait.
            yield* t.hook("PostToolUse", "user-turn");
            assert.deepStrictEqual(yield* standing(), [
              "awaiting_user",
              "waiting",
              "awaiting_user",
            ]);

            activeFlags.length = 0;
            yield* waitForStanding(["working", "waiting", null]);

            activeFlags.push("waitingOnUserInput");
            yield* waitForStanding(["awaiting_user", "waiting", "awaiting_user"]);

            // A turn that a killed Codex never closed isn't at work once it is resumed.
            activeFlags.length = 0;
            type = "idle";
            yield* waitForStanding([null, "stalled", "stopped"]);

            yield* Fiber.interrupt(adapterFiber);
            assert.deepStrictEqual(yield* standing(), [null, "waiting", null]);
          }),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("does not adopt a prompt renewed during Stop policy evaluation", () =>
    withCodexTask({}, (t) =>
      Effect.gen(function* () {
        const sessions = yield* Sessions;
        yield* t.begin("provider");
        let newer: unknown;
        const out = yield* runCodexHookWithOverrides({
          sessionId: SESSION_ID,
          event: "Stop",
          rolloutPath: t.rollout.path,
          turn: "provider",
          hookTransport: (base) => ({
            ...base,
            carryTurn: (harness, event, sid, payload, expected, opts) =>
              Effect.gen(function* () {
                const ended = yield* base.carryTurn(
                  harness,
                  event,
                  sid,
                  payload,
                  expected,
                  opts,
                );
                newer = yield* sessions.promptTurn(SESSION_ID, "provider");
                return ended;
              }),
          }),
        });
        assert.deepStrictEqual(out, []);
        assert.deepStrictEqual(yield* sessions.readLifecycle(SESSION_ID), newer);
        assert.deepStrictEqual(yield* pickupsOf(t.pageDir), []);
      }),
    ),
  );

  it.live(
    "points a turn that ends at input it never read, beside what it owes, without printing it",
    () =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          const delivery = yield* Delivery;
          yield* t.begin("provider");
          const older = yield* t.comment("Older comment A");
          const olderDeliv = yield* withPageTransaction(t.pageDir, {}, (txn) =>
            delivery
              .batchData(t.pageDir, txn, [older])
              .pipe(Effect.flatMap((b) => delivery.recordDelivery([b]))),
          );
          yield* delivery.receive(olderDeliv, SESSION_ID);
          const olderRef = String(
            (olderDeliv.batches[0]!.events[0]!["answer"] as Rec)["ref"],
          );

          yield* t.rollout.completed("provider");
          yield* t.comment("New comment B");
          assert.isTrue(yield* t.adapterStep());
          yield* t.begin("next", deliveryPointerXml(t.queued.at(-1)!));
          yield* t.comment("New comment C");
          const reason = hookContext(yield* t.hook("Stop", "next"));
          assert.include(reason, "Leaf needs attention:");
          assert.include(reason, `\`leaf thread reply ${olderRef}\``);
          const read = yield* delivery.readDelivery(pointedId(reason));
          assert.deepStrictEqual(
            read.batches[0]!.events.map((e) => e["text"]),
            ["New comment B", "New comment C"],
          );
          assert.include(reason, pointerContext(read));
          assert.notInclude(reason, "New comment");
        }),
      ),
  );

  it.live(
    "falls back to pointer on PostToolUse when a queued line pushes inline past limit and logs hook_delivery observation",
    () =>
      withCodexTask({}, (t) =>
        Effect.gen(function* () {
          const delivery = yield* Delivery;
          const sessions = yield* Sessions;
          yield* t.begin("provider");
          yield* sessions.queueLines(SESSION_ID, [
            "Leaf: a fork fixed the summary of the thread about the rollout.",
          ]);
          yield* t.comment(yield* nearCodexLimitText(t.pageDir));
          const ctx = hookContext(yield* t.hook("PostToolUse", "provider"));
          const read = yield* delivery.readDelivery(pointedId(ctx));
          assert.isTrue(fitsHookContext("codex", inlineContext(read)));
          assert.isTrue(fitsHookContext("codex", ctx));
          assert.include(ctx, pointerContext(read));
          assert.include(ctx, "a fork fixed the summary");

          const [offer] = yield* readObservations(t.pageDir, {
            types: ["hook_delivery"],
          });
          assert.deepStrictEqual(
            [
              offer!["harness"],
              offer!["session"],
              offer!["hook"],
              offer!["delivery"],
              offer!["reason"],
            ],
            ["codex", SESSION_ID, "PostToolUse", read.id, "context_limit"],
          );
          const ctxBytes = utf8Encoder.encode(ctx).byteLength;
          assert.strictEqual(offer!["contextBytes"], ctxBytes);
          assert.isAbove(
            Number(offer!["candidateBytes"]),
            Number(offer!["limitBytes"]),
          );
          assert.isAtLeast(Number(offer!["limitBytes"]), ctxBytes);
        }),
      ),
  );

  it.live("keeps a same-copy adapter in ensureAdapter", () =>
    withCodexTask({}, () =>
      ensureAdapter(CODEX_HARNESS, { deadline: Duration.seconds(5) }),
    ),
  );

  it.live(
    "runAdapter retires immediately when claims empty, and re-acquires .wait if a claim lands right as it releases",
    () => {
      const queuedIds: Array<string> = [];
      let signalQueued: (() => void) | undefined;
      return withCodexTask(
        {
          claim: false,
          onSpawn: (_cmd, args) => {
            if (args[0] === "queue" && args[1] === "--thread") {
              queuedIds.push(args[2] ?? "");
              signalQueued?.();
            }
            return Effect.succeed({ exitCode: 0 });
          },
        },
        (t) =>
          Effect.gen(function* () {
            const home = yield* StateHome;
            const fileLock = yield* FileLock;
            const claims = yield* Claims;
            const waitPath = home.sessionLeasePath(SESSION_ID, "wait");
            const queued = yield* Deferred.make<void>();
            signalQueued = () => {
              Deferred.doneUnsafe(queued, Exit.void);
            };

            // Simulate a claim landing in the window between the first empty `claims.held`
            // check and the post-release Dekker recheck.
            let heldChecks = 0;
            const racedClaims = Claims.of({
              ...claims,
              held: (session) =>
                Effect.gen(function* () {
                  heldChecks += 1;
                  if (heldChecks === 2) {
                    const claim = yield* claims
                      .prepare(CODEX_HARNESS, t.pageDir, t.dir)
                      .pipe(Effect.orDie);
                    yield* claims.publish(t.pageDir, claim).pipe(Effect.orDie);
                    yield* t.comment("arrived during retirement").pipe(Effect.orDie);
                  }
                  return yield* claims.held(session);
                }),
            });

            const adapterFiber = yield* runAdapter(CODEX_HARNESS, "codex").pipe(
              Effect.provideService(Claims, racedClaims),
              Effect.forkChild,
            );

            yield* Deferred.await(queued);
            assert.deepStrictEqual(queuedIds, [SESSION_ID]);
            assert.isTrue(yield* fileLock.probeHeld(waitPath));

            // Removing the claim retires the adapter immediately and releases `.wait`.
            yield* claims.remove(t.pageDir);
            assert.strictEqual(yield* Fiber.join(adapterFiber), 0);
            assert.isFalse(yield* fileLock.probeHeld(waitPath));
          }),
      );
    },
  );

  it.live(
    "renews an older-protocol page before replacing the Codex adapter in Reconnect.serveAgain, and keeps the older adapter when renewal fails",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const fakeBin = yield* fs.makeTempDirectoryScoped({ prefix: "lf-cx-bin-" });
        const fakeCodex = pathService.join(fakeBin, "codex");
        yield* fs.writeFileString(fakeCodex, "#!/bin/sh\nexit 0\n");
        yield* fs.chmod(fakeCodex, 0o755);
        const envPath = `${fakeBin}:${(yield* readEnv("PATH")) ?? ""}`;

        // 1. Unrenewable page (unknown event kind at older protocol) keeps the older adapter intact.
        const unrenewableSpawns: Array<string> = [];
        yield* withCodexTask(
          {
            claim: false,
            env: { PATH: envPath },
            onSpawn: (cmd, args) =>
              Effect.sync(() => {
                unrenewableSpawns.push(`${cmd} ${args.join(" ")}`);
                return { exitCode: 0 };
              }),
          },
          (t) =>
            Effect.gen(function* () {
              const leases = yield* Leases;
              const home = yield* StateHome;
              const sessions = yield* Sessions;
              const reconnect = yield* Reconnect;

              yield* sessions.ensure(SESSION_ID, { kind: "pid", pid: process.pid });
              yield* sessions.syncTranscriptTurn(SESSION_ID, t.rollout.path);
              yield* t.claimPage(t.pageDir, "acq-old");
              yield* fs.writeFileString(
                pathService.join(t.pageDir, EVENTS_FILE),
                `${JSON.stringify({ id: "bad1", seq: 99, ts: "2026-01-01T00:00:00Z", kind: "unknown_future_kind", author: "agent" })}\n`,
                { flag: "a" },
              );
              yield* fs.writeFileString(
                pathService.join(t.pageDir, "layer.json"),
                JSON.stringify({
                  format: "leaf-layer/0.1",
                  packages: ["default"],
                }),
              );
              const waitPath = home.sessionLeasePath(SESSION_ID, "wait");
              yield* leases.supersede(waitPath, {
                commit: "000000000000",
                path: "/old-leaf",
                protocol: "0.1",
              });

              yield* reconnect.serveAgain(
                CODEX_HARNESS,
                yield* Clock.currentTimeMillis,
                t.dir,
              );
              assert.deepStrictEqual(unrenewableSpawns, []);
              assert.deepStrictEqual(yield* readLeaseRecord(waitPath), {
                commit: "000000000000",
                path: "/old-leaf",
                protocol: "0.1",
              });
              assert.isFalse(yield* leases.leaseSpeaksHere(waitPath));
            }),
        );

        // 2. Renewable older-protocol page is renewed BEFORE starting the replacement adapter.
        const layerFormatsAtAdapterSpawn: Array<string> = [];
        let renewablePage = "";
        yield* withCodexTask(
          {
            claim: false,
            env: { PATH: envPath },
            onSpawn: (cmd, args) =>
              Effect.gen(function* () {
                if (args[0] === "queue" && args[1] === "--help") {
                  return { exitCode: 0 };
                }
                if (args.includes("codex") && args.includes("run")) {
                  const text = yield* fs
                    .readFileString(pathService.join(renewablePage, "layer.json"))
                    .pipe(Effect.orDie);
                  layerFormatsAtAdapterSpawn.push(
                    String((JSON.parse(text) as { format?: string }).format ?? ""),
                  );
                }
                return { exitCode: 1, stderr: `stubbed ${cmd}` };
              }),
          },
          (t) =>
            Effect.gen(function* () {
              renewablePage = t.pageDir;
              const leases = yield* Leases;
              const home = yield* StateHome;
              const sessions = yield* Sessions;
              const reconnect = yield* Reconnect;

              yield* sessions.ensure(SESSION_ID, { kind: "pid", pid: process.pid });
              yield* sessions.syncTranscriptTurn(SESSION_ID, t.rollout.path);
              yield* t.claimPage(t.pageDir, "acq-renew");
              yield* fs.writeFileString(
                pathService.join(t.pageDir, "layer.json"),
                JSON.stringify({
                  format: "leaf-layer/0.1",
                  packages: ["default"],
                }),
              );
              const waitPath = home.sessionLeasePath(SESSION_ID, "wait");
              yield* leases.supersede(waitPath, {
                commit: "000000000000",
                path: "/old-leaf",
                protocol: "0.1",
              });

              yield* reconnect.serveAgain(
                CODEX_HARNESS,
                yield* Clock.currentTimeMillis,
                t.dir,
              );
              assert.isNull(yield* writeRefusal(t.pageDir));
              assert.deepStrictEqual(layerFormatsAtAdapterSpawn, [
                `leaf-layer/${KERNEL_PROTOCOL}`,
              ]);
            }),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
