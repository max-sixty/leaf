/**
 * Shared Effect test layer and domain helpers for agent state-machine contract
 * suites (`acks`, `wake-contracts`, `activity-contracts`, `stop-guard`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert } from "@effect/vitest";
import {
  ConfigProvider,
  DateTime,
  Deferred,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Scope,
} from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { TestClock } from "effect/testing";
import { FileLock } from "../platform/file-lock";
import { writeLeaseFd } from "../platform/fs-ops";
import { Leases, SERVER_LOCK } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { withActivatedPage } from "../records/activation";
import {
  type EventRecord,
  acknowledged,
  readEvents,
  toEventRecord,
} from "../records/events";
import { cmdStamp } from "../records/stamping";
import { withPageTransaction } from "../records/transaction";
import { ServingRuntime } from "../serving/runtime";
import { PageServices } from "../serving/service-record";
import { WakeNotifier } from "../serving/services";
import { RevisionCache } from "../source/revisions";
import { EVENTS_FILE, KERNEL_PROTOCOL, canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { SandboxBridge } from "./bridge";
import { Claims } from "./claims";
import { Completions } from "./completions";
import { Delivery } from "./delivery";
import { Harnesses } from "./harnesses/index";
import type { EnvironmentHarnessName, HookPayload } from "./harnesses/types";
import { HookTransport } from "./hook-transport";
import { Hooks } from "./hooks";
import { newEventId, startEvent } from "./page-ops";
import { Presence } from "./presence";
import { Reconnect } from "./reconnect";
import { LIFECYCLE_SUFFIX, type LiveTurn, SESSION_LIFECYCLE } from "./schemas";
import { ServerControl } from "./server-control";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { Wake } from "./wake";

export const DEAD_PID = 999_999_999;

export type HarnessKind = "claude-code" | "pi" | "codex" | "antigravity" | "none";

export interface HarnessOverrides {
  readonly nudge?: (
    line: () => string,
    options?: {
      readonly title?: string | undefined;
      readonly onFailure?:
        | ((code: number, detail: string) => Effect.Effect<void>)
        | undefined;
    },
  ) => Effect.Effect<boolean>;
  readonly liveTurn?: () => Effect.Effect<LiveTurn | null>;
  readonly inputReaches?: () => Effect.Effect<boolean>;
}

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

export const envFor = (
  kind: HarnessKind,
  stateHome: string,
  sid?: string,
  extra: Record<string, string | undefined> = {},
): Record<string, string | undefined> => ({
  XDG_STATE_HOME: stateHome,
  CLAUDE_CODE_SESSION_ID: kind === "claude-code" ? sid : undefined,
  CLAUDE_PID: kind === "claude-code" && sid ? String(process.pid) : undefined,
  PI_SESSION_ID: kind === "pi" ? sid : undefined,
  LEAF_PI_PID: kind === "pi" && sid ? String(process.pid) : undefined,
  LEAF_SESSION_ID: kind === "codex" ? sid : undefined,
  CODEX_THREAD_ID: undefined,
  ANTIGRAVITY_CONVERSATION_ID: kind === "antigravity" ? sid : undefined,
  ...extra,
});

export const makeAgentTestLayer = (
  env: Record<string, string | undefined>,
  options?: {
    readonly fileLockLayer?: Layer.Layer<FileLock>;
    readonly harnessOverrides?: HarnessOverrides;
  },
) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    options?.fileLockLayer ?? Layer.orDie(FileLock.layer),
    ProcessInfo.layer,
    RevisionCache.layer,
    DeadHttpLayer,
    NoopServerControlLayer,
    envLayer,
  );
  const mid = Layer.mergeAll(
    Leases.layerNoDeps,
    Sessions.layer,
    PageServices.layer,
    ServingRuntime.layer,
  ).pipe(Layer.provideMerge(infra));
  const ov = options?.harnessOverrides;
  const harnessesLayer = (
    ov === undefined
      ? Harnesses.layer
      : Layer.effect(
          Harnesses,
          Effect.map(Harnesses, (h) =>
            Harnesses.of({
              ...h,
              ...(ov.nudge ? { nudge: (_i, line, opts) => ov.nudge!(line, opts) } : {}),
              ...(ov.liveTurn ? { liveTurn: () => ov.liveTurn!() } : {}),
              ...(ov.inputReaches ? { inputReaches: () => ov.inputReaches!() } : {}),
            }),
          ),
        ).pipe(Layer.provide(Harnesses.layer))
  ).pipe(Layer.provideMerge(mid));
  const claimsEtc = Layer.mergeAll(
    Claims.layer,
    SandboxBridge.layer,
    Completions.layer,
  ).pipe(Layer.provideMerge(harnessesLayer));
  const deliveryLayer = Delivery.layer.pipe(
    Layer.provideMerge(Presence.layer.pipe(Layer.provideMerge(claimsEtc))),
  );
  const opsLayer = Layer.mergeAll(
    Wake.layer,
    Thread.layer,
    Reconnect.layer,
    HookTransport.layer,
  ).pipe(Layer.provideMerge(deliveryLayer));
  const hooksLayer = Hooks.layer.pipe(Layer.provideMerge(opsLayer));
  const wakeNotifierLayer = Layer.effect(
    WakeNotifier,
    Effect.map(Wake, (wake) =>
      WakeNotifier.of({
        wakePage: (p) => wake.wakePendingPage(p).pipe(Effect.ignore),
        wakeInterrupted: (p, l) => wake.wakeInterrupted(p, l).pipe(Effect.ignore),
        wakeRetryAt: (_p, r) =>
          wake.wakeRetryAt(r).pipe(Effect.orElseSucceed(() => null)),
        nameAdmittedThread: () => Effect.void,
        titleUntitledThreads: () => Effect.succeed(false),
      }),
    ),
  ).pipe(Layer.provideMerge(hooksLayer));
  return wakeNotifierLayer.pipe(Layer.provideMerge(BunServices.layer));
};

type AgentTestServices = Layer.Success<ReturnType<typeof makeAgentTestLayer>>;

export interface TestWorkspace {
  readonly dir: string;
  readonly stateHome: string;
  readonly env: Record<string, string | undefined>;
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
}

/** Run an Effect test inside a fresh temp dir with a full agent service layer. */
export const withAgentEnv = <A, E>(
  options: {
    readonly prefix: string;
    readonly harness?: HarnessKind;
    readonly sid?: string;
    readonly extraEnv?: (
      dir: string,
      path: Path.Path,
    ) => Record<string, string | undefined>;
    readonly clock?: string | number;
    readonly harnessOverrides?: HarnessOverrides;
  },
  body: (ws: TestWorkspace) => Effect.Effect<A, E, AgentTestServices | Scope.Scope>,
) =>
  Effect.gen(function* () {
    if (options.clock !== undefined) {
      yield* TestClock.setTime(
        typeof options.clock === "number"
          ? options.clock
          : DateTime.toEpochMillis(DateTime.makeUnsafe(options.clock)),
      );
    }
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: options.prefix });
    const stateHome = path.join(dir, "state");
    const env = envFor(
      options.harness ?? "claude-code",
      stateHome,
      options.sid,
      options.extraEnv?.(dir, path),
    );
    const layer = makeAgentTestLayer(env, {
      ...(options.harnessOverrides
        ? { harnessOverrides: options.harnessOverrides }
        : {}),
    });
    return yield* body({ dir, stateHome, env, fs, path }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

/** Assert every key in `expected` deep-equals the matching property on `actual`. */
export const expectFields = <T extends object>(
  actual: T,
  expected: Partial<Record<keyof T, unknown>>,
): void => {
  const picked: Record<string, unknown> = {};
  for (const key of Object.keys(expected)) {
    picked[key] = (actual as Record<string, unknown>)[key];
  }
  assert.deepStrictEqual(picked, expected);
};

export const writeJsonFile = (filePath: string, value: unknown) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(path.dirname(filePath), { recursive: true });
    yield* fs.writeFileString(filePath, JSON.stringify(value));
  });

