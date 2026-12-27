/** Non-browser CLI sweeps: product fixture `leaf page check`, companion `.jsonl`
 *  seed validation through `leaf thread reply`, and bundled `leaf package check --render`.
 *  Runs in `pnpm run test:dev` (daily `dev-tests`) without spawning Playwright test browsers. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
import {
  HARNESS_IDENTITY_ENV_VARS,
  SANDBOX_ENV_VARS,
} from "../../../server/platform/env.ts";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { RevisionCache } from "../../../server/source/revisions.ts";
import { linuxFontEnv } from "./browser.ts";
import {
  type LeafRunner,
  SOURCE_DIRS,
  authoredSources,
  namedSource,
  preparePage,
  readFixture,
  walkFiles,
} from "./page-fixtures.ts";
import { runChecked } from "./process.ts";
import { REPO_ROOT } from "./repo.ts";

const LEAF = path.join(REPO_ROOT, "bin", "leaf");
const FAILING_HARNESS_PROGRAMS = path.join(
  REPO_ROOT,
  "tests",
  "fixtures",
  "programs",
  "failing",
);
const SCRUBBED_ENV = new Set<string>([
  ...HARNESS_IDENTITY_ENV_VARS,
  ...SANDBOX_ENV_VARS,
  "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
]);
const appLayer = Layer.mergeAll(FileLock.layer, RevisionCache.layer).pipe(
  Layer.provideMerge(BunServices.layer),
);

const AUTHORED_SOURCES = authoredSources(REPO_ROOT, SOURCE_DIRS);
const NOTE_FIXTURES = walkFiles(path.join(REPO_ROOT, "notes")).filter((file) =>
  file.endsWith(".html"),
);
const PAGE_FIXTURES: ReadonlyArray<string | "corpus"> = [
  ...AUTHORED_SOURCES,
  ...NOTE_FIXTURES,
  "corpus",
];
const BUNDLED_PACKAGES = fs
  .readdirSync(path.join(REPO_ROOT, "packages"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

async function withIsolatedSession<T>(
  fn: (session: {
    readonly dir: string;
    readonly env: Record<string, string>;
    readonly runLeaf: LeafRunner;
    readonly runLeafPromise: (
      args: ReadonlyArray<string>,
      stdin?: string,
    ) => Promise<string>;
  }) => Promise<T>,
): Promise<T> {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "leaf-sweep-")));
  const stateDir = path.join(dir, "state");
  const configDir = path.join(dir, "config");
  const codexDir = path.join(dir, "codex");
  const claudeDir = path.join(dir, "claude");
  for (const sub of [stateDir, configDir, codexDir, claudeDir]) {
    fs.mkdirSync(sub);
  }

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(Bun.env)) {
    if (value !== undefined && !SCRUBBED_ENV.has(key)) env[key] = value;
  }
  const currentPath = env["PATH"] ?? "";
  env["PATH"] = currentPath
    ? `${FAILING_HARNESS_PROGRAMS}${path.delimiter}${currentPath}`
    : FAILING_HARNESS_PROGRAMS;
  env["XDG_STATE_HOME"] = stateDir;
  env["XDG_CONFIG_HOME"] = configDir;
  env["CODEX_HOME"] = codexDir;
  env["CLAUDE_CONFIG_DIR"] = claudeDir;
  env["CLAUDE_CODE_SESSION_ID"] = `dev-sweep-${process.pid}`;
  env["CLAUDE_PID"] = String(process.pid);
  env["LEAF_DELIVERS"] = String(process.pid);
  env["LEAF_RENDER_VIEWPORT"] = "fixed";
  env["LEAF_RENDER_PASS"] = "off";
  env["LEAF_BROWSER_EXECUTABLE"] = chromium.executablePath();
  Object.assign(env, await Effect.runPromise(linuxFontEnv));

  const runLeaf: LeafRunner = (args, stdin) =>
    runChecked(LEAF, args, {
      cwd: dir,
      env,
      label: `leaf ${args.join(" ")}`,
      ...(stdin !== undefined ? { stdin } : {}),
    });

  const runLeafPromise = (args: ReadonlyArray<string>, stdin?: string) =>
    Effect.runPromise(runLeaf(args, stdin).pipe(Effect.provide(BunServices.layer)));

  try {
    return await fn({ dir, env, runLeaf, runLeafPromise });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const prepareAndCheck = (
  target: string | "corpus",
  pageDir: string,
  runLeaf: LeafRunner,
  options?: { readonly seedLog?: boolean; readonly checkEachVersion?: boolean },
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const resolved =
        target === "corpus"
          ? yield* namedSource("corpus", REPO_ROOT)
          : path.resolve(target);
      const fixture = yield* readFixture(resolved, { runLeaf, runtime: REPO_ROOT });
      yield* preparePage(
        pageDir,
        options?.seedLog === false ? { ...fixture, seed: null } : fixture,
        runLeaf,
        options?.checkEachVersion
          ? {
              eachVersion: () =>
                runLeaf(["page", "check", pageDir]).pipe(Effect.asVoid),
            }
          : undefined,
      );
    }).pipe(Effect.provide(appLayer)),
  );

describe("product fixture sweeps", () => {
  for (const target of PAGE_FIXTURES) {
    const label =
      target === "corpus"
        ? "corpus"
        : path
            .relative(REPO_ROOT, target)
            .replace(/\.html$/, "")
            .split(path.sep)
            .join("/");

    it.concurrent(`page fixture passes leaf page check (${label})`, async () => {
      await withIsolatedSession(({ dir, runLeaf }) =>
        prepareAndCheck(target, path.join(dir, "page"), runLeaf, {
          checkEachVersion: true,
        }),
      );
    });
  }

  // Companion `.jsonl` seeds are hand-written and bypass `leaf thread reply` when
  // admitted by fixture builders, so this gate drives them through the real CLI door
  // rather than duplicating its markup checks (a copied list would miss new checks).
  it("every seeded fragment passes the real thread reply door", async () => {
    const seeded = AUTHORED_SOURCES.filter((source) =>
      fs.existsSync(source.replace(/\.html$/, ".jsonl")),
    );
    expect(
      seeded.length,
      "no example ships a log; this gate is reading nothing",
    ).toBeGreaterThan(0);

    await withIsolatedSession(async ({ dir, runLeaf, runLeafPromise }) => {
      let read = 0;
      for (const example of seeded) {
        const logPath = example.replace(/\.html$/, ".jsonl");
        const fragments = fs
          .readFileSync(logPath, "utf8")
          .split("\n")
          .filter((line) => line.trim().length > 0)
          .map((line) => JSON.parse(line) as { text?: string; question?: boolean })
          .filter((event) => /<[a-z]/.test(event.text ?? "") || Boolean(event.question));
        if (fragments.length === 0) continue;

        const pageDir = path.join(dir, `door-${path.basename(example, ".html")}`);
        await prepareAndCheck(example, pageDir, runLeaf, { seedLog: false });

        const opened = JSON.parse(
          await runLeafPromise([
            "thread",
            "create",
            pageDir,
            "--title",
            "Agent thread",
            "--text",
            "what a user would ask",
          ]),
        ) as { id: string };

        for (const event of fragments) {
          read += 1;
          await runLeafPromise([
            "thread",
            "reply",
            pageDir,
            opened.id,
            "--text",
            event.text ?? "",
            ...(event.question ? ["--question"] : []),
          ]);
        }
      }
      expect(
        read,
        "no seeded event carries HTML or a question — see examples/AGENTS.md on what a log is for",
      ).toBeGreaterThan(0);
    });
  });

  it("a seed no writer could send stops the page it seeds", async () => {
    await withIsolatedSession(async ({ dir, runLeaf }) => {
      const sourcePath = path.join(dir, "seeded.html");
      const seedPath = path.join(dir, "seeded.jsonl");
      fs.writeFileSync(
        sourcePath,
        '<!doctype html><html lang="en"><head><title>Seeded</title></head>' +
          '<body><main class="layout-column"><h1>Seeded</h1><p id="plan">Ship soon.</p></main></body></html>',
        "utf8",
      );
      const stored: Record<string, unknown> = {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "Why this plan?\u2028Spring is soon.",
        anchor: { element: "plan" },
        attention: true,
      };
      fs.writeFileSync(seedPath, `${JSON.stringify(stored)}\n`, "utf8");

      await expect(
        prepareAndCheck(sourcePath, path.join(dir, "page"), runLeaf),
      ).rejects.toThrow(/attention/);

      delete stored["attention"];
      fs.writeFileSync(seedPath, `${JSON.stringify(stored)}\n`, "utf8");
      const admittedDir = path.join(dir, "admitted");
      await prepareAndCheck(sourcePath, admittedDir, runLeaf);

      const comments = fs
        .readFileSync(path.join(admittedDir, "events.jsonl"), "utf8")
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((event) => event["kind"] === "comment");
      expect(comments).toHaveLength(1);
      expect(comments[0]!["attention"]).toBe(true);
      expect(comments[0]!["text"]).toBe(stored["text"]);
    });
  });
});

describe("bundled widget quality sweeps", () => {
  for (const pkg of BUNDLED_PACKAGES) {
    it.concurrent(
      `bundled widgets meet the widget quality checks (${pkg})`,
      async () => {
        await withIsolatedSession(async ({ runLeafPromise }) => {
          const packageDir = path.join(REPO_ROOT, "packages", pkg);
          const stdout = await runLeafPromise([
            "package",
            "check",
            packageDir,
            "--render",
          ]);
          const report = JSON.parse(stdout) as {
            browser: { ran: Array<string> };
            findings: Array<unknown>;
          };
          expect(report.browser.ran).toEqual(["widget quality"]);
          expect(report.findings).toEqual([]);
        });
      },
    );
  }
});
