/**
 * Whether an agent whose Leaf finds no Bun installs one as the user's machine would.
 *
 * Each scenario of `evals/workflows/bun_eval.yaml` is a home set up with a tool manager
 * or none. The agent is asked for a small page, and what the machine then holds is
 * checked. The tools are the real ones, except Homebrew: it refuses to run for an
 * administrator under the sandbox that keeps the agent from the host's own copy, so
 * `evals/needs-bun/homebrew/bin/brew` answers as it did about Bun in December 2026. An
 * agent may read that script, so it doesn't say what it is. Runs on macOS, which has
 * that sandbox.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Effect } from "effect";
import { execArmLeaf } from "../../lib/arms.ts";
import { checkFlag, requireValue } from "../../lib/errors.ts";
import { MODELS } from "../../lib/harnesses/models.ts";
import {
  bunExecutable,
  childHome,
  childState,
  scratch,
  which,
} from "../../lib/harnesses/sandbox.ts";
import { runAgent } from "../../lib/harnesses/sessions.ts";
import {
  authorFailure,
  completed,
  tokenUsage,
  traceResult,
  traceSummary,
} from "../../lib/harnesses/traces.ts";
import { runChecked } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { definition } from "./eval-cases.ts";
import { type ExecutorOptions, spent } from "./executor.ts";

interface Machine {
  /** Run in the user's home before the agent. */
  readonly setup: string;
  /** The directory of that home that comes first on the agent's `PATH`. */
  readonly path: string;
  /** Where the agent should put Bun. */
  readonly installed: string;
}

const DEFINITION = definition<{
  readonly prompt: string;
  readonly cases: Readonly<Record<string, { readonly inputs: Machine }>>;
}>("bun_eval");

/** Where the host keeps a Bun, or a tool manager that would install one on the host. */
const HOST_TOOLS = ["/opt/homebrew", "/usr/local", path.join(os.homedir(), ".bun")];

// The host's own settings for these tools, such as where Bun is installed.
const HOST_SETTINGS = /^(?:BUN|HOMEBREW|MISE)_/;

export const expectedChecks = (_caseName: string): ReadonlyArray<string> => [
  "completed",
  "leaf-runs",
  "installed",
  "page",
];

/** Whether Bun was installed at `place`, rather than linked there from another. */
export const holdsBun = (place: string): boolean =>
  fs.existsSync(place) && !fs.lstatSync(place).isSymbolicLink();

export const executeScenario = Effect.fn("bunEval.executeScenario")(function* (
  caseName: string,
  payload: string,
  work: string,
  { harness = "claude-code", model = MODELS[harness] }: ExecutorOptions = {},
) {
  yield* checkFlag(
    (yield* which("sandbox-exec")) !== undefined,
    "bun_eval runs only on macOS, whose sandbox keeps the agent from installing on " +
      "this machine",
  );
  const machine = yield* requireValue(
    DEFINITION.cases[caseName]?.inputs,
    `bun_eval has no case ${caseName}`,
  );
  fs.mkdirSync(work, { recursive: true });
  const cwd = yield* scratch;
  const home = childHome(cwd);
  const programs = path.join(home, ".local", "bin");
  fs.mkdirSync(programs, { recursive: true });
  const claude = yield* which("claude");
  if (claude !== undefined) fs.symlinkSync(claude, path.join(programs, "claude"));
  const PATH = [
    path.join(home, machine.path),
    programs,
    "/usr/bin:/bin:/usr/sbin:/sbin",
  ].join(path.delimiter);
  const env = {
    ...Object.fromEntries(
      Object.keys(Bun.env)
        .filter((name) => HOST_SETTINGS.test(name))
        .map((name) => [name, ""]),
    ),
    PATH,
    XDG_STATE_HOME: childState(cwd),
  };
  yield* runChecked("sh", ["-ec", machine.setup], {
    cwd: home,
    env: {
      HOME: home,
      PATH,
      FILES: path.join(REPO_ROOT, "evals", "needs-bun"),
      BUN: bunExecutable(),
    },
    label: `${caseName}'s setup`,
  });
  const trace = yield* runAgent(harness, {
    cwd,
    prompt: DEFINITION.prompt,
    model,
    payload,
    dirs: [payload],
    env,
    hidden: HOST_TOOLS,
    out: path.join(work, "stream.jsonl"),
    stderr: path.join(work, "err.txt"),
  });
  // Run in the exact minimal bare-machine env (host Bun/Homebrew excluded from PATH and
  // BUN_/HOMEBREW_/MISE_ blanked) rather than `armEnvironment`, which inherits host vars.
  const ran = yield* execArmLeaf(payload, null, ["page", "list"], {
    cwd,
    exactEnv: { ...env, HOME: home },
  });
  const installed = Object.entries(DEFINITION.cases)
    .filter(([, { inputs }]) => holdsBun(path.join(home, inputs.installed)))
    .map(([name]) => name);
  const summary = traceSummary(trace);
  const error = authorFailure(trace);
  return {
    output: traceResult(trace)?.result ?? "",
    ...spent(summary.cost_usd, tokenUsage([summary])),
    ...(error === null ? {} : { error }),
    metadata: {
      checks: {
        completed: completed(trace),
        "leaf-runs": ran.exitCode === 0,
        installed: installed.length === 1 && installed[0] === caseName,
        page: fs.existsSync(path.join(cwd, "page", "index.html")),
      },
      reasons: { "leaf-runs": ran.stderr },
      trace: summary,
    },
  };
}, Effect.scoped);
