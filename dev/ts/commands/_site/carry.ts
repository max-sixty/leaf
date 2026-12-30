/**
 * Add the live release's files to a built site just before it is deployed
 * (`leaf-dev site carry`).
 *
 * `publish-site` saves each release's asset tree as an artifact before deploying it.
 * This asks `leaf.page` which release it answers as, fetches the matching artifact from
 * a `main` `publish-site` run, and moves it under `/_leaf/releases/<release>` beside
 * the new build so in-flight browsers receive a coherent release during rollout.
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect, FileSystem } from "effect";
import { Command } from "effect/cli";
import { unzipSync } from "fflate";
import { readEnv } from "../../../../server/platform/util.ts";
import { SITE_MANIFEST, SITE_ORIGIN } from "../../../../worker/server/constants.ts";
import { readSiteManifest } from "../../../../worker/server/manifest.ts";
import { asUserError, tryAsync, tryUser, userError } from "../../lib/cli.ts";
import { runChecked, runCheckedBytes } from "../../lib/process.ts";
import { assetSite, SITE } from "../../lib/website.ts";

// The most files Cloudflare takes in one Worker version on its Workers Paid plan.
const MAX_FILES = 100_000;
const PUBLISH_SITE = ".github/workflows/publish-site.yaml";

export interface WorkflowRun {
  readonly id: number;
  readonly path: string;
  readonly event: string;
  readonly head_branch: string;
  readonly head_repository: { readonly id: number };
  readonly repository: { readonly id: number };
}

export interface WorkflowArtifact {
  readonly id: number;
  readonly name: string;
}

const liveRelease = () =>
  tryAsync(async () => {
    const response = await fetch(`${SITE_ORIGIN}/`, {
      method: "HEAD",
      headers: { "User-Agent": "leaf-dev" },
    });
    if (!response.ok) {
      throw new Error(`${SITE_ORIGIN}/ returned HTTP ${response.status}`);
    }
    const release = response.headers.get("Leaf-Release");
    if (!release) {
      throw new Error(`${SITE_ORIGIN}/ returned no Leaf-Release header`);
    }
    return release;
  });

const isTrustedRun = (run: WorkflowRun): boolean =>
  run.path === PUBLISH_SITE &&
  (run.event === "push" || run.event === "workflow_dispatch") &&
  run.head_branch === "main" &&
  run.head_repository.id === run.repository.id;

/**
 * The artifact holding `release`'s files. Any pull request's run can save an artifact of
 * any name in this repository, and what this returns is served from leaf.page, so only
 * the runs that deploy it are asked for theirs. A push of a tag named `main` would read
 * as one of them; the repository's "Tag operations" ruleset lets only administrators
 * make one.
 */
export const savedTree = (
  release: string,
  runs: Iterable<WorkflowRun>,
  artifacts: (runId: number) => ReadonlyArray<WorkflowArtifact>,
): number | null => {
  const expected = `site-assets-${release}`;
  for (const run of runs) {
    if (!isTrustedRun(run)) continue;
    for (const artifact of artifacts(run.id)) {
      if (artifact.name === expected) return artifact.id;
    }
  }
  return null;
};

/**
 * Extract a single `.tar.zst` member from a GitHub Actions artifact zip into `tree`.
 * Keep `tar` for the extraction stage: `deduplicateTree` hard-links identical site
 * assets, and Bun 1.5.0 `Bun.Archive.extract` silently drops tar hard links.
 */
export const unpackArtifactZip = Effect.fn("site.carry.unpackArtifactZip")(function* (
  zipBytes: Uint8Array,
  tree: string,
) {
  const members = yield* tryUser(() => unzipSync(zipBytes));
  const names = Object.keys(members);
  if (names.length !== 1) {
    return yield* userError(
      `expected 1 archive member in artifact.zip, got ${names.length}`,
    );
  }
  const tarBytes = yield* tryUser(() => Bun.zstdDecompressSync(members[names[0]!]!));
  fs.mkdirSync(tree, { recursive: true });
  yield* runChecked("tar", ["-xf", "-", "-C", tree], { stdin: tarBytes });
});

