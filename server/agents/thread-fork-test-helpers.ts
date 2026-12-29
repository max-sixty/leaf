/**
 * Shared temp-page fixtures and CLI helpers for server agent contract tests
 * (`thread-reading`, `responses`, `forks`, `turn-end-check`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert } from "@effect/vitest";
import { DateTime, Effect, FileSystem, Path, type Scope } from "effect";
import { cliJson, runMainCli } from "../commands/cli-test-helpers";
import { cmdPageState, type WholePageState } from "../commands/page-state";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { TEST_PAGE, TEST_PAGE_GROUP, appendEvent } from "../records/test-helpers";
import { buildServedReading } from "../serving/served-page";
import { readData } from "../source/data";
import { Presence } from "./presence";
import {
  type AgentTestLayerOptions,
  type AgentTestServices,
  claimSession,
  createPage,
  envFor,
  harnessOverrides,
  makeAgentTestLayer,
} from "./test-helpers";

export const PLAN_GROUP = TEST_PAGE_GROUP;
export const DEFAULT_PAGE_HTML = TEST_PAGE;

export const sessionEnv = (
  stateHome: string,
  session?: string,
  extra?: Record<string, string | undefined>,
): Record<string, string | undefined> =>
  envFor("claude-code", stateHome, session, extra);

export interface AgentsEnvCtx {
  readonly dir: string;
  readonly stateHome: string;
  readonly env: Record<string, string | undefined>;
  readonly nudged: Array<string>;
}

export const withAgentsEnv = <A, E>(
  prefix: string,
  options: { readonly session?: string; readonly layer?: AgentTestLayerOptions },
  fn: (ctx: AgentsEnvCtx) => Effect.Effect<A, E, AgentTestServices | Scope.Scope>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix });
    const stateHome = pathService.join(dir, "state");
    const env = sessionEnv(stateHome, options.session);
    const nudged: Array<string> = [];
    const layer = makeAgentTestLayer(env, {
      wrapHarnesses: harnessOverrides({
        nudge: (line) =>
          Effect.sync(() => {
            nudged.push(line());
            return true;
          }),
      }),
      ...options.layer,
    });
    return yield* fn({ dir, stateHome, env, nudged }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

export const initTestPage = Effect.fnUntraced(function* (
  parentDir: string,
  name = "page",
  options?: { readonly html?: string; readonly activate?: boolean },
) {
  const canonical = yield* createPage(
    parentDir,
    options?.html ?? DEFAULT_PAGE_HTML,
    name,
  );
  if (options?.activate ?? true) {
    const res = yield* activateSource(canonical);
    assert.isNull(res.error, res.error ?? undefined);
  }
  return canonical;
});

export const claimForSession = (
  pageDir: string,
  sessionId: string,
  cwd: string,
  options?: {
    readonly harness?: "claude-code" | "embedded";
    readonly agent?: string;
    readonly pid?: number;
  },
) =>
  claimSession(pageDir, {
    id: sessionId,
    cwd,
    harness: options?.harness ?? "claude-code",
    agent: options?.agent ?? "Claude",
    pid: options?.pid,
    hookSeen: true,
    acquisition: (g) => `acq-${sessionId}-${g}`,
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
) =>
  appendEvent(pageDir, {
    kind: "action",
    author: "user",
    revision: 1,
    widget,
    verb,
    detail,
    answered: true,
  });

export const cli = (
  args: ReadonlyArray<string>,
  env: Record<string, string | undefined>,
) => runMainCli(args, { env }).pipe(Effect.scoped);

export const cliOk = <T = Record<string, unknown>>(
  args: ReadonlyArray<string>,
  env: Record<string, string | undefined>,
) => cliJson<T>(args, { env }).pipe(Effect.scoped);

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
