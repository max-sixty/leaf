/**
 * `leaf-dev eval run` — run the eval catalog through Promptfoo, on any harness.
 *
 * This command does only what Promptfoo can't: it builds each Leaf arm (`head` from the
 * working tree, and with `--base` a `base` at the merge base or a ref, as `chooseArms`
 * copies them), and expands the catalog's and named case files' task/context addresses
 * into Promptfoo tests. Short authoring cases (`metadata.authoring`) and complete tasks
 * (`metadata.executor`) reach their agents through `scenario-provider.ts`, each in a home
 * of its own that holds the harness's login (`lib/harnesses/sandbox.ts`). Promptfoo owns
 * the rest: repetition, concurrency, assertions, the console table, and the result
 * database its viewer reads. Options this command doesn't declare go to `promptfoo eval`.
 *
 * A provider is one column of the results: a harness on one arm (`claude-code/head`,
 * `codex/base`, or `claude-code/html` for the plain HTML control). A test is one case
 * address under one condition.
 *
 * `--from RUN` grades a retained run's saved outputs again instead of authoring: each test
 * replays one saved result in that result's column, graded by its case's assertions as its
 * case now states them, and `--judge` names a judgment to make of the saved samples
 * instead (`regrade.ts` owns the replay and the judgments). Its results join Promptfoo's
 * store and viewer like any other run's.
 *
 * No path an author, fork or judge is handed names what the run measures. A checkout's
 * directory carries its branch's name, and a case's or arm's name describes the behavior
 * under test, so either would prime every arm toward it. A run therefore lives in
 * `leaf-dev`'s state home (`eval/`), as Promptfoo keeps its record in its own home, and
 * each directory an agent sees inside it is named at random. `.tmp/eval/<run>` links to
 * the run, and the next `eval run` deletes a stored run whose link is gone, so a run lasts
 * as long as its worktree.
 *
 * A run could instead be built in a temporary directory and moved into `.tmp/eval`
 * afterwards. But its records name its files by absolute path, and agents read those same
 * paths in prompts and transcripts. Rewriting the paths to the new location would misstate
 * what the agents read, and keeping them would leave `--from` and the report with paths
 * that are gone. Nor does a link in front of a checkout path hide it, since Leaf and
 * Claude Code resolve paths.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Console, Duration, Effect, FileSystem, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { readEnv } from "../../../../server/platform/util.ts";
import {
  armEnvironment,
  armEntries,
  type Arms,
  chooseArms,
  describeArms,
  optionalBaseFlag,
  PAYLOAD,
  scrubApiKeys,
} from "../../lib/arms.ts";
import { WINDOWS } from "../../lib/browser.ts";
import {
  asUserError,
  evidenceDirectory,
  forwardsOptions,
  tryUser,
  userError,
} from "../../lib/cli.ts";
import type { JsonRecord } from "../../lib/harnesses/child.ts";
import { HOST_CLAUDE_CONFIG_VARIABLE } from "../../lib/harnesses/environment.ts";
import {
  AGENT_HARNESSES,
  type AgentHarness,
  type EvalHarness,
  HARNESSES,
  JUDGE_MODELS,
  MODELS,
} from "../../lib/harnesses/models.ts";
import {
  bunExecutable,
  hostHome,
  stopLeftRunning,
} from "../../lib/harnesses/sandbox.ts";
import { runChecked, runInherited } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { DEFAULT_VIEWPORTS, definition, EVAL, type WindowName } from "./eval-cases.ts";
import { runSamples, type Sample, type SavedReference } from "./eval-records.ts";
import { judgment } from "./regrade.ts";
import { type ColumnConfig, executorNamed } from "./scenario-provider.ts";

const EVALS = path.join(REPO_ROOT, "evals");
const PROMPTFOO = path.join(REPO_ROOT, "node_modules/promptfoo/dist/src/entrypoint.js");
const here = (name: string): string => `file://${path.join(import.meta.dirname, name)}`;
/** Answers a test with the saved result it names, in place of an author. */
export const REPLAY = here("regrade.ts");

/** Where people find this checkout's runs: each a link to the run in the state home. */
const RUNS = path.join(REPO_ROOT, ".tmp/eval");
const CASE_FILE = /\.ya?ml$/;

/** How long one sample may take: a session's turns together, each of which has a limit
 *  of its own. */
const SAMPLE_LIMIT = Duration.hours(24);

// ============================================================================
// Cases
// ============================================================================