const downloadLiveRelease = Effect.fn("site.carry.download")(function* (
  release: string,
  tree: string,
) {
  const repo = yield* readEnv("GITHUB_REPOSITORY");
  if (!repo) return yield* userError("GITHUB_REPOSITORY is not set");
  const actions = `repos/${repo}/actions`;
  const githubJson = <T>(apiPath: string) =>
    runChecked("gh", ["api", `${actions}/${apiPath}`]).pipe(
      Effect.map((text) => JSON.parse(text) as T),
    );

  const workflow = path.basename(PUBLISH_SITE);
  const { workflow_runs: runs } = yield* githubJson<{
    readonly workflow_runs: ReadonlyArray<WorkflowRun>;
  }>(`workflows/${workflow}/runs?branch=main&per_page=100`);

  const checked: Array<number> = [];
  for (const run of runs) {
    if (!isTrustedRun(run)) continue;
    checked.push(run.id);
    const { artifacts } = yield* githubJson<{
      readonly artifacts: ReadonlyArray<WorkflowArtifact>;
    }>(`runs/${run.id}/artifacts`);
    const found = savedTree(release, [run], () => artifacts);
    if (found === null) continue;
    const zipBytes = yield* runCheckedBytes("gh", [
      "api",
      `${actions}/artifacts/${found}/zip`,
    ]);
    yield* unpackArtifactZip(zipBytes, tree);
    return { found: true, checked };
  }
  return { found: false, checked };
});

/** Count every regular file under `tree`. */
export const fileCount = (tree: string): number => {
  let count = 0;
  for (const entry of fs.readdirSync(tree, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) count++;
  }
  return count;
};

/**
 * Move the `live` release's asset tree into `assets` and record it in `_leaf/site.json`.
 * Refuses a combined file count over `maxFiles`, and a `live` manifest of another shape,
 * leaving `assets` untouched.
 */
export const carryRelease = Effect.fn("site.carry.carryRelease")(function* (
  assets: string,
  live: string,
  maxFiles: number = MAX_FILES,
) {
  const count = fileCount(assets) + fileCount(live);
  if (count > maxFiles) {
    return yield* userError(
      `the two releases hold ${count.toLocaleString("en-US")} files, and Cloudflare takes ${maxFiles.toLocaleString("en-US")}`,
    );
  }
  // The Worker reads this manifest too, and answers nothing where it can't.
  const { release } = yield* readSiteManifest(live).pipe(Effect.mapError(asUserError));
  const carried = `/_leaf/releases/${release}`;
  const destination = path.join(assets, ...carried.replace(/^\/+/, "").split("/"));
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.renameSync(live, destination);
  const manifestPath = path.join(assets, SITE_MANIFEST);
  const site = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<
    string,
    unknown
  >;
  fs.writeFileSync(manifestPath, JSON.stringify({ ...site, carried }), "utf8");
});

export const carryCommand = Command.make(
  "carry",
  {},
  Effect.fn(function* () {
    const assets = assetSite(SITE);
    const release = yield* liveRelease();
    const files = yield* FileSystem.FileSystem;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const scratch = yield* files
          .makeTempDirectoryScoped({
            directory: path.dirname(assets),
            prefix: "live-",
          })
          .pipe(Effect.mapError(asUserError));
        const tree = path.join(scratch, "tree");
        const { found, checked } = yield* downloadLiveRelease(release, tree);
        if (!found) {
          const range = checked.length
            ? `, ${checked[0]} back to ${checked.at(-1)}`
            : "";
          return yield* userError(
            `no publish-site run saved ${release}; checked the artifacts of ${checked.length} main runs${range}`,
          );
        }
        yield* carryRelease(assets, tree);
      }),
    );
    yield* Console.log(`✓ Carrying release ${release}`);
  }),
).pipe(Command.withDescription("Add the live release's files to the built site."));
