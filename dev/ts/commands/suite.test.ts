/**
 * Integration tests for `leaf-dev suite` (`bugback`, `flake`, `profile`).
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Config, Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPO_ROOT } from "../lib/repo.ts";
import { runBugback } from "./_suite/bugback.ts";
import { BACKGROUND, type FlakeOptions, runFlake } from "./_suite/flake.ts";
import { formatProfileReport } from "./_suite/profile.ts";

let dir: string;
let printed: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "leaf-suite-")));
  printed = "";
  vi.spyOn(console, "log").mockImplementation((line) => {
    printed += `${line}\n`;
  });
  // The scratch repositories have no project, so their `uv run` finds pytest on PATH.
  const bin = path.join(REPO_ROOT, ".venv/bin");
  vi.stubEnv("PATH", `${bin}${path.delimiter}${Effect.runSync(Config.String("PATH"))}`);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const write = (name: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  writeFileSync(path.join(dir, name), text);
};
const git = (...args: ReadonlyArray<string>): string =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
const commitAll = (): void => {
  git("init", "-q");
  git("add", ".");
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
  git(...identity, "commit", "-q", "--allow-empty", "-m", "Baseline");
};
const run = <A, E>(
  effect: Effect.Effect<A, E, BunServices.BunServices>,
): Promise<A> => {
  printed = "";
  return Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));
};

describe("suite flake", () => {
  const flake = (selection: ReadonlyArray<string>, options: Partial<FlakeOptions>) =>
    run(
      runFlake(
        selection,
        { copies: 1, workers: 2, load: 0, projects: [], ...options },
        dir,
      ),
    );

  it.each([
    [
      "outputs of their own",
      `    output = root / ".tmp" / "fixed-output"
    with output.open("x"):
        time.sleep(0.3)
    output.unlink()
`,
    ],
    [
      "one snapshot",
      `    time.sleep(0.3)
    assert (root / "input.txt").read_text() == "candidate"
`,
    ],
  ])("gives pytest copies %s", async (_, body) => {
    commitAll();
    write("input.txt", "candidate");
    // `log` is outside the snapshot, and each copy adds its macOS scheduling band to it.
    const log = path.join(dir, ".git", "bands");
    write(
      "test_candidate.py",
      `from pathlib import Path
import os, sys, time
def test_candidate():
    root = Path(__file__).parent
    band = os.getpriority(os.PRIO_DARWIN_PROCESS, 0) if sys.platform == "darwin" else 0
    open(${JSON.stringify(log)}, "a").write(str(band))
    screens = root / ".tmp" / "test-results" / "screens"
    screens.mkdir(parents=True)
    (screens / "page.png").touch()
${body}`,
    );
    const result = flake(["test_candidate.py"], { copies: 4, load: 1 });
    await vi.waitUntil(() => existsSync(log), { timeout: 60_000 });
    write("input.txt", "later edit");
    expect(await result).toBe(true);
    expect(printed).toContain("| 4 | 0 | 0 | 0 | 0 |");
    expect(
      globSync(".tmp/flake/run-*/copy-*-screens/page.png", { cwd: dir }),
    ).toHaveLength(4);
    // The busy loop ended with the command that started it.
    const spinning = ["-P", String(process.pid), "-f", "process.ppid"];
    expect(spawnSync("pgrep", spinning).stdout.toString()).toBe("");
    if (BACKGROUND.length > 0) expect(readFileSync(log, "utf8")).toBe("1111");
  });

  it("counts each repeat of a Playwright spec and rejects invalid selections", async () => {
    symlinkSync(path.join(REPO_ROOT, "node_modules"), path.join(dir, "node_modules"));
    write(
      ".config/playwright.config.ts",
      `import { defineConfig } from "playwright/test";
export default defineConfig({ testDir: "../e2e", projects: [{ name: "a" }, { name: "b" }] });
`,
    );
    write(
      "e2e/probe.spec.ts",
      `import { expect, test } from "playwright/test";
test.describe("probe", () => {
  test("fails on odd repeats", async ({}, info) => {
    expect(info.repeatEachIndex % 2).toBe(0);
  });
  test("skips", async () => test.skip());
  test("fails as expected", async () => { test.fail(); expect(0).toBe(1); });
  test("passes when expected to fail", async () => { test.fail(); });
});
`,
    );
    const spec = "e2e/probe.spec.ts";
    expect(await flake([`${spec}:3`], { copies: 3, projects: ["a"] })).toBe(false);
    expect(printed).toContain(
      `| \`${spec}:3 › probe › fails on odd repeats [a]\` | 2 | 1 |`,
    );
    expect(printed).toContain(`${spec}:4: Error: expect(received).toBe`);

    // A selection naming no test is refused rather than read as green.
    await expect(flake([`${spec}:3`, `${spec}:5`], {})).rejects.toThrow(
      `Playwright ran no test ${spec}:5 names.`,
    );

    // A describe's line runs its tests; `test.fail()` passes when it fails.
    expect(await flake([`${spec}:2`], { projects: ["a"] })).toBe(false);
    expect(printed).toContain(
      `| \`${spec}:7 › probe › fails as expected [a]\` | 1 | 0 |`,
    );
    expect(printed).toContain("probe › passes when expected to fail [a]` | 0 | 1 |");
    expect(printed).toContain("passed, but expected to be failed");

    await expect(flake(["test_x.py"], { projects: ["a"] })).rejects.toThrow(
      "--project",
    );
    await expect(flake([spec, "test_x.py"], {})).rejects.toThrow("apart");
  });
});