interface Assertion {
  readonly type: string;
  readonly metric?: string;
  readonly value?: unknown;
  readonly config?: JsonRecord;
  readonly provider?: unknown;
}

interface CaseMetadata {
  readonly authoring?: boolean;
  readonly executor?: string;
  readonly scenario?: string;
  readonly conditions?: ReadonlyArray<string>;
  readonly harnesses?: ReadonlyArray<AgentHarness>;
}

/** A Promptfoo test as a case file states it. */
export interface EvalCase {
  readonly description?: string;
  readonly metadata?: CaseMetadata;
  readonly vars?: Readonly<Record<string, unknown>>;
  readonly assert?: ReadonlyArray<Assertion>;
  /** A fixed answer in place of an author's, which measures the judge. */
  readonly providerOutput?: unknown;
}

type Cases = Readonly<Record<string, EvalCase>>;

interface CaseFile extends EvalCase {
  readonly variants?: Cases | null;
}

/** The scenarios that `executor`'s workflow defines. */
const workflow = (executor: string): Cases => {
  executorNamed(executor);
  return definition<{ readonly cases: Cases }>(`${executor}_eval`).cases;
};

/** Each scenario of `executor` as a case's variant, with its fixed answer if it has one. */
const scenarios = (executor: string): Cases =>
  Object.fromEntries(
    Object.entries(workflow(executor)).map(([scenario, { providerOutput }]) => [
      scenario,
      {
        metadata: { scenario },
        ...(providerOutput === undefined ? {} : { providerOutput }),
      },
    ]),
  );

/** Expand one case file under its task's name: its primary case, where the top level
 *  defines a prompt or scenario or has no variants, and each named variant, which
 *  overrides the primary and inherits its metadata and vars. A complete task that names
 *  no scenario has each of its executor's as a variant. */
export const loadCase = (file: string): Cases => {
  const { variants, ...primary } = Bun.YAML.parse(
    fs.readFileSync(file, "utf8"),
  ) as CaseFile;
  const { name, dir } = path.parse(file);
  const task = name === "case" ? path.basename(path.resolve(dir)) : name;
  const { executor: every } =
    variants || primary.metadata?.scenario ? {} : (primary.metadata ?? {});
  const named = Object.entries(
    variants ?? (every === undefined ? {} : scenarios(every)),
  );
  const alone =
    named.length === 0 ||
    Boolean(primary.vars?.["prompt"]) ||
    Boolean(primary.metadata?.scenario);
  const cases: ReadonlyArray<readonly [address: string, test: EvalCase]> = [
    ...(alone ? [[task, primary] as const] : []),
    ...named.map(([context, variant]) => {
      const test: EvalCase = {
        ...primary,
        ...variant,
        metadata: { ...primary.metadata, ...variant.metadata },
        vars: { ...primary.vars, ...variant.vars },
      };
      return [`${task}/${context}`, test] as const;
    }),
  ];
  return Object.fromEntries(
    cases.map(([address, test]) => {
      const { authoring, executor, scenario } = test.metadata ?? {};
      if (Boolean(authoring) === Boolean(executor)) {
        throw userError(
          `eval case ${address}: declare exactly one of metadata.authoring: true ` +
            "(a short authoring case) or metadata.executor (a complete task)",
        );
      }
      if (!executor) return [address, test];
      const defined = workflow(executor)[scenario ?? ""];
      if (defined === undefined) {
        throw userError(
          `eval case ${address}: ${executor}_eval.yaml defines no scenario '${scenario}'`,
        );
      }
      return [address, { ...test, assert: defined.assert ?? [] }];
    }),
  );
};

/** Every case under `evals/`, by its address. */
export const catalog = (): Cases =>
  Object.assign(
    {},
    ...[...new Bun.Glob("*/case.yaml").scanSync(EVALS)]
      .sort()
      .map((file) => loadCase(path.join(EVALS, file))),
  );

/** The catalog with each named case file's cases, and `args` with each file replaced by
 *  the addresses it defines. */
const casePatterns = (args: ReadonlyArray<string>) => {
  const files = new Map(
    args.filter((arg) => CASE_FILE.test(arg)).map((file) => [file, loadCase(file)]),
  );
  return {
    definitions: Object.assign(catalog(), ...files.values()) as Cases,
    patterns: args.flatMap((arg) =>
      files.has(arg) ? Object.keys(files.get(arg)!) : [arg],
    ),
  };
};

