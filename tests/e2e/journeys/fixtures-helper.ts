/** Run `dev/ts/lib/page-fixtures.ts` (`readFixture`, `preparePage`, `namedSource`,
 *  `authoredSources`, `walkFiles`) directly under Bun so journey tests exercise the
 *  real builder and surface its exact refusal findings. */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { HANDOVER_DEADLINE_MS, LEAF, REPO_ROOT } from "../harness/session.ts";

const DEV_TSCONFIG = path.join(REPO_ROOT, "dev", "tsconfig.json");

const DISCOVER_SCRIPT = `
import path from "node:path";
import { authoredSources, SOURCE_DIRS, walkFiles } from "./dev/ts/lib/page-fixtures.ts";

const root = process.argv[1]!;
process.stdout.write(JSON.stringify({
  authored: authoredSources(root, SOURCE_DIRS),
  notes: walkFiles(path.join(root, "notes")).filter((file) => file.endsWith(".html")),
}));
`;

const PREPARE_SCRIPT = `
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import {
  type LeafRunner,
  namedSource,
  preparePage,
  readFixture,
} from "./dev/ts/lib/page-fixtures.ts";
import { runChecked } from "./dev/ts/lib/process.ts";
import { FileLock } from "./server/platform/file-lock.ts";
import { RevisionCache } from "./server/source/revisions.ts";

const req = JSON.parse(await Bun.stdin.text()) as {
  source: string;
  pageDir: string;
  leafBin: string;
  repoRoot: string;
  checkCwd: string;
  seedLog: boolean;
  checkEachVersion: boolean;
};

const appLayer = Layer.mergeAll(FileLock.layer, RevisionCache.layer).pipe(
  Layer.provideMerge(BunServices.layer),
);

const leaf = (args: ReadonlyArray<string>, stdin?: string) =>
  runChecked(req.leafBin, args, {
    cwd: req.checkCwd,
    label: \`leaf \${args.join(" ")}\`,
    ...(stdin !== undefined ? { stdin } : {}),
  });

await Effect.runPromise(
  Effect.gen(function* () {
    let totalVersions = 0;
    let stampedCount = 0;
    const runLeaf: LeafRunner = (args, inputText) =>
      Effect.gen(function* () {
        const out = yield* leaf(args, inputText);
        if (req.checkEachVersion && args[0] === "page" && args[1] === "stamp") {
          stampedCount += 1;
          if (stampedCount < totalVersions) {
            yield* leaf(["page", "check", req.pageDir]);
          }
        }
        return out;
      });

    const resolved =
      req.source === "corpus"
        ? yield* namedSource("corpus", req.repoRoot)
        : path.resolve(req.source);
    const fixture = yield* readFixture(resolved, { runLeaf, runtime: req.repoRoot });
    totalVersions = fixture.versions.length;
    yield* preparePage(
      req.pageDir,
      req.seedLog ? fixture : { ...fixture, seed: null },
      runLeaf,
    );
    if (req.checkEachVersion) {
      yield* leaf(["page", "check", req.pageDir]);
    }
  }).pipe(Effect.provide(appLayer)),
);
`;

export function discoverProductFixtures(): {
  readonly authored: readonly string[];
  readonly notes: readonly string[];
} {
  const stdout = execFileSync(
    "bun",
    [
      "--no-install",
      "--no-env-file",
      "--config=/dev/null",
      `--tsconfig-override=${DEV_TSCONFIG}`,
      "-e",
      DISCOVER_SCRIPT,
      REPO_ROOT,
    ],
    { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  return JSON.parse(stdout) as { authored: string[]; notes: string[] };
}

export interface PrepareFixtureOptions {
  readonly cwd: string;
  readonly seedLog?: boolean;
  readonly checkEachVersion?: boolean;
}

export function prepareFixture(
  source: string,
  pageDir: string,
  env: NodeJS.ProcessEnv,
  options: PrepareFixtureOptions,
): void {
  execFileSync(
    "bun",
    [
      "--no-install",
      "--no-env-file",
      "--config=/dev/null",
      `--tsconfig-override=${DEV_TSCONFIG}`,
      "-e",
      PREPARE_SCRIPT,
    ],
    {
      cwd: REPO_ROOT,
      env,
      input: JSON.stringify({
        source,
        pageDir,
        leafBin: LEAF,
        repoRoot: REPO_ROOT,
        checkCwd: options.cwd,
        seedLog: options.seedLog ?? true,
        checkEachVersion: options.checkEachVersion ?? false,
      }),
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: HANDOVER_DEADLINE_MS,
      maxBuffer: 16 * 1024 * 1024,
    },
  );
}
