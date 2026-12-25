/**
 * Unified regression catalogue of agent-facing context Leaf injects via code,
 * plus map verification against `src/leaf/agent-context.md`.
 *
 * Reviews and diffs of agent-facing wording and context budgets read the
 * snapshot: a top-level budget ledger covering real built delivery envelopes
 * (including `threads`, `events`, and `handling` byte splits), `$events.handling`
 * and `$events.answering` clause sizes (indexed without duplicating clause text
 * from `kernel-registry.json`), delivery framing and pointers, lifecycle hook
 * notices, Stop/prompt remedies, the lines that wake a session, and
 * background fork prompts.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, expect, it } from "@effect/vitest";
import { ConfigProvider, DateTime, Effect, FileSystem, Layer, Path } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { TestClock } from "effect/testing";
import browserRegistryJson from "../../browser/registry.json";
import { runMainCli } from "../commands/cli-test-helpers";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import type { CanonicalActivity, ServedAnswer } from "../records/activity";
import type { EventRecord } from "../records/events";
import { cmdStamp } from "../records/stamping";
import type { OwnTaskRecord } from "../records/tasks-workflows";
import {
  type PageTransactionHandle,
  withPageTransaction,
} from "../records/transaction";
import { PageServices } from "../serving/service-record";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  kernelRegistry,
} from "../source/registry";
import { RevisionCache } from "../source/revisions";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { SandboxBridge } from "./bridge";
import { Claims } from "./claims";
import { Completions } from "./completions";
import {
  CUT_SHORT,
  Delivery,
  deliveryPointerXml,
  INLINE_OPENING,
  inlineContext,
  pointerContext,
} from "./delivery";
import { linePrompt } from "./forks";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import { ANSWER_INSTRUCTION } from "./harnesses/types";
import { ATTENTION_OPENING, HookTransport, type PagePlan } from "./hook-transport";
import { Hooks } from "./hooks";
import { guidance } from "./instructions";
import { eventClauses, newEventId } from "./page-ops";
import { repairPrompt } from "./page-repair";
import { Presence } from "./presence";
import { Reconnect } from "./reconnect";
import type { PageClaim, SessionLifecycle } from "./schemas";
import { ServerControl } from "./server-control";
import { Sessions } from "./sessions";
import { handedSummaryLine, summaryPrompt, toldSummaryLine } from "./summary-fork";
import { Thread } from "./thread";
import {
  answerForm,
  FOUND,
  formatPageBlock,
  foundLine,
  GUIDANCE,
  owedLine,
  toldAskLine,
  unaskedLine,
  writerInstruction,
} from "./turn-end-check";
import { leftLine, Wake } from "./wake";
import { waitAcknowledgement } from "./watch";

const FIXED_NOW_ISO = "2026-11-30T12:00:00.000Z";
const FIXED_NOW_MS = Date.parse(FIXED_NOW_ISO);

const CATALOGUE_SECTIONS = [
  "budget_summary",
  "delivery_clauses_index",
  "delivery_framing",
  "lifecycle_notices",
  "remedies",
  "wakes",
  "fork_prompts",
] as const;

// Hook events registered in harness configs / Pi extension that manage turn or
// session lifetime without injecting agent-facing context.
const NON_CONTEXT_HOOK_EVENTS = new Set(["PreToolUse", "SessionEnd", "Interrupt"]);
const NON_CONTEXT_PI_EVENTS = new Set([
  "session_start",
  "session_shutdown",
  "tool_result",
  "agent_start",
  "agent_settled",
]);

const PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<title>t</title>
</head>
<body>
<main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <p>The cutoff lives in <a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>.</p>
  <lf-group id="plan-choice-decision" label="Which plan should lead?">
    <h3 id="plan-choice-question">Which plan should lead?</h3>
    <lf-options id="plan-choice" settled>
      <lf-option id="flag-first" label="Flag first"><small class="lf-tag">effort: low</small><small class="lf-tag">risk: med</small> <strong>Flag first</strong>
        Ship dark.
      </lf-option>
      <lf-option id="backfill-first" label="Backfill first"><small class="lf-tag">effort: med</small><small class="lf-tag">risk: low</small> <strong>Backfill first</strong>
        Verify, then flip. <em>My take: do this first.</em>
      </lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main>
</body>
</html>`;

const utf8Encoder = new TextEncoder();

const getRepoRoot = Path.Path.useSync((pathService) =>
  pathService.resolve(import.meta.dirname, "../.."),
);

const NoopServerControlLayer = Layer.succeed(
  ServerControl,
  ServerControl.of({
    revive: () => Effect.undefined,
    moveServer: () => Effect.void,
  }),
);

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

const makeContextLayer = (env: Record<string, string | undefined>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    Layer.orDie(FileLock.layer),
    ProcessInfo.layer,
    RevisionCache.layer,
    DeadHttpLayer,
    envLayer,
  );
  const mid = Layer.mergeAll(
    Leases.layerNoDeps,
    NoopServerControlLayer,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));
  const harnessesLayer = Harnesses.layer.pipe(Layer.provideMerge(mid));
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
  return Hooks.layer.pipe(
    Layer.provideMerge(opsLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

const shippedCoreRegistry = (): ComposedRegistry => {
  const kernel = kernelRegistry();
  const events = kernel["$events"] as ComposedRegistry["$events"];
  return {
    ...EMPTY_COMPOSED_REGISTRY,
    ...kernel,
    ...browserRegistryJson,
    $events: events,
  } as ComposedRegistry;
};

const codePointLength = (text: string): number => [...text].length;

const opening = (text: string, limit = 56): string => {
  const words = text.trim().split(/\s+/);
  const out: Array<string> = [];
  for (const word of words) {
    const candidate = [...out, word].join(" ");
    if (out.length > 0 && candidate.length > limit) break;
    out.push(word);
  }
  return out.join(" ");
};

const distinctClauses = (registry: ComposedRegistry) => {
  const grouped = new Map<
    string,
    {
      readonly chars: number;
      readonly applies_to: Array<string>;
      readonly when: Array<unknown>;
      readonly opening: string;
    }
  >();

  for (const bucket of ["handling", "answering"] as const) {
    for (const [kind, clauses] of Object.entries(registry.$events[bucket])) {
      for (const clause of clauses) {
        let entry = grouped.get(clause.text);
        if (entry === undefined) {
          entry = {
            chars: codePointLength(clause.text),
            applies_to: [],
            when: [],
            opening: opening(clause.text),
          };
          grouped.set(clause.text, entry);
        }
        const label = `${bucket}.${kind}`;
        if (!entry.applies_to.includes(label)) {
          entry.applies_to.push(label);
        }
        const whenVal = clause.when !== undefined ? clause.when : "always";
        const whenKey = JSON.stringify(whenVal);
        if (!entry.when.some((existing) => JSON.stringify(existing) === whenKey)) {
          entry.when.push(whenVal);
        }
      }
    }
  }

  const named: Record<
    string,
    {
      readonly chars: number;
      readonly applies_to: ReadonlyArray<string>;
      readonly when: ReadonlyArray<unknown>;
      readonly opening: string;
    }
  > = {};
  let index = 1;
  for (const item of grouped.values()) {
    named[`c${String(index).padStart(2, "0")}`] = item;
    index += 1;
  }

  const typicalEvents: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
    comment_untitled: {
      kind: "comment",
      thread: { title: null },
      answer: { kind: "reply" },
    },
    reply_titled: {
      kind: "reply",
      thread: { title: "Rollout" },
      answer: { kind: "reply" },
    },
    reaction_on_reply: {
      kind: "reply",
      emoji: "👍",
      thread: { title: "Rollout" },
      answer: { kind: "reply" },
    },
    action_page_question: {
      kind: "action",
      meaning: { scope: "page" },
      answer: { kind: "status" },
    },
    action_in_thread: {
      kind: "action",
      meaning: { scope: "thread" },
      answer: { kind: "reply" },
    },
    resolve: { kind: "resolve" },
    edit_rewrite: {
      kind: "edit",
      text: "Updated wording",
      thread: { title: "Rollout" },
      answer: { kind: "reply" },
    },
  };

  const typicalChars: Record<string, number> = {};
  for (const [name, event] of Object.entries(typicalEvents)) {
    typicalChars[name] = eventClauses(event, registry).reduce(
      (sum, clause) => sum + codePointLength(clause.text),
      0,
    );
  }
  return { clauses: named, typicalChars };
};

const appendCarriedRecord = (
  txn: PageTransactionHandle,
  event: Omit<EventRecord, "seq" | "ts" | "id"> & { readonly id?: string },
) =>
  txn
    .appendRecords([
      {
        ...event,
        id: event.id ?? newEventId(txn.events),
        seq: txn.events.length + 1,
        ts: FIXED_NOW_ISO,
      } as EventRecord,
    ])
    .pipe(Effect.map((records) => records[0]!));

const makeServedAnswer = (input: string, ref: string): ServedAnswer => ({
  id: input,
  input,
  message: input,
  seq: 1,
  revision: 1,
  subject: { kind: "thread", id: input },
  coordinate: ["thread", input],
  task: `task-${input}`,
  state: "waiting",
  reason: null,
  detail: null,
  detail_seq: null,
  delivery_seq: null,
  delivery_session: null,
  delivery_turn: null,
  handed_seq: null,
  agent: null,
  session: null,
  failure: null,
  started_by: [],
  taken_in: false,
  queued: false,
  handling: false,
  ts: FIXED_NOW_ISO,
  thread: input,
  answer: { kind: "reply", parent: input, responds: input, ref },
});

const makeOwnTask = (id: string, promptText: string): OwnTaskRecord => ({
  id,
  source: { kind: "task", id, subject: { kind: "page" } },
  state: "waiting",
  reason: null,
  outcome: null,
  next_actor: "agent",
  prompt: { text: promptText, target: null },
  thread: null,
  message: null,
  answer: null,
  end: null,
  waiting_on: null,
  gates: [],
  start: null,
  seq: 1,
  ts: FIXED_NOW_ISO,
  agent: "Claude",
  session: "s1",
  revision: 1,
  leading: null,
  steps: [],
});

const makeDummyPlan = (
  page: string,
  harness: HarnessInstance,
  options?: {
    readonly owed?: PagePlan["owed"];
    readonly dueOwnTasks?: PagePlan["dueOwnTasks"];
    readonly running?: PagePlan["running"];
    readonly pending?: PagePlan["pending"];
    readonly watched?: boolean;
    readonly listening?: boolean;
  },
): PagePlan => {
  const ts = DateTime.makeUnsafe(FIXED_NOW_ISO);
  const claim: PageClaim = {
    page,
    ts,
    id: harness.session,
    generation: "gen-1",
    acquisition: "acq-1",
    harness: harness.name,
    agent: harness.agent,
    cwd: page,
  };
  const lifecycle: SessionLifecycle = {
    id: harness.session,
    generation: "gen-1",
    revision: 1,
    beganAt: ts,
    endedAt: null,
    providerNamedTurns: true,
    owner: { kind: "pid", pid: process.pid },
    turn: { kind: "open", id: "turn-1", openedAt: ts },
  };
  const state: CanonicalActivity = {
    presence: "here",
    state: "waiting",
    reason: null,
    intervention: null,
    detail: "",
    observed: "",
    observed_kind: null,
    counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
    ts: FIXED_NOW_ISO,
    next_transition_at: null,
    detail_source: null,
    workflows: [],
    own_tasks: [],
    records: [],
    answers: [],
  };
  return {
    page,
    claim,
    lifecycle,
    harness,
    state,
    listening: options?.listening ?? false,
    pending: options?.pending ?? [],
    batch: null,
    owed: options?.owed ?? [],
    dueOwnTasks: options?.dueOwnTasks ?? [],
    running: options?.running ?? [],
    watched: options?.watched ?? false,
    preview: false,
    unwritable: null,
    unready: null,
  };
};

const sectionText = (markdown: string, heading: string): string => {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(
    `^## ${escaped}\\n([\\s\\S]*?)(?=\\n## |(?![\\s\\S]))`,
    "m",
  ).exec(markdown);
  assert.isNotNull(match, `missing section ## ${heading} in src/leaf/agent-context.md`);
  return match![1]!;
};

const helpSubcommands = (help: string): ReadonlyArray<string> =>
  (help.split("\nSUBCOMMANDS\n")[1]?.split("\n\n")[0] ?? "")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => line.trim().split(/\s+/)[0]!);

describe("agents/agent-context", () => {
  it.live(
    "agent-context.md map matches hooks, catalogue sections, paths, symbols, and CLI commands",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* getRepoRoot;
        const mapPath = pathService.join(root, "src/leaf/agent-context.md");
        const text = yield* fs.readFileString(mapPath);

        // 1. Delivery paths match every context-carrying hook event across all 4 harnesses (two-way).
        const deliveryPaths = sectionText(text, "Delivery paths");
        const registeredEvents = new Set<string>();
        for (const [relPath, key] of [
          ["hooks/hooks.json", "hooks"],
          ["hooks/codex.json", "hooks"],
          ["hooks.json", "leaf"],
        ] as const) {
          const payload = JSON.parse(
            yield* fs.readFileString(pathService.join(root, relPath)),
          ) as Record<string, Record<string, unknown>>;
          for (const event of Object.keys(payload[key]!)) {
            registeredEvents.add(event);
          }
        }
        const claudeModule = yield* fs.readFileString(
          pathService.join(root, "hooks/claude-code.ts"),
        );
        for (const match of claudeModule.matchAll(/deliver\(\$, "(\w+)"/g)) {
          registeredEvents.add(match[1]!);
        }
        const piModule = yield* fs.readFileString(
          pathService.join(root, "hooks/pi.ts"),
        );
        const piEvents = new Set(
          [...piModule.matchAll(/pi\.on\("([^"]+)"/g)].map((m) => m[1]!),
        );
        assert.isAbove(
          piEvents.size,
          0,
          "expected pi.on(...) registrations in hooks/pi.ts",
        );

        const expectedHookEvents = new Set<string>();
        for (const ev of registeredEvents) {
          if (!NON_CONTEXT_HOOK_EVENTS.has(ev)) expectedHookEvents.add(ev);
        }
        for (const ev of piEvents) {
          if (!NON_CONTEXT_PI_EVENTS.has(ev)) expectedHookEvents.add(ev);
        }

        const documentedHookEvents = new Set<string>();
        for (const block of deliveryPaths.matchAll(/^- \*\*[^*]+\*\* \(([^)]+)\)/gm)) {
          for (const token of block[1]!.matchAll(/`([^`]+)`/g)) {
            documentedHookEvents.add(token[1]!);
          }
        }
        assert.deepStrictEqual(
          [...documentedHookEvents].sort(),
          [...expectedHookEvents].sort(),
        );

        // 2. Budget and wording review names CATALOGUE_SECTIONS (two-way).
        const reviewSection = sectionText(text, "Budget and wording review");
        const documentedSections = [...reviewSection.matchAll(/`(\w+)`/g)].map(
          (m) => m[1]!,
        );
        assert.deepStrictEqual(documentedSections, [...CATALOGUE_SECTIONS]);

        // 3. Every backticked repository path exists.
        const pathPrefixes = [
          "src/",
          "server/",
          "browser/",
          "hooks/",
          "skills/",
          "tests/",
          "worker/",
        ];
        const citedCode = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
        const repoPaths = [
          ...new Set(
            citedCode.filter(
              (item) =>
                !item.includes(" ") &&
                (item === "hooks.json" ||
                  pathPrefixes.some((prefix) => item.startsWith(prefix))),
            ),
          ),
        ].sort();
        assert.isAbove(
          repoPaths.length,
          0,
          "expected cited repo paths in agent-context.md",
        );
        for (const relPath of repoPaths) {
          assert.isTrue(
            yield* fs.exists(pathService.join(root, relPath)),
            `cited path ${JSON.stringify(relPath)} in ${mapPath} does not exist`,
          );
        }

        // 4. Every cited `module.name` or `module.py` exists in `src/leaf/`.
        const citedNames = [
          ...new Map(
            [...text.matchAll(/`([a-z_]+)\.(\w+)`/g)].map((m) => [
              `${m[1]}.${m[2]}`,
              [m[1]!, m[2]!] as const,
            ]),
          ).values(),
        ].sort((a, b) => `${a[0]}.${a[1]}`.localeCompare(`${b[0]}.${b[1]}`));
        assert.isAbove(
          citedNames.length,
          0,
          "expected cited names in agent-context.md",
        );

        const pyFiles = [
          ...new Bun.Glob("**/*.py").scanSync({
            cwd: pathService.join(root, "src/leaf"),
          }),
        ];
        for (const [mod, name] of citedNames) {
          const matches = pyFiles.filter(
            (rel) => pathService.basename(rel) === `${mod}.py`,
          );
          assert.isAbove(matches.length, 0, `${mod}.py is no module of Leaf's`);
          if (name !== "py") {
            const sources = yield* Effect.forEach(matches, (rel) =>
              fs.readFileString(pathService.join(root, "src/leaf", rel)),
            );
            const defRe = new RegExp(`^(?:def ${name}\\(|${name}\\b.* = )`, "m");
            assert.isTrue(
              sources.some((src) => defRe.test(src)),
              `no ${mod}.py defines ${name}`,
            );
          }
        }

        // 5. Every cited `leaf <cmd>` resolves against the live TS CLI help tree.
        const cliInvocations = [
          ...new Set(citedCode.filter((item) => item.startsWith("leaf "))),
        ].sort();
        assert.isAbove(
          cliInvocations.length,
          0,
          "expected cited `leaf ...` CLI commands in agent-context.md",
        );

        const helpCache = new Map<string, ReadonlyArray<string>>();
        const getSubcommands = (prefix: ReadonlyArray<string>) =>
          Effect.gen(function* () {
            const key = prefix.join(" ");
            const cached = helpCache.get(key);
            if (cached !== undefined) return cached;
            const res = yield* runMainCli([...prefix, "--help"]);
            assert.strictEqual(res.exitCode, 0, res.stderr);
            const subs = helpSubcommands(res.stdout);
            helpCache.set(key, subs);
            return subs;
          });

        for (const invocation of cliInvocations) {
          const tokens = invocation
            .split(/\s+/)
            .slice(1)
            .filter((t) => !t.startsWith("<") && !t.startsWith("-"));
          assert.isAbove(tokens.length, 0, `empty leaf CLI invocation: ${invocation}`);
          const prefix: Array<string> = [];
          for (const token of tokens) {
            const subs = yield* getSubcommands(prefix);
            assert.include(
              subs,
              token,
              `${JSON.stringify(invocation)}: unknown subcommand ${JSON.stringify(token)}`,
            );
            prefix.push(token);
          }
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.effect(
    "agent-context catalogue matches snapshot across clauses, envelopes, framing, notices, remedies, wakes, and fork prompts",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(FIXED_NOW_MS);
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* getRepoRoot;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ctx-cat-" });
        const stateHome = pathService.join(dir, "state");
        const configHome = pathService.join(dir, "config");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["default"],
          }),
        );
        yield* fs.writeFileString(pathService.join(pageDir, "index.html"), PAGE_HTML);

        const skillFile = pathService.join(root, "skills/leaf/SKILL.md");
        const configFile = pathService.join(configHome, "leaf/config.toml");

        const normalize = (text: string): string =>
          text
            .replaceAll(pageDir, "<page>")
            .replaceAll(skillFile, "<skill>")
            .replaceAll(configFile, "<config>")
            .replaceAll(root, "<plugin-root>");

        const layer = makeContextLayer({
          XDG_STATE_HOME: stateHome,
          XDG_CONFIG_HOME: configHome,
          CLAUDE_CODE_SESSION_ID: "s1",
          CLAUDE_PID: String(process.pid),
          LEAF_DELIVERS: String(process.pid),
        });

        const catalogue = yield* Effect.gen(function* () {
          const harnesses = yield* Harnesses;
          const claims = yield* Claims;
          const sessions = yield* Sessions;
          const delivery = yield* Delivery;
          const threadService = yield* Thread;
          const hooks = yield* Hooks;
          const hookTransport = yield* HookTransport;
          const wake = yield* Wake;

          // Claim page for s1 (with hooksRan recorded so wake says "arrives with this message").
          const ccHarness = (yield* harnesses.fromEnv)!;
          const claim = yield* claims.prepare(ccHarness, pageDir, dir);
          yield* claims.publish(pageDir, claim);
          yield* sessions.recordHookSeen("s1");

          // 1. Distinct delivery clauses + real envelopes.
          const coreRegistry = shippedCoreRegistry();
          const { clauses, typicalChars: typicalClauseChars } =
            distinctClauses(coreRegistry);
          assert.isTrue(Object.values(clauses).every((item) => item.chars > 0));

          const measureEnvelope = (
            batchEvents: ReadonlyArray<EventRecord>,
            deliveryId: string,
          ) =>
            Effect.gen(function* () {
              const captured = yield* withPageTransaction(pageDir, {}, (txn) =>
                delivery.batchData(pageDir, txn, batchEvents),
              );
              const mutable = structuredClone(captured) as unknown as {
                page: string;
                handling: Record<string, string>;
                threads: Array<{
                  messages?: Array<{ ts?: string }>;
                  summaries?: Array<{ id?: string }>;
                }>;
                events: Array<{
                  ts?: string;
                  answer?: { ref?: string };
                }>;
              };
              mutable.page = "<page>";
              for (const thread of mutable.threads ?? []) {
                for (const msg of thread.messages ?? []) {
                  if (msg.ts !== undefined) msg.ts = FIXED_NOW_ISO;
                }
                for (const summary of thread.summaries ?? []) {
                  if (summary.id !== undefined) summary.id = "sum00001";
                }
              }
              for (const ev of mutable.events ?? []) {
                if (ev.ts !== undefined) ev.ts = FIXED_NOW_ISO;
                if (typeof ev.answer?.ref === "string") {
                  ev.answer.ref = ev.answer.ref.replace(pageDir, "<page>");
                }
              }
              const inline = inlineContext({
                id: deliveryId,
                batches: [mutable as unknown as Readonly<Record<string, unknown>>],
              });
              const sectionBytes = (value: unknown) =>
                utf8Encoder.encode(JSON.stringify(value, null, 1)).byteLength;

              return {
                total_bytes: utf8Encoder.encode(inline).byteLength,
                handling_bytes: sectionBytes(mutable.handling ?? {}),
                threads_bytes: sectionBytes(mutable.threads ?? []),
                events_bytes: sectionBytes(mutable.events ?? []),
              };
            });

          // Stamp version 1 and build real envelopes across the four typical turns.
          yield* cmdStamp(pageDir, "stamped");

          const { record: comment } = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn.appendAdmitted({
              id: "c0000001",
              kind: "comment",
              author: "user",
              revision: 1,
              anchor: { element: "plan" },
              text: "Should we gate the rollout behind a flag first?",
            }),
          );
          const commentBudget = yield* measureEnvelope([comment], "1111111100000001");

          const { answer1 } = yield* withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              yield* appendCarriedRecord(txn, {
                id: "r0000001",
                kind: "reply",
                author: "agent",
                attention: false,
                parent: comment.id,
                ephemeral: true,
                text: "Checking the flag rollout config.",
              });
              const answer1Rec = yield* appendCarriedRecord(txn, {
                id: "r0000002",
                kind: "reply",
                author: "agent",
                attention: false,
                parent: comment.id,
                text: "Yes, gating behind a flag keeps rollback instant.",
              });
              yield* appendCarriedRecord(txn, {
                id: "r0000003",
                kind: "reply",
                author: "user",
                attention: true,
                parent: comment.id,
                text: "What about the migration timing?",
              });
              yield* appendCarriedRecord(txn, {
                id: "r0000004",
                kind: "reply",
                author: "agent",
                attention: false,
                parent: comment.id,
                ephemeral: true,
                text: "Drafting the migration timeline.",
              });
              yield* appendCarriedRecord(txn, {
                id: "r0000005",
                kind: "reply",
                author: "agent",
                attention: false,
                parent: comment.id,
                text: "The migration can run after one clean day on the flag.",
              });
              return { answer1: answer1Rec };
            }),
          );

          yield* threadService.cmdSummarize(
            pageDir,
            comment.id,
            answer1.id,
            "Agreed to gate rollout behind a flag for instant rollback.",
          );

          const followup = yield* withPageTransaction(pageDir, {}, (txn) =>
            appendCarriedRecord(txn, {
              id: "r0000006",
              kind: "reply",
              author: "user",
              attention: true,
              parent: comment.id,
              text: "Sounds good — add that date to the plan.",
            }),
          );
          const replyBudget = yield* measureEnvelope([followup], "1111111100000002");

          const resolved = yield* withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              yield* appendCarriedRecord(txn, {
                id: "r0000007",
                kind: "reply",
                author: "agent",
                attention: false,
                parent: comment.id,
                responds: followup.id,
                text: "Added the migration date to the plan.",
              });
              return yield* appendCarriedRecord(txn, {
                id: "res00001",
                kind: "resolve",
                author: "user",
                attention: true,
                thread: comment.id,
              });
            }),
          );
          const resolveBudget = yield* measureEnvelope([resolved], "1111111100000004");

          const { record: action } = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn.appendAdmitted({
              id: "a0000001",
              kind: "action",
              author: "user",
              revision: 1,
              widget: "plan-choice",
              verb: "choose",
              detail: { value: ["flag-first"] },
              answered: true,
            }),
          );
          const actionBudget = yield* measureEnvelope([action], "1111111100000003");

          const typicalEnvelopes = {
            comment_single: commentBudget,
            reply_with_dead_progress_and_summary: replyBudget,
            resolve_only: resolveBudget,
            action_page_question: actionBudget,
          };

          // 2. Delivery framing, pointers, and acknowledgement instructions.
          const claude = yield* harnesses.fromHook("claude-code", "s1");
          const codex = yield* harnesses.fromHook("codex", "s1");
          const antigravity = yield* harnesses.fromHook("antigravity", "s1");
          const embedded: HarnessInstance = {
            name: "embedded",
            session: "s1",
            agent: "Codex",
            appServerPid: 1,
          };

          const deliveryFraming: Record<string, string> = {
            inline_opening: INLINE_OPENING,
            pointer_context_one: pointerContext({
              id: "1111111122222222",
              batches: [{ page: pageDir, events: [{}] }],
            }),
            pointer_context_many: pointerContext({
              id: "1111111122222222",
              batches: [{ page: pageDir, events: [{}, {}] }],
            }),
            pointer_xml: deliveryPointerXml("1111111122222222"),
            wait_ack_claude: waitAcknowledgement(
              claude,
              pageDir,
              "1111111122222222",
              (cmd) => harnesses.runAck(claude.name, cmd),
            ),
            wait_ack_codex: waitAcknowledgement(
              codex,
              pageDir,
              "1111111122222222",
              (cmd) => harnesses.runAck(codex.name, cmd),
            ),
            wait_ack_bare: waitAcknowledgement(
              null,
              pageDir,
              "1111111122222222",
              (cmd) => harnesses.runAck(null, cmd),
            ),
            cut_short: CUT_SHORT,
          };

          // 3. Non-delivery lifecycle hook notices.
          const staleItem = {
            kind: "stale" as const,
            page: pageDir,
            summary:
              "The page says the rollout ships dark, but your turn shipped it behind a flag.",
            quote: "Shipped the rollout behind the new flag.",
          };

          yield* fs.makeDirectory(pathService.dirname(configFile), { recursive: true });
          yield* fs.writeFileString(
            configFile,
            "instructions = 'Load the leaf-preferences skill.'\n",
          );
          const compactWithInstructions = (yield* hooks.reloadSkill("s1")) ?? "";
          yield* fs.remove(configFile);

          const lifecycleNotices: Record<string, string> = {
            session_start_compact: (yield* hooks.reloadSkill("s1")) ?? "",
            session_start_compact_with_instructions: compactWithInstructions,
            turn_end_check_found_fixed: yield* foundLine(
              pageDir,
              staleItem,
              "s1",
              true,
              [{ old: "dark.", new: "behind a flag." }],
            ),
            turn_end_check_found_unfixed_current: yield* foundLine(
              pageDir,
              staleItem,
              "s1",
              true,
            ),
            turn_end_check_found_unfixed_earlier: yield* foundLine(
              pageDir,
              staleItem,
              "s1",
              false,
            ),
            turn_end_check_found_overtaken: yield* foundLine(
              pageDir,
              {
                kind: "overtaken",
                page: pageDir,
                summary:
                  "Your reply in 'Rollout window' gives 12 hosts; the run you quoted counted 11.",
                quote: "The rollout reaches 12 hosts.",
              },
              "s1",
              true,
            ),
            turn_end_check_told_new_thread: toldAskLine(
              pageDir,
              "Rollout window",
              "Should we roll out Tuesday or Wednesday?",
              "Ship dark.",
              {
                kind: "comment",
                id: "m1",
                seq: 1,
                revision: 1,
                ts: FIXED_NOW_ISO,
                author: "agent",
                attention: false,
                text: "Should we roll out Tuesday or Wednesday?",
                anchor: { element: "plan", quote: "Ship dark." },
                question: true,
              },
              "",
              [],
            ),
            turn_end_check_told_again_widget: toldAskLine(
              pageDir,
              "Rollout window",
              "Pick a window below.",
              "",
              {
                kind: "reply",
                id: "m2",
                seq: 2,
                ts: FIXED_NOW_ISO,
                author: "agent",
                attention: false,
                parent: "m1",
                text: "Pick a window below.",
              },
              "message:m1",
              [],
            ),
            turn_end_check_unasked: unaskedLine(
              pageDir,
              "Rollout window",
              "<script>bad()</script>",
              "script tags are not allowed",
              false,
            ),
            turn_end_check_owed: owedLine(
              pageDir,
              "Rollout window",
              "message:m1",
              "thread t1 has an unanswered user message",
            ),
            summary_fork_told: toldSummaryLine(pageDir, {
              thread: "t1",
              id: "sum1",
              from: "m1",
              through: "m4",
              text: "Agreed to ship behind a flag and defer the schema cleanup.",
            }),
            summary_fork_handed: handedSummaryLine(
              pageDir,
              { thread: "t1", from: "m1", through: "m4" },
              "fork timed out",
            ),
          };

          // 4. Stop / prompt remedies across harnesses.
          const owedPlan = makeDummyPlan(pageDir, claude, {
            owed: [makeServedAnswer("c1", "/pages/plan:c1:5f2c9ab1")],
            watched: true,
          });
          const duePlan = makeDummyPlan(pageDir, claude, {
            dueOwnTasks: [makeOwnTask("t1", "Rebuild the banner")],
            watched: true,
          });
          const fortyMinutesAgo = DateTime.formatIso(
            DateTime.makeUnsafe(FIXED_NOW_MS - 40 * 60 * 1000),
          );
          const runningItems = [
            {
              item: "u1",
              text: "A worker is checking the diff",
              ts: fortyMinutesAgo,
            },
          ];
          const pendingStub: ReadonlyArray<EventRecord> = [
            {
              id: "c1",
              seq: 1,
              revision: 1,
              kind: "comment",
              author: "user",
              ts: FIXED_NOW_ISO,
              attention: true,
              text: "pending",
            },
          ];

          const firstRemedy = (plan: PagePlan) =>
            hookTransport.remedies([plan]).pipe(Effect.map((list) => list[0]![0]));

          const remedies: Record<string, string> = {
            attention_opening: ATTENTION_OPENING,
            answer_instruction: ANSWER_INSTRUCTION,
            owed_update: yield* firstRemedy(owedPlan),
            due_promise: yield* firstRemedy(duePlan),
            running_list: yield* firstRemedy(
              makeDummyPlan(pageDir, claude, {
                running: runningItems,
                watched: true,
              }),
            ),
            unpicked_claude: yield* firstRemedy(
              makeDummyPlan(pageDir, claude, { pending: pendingStub }),
            ),
            unpicked_codex_listening: yield* firstRemedy(
              makeDummyPlan(pageDir, codex, {
                pending: pendingStub,
                listening: true,
              }),
            ),
            unpicked_codex_unwatched: yield* firstRemedy(
              makeDummyPlan(pageDir, codex, {
                pending: pendingStub,
                listening: false,
              }),
            ),
            nothing_listening_codex_listening: yield* firstRemedy(
              makeDummyPlan(pageDir, codex, { listening: true }),
            ),
            nothing_listening_codex_unwatched: yield* firstRemedy(
              makeDummyPlan(pageDir, codex, { listening: false }),
            ),
            unpicked_antigravity: yield* firstRemedy(
              makeDummyPlan(pageDir, antigravity, { pending: pendingStub }),
            ),
            unpicked_embedded: yield* firstRemedy(
              makeDummyPlan(pageDir, embedded, { pending: pendingStub }),
            ),
          };

          // 5. What wakes a session between turns, by a watch or a nudge.
          const asked = yield* withPageTransaction(pageDir, {}, (txn) =>
            appendCarriedRecord(txn, {
              kind: "comment",
              author: "user",
              attention: true,
              revision: 1,
              text: "Add the camera first.",
            }),
          );
          const wakes: Record<string, string> = yield* withPageTransaction(
            pageDir,
            {},
            (txn) =>
              Effect.gen(function* () {
                return {
                  wake_input: yield* wake.inputLine(txn.pageDir, txn.events, [asked]),
                  wake_owed_update: leftLine(txn.pageDir, txn.events, {
                    updates: [makeServedAnswer(asked.id, "/pages/plan:c1:5f2c9ab1")],
                    ownTasks: [],
                  }),
                  wake_due_task: leftLine(txn.pageDir, txn.events, {
                    updates: [],
                    ownTasks: [makeOwnTask("t1", "Rebuild the banner")],
                  }),
                };
              }),
          );

          // 6. Background fork prompts (static overhead + prompt templates).
          const guidanceBlocks = yield* guidance(GUIDANCE);
          const turnEndMd = (yield* fs.readFileString(
            pathService.join(root, "server/agents/turn-end-check.md"),
          )).trim();
          const writerInst = yield* writerInstruction(
            { asks: [], findings: [] },
            null,
            {},
          );
          const writerSystem =
            writerInst.do === "complete"
              ? String(writerInst.request["system"] ?? "")
              : "";

          const guidanceParagraphs: Record<string, number> = {};
          GUIDANCE.forEach(([name, openingStr], idx) => {
            guidanceParagraphs[`${name}: ${openingStr}`] = guidanceBlocks[idx]!.length;
          });

          const answerFormText = answerForm();
          const totalStaticChars =
            turnEndMd.length +
            guidanceBlocks.reduce((sum, block) => sum + block.length, 0) +
            answerFormText.length;

          const samplePageBlock = formatPageBlock({
            title: "Rollout plan",
            path: "<page>",
            questions: ["decision: Ship Tuesday or Wednesday?"],
            gated: [],
            asked: [],
            started: [
              {
                item: "u1",
                about: 'the user\'s message in thread "Rollout"',
                line: "checking the tests",
              },
            ],
            owed: [],
            text: "Rollout plan\nThe backfill moves to Tuesdays.",
          });

          const lineForkIdle = linePrompt("<thread-json>", []);
          const lineForkRunning = linePrompt("<thread-json>", [
            { tool: "Bash", input: { command: "pytest" } },
          ]);
          const summaryForkPrompt = yield* summaryPrompt("<thread-json>", {
            from: "m1",
            through: "m4",
          });
          const pageRepairPrompt = repairPrompt("<page>", [
            {
              summary: "The page says the backfill runs nightly; it moved to Tuesdays.",
              quote: "The backfill moves to Tuesdays.",
              edit: null,
            },
          ]);

          const forkPrompts = {
            line_fork_idle: lineForkIdle,
            line_fork_running: lineForkRunning,
            summary_fork: summaryForkPrompt,
            page_repair_prompt: pageRepairPrompt,
            turn_end_check_static_overhead_chars: {
              turn_end_check_md: turnEndMd.length,
              guidance_paragraphs: guidanceParagraphs,
              answer_form: answerFormText.length,
              writer_system: writerSystem.length,
              total_static_chars: totalStaticChars,
            },
            turn_end_check_found_kinds: { ...FOUND },
            turn_end_check_answer_form: answerFormText,
            turn_end_check_page_block_sample: samplePageBlock,
          };

          const normMap = (items: Readonly<Record<string, string>>) =>
            Object.fromEntries(
              Object.entries(items).map(([k, v]) => [k, normalize(v)]),
            );

          const normFraming = normMap(deliveryFraming);
          const normNotices = normMap(lifecycleNotices);
          const normRemedies = normMap(remedies);
          const normWakes = normMap(wakes);

          const charMap = (items: Readonly<Record<string, string>>) =>
            Object.fromEntries(
              Object.entries(items).map(([k, v]) => [k, codePointLength(v)]),
            );

          const budgetSummary = {
            typical_delivery_envelope_bytes: typicalEnvelopes,
            delivery_clauses_distinct_count: Object.keys(clauses).length,
            delivery_clauses_distinct_total_chars: Object.values(clauses).reduce(
              (sum, item) => sum + item.chars,
              0,
            ),
            typical_event_clause_chars: typicalClauseChars,
            delivery_framing_chars: charMap(normFraming),
            lifecycle_notices_chars: charMap(normNotices),
            remedies_chars: charMap(normRemedies),
            wakes_chars: charMap(normWakes),
            fork_prompts_static_chars: {
              line_fork_idle: lineForkIdle.length,
              line_fork_running: lineForkRunning.length,
              summary_fork: summaryForkPrompt.length,
              turn_end_check_static_without_page_text: totalStaticChars,
            },
          };

          return {
            budget_summary: budgetSummary,
            delivery_clauses_index: clauses,
            delivery_framing: normFraming,
            lifecycle_notices: normNotices,
            remedies: normRemedies,
            wakes: normWakes,
            fork_prompts: forkPrompts,
          };
        }).pipe(Effect.provide(layer));

        assert.deepStrictEqual(Object.keys(catalogue), [...CATALOGUE_SECTIONS]);
        yield* Effect.promise(() =>
          expect(`${JSON.stringify(catalogue, null, 2)}\n`).toMatchFileSnapshot(
            "./__snapshots__/agent-context.snap",
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