/** Whether `pattern` names `address`, whose `/` a `*` crosses. */
const matches = (pattern: string, address: string): boolean => {
  const flat = (text: string) => text.replaceAll("/", ":");
  return new Bun.Glob(flat(pattern)).match(flat(address));
};

/** The cases `args` name: a bare task its primary case, `task/context` one of its named
 *  contexts, a case file its own, and nothing at all every task's primary case. */
export const selectCases = (args: ReadonlyArray<string>): Cases => {
  const { definitions, patterns } = casePatterns(args);
  const addresses = Object.keys(definitions).sort();
  for (const pattern of patterns) {
    if (!addresses.some((address) => matches(pattern, address))) {
      throw userError(`no case matches '${pattern}'`);
    }
  }
  const chosen = addresses.filter((address) =>
    patterns.length === 0
      ? !address.includes("/")
      : patterns.some((pattern) => matches(pattern, address)),
  );
  return Object.fromEntries(chosen.map((address) => [address, definitions[address]!]));
};

/** Whether a harness authors the case's answer, as one does unless the answer is fixed. */
const isAuthored = ({ providerOutput }: EvalCase): boolean => providerOutput == null;

// ============================================================================
// Judges
// ============================================================================

/** The fields Promptfoo reads from a rubric judge's verdict. */
const VERDICT = {
  type: "object",
  properties: {
    reason: { type: "string" },
    pass: { type: "boolean" },
    score: { type: "number", minimum: 0, maximum: 1 },
  },
  required: ["reason", "pass", "score"],
  additionalProperties: false,
};

/** The harness and model a run names for its judges, where it names them. */
interface JudgeChoice {
  readonly harness?: EvalHarness | undefined;
  readonly model?: string | undefined;
}

/** Whether `harnesses` are all among `of`. */
const only = (harnesses: ReadonlyArray<string>, ...of: ReadonlyArray<string>) =>
  harnesses.length > 0 && harnesses.every((harness) => of.includes(harness));

/** The one harness every judge of a run takes: the one named, or Antigravity where it
 *  authored alone. Otherwise each kind of judge has its own default. */
const runJudge = (
  harnesses: ReadonlyArray<string>,
  named: EvalHarness | undefined,
): EvalHarness | undefined =>
  named ?? (only(harnesses, "antigravity") ? "antigravity" : undefined);

/** A text judge needs no login but the author's where every author ran on Codex's, as
 *  Pi does. */
const textJudge = (
  harnesses: ReadonlyArray<string>,
  judge: EvalHarness | undefined,
): EvalHarness => judge ?? (only(harnesses, "codex", "pi") ? "codex" : "claude-code");

/** The Promptfoo provider that grades a rubric on `harness`, able to read only
 *  `screenshots`. Codex's and Antigravity's isolate each call themselves. */
const rubricProvider = (
  harness: EvalHarness,
  screenshots: string | null,
  model: string = JUDGE_MODELS[harness],
) =>
  harness === "claude-code"
    ? {
        id: "anthropic:claude-agent-sdk",
        config: {
          model,
          apiKeyRequired: false,
          persist_session: false,
          ...(screenshots === null ? {} : { working_dir: screenshots }),
          output_format: { type: "json_schema", schema: VERDICT },
        },
      }
    : {
        id: `file://${path.join(REPO_ROOT, `dev/ts/lib/harnesses/${harness}-judge.ts`)}`,
        config: { model, screenshots, output_schema: VERDICT },
      };

const agentJudge = (screenshots: string, { harness = "codex", model }: JudgeChoice) =>
  rubricProvider(harness, screenshots, model);

/** Whether one of a sample's `checks` holds, and any reason it gives for failing. */
const checkAssertion = (name: string) => ({
  type: "javascript",
  value: `
const { checks, reasons } = context.providerResponse.metadata ?? {};
const pass = checks?.[NAME] === true;
return { pass, score: Number(pass), reason: reasons?.[NAME] ?? \`\${NAME}: \${pass}\` };
`
    .trim()
    .replaceAll("NAME", JSON.stringify(name)),
  metric: name,
});

/** A case's assertions, for a sample authored now or one saved earlier: whether each of
 *  its checks holds, then its own. An agent rubric's judge reads `screenshots`, and one in
 *  a file takes `judge` as its config. */
