/** `leaf-dev eval`: which tests a run hands Promptfoo, where it keeps them, and one whole
 *  run through the real Promptfoo with a program playing Claude Code. No model runs. */
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, Layer, type Scope } from "effect";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { errorMessage } from "../../../server/platform/refusals.ts";
import { collectPageErrors } from "../../../server/render/console.ts";
import type { RenderFinding } from "../../../server/render/findings.ts";
import { SERVED_TIMEOUT_MS } from "../../../server/render/readiness.ts";
import { RevisionCache } from "../../../server/source/revisions.ts";
import { spawnTempServer } from "../lib/arms.ts";
import { launchHeadlessShell, loadPage, openTab, WINDOWS } from "../lib/browser.ts";
import { tryAsync } from "../lib/cli.ts";
import { HOST_CLAUDE_CONFIG_VARIABLE } from "../lib/harnesses/environment.ts";
import { JUDGE_MODELS, MODELS } from "../lib/harnesses/models.ts";
import { hostHome, sendSignal } from "../lib/harnesses/sandbox.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { executeAuthoring } from "./_eval/authoring.ts";
import { EVAL } from "./_eval/eval-cases.ts";
import type { Comparison, SavedReference } from "./_eval/eval-records.ts";
import { buildSource } from "./_eval/live-copies.ts";
import { replay } from "./_eval/regrade.ts";
import { buildReport } from "./_eval/report.ts";
import {
  catalog,
  checkSavedOptions,
  grading,
  loadCase,
  prepare,
  REPLAY,
  savedConfig,
  selectCases,
  storedRun,
} from "./_eval/run.ts";
import ScenarioProvider, { type ColumnConfig } from "./_eval/scenario-provider.ts";

vi.mock("./_eval/authoring.ts", { spy: true });