it("suite bugback distinguishes caught and blind tests and refuses an unchanged tree", async () => {
  write("app.txt", "buggy\n");
  write(
    "tests/test_app.py",
    `from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
def test_catches():
    assert (ROOT / "app.txt").read_text().strip() == "fixed"
def test_blind():
    assert True
`,
  );
  commitAll();
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const catches = "tests/test_app.py::test_catches";
  await expect(run(runBugback([catches], dir))).rejects.toThrow(
    "changes nothing outside",
  );

  // The fix is an uncommitted edit.
  write("app.txt", "fixed\n");
  expect(await run(runBugback([catches], dir))).toBe(true);
  expect(printed).toContain(`| \`${catches}\` | caught |`);
  expect(await run(runBugback(["tests/test_app.py"], dir))).toBe(false);
  expect(printed).toContain(`| \`${catches}\` | caught |`);
  expect(printed).toContain("| `tests/test_app.py::test_blind` | blind |");
  expect(printed).toContain(`reverted, \`${catches}\`:`);
});

describe("suite profile", () => {
  const testcase = (name: string, time: number, body: string, profile?: object) => {
    const [module, test] = name.split("::");
    const value = JSON.stringify(profile)?.replaceAll('"', "&quot;");
    const property =
      value && `<properties><property name="profile" value="${value}"/></properties>`;
    const id = test
      ? `classname="${module}" name="${test}"`
      : `classname="" name="${module}"`;
    return `<testcase ${id} time="${time}">${body}${property ?? ""}</testcase>`;
  };
  const results = (...cases: ReadonlyArray<string>) =>
    write(
      "results.xml",
      `<testsuites><testsuite>${cases.join("\n")}</testsuite></testsuites>`,
    );

  it("summarizes results.xml, budgets, stacks.txt, and cpu-by-command.txt", async () => {
    results(
      testcase("tests.model.test_slow::test_over@g1", 4.2, "", {
        ...{ setup: 0.5, call: 3.5, teardown: 0.2, cpu: 60 },
        playwright: { "Page.goto from tests/model/test_slow.py:open": [1.5, 3] },
      }),
      testcase("tests.model.test_slow::test_folded", 10, "", {
        ...{ setup: 0.2, call: 3.8, teardown: 0, cpu: 30, cases: 4, playwright: {} },
      }),
      testcase("tests.model.test_fail::test_boom", 5.1, '<failure message="boom"/>'),
      testcase("tests.model.test_fail::test_boom", 0.2, '<error message="teardown"/>', {
        ...{ setup: 0.1, call: 5, teardown: 0.2, cpu: 30, playwright: {} },
      }),
      testcase("tests.model.test_broken", 0.1, '<error message="import"/>'),
    );
    write(
      "stacks.txt",
      `process 10:"pytest -n 2
arg 99
more";pytest_runtest_protocol (_pytest/runner.py:1);wait_ready (tests/support.py:12);poll (tests/support.py:20) 120
process 20:"/usr/bin/python3 -m leaf serve /tmp/page";serve (src/leaf/serve.py:5) 60
`,
    );
    // The cgroups used 120 s and `sa` recorded 60 s of it.
    write(
      "cpu-by-command.txt",
      "   100  5.00re  1.00cp\n    10  2.00re  0.50cp  python3\n",
    );

    await expect(run(formatProfileReport(dir, { top: 10 }))).rejects.toThrow(
      "stacks.txt needs --rate",
    );
    // The CLI reads the rate from PY_SPY_RATE.
    const { status, stdout: report } = spawnSync(
      path.join(REPO_ROOT, "dev/leaf-dev"),
      ["suite", "profile", dir],
      { env: { ...process.env, PY_SPY_RATE: "2" }, encoding: "utf8" },
    );
    expect(status).toBe(0);
    for (const line of [
      "4 tests, 0.2 worker-minutes, 2.0 CPU-minutes in the workers' cgroups",
      "By file, most CPU first",
      // Only test_over: test_folded took 1 s a case, and test_boom failed.
      "Over their directory's budget\nseconds per case  budget  test\n             4.2       3  tests/model/test_slow.py::test_over\n\n",
      "      3      500  Page.goto",
      // A command line's newlines and numbers stay in its record, and its paths go.
      "Sampled stacks: 1.0 minutes of the test protocol outside Playwright",
      "wait_ready (tests/support.py:12)",
      "python3 -m leaf serve\n",
      "accounting stopped partway through",
    ])
      expect(report).toContain(line);
    expect(report).not.toContain("pytest_runtest_protocol");
  });

  it("reports runs without profile properties by worker time", async () => {
    results(testcase("tests.model.test_a::test_one", 6, ""));
    const report = await run(formatProfileReport(dir, { top: 5 }));
    expect(report).toContain("No test carries a `profile` property");
    expect(report).toContain("By file\n");
    expect(report).toContain("tests/model/test_a.py::test_one");
  });

  it("summarizes playwright-results.json files and browser/journeys budgets", async () => {
    write(
      "playwright-results.json",
      JSON.stringify({
        suites: [
          {
            title: "browser/aim.spec.ts",
            file: "browser/aim.spec.ts",
            specs: [
              {
                title: "slow browser test",
                file: "browser/aim.spec.ts",
                tests: [
                  {
                    projectName: "browser",
                    status: "expected",
                    results: [{ duration: 9400 }],
                  },
                ],
              },
              {
                title: "failed slow browser test",
                file: "browser/aim.spec.ts",
                tests: [
                  {
                    projectName: "browser",
                    status: "unexpected",
                    results: [{ duration: 15000 }],
                  },
                ],
              },
            ],
          },
          {
            title: "journeys/fast.spec.ts",
            file: "journeys/fast.spec.ts",
            suites: [
              {
                title: "group",
                specs: [
                  {
                    title: "fast journey",
                    file: "journeys/fast.spec.ts",
                    tests: [
                      {
                        projectName: "journeys",
                        status: "expected",
                        results: [{ duration: 2400 }],
                      },
                    ],
                  },
                  {
                    title: "skipped journey",
                    file: "journeys/fast.spec.ts",
                    tests: [
                      {
                        projectName: "journeys",
                        status: "skipped",
                        results: [{ duration: 0 }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }),
    );

    const report = await run(formatProfileReport(dir, { top: 5 }));
    expect(report).toContain("3 Playwright tests, 0.4 worker-minutes");
    expect(report).toContain("Playwright by file");
    expect(report).toContain("browser/aim.spec.ts");
    expect(report).toContain("Playwright over browser/ budget");
    expect(report).toContain(
      "9.4       8  browser/aim.spec.ts::slow browser test [browser]",
    );
    expect(report).not.toContain("failed slow browser test [browser]\n");
    expect(report).toContain("Playwright journeys under 8 s browser/ budget (1 total)");
    expect(report).toContain(
      "2.4       8  journeys/fast.spec.ts::group › fast journey [journeys]",
    );
    expect(report).not.toContain("skipped journey");
  });

  it("lists server tests over budget unless they are tagged integration", async () => {
    const server = (
      fullName: string,
      duration: number,
      tags: ReadonlyArray<string>,
    ) => ({
      fullName,
      status: "passed",
      duration,
      tags,
    });
    write(
      "server-results.json",
      JSON.stringify({
        testResults: [
          {
            name: "/home/runner/work/leaf/leaf/worker/server/storage.test.ts",
            assertionResults: [
              server("slow", 6400, []),
              server("starts a server", 12_000, ["integration"]),
              server("quick", 200, []),
            ],
          },
        ],
      }),
    );
    const report = await run(formatProfileReport(dir, { top: 5 }));
    expect(report).toContain(
      "3 server tests, 0.3 worker-minutes, 1 of them `integration` with 0.2",
    );
    expect(report).toContain("6.4       3  worker/server/storage.test.ts::slow");
    expect(report).not.toContain("::starts a server");
    expect(report).not.toContain("::quick");
  });
});