export const grading = (
  { assert = [], metadata = {}, ...test }: EvalCase,
  screenshots: string,
  judge: JudgeChoice = {},
): { readonly assert: ReadonlyArray<Assertion> } => {
  const { executor, scenario } = metadata;
  const checks =
    executor === undefined
      ? ["completed", "page-valid"]
      : "providerOutput" in test
        ? []
        : executorNamed(executor).expectedChecks(scenario!);
  const forwarded = {
    ...(judge.harness === undefined ? {} : { harness: judge.harness }),
    ...(judge.model === undefined ? {} : { model: judge.model }),
  };
  const stated = assert.map((assertion): Assertion => {
    const { type, value } = assertion;
    const rubric = type.endsWith("agent-rubric")
      ? { ...assertion, provider: agentJudge(screenshots, judge) }
      : assertion;
    if (typeof value !== "string" || !value.startsWith("file://")) return rubric;
    return {
      ...rubric,
      value: `file://${path.join(EVALS, value.slice("file://".length))}`,
      ...(type === "javascript" && Object.keys(forwarded).length > 0
        ? { config: { ...assertion.config, ...forwarded } }
        : {}),
    };
  });
  return { assert: [...checks.map(checkAssertion), ...stated] };
};

// ============================================================================
// Configs
// ============================================================================

/** A case under the conditions it runs in, and by the harnesses that author it, or `null`
 *  for a fixed answer. */
interface Planned {
  readonly address: string;
  readonly test: EvalCase;
  readonly under: ReadonlyArray<string>;
  readonly by: ReadonlyArray<AgentHarness> | null;
}

interface Provider {
  readonly id: string;
  readonly label: string;
  readonly config?: ColumnConfig;
}

interface EvalTest extends EvalCase {
  /** The labels of the columns the test runs in. */
  readonly providers: ReadonlyArray<string>;
  readonly metadata: JsonRecord;
}

/** A Promptfoo config, and what its command says of how it was chosen. */
interface Prepared {
  readonly config: ReturnType<typeof promptfooConfig>;
  readonly notes: ReadonlyArray<string>;
}

/** A Promptfoo config of these columns and tests, with the run's text judge. */
const promptfooConfig = (
  providers: ReadonlyArray<Provider>,
  tests: ReadonlyArray<EvalTest>,
  text: EvalHarness,
  model?: string,
) => ({
  prompts: [{ raw: "{{prompt}}", label: "task" }],
  providers,
  tests,
  defaultTest: { options: { provider: rubricProvider(text, null, model) } },
});

/** Add `item` to the list `groups` holds under `key`. */
const group = <A>(groups: Map<string, Array<A>>, key: string, item: A): void => {
  const members = groups.get(key);
  if (members === undefined) groups.set(key, [item]);
  else members.push(item);
};

