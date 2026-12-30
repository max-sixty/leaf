/**
 * Integration tests for `leaf-dev suite` (`flake`, `profile`).
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listProcesses, ProcessInfo } from "../../../server/platform/process-info.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { useTempDirs } from "../test-helpers.ts";
import { type FlakeOptions, runFlake } from "./_suite/flake.ts";
import { formatProfileReport } from "./_suite/profile.ts";

const makeTemp = useTempDirs("leaf-suite-");
let dir: string;
let printed: string;

beforeEach(() => {
  dir = makeTemp();
  printed = "";
  vi.spyOn(console, "log").mockImplementation((line) => {
    printed += `${line}\n`;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const write = (name: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  writeFileSync(path.join(dir, name), text);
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
    expect(await flake([`${spec}:3`], { copies: 3, load: 1, projects: ["a"] })).toBe(
      false,
    );
    // The busy loop ended with the run that started it.
    const spinning = (
      await Effect.runPromise(
        listProcesses.pipe(
          Effect.provide(ProcessInfo.layer.pipe(Layer.provide(BunServices.layer))),
        ),
      )
    ).filter(
      ({ ppid, argv }) =>
        ppid === process.pid && argv.some((arg) => arg.includes("process.ppid")),
    );
    expect(spinning).toEqual([]);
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

    await expect(flake([spec, "e2e"], {})).rejects.toThrow(
      "e2e is not a Playwright spec file",
    );
  });
});

describe("suite profile", () => {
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
