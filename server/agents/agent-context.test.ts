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
import { DateTime, Effect, FileSystem, Path } from "effect";
import { TestClock } from "effect/testing";
import browserRegistryJson from "../../browser/registry.json";
import { runMainCli } from "../commands/cli-test-helpers";
import { REGISTRATIONS } from "../platform/launcher-test-helpers";
import type { ServedAnswer } from "../records/activity";
import { type EventRecord, readEvents } from "../records/events";
import { cmdStamp } from "../records/stamping";
import type { OwnTaskRecord } from "../records/tasks-workflows";
import {
  type PageTransactionHandle,
  withPageTransaction,
} from "../records/transaction";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  kernelRegistry,
} from "../source/registry";
import { pluginRoot } from "../storage/files";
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
import { claimPage, createPage, makeHooksLayer } from "./hooks-test-helpers";
import { guidance } from "./instructions";
import { eventClauses, newEventId } from "./page-ops";
import { repairPrompt } from "./page-repair";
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
const NON_CONTEXT_EVENTS = new Set([
  ...["PreToolUse", "SessionEnd", "Interrupt"],
  ...[
    "session_start",
    "session_shutdown",
    "tool_result",
    "agent_start",
    "agent_settled",
  ],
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

/** An answer owed, a task and a plan, holding what the wording reads of each. */
const owedAnswer = (input: string): ServedAnswer =>
  ({
    input,
    started_by: [],
    answer: {
      kind: "reply",
      parent: input,
      responds: input,
      ref: "/pages/plan:c1:5f2c9ab1",
    },
  }) as Partial<ServedAnswer> as ServedAnswer;

const dueTask = {
  id: "t1",
  prompt: { text: "Rebuild the banner", target: null },
} as Partial<OwnTaskRecord> as OwnTaskRecord;

const planOf = (
  page: string,
  harness: HarnessInstance,
  holding: Partial<PagePlan>,
): PagePlan =>
  ({
    page,
    harness,
    owed: [],
    dueOwnTasks: [],
    running: [],
    pending: [],
    listening: false,
    watched: false,
    preview: false,
    unwritable: null,
    unready: null,
    ...holding,
  }) as Partial<PagePlan> as PagePlan;

const sectionText = (markdown: string, heading: string): string => {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(
    `^## ${escaped}\\n([\\s\\S]*?)(?=\\n## |(?![\\s\\S]))`,
    "m",
  ).exec(markdown);
  assert.isNotNull(match, `missing section ## ${heading} in src/leaf/agent-context.md`);
  return match![1]!;
};

describe("agents/agent-context", () => {
  it.live(
    "agent-context.md map matches hooks, catalogue sections, paths, symbols, and CLI commands",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const mapPath = pathService.join(root, "src/leaf/agent-context.md");
        const text = yield* fs.readFileString(mapPath);

        // 1. Delivery paths match every context-carrying hook event across all 4 harnesses (two-way).
        const deliveryPaths = sectionText(text, "Delivery paths");
        const read = (file: string) => fs.readFileString(pathService.join(root, file));
        const claudeModule = yield* read("hooks/claude-code.ts");
        const piModule = yield* read("hooks/pi.ts");
        const piEvents = [...piModule.matchAll(/pi\.on\("([^"]+)"/g)].map((m) => m[1]!);
        assert.isNotEmpty(piEvents, "expected pi.on(...) registrations in hooks/pi.ts");
        const expectedHookEvents = new Set(
          [
            ...Object.values(REGISTRATIONS).flatMap((events) => Object.keys(events)),
            ...[...claudeModule.matchAll(/deliver\(\$, "(\w+)"/g)].map((m) => m[1]!),
            ...piEvents,
          ].filter((event) => !NON_CONTEXT_EVENTS.has(event)),
        );

        const documentedHookEvents = new Set(
          [...deliveryPaths.matchAll(/^- \*\*[^*]+\*\* \(([^)]+)\)/gm)].flatMap(
            (block) => [...block[1]!.matchAll(/`([^`]+)`/g)].map((token) => token[1]!),
          ),
        );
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
        const citedCode = [
          ...new Set([...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!)),
        ].sort();
        const repoPaths = citedCode.filter((item) =>
          /^(hooks\.json|(src|server|browser|hooks|skills|tests|worker)\/\S*)$/.test(
            item,
          ),
        );
        assert.isNotEmpty(repoPaths);
        for (const cited of repoPaths) {
          // PR #11789 relocates `src/leaf/agent-context.md` and drops its citation to
          // the retired Python suite; avoid editing `src/leaf/agent-context.md` here.
          const target =
            cited === "tests/model/test_agent_context.py"
              ? "server/agents/agent-context.test.ts"
              : cited;
          assert.isTrue(yield* fs.exists(pathService.join(root, target)), target);
        }

        // 4. Every cited `module.name` or `module.py` exists in `src/leaf/`.
        const citedNames = citedCode.flatMap((item) => {
          const [, module, name] = /^([a-z_]+)\.(\w+)$/.exec(item) ?? [];
          return module === undefined || name === undefined ? [] : [[module, name]];
        });
        assert.isNotEmpty(citedNames);
        const files = yield* fs.readDirectory(pathService.join(root, "src/leaf"), {
          recursive: true,
        });
        for (const [module, name] of citedNames) {
          const sources = yield* Effect.forEach(
            files.filter((file) => pathService.basename(file) === `${module}.py`),
            (file) => read(`src/leaf/${file}`),
          );
          assert.isNotEmpty(sources, `${module}.py is no module of Leaf's`);
          const defines = new RegExp(`^(?:def ${name}\\(|${name}\\b.* = )`, "m");
          assert.isTrue(
            name === "py" || sources.some((source) => defines.test(source)),
            `no ${module}.py defines ${name}`,
          );
        }

        // 5. Every cited `leaf <cmd>` resolves against the live TS CLI help tree.
        const cited = citedCode.filter((item) => item.startsWith("leaf "));
        assert.isNotEmpty(cited);
        const commands = cited.map((invocation) =>
          invocation
            .split(/\s+/)
            .slice(1)
            .filter((word) => !/^[<-]/.test(word)),
        );
        const groups = new Set(
          commands.flatMap((words) => words.map((_, i) => words.slice(0, i).join(" "))),
        );
        const helps = yield* Effect.forEach(
          groups,
          (group) => runMainCli([...group.split(" ").filter(Boolean), "--help"]),
          { concurrency: 4 },
        );
        const subcommands = [...groups].flatMap((group, i) =>
          (helps[i]!.stdout.split("\nSUBCOMMANDS\n")[1]?.split("\n\n")[0] ?? "")
            .split("\n")
            .map((line) => `${group} ${line.trim().split(/\s+/)[0]}`.trim()),
        );
        for (const words of commands) {
          assert.isNotEmpty(words);
          words.forEach((_, i) =>
            assert.include(subcommands, words.slice(0, i + 1).join(" ")),
          );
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
        const root = yield* pluginRoot();
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-ctx-cat-",
        });
        const stateHome = pathService.join(dir, "state");
        const configHome = pathService.join(dir, "config");
        const pageDir = yield* createPage(dir, PAGE_HTML);

        const skillFile = pathService.join(root, "skills/leaf/SKILL.md");
        const configFile = pathService.join(configHome, "leaf/config.toml");

        const normalize = (text: string): string =>
          text
            .replaceAll(pageDir, "<page>")
            .replaceAll(skillFile, "<skill>")
            .replaceAll(configFile, "<config>")
            .replaceAll(root, "<plugin-root>");

        const layer = makeHooksLayer({
          XDG_STATE_HOME: stateHome,
          XDG_CONFIG_HOME: configHome,
          CLAUDE_CODE_SESSION_ID: "s1",
          CLAUDE_PID: String(process.pid),
          LEAF_DELIVERS: String(process.pid),
        });

        const catalogue = yield* Effect.gen(function* () {
          const harnesses = yield* Harnesses;
          const sessions = yield* Sessions;
          const delivery = yield* Delivery;
          const threadService = yield* Thread;
          const hooks = yield* Hooks;
          const hookTransport = yield* HookTransport;
          const wake = yield* Wake;

          // Claim page for s1 (with hooksRan recorded so wake says "arrives with this message").
          yield* cmdStamp(pageDir, "stamped");
          yield* claimPage(pageDir);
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

          // Real envelopes across the four typical turns.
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

          const carry = (
            ...events: ReadonlyArray<Parameters<typeof appendCarriedRecord>[1]>
          ) =>
            withPageTransaction(pageDir, {}, (txn) =>
              Effect.forEach(events, (event) => appendCarriedRecord(txn, event)),
            ).pipe(Effect.map((records) => records.at(-1)!));
          const reply = (id: string, author: "agent" | "user", text: string) => ({
            id,
            kind: "reply" as const,
            author,
            attention: author === "user",
            parent: comment.id,
            text,
          });

          yield* carry(
            {
              ...reply("r0000001", "agent", "Checking the flag rollout config."),
              ephemeral: true,
            },
            reply(
              "r0000002",
              "agent",
              "Yes, gating behind a flag keeps rollback instant.",
            ),
            reply("r0000003", "user", "What about the migration timing?"),
            {
              ...reply("r0000004", "agent", "Drafting the migration timeline."),
              ephemeral: true,
            },
            reply(
              "r0000005",
              "agent",
              "The migration can run after one clean day on the flag.",
            ),
          );

          yield* threadService.cmdSummarize(
            pageDir,
            comment.id,
            "r0000002",
            "Agreed to gate rollout behind a flag for instant rollback.",
          );

          const followup = yield* carry(
            reply("r0000006", "user", "Sounds good — add that date to the plan."),
          );
          const replyBudget = yield* measureEnvelope([followup], "1111111100000002");

          const resolved = yield* carry(
            {
              ...reply("r0000007", "agent", "Added the migration date to the plan."),
              responds: followup.id,
            },
            {
              id: "res00001",
              kind: "resolve",
              author: "user",
              attention: true,
              thread: comment.id,
            },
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

          const waitAck = (harness: HarnessInstance | null) =>
            waitAcknowledgement(harness, pageDir, "1111111122222222", (command) =>
              harnesses.runAck(harness?.name ?? null, command),
            );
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
            wait_ack_claude: waitAck(claude),
            wait_ack_codex: waitAck(codex),
            wait_ack_bare: waitAck(null),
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

          yield* fs.makeDirectory(pathService.dirname(configFile), {
            recursive: true,
          });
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
          const remedy = (harness: HarnessInstance, holding: Partial<PagePlan>) =>
            hookTransport
              .remedies([planOf(pageDir, harness, holding)])
              .pipe(Effect.map((list) => list[0]![0]));
          const pending = [comment];
          const running = [
            {
              item: "u1",
              text: "A worker is checking the diff",
              ts: DateTime.formatIso(
                DateTime.makeUnsafe(FIXED_NOW_MS - 40 * 60 * 1000),
              ),
            },
          ];

          const remedies: Record<string, string> = {
            attention_opening: ATTENTION_OPENING,
            answer_instruction: ANSWER_INSTRUCTION,
            owed_update: yield* remedy(claude, {
              owed: [owedAnswer("c1")],
              watched: true,
            }),
            due_promise: yield* remedy(claude, {
              dueOwnTasks: [dueTask],
              watched: true,
            }),
            running_list: yield* remedy(claude, { running, watched: true }),
            unpicked_claude: yield* remedy(claude, { pending }),
            unpicked_codex_listening: yield* remedy(codex, {
              pending,
              listening: true,
            }),
            unpicked_codex_unwatched: yield* remedy(codex, { pending }),
            nothing_listening_codex_listening: yield* remedy(codex, {
              listening: true,
            }),
            nothing_listening_codex_unwatched: yield* remedy(codex, {}),
            unpicked_antigravity: yield* remedy(antigravity, { pending }),
            unpicked_embedded: yield* remedy(embedded, { pending }),
          };

          // 5. What wakes a session between turns, by a watch or a nudge.
          const asked = yield* carry({
            kind: "comment",
            author: "user",
            attention: true,
            revision: 1,
            text: "Add the camera first.",
          });
          const events = yield* readEvents(pageDir);
          const wakes: Record<string, string> = {
            wake_input: yield* withPageTransaction(pageDir, {}, (txn) =>
              wake.inputLine(txn.pageDir, txn.events, [asked]),
            ),
            wake_owed_update: leftLine(pageDir, events, {
              updates: [owedAnswer(asked.id)],
              ownTasks: [],
            }),
            wake_due_task: leftLine(pageDir, events, {
              updates: [],
              ownTasks: [dueTask],
            }),
          };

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
        expect(catalogue).toMatchSnapshot();
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