/** One test per selected address and condition, run in each column it applies to. */
export const prepare = (
  cases: Cases,
  {
    arms,
    harnesses,
    conditions,
    samples,
    viewports = DEFAULT_VIEWPORTS,
    model,
    judge,
  }: {
    readonly arms: Arms;
    readonly harnesses: ReadonlyArray<AgentHarness>;
    readonly conditions: ReadonlyArray<string>;
    /** Where samples go. Their judged screenshots go beside it, apart from the rest. */
    readonly samples: string;
    readonly viewports?: ReadonlyArray<WindowName>;
    readonly model?: string | undefined;
    readonly judge?: EvalHarness | undefined;
  },
): Prepared => {
  const screenshots = path.join(path.dirname(samples), "screenshots");
  const judgeHarness = runJudge(harnesses, judge);
  const shared = {
    user_harness: only(harnesses, "antigravity") ? "antigravity" : "codex",
    ...{ samples, screenshots, viewports },
    timeout: Duration.toMillis(SAMPLE_LIMIT),
    maxRetries: 0,
  } as const;
  const skipped = new Map<string, Array<string>>();
  const planned = Object.entries(cases).flatMap(([address, test]): Array<Planned> => {
    const { conditions: allowed = ["leaf"], harnesses: authors = AGENT_HARNESSES } =
      test.metadata ?? {};
    const under = conditions.filter((condition) => allowed.includes(condition));
    if (under.length === 0) {
      group(skipped, `excluded (conditions: ${allowed.join(", ")})`, address);
      return [];
    }
    if (!isAuthored(test)) return [{ address, test, under, by: null }];
    const by = harnesses.filter((harness) => authors.includes(harness));
    const missing = harnesses.filter((harness) => !authors.includes(harness));
    const reason = `(harnesses: ${authors.join(", ")})`;
    if (by.length === 0) {
      group(skipped, `excluded ${reason}`, address);
      return [];
    }
    if (missing.length > 0) {
      group(skipped, `skipped on ${missing.join(", ")} ${reason}`, address);
    }
    return [{ address, test, under, by }];
  });
  const left = [...skipped]
    .map(([reason, addresses]) => `${reason}: ${addresses.join(", ")}`)
    .sort();
  if (planned.length === 0) {
    throw userError(
      `selected cases have no requested --harness and --condition:\n  ${left.join("\n  ")}`,
    );
  }
  const chosen = planned.flatMap(({ by }) => by ?? []);
  const text = textJudge(chosen.length > 0 ? chosen : harnesses, judgeHarness);

  const providers = new Map<string, Provider>();
  /** The label of a column, which its first test configures. */
  const column = (
    label: string,
    config: Omit<ColumnConfig, keyof typeof shared>,
  ): string => {
    if (!providers.has(label)) {
      const id = here("scenario-provider.ts");
      providers.set(label, { id, label, config: { ...shared, ...config } });
    }
    return label;
  };
  const tests = planned.flatMap(({ address, test, under, by }) =>
    under.map((condition): EvalTest => {
      const { metadata, vars } = test;
      const columns =
        condition === "leaf" ? armEntries(arms) : ([[condition, arms.head]] as const);
      let labels: ReadonlyArray<string>;
      if (by === null) {
        const looks = test.assert?.some(({ type }) => type.endsWith("agent-rubric"));
        const judge_harness = looks ? (judgeHarness ?? "codex") : text;
        const fixed = { harness: null, model: null, payload: arms.head.directory };
        labels = [
          column(`judge/${judge_harness}`, { ...fixed, condition, judge_harness }),
        ];
      } else {
        labels = by.flatMap((harness) =>
          columns.map(([arm, { directory: payload }]) =>
            column(`${harness}/${arm}`, {
              ...{ harness, model: model ?? MODELS[harness], condition, payload },
            }),
          ),
        );
      }
      // A prompt may reuse another task's request, named under `evals/`.
      const stated = String(vars?.["prompt"] ?? "");
      const request = stated.startsWith("file://")
        ? fs.readFileSync(path.join(EVALS, stated.slice("file://".length)), "utf8")
        : stated;
      const prefix = condition === "html" ? "" : EVAL.skill_prefix;
      return {
        ...test,
        ...grading(test, screenshots, { harness: judgeHarness }),
        vars: metadata?.executor
          ? { prompt: address }
          : { ...vars, prompt: prefix + request },
        providers: labels,
        metadata: { ...metadata, case: address, condition },
      };
    }),
  );
  const addresses = planned.map(({ address }) => address);
  return {
    config: promptfooConfig([...providers.values()], tests, text),
    notes:
      left.length === 0
        ? []
        : [`selected (${addresses.length}): ${addresses.join(", ")}`, ...left],
  };
};

/** What a test records of a saved result it replays. */
const saved = (sample: Sample, column: string): SavedReference => ({
  run: sample.runs[0]!,
  result: sample.result_id,
  column,
  sample: sample.sample,
});

type Columns = Map<string, Array<Sample>>;

/** Each task's Nth sample in one column beside its Nth in the other, in the order the runs
 *  and their results list them, and a note of each sample that has no other. */
const savedPairs = (selected: ReadonlyMap<string, Columns>) => {
  const notes: Array<string> = [];
  const pairs = [...selected]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([subject, columns]) => {
      const [first, second, ...more] = [...columns].sort(([a], [b]) =>
        a < b ? -1 : 1,
      );
      if (first === undefined || second === undefined || more.length > 0) {
        notes.push(`${subject}: ${columns.size} columns, not 2; not paired`);
        return [];
      }
      const [[a, as], [b, bs]] = [first, second];
      if (as.length !== bs.length) {
        notes.push(
          `${subject}: ${a} has ${as.length} samples and ${b} has ${bs.length}; ` +
            "the extra ones are not paired",
        );
      }
      return as.slice(0, bs.length).map((sample, index) => ({
        ...{ subject, number: index + 1 },
        members: [
          { column: a, sample },
          { column: b, sample: bs[index]! },
        ] as const,
      }));
    });
  return { pairs, notes };
};

/** Tests that grade the saved outputs of `runs` again, each replaying the saved results it
 *  names: by its case's current assertions, or by the judgment `kind`, whose evidence goes
 *  in `out`. */