let scratch = "";
beforeAll(() => {
  scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "leaf-eval-run-")));
});
afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));
const fresh = (name: string) => fs.mkdtempSync(path.join(scratch, `${name}-`));

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    BunServices.BunServices | FileLock | RevisionCache | Scope.Scope
  >,
  env: Readonly<Record<string, string | undefined>> = Bun.env,
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(FileLock.layer, RevisionCache.layer).pipe(
          Layer.provideMerge(BunServices.layer),
          Layer.provideMerge(
            ConfigProvider.layer(
              ConfigProvider.fromEnvRecord(
                Object.fromEntries(
                  Object.entries(env).flatMap(([name, value]) =>
                    value === undefined ? [] : [[name, value]],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );

const caseFile = (name: string, text: string): string => {
  const file = path.join(fresh("case"), `${name}.yaml`);
  fs.writeFileSync(file, text);
  return file;
};

/** What a refusal says to the person who ran the command. */
const refusal = (act: () => unknown): string => {
  try {
    act();
  } catch (error) {
    return errorMessage(error);
  }
  throw new Error("nothing was refused");
};

const leafDev = (args: ReadonlyArray<string>, env: NodeJS.ProcessEnv = {}) =>
  spawnSync(path.join(REPO_ROOT, "dev/leaf-dev"), ["eval", ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: { ...Bun.env, ...env },
  });

// ============================================================================
// Cases
// ============================================================================

describe("the catalog", () => {
  it("holds every case, each with the assertions its workflow gives it", () => {
    const cases = catalog();
    expect(Object.keys(cases)).toEqual(
      expect.arrayContaining(["document", "usability/resume", "prompts/patch-review"]),
    );
    // A task of named contexts alone has no primary case.
    expect(cases).not.toHaveProperty("prompts");
    const quality = cases["document"]!.assert!.find((a) => a.metric === "quality")!;
    expect(quality.value).toMatch(/_eval\/regrade\.ts:authoring$/);
    // Every case states the checks and files that a run needs of it.
    for (const test of Object.values(cases)) grading(test, "/shots");
  });

  it("selects primaries, contexts, globs that cross a slash, and case files", () => {
    const addresses = (...args: ReadonlyArray<string>) =>
      Object.keys(selectCases(args));
    expect(addresses().every((address) => !address.includes("/"))).toBe(true);
    expect(addresses("document", "usability/resume")).toEqual([
      "document",
      "usability/resume",
    ]);
    expect(addresses("website-replies*").length).toBeGreaterThan(1);
    const file = caseFile(
      "mine",
      `description: Mine
metadata: { authoring: true, tags: [a], files: queue }
vars: { prompt: First, tone: dry }
variants:
  other:
    metadata: { tags: [b] }
    vars: { prompt: Second }
`,
    );
    expect(selectCases([file])).toEqual({
      mine: {
        description: "Mine",
        metadata: { authoring: true, tags: ["a"], files: "queue" },
        vars: { prompt: "First", tone: "dry" },
      },
      "mine/other": {
        description: "Mine",
        metadata: { authoring: true, tags: ["b"], files: "queue" },
        vars: { prompt: "Second", tone: "dry" },
      },
    });
    expect(refusal(() => selectCases(["no-such-task"]))).toBe(
      "no case matches 'no-such-task'",
    );
  });

  it.each([
    ["neither", "", "declare exactly one of"],
    ["both", "authoring: true, executor: usability", "declare exactly one of"],
    ["unknown", "executor: usabilty", "no eval executor 'usabilty'"],
    ["scenario", "executor: usability, scenario: x", "defines no scenario 'x'"],
  ])("refuses a case that is no one kind of run: %s", (name, metadata, said) => {
    const file = caseFile(name, `metadata: { ${metadata} }\nvars: { prompt: Hi }\n`);
    expect(refusal(() => loadCase(file))).toContain(said);
  });
});

// ============================================================================
// Configs
// ============================================================================

const ARMS = {
  base: { directory: "/arms/one", commit: "b" },
  head: { directory: "/arms/two", commit: "h" },
};
const PLACES = { samples: "/run/samples" };

describe("prepare", () => {
  const byLabel = ({ config }: ReturnType<typeof prepare>) =>
    Object.fromEntries(config.providers.map(({ label, config }) => [label, config]));

  it("gives each harness a column per arm, and plain HTML one of its own", () => {
    const prepared = prepare(selectCases(["prompts/patch-review"]), {
      ...{ arms: ARMS, conditions: ["leaf", "html"], ...PLACES },
      harnesses: ["claude-code", "codex", "pi"],
    });
    const columns = byLabel(prepared);
    expect(Object.keys(columns)).toEqual([
      ...["claude-code/base", "claude-code/head", "codex/base", "codex/head"],
      ...["pi/base", "pi/head", "claude-code/html", "codex/html", "pi/html"],
    ]);
    expect(columns["pi/base"]).toMatchObject({
      ...{ harness: "pi", model: MODELS.pi, condition: "leaf", payload: "/arms/one" },
      ...{ samples: "/run/samples", screenshots: "/run/screenshots" },
      ...{ viewports: EVAL.default_viewports, maxRetries: 0 },
    });
    const [leaf, html] = prepared.config.tests;
    const prompt = String(html!.vars!["prompt"]);
    expect(prompt).not.toContain(EVAL.skill_prefix);
    // The request another task's file holds, rather than its name.
    expect(prompt).not.toContain("file://");
    expect(leaf!.vars!["prompt"]).toBe(EVAL.skill_prefix + prompt);
    expect(html!.metadata).toMatchObject({
      ...{ case: "prompts/patch-review", condition: "html" },
    });
  });

  it("runs a case where its metadata allows, and says what it left out", () => {
    const options = { arms: { head: ARMS.head }, conditions: ["leaf"], ...PLACES };
    const cases = selectCases(["document", "line-fork*", "needs-bun*"]);
    const { config, notes } = prepare(cases, {
      ...options,
      harnesses: ["codex", "antigravity"],
    });
    expect(notes).toEqual([
      expect.stringMatching(/^selected \(\d\): document, needs-bun/),
      expect.stringMatching(/^excluded \(harnesses: claude-code\): line-fork/),
      expect.stringMatching(
        /^skipped on antigravity \(harnesses: claude-code, codex\): needs-bun/,
      ),
    ]);
    const { vars, providers } = config.tests[0]!;
    expect([vars, providers]).toEqual([
      { prompt: "document" },
      ["codex/head", "antigravity/head"],
    ]);
    expect(
      refusal(() =>
        prepare(selectCases(["line-fork*"]), { ...options, harnesses: ["pi"] }),
      ),
    ).toMatch(/no requested .*\n {2}excluded \(harnesses: claude-code\): line-fork/);
  });

  it("puts a fixed answer in a judge's column, whatever harness is asked for", () => {
    const { config } = prepare(selectCases(["website-replies/grader-*"]), {
      ...{ arms: ARMS, conditions: ["leaf"], harnesses: ["codex"], ...PLACES },
    });
    expect(config.providers).toMatchObject([
      { label: "judge/codex", config: { harness: null, judge_harness: "codex" } },
    ]);
    // Nothing but the judge's own reading is checked of an answer no agent gave.
    const types = config.tests.flatMap(({ assert }) => assert!.map(({ type }) => type));
    expect(new Set(types)).toEqual(new Set(["llm-rubric", "not-llm-rubric"]));
  });

  it.each([
    [["codex"], undefined, /codex-judge\.ts$/, "codex"],
    [["pi"], undefined, /codex-judge\.ts$/, "codex"],
    [["antigravity"], undefined, /antigravity-judge\.ts$/, "antigravity"],
    [
      ["codex", "claude-code"],
      undefined,
      /^anthropic:claude-agent-sdk$/,
      "claude-code",
    ],
    [["codex"], "antigravity", /antigravity-judge\.ts$/, "antigravity"],
  ] as const)("grades %s's text on %s by %s", (harnesses, judge, id, name) => {
    const { config } = prepare(selectCases(["document"]), {
      ...{ arms: ARMS, conditions: ["leaf"], harnesses, judge, ...PLACES },
    });
    const { provider } = config.defaultTest.options;
    expect(provider.id).toMatch(id);
    expect(provider.config.model).toBe(JUDGE_MODELS[name]);
  });
});

it("hands the judge a run names to the assertions that judge from a file", () => {
  const judge = { harness: "antigravity", model: "some-model" } as const;
  const graded = (address: string) =>
    Object.fromEntries(
      grading(catalog()[address]!, "/shots", judge).assert.map((a) => [a.metric, a]),
    );
  const defects = graded("dashboard/cold");
  expect(defects["no-noticeable-defect"]!.config).toEqual(judge);
  expect(defects["completed"]).not.toHaveProperty("config");
  expect(defects["page-valid"]).not.toHaveProperty("config");
  expect(graded("workspace-header-is-one-row")["shared-rule-during-review"]).toEqual({
    ...{ type: "javascript", metric: "shared-rule-during-review" },
    value: `file://${REPO_ROOT}/dev/ts/commands/_eval/regrade.ts:authoring`,
    config: { rubric: expect.stringContaining("1280 by 800"), ...judge },
  });
});

/** A retained run of one complete task, with as many samples in each column as `counts`
 *  says. The last sample's author did not complete. */
const savedRun = (counts: Readonly<Record<string, number>>): string => {
  const directory = fresh("saved");
  const comparison: Comparison = {
    ...{ brief: "Choose one.", decision_task: null, phases: { "": "1" } },
    widths: { phone: [390, 844] },
  };
  const results = Object.entries(counts).flatMap(([label, count]) =>
    Array.from({ length: count }, (_, index) => {
      const sample = `sample-${label.replace("/", "-")}-${index}`;
      return {
        id: `result-${sample}`,
        provider: { label },
        testCase: {
          vars: { prompt: "notification-design" },
          metadata: { case: "notification-design", condition: "leaf" },
        },
        response: {
          output: `${sample} said`,
          metadata: {
            work: path.join(directory, "samples", sample),
            diagnostics: { subject: "notification-design", comparison },
          },
        },
      };
    }),
  );
  Object.assign(results.at(-1)!.response, { error: "Author did not complete" });
  const providers = Object.keys(counts).map((label) => ({
    ...{ label, config: { harness: "codex", model: "m" } },
  }));
  fs.writeFileSync(
    path.join(directory, "results.json"),
    JSON.stringify({ config: { providers }, results: { results } }),
  );
  return directory;
};

describe("savedConfig", () => {
  const references = (test: { readonly metadata: Readonly<Record<string, unknown>> }) =>
    test.metadata["saved"] as ReadonlyArray<SavedReference>;

  it("grades each saved output by its case as the case now stands", () => {
    const saved = savedRun({ "codex/base": 1, "codex/head": 1 });
    const { config } = savedConfig([saved], [], "/out");
    expect(config.providers).toEqual([
      { id: REPLAY, label: "codex/base" },
      { id: REPLAY, label: "codex/head" },
    ]);
    const now = grading(catalog()["notification-design"]!, `${saved}/screenshots`);
    for (const test of config.tests) expect(test.assert).toEqual(now.assert);
    const replayed = config.tests.map((test) =>
      replay("", { test: { metadata: { saved: references(test) } } }),
    );
    expect(replayed).toMatchObject([
      { output: "sample-codex-base-0 said" },
      { error: "Author did not complete" },
    ]);
    expect(refusal(() => savedConfig([saved], ["document"], "/out"))).toBe(
      "no saved output matches 'document'",
    );
  });

  it("shows each pair both ways to every persona, and names a sample with no pair", () => {
    const saved = savedRun({ "codex/base": 1, "codex/head": 2 });
    const { config, notes } = savedConfig([saved], [], "/out", {
      ...{ kind: "pair", harness: "claude-code", model: "m" },
    });
    expect(notes).toEqual([
      expect.stringContaining("codex/base has 1 samples and codex/head has 2"),
    ]);
    const [first, second] = config.tests;
    expect(first!.providers).toEqual(["codex/base vs codex/head"]);
    expect(first!.assert![0]).toMatchObject({
      ...{ metric: "pair", value: `${REPLAY}:pair` },
      config: { evidence: "/out/judgments", harness: "claude-code", model: "m" },
    });
    const columns = [first!, second!].map((test) =>
      references(test).map(({ column }) => column),
    );
    expect(columns).toEqual([
      ["codex/base", "codex/head"],
      ["codex/head", "codex/base"],
    ]);
    const personas = new Set(config.tests.map(({ metadata }) => metadata["persona"]));
    expect(config.tests).toHaveLength(2 * personas.size);
    const alone = savedRun({ "codex/head": 2 });
    expect(refusal(() => savedConfig([alone], [], "/out", { kind: "pair" }))).toBe(
      "the saved runs hold nothing to grade",
    );
  });

  it("explores each saved sample for a discovery", () => {
    const { config } = savedConfig([savedRun({ "codex/head": 2 })], [], "/out", {
      kind: "discovery",
    });
    expect(config.tests.map(({ assert }) => assert![0]!.metric)).toEqual([
      ...["discovery", "discovery"],
    ]);
    expect(config.tests[0]!.metadata["judgment"]).toBe("discovery");
  });

  it("refuses the options that choose what to author", async () => {
    const given = { "--base": false, "--harness": true, "--model": true };
    const refused = (judged: boolean) =>
      run(Effect.flip(checkSavedOptions(given, judged))).then(errorMessage);
    expect(await refused(false)).toBe(
      "--harness, --model choose what to author; --from grades saved outputs",
    );
    expect(await refused(true)).toMatch(/^--harness choose/);
  });
});

it("keeps a run in the state home for as long as its link stands", async () => {
  const XDG_STATE_HOME = fresh("state");
  const links = path.join(fresh("checkout"), ".tmp", "eval");
  const store = path.join(XDG_STATE_HOME, "leaf-dev", "eval");
  const stored = () => run(storedRun(links), { XDG_STATE_HOME });
  const [first, second] = [await stored(), await stored()];
  const link = path.join(links, path.basename(first));
  expect(path.dirname(first)).toBe(store);
  expect(fs.realpathSync(link)).toBe(first);
  expect(fs.realpathSync(`${first}.link`)).toBe(first);

  fs.rmSync(link);
  const third = await stored();
  expect(fs.readdirSync(store).sort()).toEqual(
    [second, third]
      .flatMap((kept) => [path.basename(kept), `${path.basename(kept)}.link`])
      .sort(),
  );
});

// ============================================================================
// Runs
// ============================================================================

it("authors samples side by side on their own models, with the host's login", async () => {
  const seen: Array<readonly [model: string | undefined, login: string]> = [];
  vi.mocked(executeAuthoring).mockImplementation(
    (_prompt, _arm, _work, _test, options) =>
      Effect.gen(function* () {
        yield* Effect.sleep("20 millis");
        seen.push([options?.model, yield* hostHome("CLAUDE_CONFIG_DIR", ".claude")]);
        return { output: "", metadata: {} } as never;
      }),
  );
  vi.stubEnv(HOST_CLAUDE_CONFIG_VARIABLE, "/login");
  const before = [{ ...MODELS }, { ...process.env }];
  const samples = path.join(fresh("run"), "samples");
  const author = (model: string) =>
    new ScenarioProvider({
      id: "columns",
      config: {
        ...{ harness: "claude-code", user_harness: "codex", condition: "html", model },
        ...{ payload: "/arm", viewports: [] },
        ...{ samples, screenshots: "/shots", timeout: 60_000, maxRetries: 0 },
      } satisfies ColumnConfig,
    }).callApi("Hi", { test: { metadata: { case: "x", authoring: true } } });
  const [a, b] = await Promise.all([author("a"), author("b")]);
  vi.mocked(executeAuthoring).mockReset();
  expect(seen.sort()).toEqual([
    ["a", "/login"],
    ["b", "/login"],
  ]);
  expect([MODELS, process.env]).toEqual(before);
  vi.unstubAllEnvs();
  const works = [a, b].map(({ metadata }) => path.basename(metadata.work));
  expect(fs.readdirSync(samples).sort()).toEqual(works.sort());
});

/** Claude Code, as the author of a page and as its judges. */
const CLAUDE = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const after = (name) => args[args.indexOf(name) + 1];
const { properties = {} } = args.includes("--json-schema")
  ? JSON.parse(after("--json-schema"))
  : {};
const page = /Write the page in (\\S+) /.exec(args[1]);
const role = page ? "author" : "judge";
const login = path.join(process.env.HOME, ".claude", ".credentials.json");
const held = fs.existsSync(login) ? fs.readFileSync(login, "utf8") : "no login";
fs.appendFileSync(
  path.join(__dirname, "calls"),
  [role, after("--model"), held].join(" ") + "\\n",
);
if (page) {
  const html = '<!doctype html><html lang="en"><title>Plan</title><h1>Plan</h1></html>';
  fs.writeFileSync(path.join(page[1], "index.html"), html);
}
const verdict = { status: "pass", reason: "It reads well.", defects: [], session_findings: [] };
console.log(JSON.stringify({
  type: "result", subtype: "success", is_error: false, result: "Done.",
  total_cost_usd: 0.01, usage: { input_tokens: 1, output_tokens: 1 },
  structured_output: Object.fromEntries(
    Object.entries(verdict).filter(([name]) => name in properties),
  ),
}));
`;

/** A directory of programs where `source` stands in for Claude Code, and the environment
 *  of a run that finds it on its `PATH`. */
const playing = (source: string) => {
  const bin = fresh("bin");
  const program = (name: string, text: string) =>
    fs.writeFileSync(path.join(bin, name), text, { mode: 0o755 });
  program("claude", source);
  // The author's own empty `/tmp` would hide the program above.
  program(
    "bwrap",
    '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n',
  );
  const env = {
    PATH: `${bin}:${Bun.env["PATH"]}`,
    XDG_STATE_HOME: fresh("state"),
    CLAUDE_CONFIG_DIR: fresh("login"),
    PROMPTFOO_CONFIG_DIR: fresh("promptfoo"),
    ANTHROPIC_API_KEY: "ambient",
  };
  return { bin, env };
};

it("runs a case through Promptfoo, whose results the report draws", async () => {
  const { bin, env } = playing(CLAUDE);
  fs.writeFileSync(path.join(env.CLAUDE_CONFIG_DIR, ".credentials.json"), "host-login");
  const judged = (metric: string, file: string) =>
    `  - { type: javascript, metric: ${metric}, value: "file://../dev/ts/commands/_eval/${file}" }`;
  const file = caseFile(
    "plan",
    `metadata: { authoring: true, conditions: [html] }
vars: { prompt: Write a plan. }
assert:
${judged("quality", "regrade.ts:authoring")}
${judged("no-noticeable-defect", "page-defects.ts")}
`,
  );
  const own = ["--harness", "claude-code", "--condition", "html", "--model", "a-model"];
  const { stdout, stderr, status } = leafDev(
    // An option of the command's own may follow Promptfoo's.
    ["run", file, "--repeat", "2", "-j", "2", ...own, "--judge-harness", "claude-code"],
    env,
  );
  const link = /^evidence: (.*)$/m.exec(stdout)?.[1];
  if (link === undefined) throw new Error(stdout + stderr);
  const stored = fs.realpathSync(link);
  fs.rmSync(link);
  expect([status, stderr]).toEqual([0, expect.not.stringContaining("Error")]);

  const calls = fs.readFileSync(path.join(bin, "calls"), "utf8").trim().split("\n");
  // The author, and every judge a grader starts, hold the host's login.
  const author = "author a-model host-login";
  const judge = `judge ${JUDGE_MODELS["claude-code"]} host-login`;
  expect(calls.sort()).toEqual([
    ...[author, author],
    ...Array.from({ length: 6 }, () => judge),
  ]);
  const { results } = JSON.parse(
    fs.readFileSync(path.join(stored, "results.json"), "utf8"),
  ) as {
    readonly results: {
      readonly results: ReadonlyArray<{
        readonly gradingResult: {
          readonly componentResults: ReadonlyArray<{
            readonly pass: boolean;
            readonly assertion: { readonly metric: string };
          }>;
        };
      }>;
    };
  };
  const grades = results.results.map(({ gradingResult }) =>
    gradingResult.componentResults.map(({ pass, assertion }) => [
      assertion.metric,
      pass,
    ]),
  );
  const passed = ["completed", "page-valid", "quality", "no-noticeable-defect"];
  const row = passed.map((metric) => [metric, true]);
  expect(grades).toEqual([row, row]);

  const index = await run(
    buildReport({ page: path.join(scratch, "report"), runs: [stored] }),
  );
  const report = fs.readFileSync(index, "utf8");
  expect(report).toContain("Author: a-model via claude-code");
  expect(report).toContain("Visual review: 0 defects found");
});

it("stops what an interrupted run started, and clears its temporary files", async () => {
  const { bin, env } = playing(`#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(require("node:path").join(__dirname, "started"), String(process.pid));
setInterval(() => {}, 60_000);
`);
  const TMPDIR = fresh("tmp");
  const file = caseFile(
    "plan",
    "metadata: { authoring: true, conditions: [html] }\nvars: { prompt: Write a plan. }\n",
  );
  const own = ["--harness", "claude-code", "--condition", "html"];
  const ran = spawn(
    path.join(REPO_ROOT, "dev/leaf-dev"),
    ["eval", "run", file, ...own],
    { cwd: REPO_ROOT, env: { ...Bun.env, ...env, TMPDIR }, stdio: "pipe" },
  );
  let said = "";
  for (const stream of [ran.stdout, ran.stderr]) {
    stream.on("data", (chunk: Buffer) => (said += chunk.toString()));
  }
  const closed = once(ran, "close");
  const started = path.join(bin, "started");
  await vi.waitUntil(
    () => {
      if (ran.exitCode !== null) throw new Error(said);
      return fs.existsSync(started) && fs.readFileSync(started, "utf8") !== "";
    },
    { timeout: SERVED_TIMEOUT_MS },
  );
  const claude = Number(fs.readFileSync(started, "utf8"));
  onTestFinished(
    () => void [ran.pid!, claude].map((pid) => sendSignal(pid, "SIGKILL")),
  );
  // The author's home, which the run made, is one of them.
  expect(fs.readdirSync(TMPDIR)).not.toEqual([]);
  ran.kill("SIGTERM");
  await closed;
  fs.rmSync(/^evidence: (.*)$/m.exec(said)![1]!);
  expect(sendSignal(claude, 0)).toBe(false);
  expect(fs.readdirSync(TMPDIR)).toEqual([]);
});

it.each([
  [["run"], "name the harness to run with --harness"],
  [["run", "--judge", "pair", "--harness", "codex"], "--judge grades saved outputs"],
  [["run", "--from", ".", "--condition", "html"], "--condition choose what to author"],
])("refuses %s", (args, said) => {
  const { status, stdout, stderr } = leafDev(args);
  expect(status).not.toBe(0);
  expect(stdout + stderr).toContain(said);
});

it.each([
  [[], ["run", "report"]],
  [["run"], ["--from", "--judge", "--base", "--viewport", "pi, all"]],
  [["report"], ["--output-url", "--review"]],
])("describes itself: eval %s", (command, named) => {
  const { status, stdout } = leafDev([...command, "--help"]);
  expect(status).toBe(0);
  for (const name of named) expect(stdout).toContain(name);
});

// ============================================================================
// Fixture packages
// ============================================================================

it("draws the widget of the package a case installs", async () => {
  const root = fresh("team-charts");
  const [source, page] = [path.join(root, "latency.html"), path.join(root, "page")];
  fs.writeFileSync(
    source,
    `<!doctype html><html lang="en"><head><title>Latency</title></head><body><main>
<h1 id="latency-title">Latency</h1>
<lf-trend id="latency" label="p95 latency by week"><table>
<tr><th>week</th><th>api</th><th>web</th></tr>
<tr><td>1</td><td>120</td><td>210</td></tr>
<tr><td>2</td><td>118</td><td>190</td></tr>
</table></lf-trend></main></body></html>`,
  );
  await run(
    Effect.gen(function* () {
      const state = path.join(root, "state");
      const charts = "./evals/numeric-grid-shows-shape/fixtures/team-charts";
      yield* buildSource(REPO_ROOT, state, source, page, charts);
      const address = yield* spawnTempServer(REPO_ROOT, state, page);
      const view = yield* openTab(yield* launchHeadlessShell(), WINDOWS.desktop);
      const errors: Array<RenderFinding> = [];
      collectPageErrors(view, errors);
      yield* tryAsync(async () => {
        await loadPage(view, address);
        const trend = view.locator("lf-trend#latency");
        expect(await trend.getAttribute("data-lf-rendered")).toBe("");
        expect(await trend.locator("svg polyline").count()).toBe(2);
        expect(await trend.locator("figcaption").textContent()).toBe(
          "p95 latency by week",
        );
        expect(await trend.locator("details td").first().textContent()).toBe("1");
      });
      expect(errors).toEqual([]);
    }),
  );
});