export const initPage = Effect.fnUntraced(function* (
  pageDirRaw: string,
  html = "<!doctype html><html><head><title>Page</title></head><body><main><p>Hello</p></main></body></html>",
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pageDir = yield* canonicalPath(pageDirRaw);
  yield* fs.makeDirectory(pageDir, { recursive: true });
  yield* fs.writeFileString(path.join(pageDir, EVENTS_FILE), "");
  yield* fs.writeFileString(
    path.join(pageDir, "layer.json"),
    JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages: ["default"] }),
  );
  yield* fs.writeFileString(path.join(pageDir, "index.html"), html);
  yield* withActivatedPage(pageDir, () => Effect.void);
  return pageDir;
});

export const stampHtml = (pageDir: string, html: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.writeFileString(path.join(pageDir, "index.html"), html);
    yield* cmdStamp(pageDir, text);
  });

const DEFAULT_AGENT: Record<string, string> = {
  "claude-code": "Claude",
  codex: "Codex",
  pi: "Pi",
  antigravity: "Antigravity",
  embedded: "Agent",
};

export const claimSession = Effect.fnUntraced(function* (
  pageDir: string,
  options: {
    readonly id?: string;
    readonly harness?: "claude-code" | "codex" | "pi" | "antigravity" | "embedded";
    readonly agent?: string;
    readonly pid?: number;
    readonly job?: string;
    readonly appServerPid?: number;
    readonly turnOpened?: DateTime.Utc;
    readonly turnClosed?: DateTime.Utc;
    readonly cwd: string;
  },
) {
  const claims = yield* Claims;
  const sessions = yield* Sessions;
  const home = yield* StateHome;
  const sid = options.id ?? "s1";
  const deadPid = options.pid !== undefined && options.pid !== process.pid;
  const owner =
    options.job !== undefined
      ? ({ kind: "job", dir: options.job } as const)
      : options.appServerPid !== undefined
        ? ({ kind: "app-server", pid: options.appServerPid } as const)
        : ({ kind: "pid", pid: process.pid } as const);
  yield* sessions.ensure(sid, owner);
  if (options.turnOpened !== undefined) {
    yield* sessions.advanceTurn(sid, {
      running: false,
      observedAt: options.turnOpened,
    });
    yield* sessions.advanceTurn(sid, { running: true, observedAt: options.turnOpened });
  }
  if (options.turnClosed !== undefined) {
    yield* sessions.advanceTurn(sid, {
      running: false,
      observedAt: options.turnClosed,
    });
  }
  const latest = (yield* sessions.readLifecycle(sid))!;
  const harness = options.harness ?? "claude-code";
  const published = yield* claims.publish(pageDir, {
    page: pageDir,
    ts: latest.beganAt,
    id: sid,
    generation: latest.generation,
    acquisition: `acq-${sid}`,
    harness,
    agent: options.agent ?? DEFAULT_AGENT[harness]!,
    cwd: options.cwd,
  });
  if (deadPid) {
    yield* SESSION_LIFECYCLE.write(home.sessionFile(sid, LIFECYCLE_SUFFIX), {
      ...latest,
      owner: { kind: "pid", pid: options.pid! },
    });
  }
  return published;
});