export const savedConfig = (
  runs: ReadonlyArray<string>,
  args: ReadonlyArray<string>,
  out: string,
  {
    kind,
    ...named
  }: JudgeChoice & { readonly kind?: "discovery" | "pair" | undefined } = {},
): Prepared => {
  const { definitions, patterns } = casePatterns(args);
  const notes: Array<string> = [];
  const selected = new Map<string, Columns>();
  const matched = new Set<string>();
  let unjudged = 0;
  for (const [subject, columns] of runSamples(runs)) {
    for (const [column, members] of columns) {
      for (const sample of members) {
        const address = sample.result.testCase!.metadata!.case!;
        const hits = patterns.filter((pattern) => matches(pattern, address));
        if (patterns.length > 0 && hits.length === 0) continue;
        for (const hit of hits) matched.add(hit);
        if (kind !== undefined && sample.diagnostics.comparison === undefined) {
          unjudged += 1;
          continue;
        }
        const chosen: Columns = selected.get(subject) ?? new Map();
        selected.set(subject, chosen);
        group(chosen, column, sample);
      }
    }
  }
  for (const arg of args) {
    if (!CASE_FILE.test(arg) && !matched.has(arg)) {
      throw userError(`no saved output matches '${arg}'`);
    }
  }
  if (unjudged > 0) notes.push(`${unjudged} results saved no task for a judge`);

  const all = [...selected].flatMap(([subject, columns]) =>
    [...columns].flatMap(([column, members]) =>
      members.map((sample) => ({ subject, column, sample })),
    ),
  );
  const authors = all.flatMap(({ sample }) => sample.execution_metadata.harness ?? []);
  const harness = runJudge(authors, named.harness);
  const judge = {
    ...(harness === undefined ? {} : { harness }),
    ...(named.model === undefined ? {} : { model: named.model }),
  };
  const evidence = path.join(out, "judgments");

  const tests: Array<EvalTest> = [];
  if (kind === "pair") {
    const { personas } = definition<{ readonly personas: JsonRecord }>("regrade");
    const { pairs, notes: unpaired } = savedPairs(selected);
    notes.push(...unpaired);
    for (const { subject, number, members } of pairs) {
      const [a, b] = members;
      for (const persona of Object.keys(personas)) {
        for (const [index, shown] of [members, [b, a]].entries()) {
          const order = index + 1;
          tests.push({
            description: `${subject} · pair ${number} · ${persona} · order ${order}`,
            vars: a.sample.result.testCase!.vars ?? {},
            assert: [judgment("pair", evidence, { ...judge, persona })],
            providers: [`${a.column} vs ${b.column}`],
            metadata: {
              ...{ judgment: "pair", subject, pair: number, persona, order },
              saved: shown.map(({ column, sample }) => saved(sample, column)),
            },
          });
        }
      }
    }
  } else {
    for (const { subject, column, sample } of all) {
      const { description, vars = {}, metadata } = sample.result.testCase!;
      const address = metadata!.case!;
      if (kind === undefined && !Object.hasOwn(definitions, address)) {
        throw userError(
          `${address} isn't in the catalog; pass its case file or select other cases ` +
            "to grade by their current assertions",
        );
      }
      const how =
        kind === undefined
          ? {
              // An agent rubric's judge may read only the screenshots of the sample's run.
              ...grading(definitions[address]!, path.dirname(sample.shots), judge),
              metadata: { ...metadata, saved: [saved(sample, column)] },
            }
          : {
              assert: [judgment(kind, evidence, judge)],
              metadata: { judgment: kind, subject, saved: [saved(sample, column)] },
            };
      tests.push({
        description: `${description ?? subject} · ${sample.sample}`,
        ...{ vars, ...how, providers: [column] },
      });
    }
  }
  if (tests.length === 0) throw userError("the saved runs hold nothing to grade");
  const labels = new Set(tests.flatMap(({ providers }) => providers));
  return {
    config: promptfooConfig(
      [...labels].map((label) => ({ id: REPLAY, label })),
      tests,
      textJudge(authors, harness),
      named.model,
    ),
    notes,
  };
};

// ============================================================================
// The run
// ============================================================================

/** A new run directory in the state home, linked from `links` under the same name, once
 *  every stored run whose link is gone has been deleted. Each run's `.link` beside it
 *  points back at its link, so it resolves only while the link does. */
