/**
 * Shared Effect layers, temp-page fixtures, and CLI helpers for server agent
 * contract tests (`thread-reading`, `responses`, `forks-contracts`,
 * `turn-end-check-contracts`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert } from "@effect/vitest";
import {
  ConfigProvider,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Path,
  type Scope,
} from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { runMainCli } from "../commands/cli-test-helpers";
import {
  cmdPageState,
  type ThreadPageState,
  type WholePageState,
} from "../commands/page-state";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import type { RefusedError } from "../platform/refusals";
import { activateSource } from "../records/activation";
import { type EventRecord, readEvents } from "../records/events";
import { answerRef } from "../records/tasks-workflows";
import { withPageTransaction } from "../records/transaction";
import { buildServedReading } from "../serving/served-page";
import { PageServices } from "../serving/service-record";
import { WakeNotifier } from "../serving/services";
import { readData } from "../source/data";
import { RevisionCache, latestRevision } from "../source/revisions";
import { EVENTS_FILE, KERNEL_PROTOCOL, canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { SandboxBridge } from "./bridge";
import { Claims } from "./claims";
import { Completions } from "./completions";
import { Delivery } from "./delivery";
import { Harnesses } from "./harnesses/index";
import type { HarnessInstance, NudgeOptions } from "./harnesses/types";
import { HookTransport } from "./hook-transport";
import { Hooks } from "./hooks";
import { Presence } from "./presence";
import { Reconnect } from "./reconnect";
import { ServerControl } from "./server-control";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { Wake } from "./wake";

export const PLAN_GROUP = '<lf-options id="plan-choice" settled>';
export const DEFAULT_PAGE_HTML =
  '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>t</title></head>\n<body>\n<main>\n' +
  '<lf-group id="plan-questions" label="Open questions"><section id="plan">\n' +
  "<h2>Plan</h2>\n" +
  '<p id="lede">The cutoff lives in <a href="https://example.test/backfill"><code>jobs/backfill.py:88</code></a>.</p>\n' +
  '<lf-group id="plan-choice-decision" label="Which plan should lead?">\n' +
  '<h3 id="plan-choice-question">Which plan should lead?</h3>\n' +
  `${PLAN_GROUP}\n` +
  '<lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>\n' +
  '<lf-option id="backfill-first" label="Backfill first"><strong>Backfill first</strong> Run backfill.</lf-option>\n' +
  "</lf-options>\n</lf-group>\n</section></lf-group>\n</main>\n</body>\n</html>\n";

export const QUESTION_WIDGET =
  '<lf-options id="question"><lf-option id="question-a" label="A"><strong>A</strong> </lf-option></lf-options>';

const DeadHttpLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new Error("unreachable"),
        }),
      }),
    ),
  ),
);

const NoopServerControlLayer = Layer.succeed(
  ServerControl,
  ServerControl.of({ revive: () => Effect.undefined, moveServer: () => Effect.void }),
);

export interface AgentsLayerOptions {
  readonly onNudge?: (
    harness: HarnessInstance,
    line: () => string,
    options: NudgeOptions,
  ) => boolean;
  readonly wrapFs?: (base: FileSystem.FileSystem) => FileSystem.FileSystem;
}

export const makeAgentsTestLayer = (
  env: Record<string, string | undefined>,
  options?: AgentsLayerOptions,
) => {
  const baseServices = options?.wrapFs
    ? Layer.merge(
        BunServices.layer,
        Layer.effect(
          FileSystem.FileSystem,
          Effect.map(FileSystem.FileSystem, options.wrapFs),
        ).pipe(Layer.provide(BunServices.layer)),
      )
    : BunServices.layer;
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    Layer.orDie(FileLock.layer),
    ProcessInfo.layer,
    RevisionCache.layer,
    DeadHttpLayer,
    envLayer,
  ).pipe(Layer.provideMerge(baseServices));
  const mid = Layer.mergeAll(
    Leases.layerNoDeps,
    NoopServerControlLayer,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));
  const rawHarnesses = Harnesses.layer.pipe(Layer.provideMerge(mid));
  const harnessesLayer = options?.onNudge
    ? Layer.effect(
        Harnesses,
        Effect.map(Harnesses, (base) =>
          Harnesses.of({
            ...base,
            nudge: (harness, line, opts) =>
              Effect.sync(() => options.onNudge!(harness, line, opts)),
          }),
        ),
      ).pipe(Layer.provideMerge(rawHarnesses))
    : rawHarnesses;
  const claimsEtc = Layer.mergeAll(
    Claims.layer,
    SandboxBridge.layer,
    Completions.layer,
  ).pipe(Layer.provideMerge(harnessesLayer));
  const presenceLayer = Presence.layer.pipe(Layer.provideMerge(claimsEtc));
  const deliveryLayer = Delivery.layer.pipe(Layer.provideMerge(presenceLayer));
  const opsLayer = Layer.mergeAll(
    Wake.layer,
    Thread.layer,
    Reconnect.layer,
    HookTransport.layer,
  ).pipe(Layer.provideMerge(deliveryLayer));
  const wakeNotifierLayer = Layer.effect(
    WakeNotifier,
    Effect.gen(function* () {
      const wake = yield* Wake;
      const ctx = yield* Effect.context<
        FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
      >();
      return WakeNotifier.of({
        wakePage: (pageDir) =>
          wake
            .wakePendingPage(pageDir)
            .pipe(Effect.provideContext(ctx), Effect.asVoid, Effect.ignore),
        wakeInterrupted: () => Effect.void,
        wakeRetryAt: () => Effect.succeed(null),
        nameAdmittedThread: () => Effect.void,
        titleUntitledThreads: () => Effect.succeed(false),
      });
    }),
  ).pipe(Layer.provideMerge(opsLayer));
  return Hooks.layer.pipe(
    Layer.provideMerge(wakeNotifierLayer),
    Layer.provideMerge(opsLayer),
  );
};

export type AgentsTestEnv = Layer.Success<ReturnType<typeof makeAgentsTestLayer>>;

export const sessionEnv = (
  stateHome: string,
  session?: string,
  extra?: Record<string, string | undefined>,
): Record<string, string | undefined> => ({
  XDG_STATE_HOME: stateHome,
  CLAUDE_CODE_SESSION_ID: session,
  CLAUDE_PID: session !== undefined ? String(process.pid) : undefined,
  LEAF_SESSION_ID: undefined,
  CODEX_THREAD_ID: undefined,
  PI_SESSION_ID: undefined,
  ANTIGRAVITY_CONVERSATION_ID: undefined,
  ...extra,
});

export interface AgentsEnvCtx {
  readonly dir: string;
  readonly stateHome: string;
  readonly env: Record<string, string | undefined>;
}

export const withAgentsEnv = <A, E>(
  prefix: string,
  options: { readonly session?: string; readonly layer?: AgentsLayerOptions },
  fn: (ctx: AgentsEnvCtx) => Effect.Effect<A, E, AgentsTestEnv | Scope.Scope>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix });
    const stateHome = pathService.join(dir, "state");
    const env = sessionEnv(stateHome, options.session);
    return yield* fn({ dir, stateHome, env }).pipe(
      Effect.provide(makeAgentsTestLayer(env, options.layer)),
    );
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

export const initTestPage = Effect.fnUntraced(function* (
  parentDir: string,
  name = "page",
  options?: {
    readonly html?: string;
    readonly packages?: ReadonlyArray<string>;
    readonly activate?: boolean;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageDir = pathService.join(parentDir, name);
  yield* fs.makeDirectory(pageDir, { recursive: true });
  const canonical = yield* canonicalPath(pageDir);
  yield* fs.writeFileString(pathService.join(canonical, EVENTS_FILE), "");
  yield* fs.writeFileString(
    pathService.join(canonical, "layer.json"),
    JSON.stringify({
      format: `leaf-layer/${KERNEL_PROTOCOL}`,
      packages: options?.packages ?? ["default"],
    }),
  );
  yield* fs.writeFileString(
    pathService.join(canonical, "index.html"),
    options?.html ?? DEFAULT_PAGE_HTML,
  );
  if (options?.activate ?? true) {
    const res = yield* activateSource(canonical);
    assert.isNull(res.error, res.error ?? undefined);
  }
  return canonical;
});

export const claimForSession = Effect.fnUntraced(function* (
  pageDir: string,
  sessionId: string,
  cwd: string,
  options?: {
    readonly harness?: "claude-code" | "embedded";
    readonly agent?: string;
    readonly hookSeen?: boolean;
  },
) {
  const claims = yield* Claims;
  const sessions = yield* Sessions;
  const lc = yield* sessions.ensure(sessionId, { kind: "pid", pid: process.pid });
  if (options?.hookSeen ?? true) yield* sessions.recordHookSeen(sessionId);
  yield* claims.publish(pageDir, {
    page: pageDir,
    ts: yield* DateTime.now,
    id: sessionId,
    generation: lc.generation,
    acquisition: `acq-${sessionId}-${lc.generation}`,
    harness: options?.harness ?? "claude-code",
    agent: options?.agent ?? "Claude",
    cwd,
  });
  return lc;
});

export const initClaimedPage = (
  parentDir: string,
  name: string,
  sessionId = "s1",
  options?: Parameters<typeof initTestPage>[2] & Parameters<typeof claimForSession>[3],
) =>
  Effect.gen(function* () {
    const page = yield* initTestPage(parentDir, name, options);
    yield* claimForSession(page, sessionId, parentDir, options);
    return page;
  });

export const pageState = (
  pageDir: string,
  options?: { readonly includeFinished?: boolean },
) =>
  cmdPageState(pageDir, undefined, options).pipe(
    Effect.map((s) => s as WholePageState),
  );

export const threadState = (pageDir: string, threadId: string) =>
  cmdPageState(pageDir, threadId).pipe(Effect.map((s) => s as ThreadPageState));

export const appendEvent = (
  pageDir: string,
  event: Readonly<Record<string, unknown>>,
): Effect.Effect<
  EventRecord,
  unknown,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> =>
  withPageTransaction(pageDir, {}, (txn) =>
    txn.appendAdmitted(event).pipe(Effect.map(({ record }) => record)),
  );

export const say = (
  pageDir: string,
  author: "user" | "agent",
  text: string,
  extra?: Readonly<Record<string, unknown>>,
) =>
  appendEvent(pageDir, {
    kind: extra?.["parent"] !== undefined ? "reply" : "comment",
    author,
    ...(author === "agent" ? { agent: "Claude" } : {}),
    ...(extra?.["parent"] === undefined ? { revision: 1 } : {}),
    text,
    ...extra,
  });

export const act = (
  pageDir: string,
  widget: string,
  verb: string,
  detail: Readonly<Record<string, unknown>>,
  extra?: Readonly<Record<string, unknown>>,
) =>
  appendEvent(pageDir, {
    kind: "action",
    author: "user",
    revision: 1,
    widget,
    verb,
    detail,
    answered: true,
    ...extra,
  });

export const refFor = (pageDir: string, inputId: string) =>
  Effect.gen(function* () {
    const claims = yield* Claims;
    const holder = yield* claims.read(pageDir);
    return answerRef(pageDir, inputId, holder?.claim.id ?? null);
  });

export const assertRefused = (err: { readonly _tag: string }): RefusedError => {
  assert.strictEqual(err._tag, "RefusedError");
  return err as RefusedError;
};

export const activeRev = (pageDir: string) =>
  readEvents(pageDir).pipe(Effect.map(latestRevision));

export const runHookContext = Effect.fnUntraced(function* (
  sessionId: string,
  event: string,
  promptId = "p1",
) {
  const hooks = yield* Hooks;
  const out: Array<string> = [];
  yield* hooks.cmdHook(
    "claude-code",
    { hook_event_name: event, session_id: sessionId, prompt_id: promptId },
    {
      emit: (line) =>
        Effect.sync(() => {
          out.push(line);
        }),
    },
  );
  if (out.length === 0) return "";
  const parsed = JSON.parse(out.join("\n")) as {
    readonly hookSpecificOutput?: { readonly additionalContext?: string };
  };
  return parsed.hookSpecificOutput?.additionalContext ?? "";
});

export const cli = (
  args: ReadonlyArray<string>,
  env: Record<string, string | undefined>,
) => runMainCli(args, { env }).pipe(Effect.scoped);

export const cliOk = <T = Record<string, unknown>>(
  args: ReadonlyArray<string>,
  env: Record<string, string | undefined>,
) =>
  cli(args, env).pipe(
    Effect.map((r) => {
      assert.strictEqual(r.exitCode, 0, r.stderr || r.stdout);
      return JSON.parse(r.stdout) as T;
    }),
  );

export const readServedView = (pageDir: string) =>
  Effect.gen(function* () {
    const presence = yield* Presence;
    const events = yield* readEvents(pageDir);
    const reading = yield* presence.readWork(pageDir, events);
    const active = reading.active!;
    const served = buildServedReading({
      now: DateTime.formatIso(yield* DateTime.now),
      taken: events.at(-1)?.seq ?? 0,
      activeRevision: active.revision,
      events,
      allRevisions: new Set([active.revision]),
      revisions: new Map([[active.revision, active]]),
      work: reading.work,
      data: yield* readData(pageDir, reading.registry),
      files: {},
      presence: yield* presence.presence(pageDir, events),
    });
    return served.browser!.views[String(active.revision)]!;
  });