export const fakeServing = Effect.fnUntraced(function* (
  pageDir: string,
  serverId = "srv",
) {
  const path = yield* Path.Path;
  const fileLock = yield* FileLock;
  const services = yield* PageServices;
  const lock = yield* fileLock.acquire(path.join(pageDir, SERVER_LOCK));
  yield* writeLeaseFd(lock.fd, serverId);
  yield* services.writeService(pageDir, {
    host: "127.0.0.1",
    bind: "127.0.0.1",
    port: 8111,
    enabled: true,
    lifetime: "session",
    runtime: {},
    serverId,
  });
  return lock;
});

const acquireEarly = <A, E, R>(eff: Effect.Effect<A, E, R | Scope.Scope>) =>
  Effect.gen(function* () {
    const child = yield* Scope.make();
    yield* Effect.addFinalizer(() => Scope.close(child, Exit.void));
    const value = yield* eff.pipe(Effect.provideService(Scope.Scope, child));
    return { value, release: Scope.close(child, Exit.void) };
  });

export const holdLease = (leasePath: string) =>
  acquireEarly(Leases.use((l) => l.takeLease(leasePath))).pipe(
    Effect.map(({ value, release }) => {
      if (!Option.isSome(value)) assert.fail(`expected lease ${leasePath}`);
      return { lock: value.value, release };
    }),
  );

export const holdLock = (lockPath: string) =>
  acquireEarly(FileLock.use((l) => l.acquire(lockPath)));

export const makeSpyFileLock = (targetPath: string) =>
  Effect.gen(function* () {
    const entered = yield* Deferred.make<void>();
    let armed = false;
    const layer = Layer.effect(
      FileLock,
      Effect.map(FileLock, (real) =>
        FileLock.of({
          ...real,
          withLock: (lockPath, use, opts) =>
            (armed && lockPath === targetPath
              ? Deferred.succeed(entered, undefined).pipe(Effect.asVoid)
              : Effect.void
            ).pipe(Effect.andThen(real.withLock(lockPath, use, opts))),
        }),
      ),
    ).pipe(Layer.provide(Layer.orDie(FileLock.layer)));
    return { layer, entered, arm: (on: boolean) => void (armed = on) };
  });

export const appendEvent = (
  pageDir: string,
  event: Readonly<Record<string, unknown>>,
  ts?: string,
) =>
  withPageTransaction(
    pageDir,
    ts !== undefined ? { now: Effect.succeed(ts) } : {},
    (txn) => txn.appendAdmitted(event).pipe(Effect.map((r) => r.record)),
  );

export const appendRawRecord = (
  pageDir: string,
  event: Readonly<Record<string, unknown>>,
) =>
  withPageTransaction(pageDir, {}, (txn) =>
    DateTime.now.pipe(
      Effect.flatMap((now) =>
        txn.appendRecords([
          toEventRecord(
            { id: newEventId(txn.events), ts: DateTime.formatIso(now), ...event },
            txn.events.length + 1,
          ),
        ]),
      ),
      Effect.map(([record]) => record!),
    ),
  );

export const appendComment = (pageDir: string, text: string, id?: string) =>
  appendEvent(pageDir, {
    kind: "comment",
    author: "user",
    revision: 1,
    text,
    ...(id !== undefined ? { id } : {}),
  });

