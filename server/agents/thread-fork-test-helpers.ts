/**
 * Shared temp-page fixtures and CLI helpers for server agent contract tests
 * (`thread-reading`, `responses`, `forks`, `turn-end-check`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert } from "@effect/vitest";
import { DateTime, Effect, FileSystem, Path, type Scope } from "effect";
import { runMainCli } from "../commands/cli-test-helpers";
import { cmdPageState, type WholePageState } from "../commands/page-state";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { appendEvent } from "../records/test-helpers";
import { buildServedReading } from "../serving/served-page";
import { readData } from "../source/data";
import { Claims } from "./claims";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import {
  type AgentTestLayerOptions,
  type AgentTestServices,
  createPage,
  envFor,
  harnessOverrides,
  makeAgentTestLayer,
} from "./test-helpers";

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

export const claimForSession = Effect.fnUntraced(function* (
  pageDir: string,
  sessionId: string,
  cwd: string,
  options?: {
    readonly harness?: "claude-code" | "embedded";
    readonly agent?: string;
    readonly pid?: number;
  },
) {
  const claims = yield* Claims;
  const sessions = yield* Sessions;
  const lc = yield* sessions.ensure(sessionId, {
    kind: "pid",
    pid: options?.pid ?? process.pid,
  });
  yield* sessions.recordHookSeen(sessionId);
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