export const storedRun = Effect.fn("evalRun.storedRun")(function* (
  links: string = RUNS,
) {
  const state =
    (yield* readEnv("XDG_STATE_HOME")) ?? path.join(os.homedir(), ".local/state");
  const store = path.join(state, "leaf-dev", "eval");
  yield* tryUser(() => {
    fs.mkdirSync(store, { recursive: true });
    for (const name of fs.readdirSync(store)) {
      const owner = path.join(store, name);
      if (!name.endsWith(".link") || fs.existsSync(owner)) continue;
      fs.rmSync(owner.slice(0, -".link".length), { recursive: true, force: true });
      fs.rmSync(owner, { force: true });
    }
  });
  const out = yield* evidenceDirectory(store);
  yield* tryUser(() => {
    const link = path.join(links, path.basename(out));
    fs.mkdirSync(links, { recursive: true });
    fs.symlinkSync(out, link);
    // After the link it names, so a concurrent run never sees it broken.
    fs.symlinkSync(link, `${out}.link`);
  });
  return out;
});

/** Refuse the options that choose what to author beside `--from`. `--judge-harness`
 *  overrides the grader there, and `--model` its model where a judge is named. */
export const checkSavedOptions = (
  given: Readonly<Record<string, boolean>>,
  judged: boolean,
) => {
  const authoring = Object.keys(given).filter(
    (name) => given[name] && !(name === "--model" && judged),
  );
  return authoring.length === 0
    ? Effect.void
    : Effect.fail(
        userError(
          `${authoring.join(", ")} choose what to author; --from grades saved outputs`,
        ),
      );
};

const repeated = <Name extends string>(
  name: string,
  values: ReadonlyArray<Name>,
  description: string,
) =>
  Flag.Literals(name, values).pipe(Flag.withDescription(description), Flag.atLeast(0));