export const appendUserReply = (
  pageDir: string,
  parent: string,
  text: string,
  extra?: Readonly<Record<string, unknown>>,
) =>
  appendEvent(pageDir, {
    kind: "reply",
    author: "user",
    parent,
    revision: 1,
    text,
    ...extra,
  });

export const appendAction = (
  pageDir: string,
  widget: string,
  verb: string,
  detail: Readonly<Record<string, unknown>>,
  opts?: { readonly answered?: boolean; readonly revision?: number },
) =>
  appendEvent(pageDir, {
    kind: "action",
    author: "user",
    revision: opts?.revision ?? 1,
    widget,
    verb,
    detail,
    ...(opts?.answered !== undefined ? { answered: opts.answered } : {}),
  });

export const ackCursor = (pageDir: string) =>
  readEvents(pageDir).pipe(Effect.map(acknowledged));

export const freezeEvents = Effect.fnUntraced(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
) {
  const delivery = yield* Delivery;
  return yield* withPageTransaction(pageDir, {}, (txn) =>
    delivery
      .batchData(pageDir, txn, events)
      .pipe(Effect.flatMap((b) => delivery.recordDelivery([b]))),
  );
});

export const receiveLatest = Effect.fnUntraced(function* (pageDir: string, sid = "s1") {
  const delivery = yield* Delivery;
  const sessions = yield* Sessions;
  const payload = yield* withPageTransaction(pageDir, {}, (txn) =>
    Effect.gen(function* () {
      const items = yield* delivery.deliverable(txn);
      if (items.length === 0) return null;
      return yield* delivery.recordDelivery([
        yield* delivery.batchData(pageDir, txn, items),
      ]);
    }),
  );
  if (payload === null) return null;
  yield* sessions.openTurn(sid);
  yield* delivery.receive(payload, sid, { unseen: true });
  return payload;
});

export const declareWork = Effect.fnUntraced(function* (
  pageDir: string,
  text: string,
  options?: {
    readonly session?: string;
    readonly agent?: string | null;
    readonly ts?: string;
  },
) {
  const session = options?.session ?? "s1";
  const agent = options?.agent === undefined ? "Claude" : options.agent;
  const voice = agent !== null ? { agent, session } : undefined;
  const turn = yield* Sessions.use((s) => s.actingTurn(session));
  return yield* withPageTransaction(
    pageDir,
    options?.ts !== undefined ? { now: Effect.succeed(options.ts) } : {},
    (txn) =>
      Effect.gen(function* () {
        const taskId = newEventId(txn.events);
        const [, start] = yield* txn.appendAllAdmitted([
          {
            kind: "task",
            id: taskId,
            author: "agent",
            ...(voice ?? { session }),
            subject: { kind: "page" },
            title: text,
          },
          startEvent(taskId, text, voice, turn),
        ]);
        return start!;
      }),
  );
});

export const startItem = Effect.fnUntraced(function* (
  pageDir: string,
  item: string,
  text: string,
  sessionId = "s1",
  agent = "Pi",
) {
  const turn = yield* Sessions.use((s) => s.actingTurn(sessionId));
  return yield* appendEvent(
    pageDir,
    startEvent(item, text, { agent, session: sessionId }, turn),
  );
});

export const taskDone = (pageDir: string, item: string, text?: string) =>
  withActivatedPage(pageDir, ({ tx, activation }) =>
    activation.error !== null
      ? Effect.fail(new RefusedError({ reason: activation.error }))
      : tx
          .appendAdmitted({
            kind: "task_status",
            author: "agent",
            item,
            state: "done",
            ...(text !== undefined ? { detail: text } : {}),
          })
          .pipe(Effect.map((r) => r.record)),
  );

export const endAllOwnTasks = (pageDir: string) =>
  withPageTransaction(pageDir, {}, (txn) =>
    Effect.gen(function* () {
      const { work } = yield* Presence.use((p) => p.readWork(pageDir, txn.events));
      for (const task of work.durable.log.openOwnTasks) {
        yield* txn.appendAdmitted({
          kind: "task_status",
          author: "agent",
          item: task.id,
          state: "done",
        });
      }
    }),
  );

export const runHook = Effect.fnUntraced(function* (
  harness: EnvironmentHarnessName,
  payload: HookPayload,
) {
  const lines: Array<string> = [];
  yield* Hooks.use((h) =>
    h.cmdHook(harness, payload, {
      emit: (line) => Effect.sync(() => void lines.push(line)),
    }),
  );
  return lines.join("\n");
});

export const hook = (
  harness: EnvironmentHarnessName,
  event: string,
  sid: string,
  extra?: Readonly<Record<string, unknown>>,
) => runHook(harness, { hook_event_name: event, session_id: sid, ...extra });