export const evalRunCommand = Command.make(
  "run",
  {
    args: Argument.String("case").pipe(
      Argument.withDescription(
        "A case's name, a glob of them or a case YAML file, then options for Promptfoo.",
      ),
      Argument.variadic(),
    ),
    runs: Flag.Directory("from", { mustExist: true }).pipe(
      Flag.withDescription(
        "Grade this run's saved outputs again instead of authoring; repeat to add runs.",
      ),
      Flag.atLeast(0),
    ),
    judge: Flag.Literals("judge", ["pair", "discovery"]).pipe(
      Flag.withDescription(
        "Judge the --from samples pairwise, or explore each for observations, instead " +
          "of grading them by their cases' current assertions.",
      ),
      Flag.optional,
    ),
    base: optionalBaseFlag,
    harness: repeated(
      "harness",
      [...AGENT_HARNESSES, "all"],
      `Harness to run; repeat for several, or 'all' for ${HARNESSES.join(", ")}.`,
    ),
    judgeHarness: Flag.Literals("judge-harness", HARNESSES).pipe(
      Flag.withDescription(
        "Harness for rubric and live judges (defaults to antigravity on antigravity runs).",
      ),
      Flag.optional,
    ),
    model: Flag.String("model").pipe(
      Flag.withDescription(
        "Author model (or judge model with --from) in place of the default pin; all " +
          "selected conditions use the same model.",
      ),
      Flag.optional,
    ),
    condition: Flag.Literals("condition", ["leaf", "html", "both"]).pipe(
      Flag.withDescription("What the author writes the page in (default leaf)."),
      Flag.optional,
    ),
    viewports: repeated(
      "viewport",
      Object.keys(WINDOWS) as ReadonlyArray<WindowName>,
      "Window size for all authored-task comparisons in this run; repeat to check more " +
        `(default ${DEFAULT_VIEWPORTS.join(", ")}).`,
    ),
  },
  Effect.fn(function* (given) {
    const split = given.args.findIndex((arg) => arg.startsWith("-"));
    const args = split === -1 ? given.args : given.args.slice(0, split);
    const forPromptfoo = split === -1 ? [] : given.args.slice(split);
    const kind = Option.getOrUndefined(given.judge);
    const model = Option.getOrUndefined(given.model);
    const judge = Option.getOrUndefined(given.judgeHarness);
    const regrading = given.runs.length > 0;
    if (regrading) {
      yield* checkSavedOptions(
        {
          "--base": Option.isSome(given.base),
          "--harness": given.harness.length > 0,
          "--model": model !== undefined,
          "--condition": Option.isSome(given.condition),
          "--viewport": given.viewports.length > 0,
        },
        kind !== undefined || judge !== undefined,
      );
    } else if (kind !== undefined) {
      return yield* userError(
        "--judge grades saved outputs; name their runs with --from",
      );
    } else if (given.harness.length === 0) {
      return yield* userError("name the harness to run with --harness");
    }
    const cases = regrading ? {} : yield* tryUser(() => selectCases(args));

    const out = yield* storedRun();
    yield* Console.log(`evidence: ${path.join(RUNS, path.basename(out))}`);
    let scope: string;
    let prepared: Prepared;
    if (regrading) {
      const runs = given.runs.map((run) => fs.realpathSync(run));
      const by = kind === undefined ? "current assertions" : `${kind} judgment`;
      scope = `${by} of saved ${runs.map((run) => path.basename(run)).join(" ")}`;
      prepared = yield* tryUser(() =>
        savedConfig(runs, args, out, { kind, model, harness: judge }),
      );
    } else {
      const condition = Option.getOrElse(given.condition, () => "leaf" as const);
      const conditions = condition === "both" ? ["leaf", "html"] : [condition];
      const harnesses = given.harness.flatMap((name): ReadonlyArray<AgentHarness> =>
        name === "all" ? HARNESSES : [name],
      );
      // Only an authored Leaf case compares base with head.
      const compares =
        conditions.includes("leaf") && Object.values(cases).some(isAuthored);
      const arms = yield* chooseArms(
        compares ? Option.getOrUndefined(given.base) : undefined,
        out,
        { paths: PAYLOAD },
      );
      scope = describeArms(
        Object.fromEntries(
          armEntries(arms).map(([name, { commit }]) => [name, commit]),
        ),
      );
      prepared = yield* tryUser(() =>
        prepare(cases, {
          ...{ arms, conditions, model, judge },
          harnesses: [...new Set(harnesses)],
          samples: path.join(out, "samples"),
          ...(given.viewports.length === 0 ? {} : { viewports: given.viewports }),
        }),
      );
    }
    for (const note of prepared.notes) yield* Console.log(note);

    const branch = yield* runChecked("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
    const description =
      `${branch.trim()} (${scope}): ${args.join(" ") || "all tasks"}` +
      (model === undefined ? "" : ` [${model}]`);
    const configFile = path.join(out, "promptfooconfig.json");
    yield* tryUser(() => {
      const config = { ...prepared.config, description };
      fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
      // Promptfoo resolves the agent SDK packages (`@anthropic-ai/claude-agent-sdk` and
      // the like) from the config's directory. An arm's modules don't use this link, since
      // they load the packages the arm ships (`resolveVendored` in `arm-records.ts`).
      fs.symlinkSync(
        path.join(REPO_ROOT, "node_modules"),
        path.join(out, "node_modules"),
      );
    });
    yield* Console.log(description);
    // Promptfoo can exit on a signal before its samples' and judges' finalizers have run,
    // so their homes and live copies are made under this directory, and whatever still
    // runs in one is stopped here.
    const files = yield* FileSystem.FileSystem;
    const temporary = yield* files
      .makeTempDirectoryScoped({ prefix: "leaf-run-" })
      .pipe(Effect.mapError(asUserError));
    yield* Effect.addFinalizer(() => stopLeftRunning(temporary).pipe(Effect.ignore));
    yield* runInherited(
      bunExecutable(),
      [
        ...["--bun", PROMPTFOO, "eval", "-c", configFile, "--no-cache", "--no-share"],
        ...["--max-concurrency", "1", "-o", path.join(out, "results.json")],
        ...forPromptfoo,
      ],
      {
        cwd: EVALS,
        env: scrubApiKeys(
          armEnvironment({
            TMPDIR: temporary,
            CLAUDE_CONFIG_DIR: undefined,
            [HOST_CLAUDE_CONFIG_VARIABLE]: yield* hostHome(
              "CLAUDE_CONFIG_DIR",
              ".claude",
            ),
            PROMPTFOO_DISABLE_TELEMETRY: "1",
            PROMPTFOO_DISABLE_UPDATE_CHECK: "1",
          }),
        ),
        extendEnv: false,
        stdin: "ignore",
      },
    ).pipe(Effect.ensuring(Console.log("view: pnpm run eval:view")));
  }, Effect.scoped),
).pipe(
  forwardsOptions,
  Command.withShortDescription("Run eval cases, or grade a saved run's outputs again."),
  Command.withDescription(
    "Score CASE globs, task/context addresses, or case YAML file paths on the working " +
      "tree, or grade a saved run's outputs again with --from.\n\n" +
      "Options `promptfoo eval` takes follow the cases, such as `--repeat 3` or " +
      "`-j 4`. `pnpm run eval:view` opens the results.",
  ),
);
