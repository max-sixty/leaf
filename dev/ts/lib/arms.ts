/**
 * Versioned Leaf arms, authored fixture preparation, event admission, and
 * temporary page serving shared by `stills`, `probe`, and `words`.
 *
 * Calls `server/` HTML, CSS, layer, and observation modules directly in-process
 * and runs subprocesses via `ChildProcessSpawner`.
 */
import {
  cpSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { Data, Deferred, Effect, FileSystem, Layer, Result, Stream } from "effect";
import { CliError, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { ensureTypescriptOutputs } from "../../../build/typescript.mjs";
import { HARNESS_IDENTITY_ENV_VARS } from "../../../server/platform/env.ts";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { BROWSER_EXECUTABLE_VAR } from "../../../server/platform/playwright.ts";
import { localNowIso } from "../../../server/platform/refusals.ts";
import { appendObservations } from "../../../server/records/observations.ts";
import { analyzeCss } from "../../../server/source/css.ts";
import { parseSourceDocument } from "../../../server/source/html.ts";
import { HTML_NAME_RE, readLayerPackagesRaw } from "../../../server/source/layer.ts";
import { RevisionCache } from "../../../server/source/revisions.ts";
import {
  MEDIA_DIGEST,
  MEDIA_DIR,
  MEDIA_TYPES,
  resolveDependency,
} from "../../../server/source/urls.ts";
import { sha256Hex } from "../../../server/storage/state-home.ts";
import { userError } from "./cli.ts";
import { mergeBase, REPO_ROOT } from "./repo.ts";

const DEVELOPER_GALLERIES = path.join("examples", "developer");
const CORPUS = path.join("examples", "corpus.html");
const SOURCE_DIRS = [
  "examples",
  DEVELOPER_GALLERIES,
  path.join("tests", "fixtures", "pages"),
  "docs",
] as const;
const DEFAULT_PACKAGES = path.join(REPO_ROOT, "examples", "layer.json");
const ASSETS_LOCK = ".config/leaf-assets.json";
const PRIOR_VERSION_RE = /\.v([1-9][0-9]*)$/;
const IDENTITY_SET = new Set<string>([
  ...HARNESS_IDENTITY_ENV_VARS,
  "LEAF",
  "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
]);
const enc = new TextEncoder();

export interface Arm {
  readonly directory: string;
  readonly commit: string;
}

export class DevToolError extends Data.TaggedError("DevToolError")<{
  readonly message: string;
  readonly nameOverride?: string | undefined;
  readonly cause?: unknown;
}> {}

export const toDevToolError = (error: unknown): DevToolError =>
  error instanceof DevToolError
    ? error
    : new DevToolError({
        message: error instanceof Error ? error.message : String(error),
        nameOverride: error instanceof Error ? error.name : undefined,
        cause: error,
      });

export const PagePrepLayer = Layer.mergeAll(FileLock.layer, RevisionCache.layer);

const isFile = (p: string) => statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;
const isDir = (p: string) =>
  statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false;
const fileStem = (p: string) => path.basename(p, path.extname(p));
const replaceSuffix = (p: string, suffix: string) => {
  const ext = path.extname(p);
  return `${ext ? p.slice(0, -ext.length) : p}${suffix}`;
};

let cachedShell: string | undefined;
const shellExecutable = (): string => {
  if (cachedShell === undefined) {
    const req = createRequire(import.meta.url);
    const pwDir = path.dirname(req.resolve("playwright-core/package.json"));
    cachedShell = (
      req(path.join(pwDir, "lib", "coreBundle.js")) as any
    ).registry.registry
      .findExecutable("chromium-headless-shell")
      .executablePath();
  }
  return cachedShell!;
};

/** Run a subprocess to completion via `ChildProcessSpawner`. */
export const runProcess = (
  cmd: string,
  args: ReadonlyArray<string>,
  opts?: {
    readonly cwd?: string;
    readonly env?: Record<string, string>;
    readonly input?: string;
  },
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(cmd, [...args], {
          cwd: opts?.cwd,
          env: {
            ...opts?.env,
            ...(opts?.input !== undefined ? { LEAF_STDIN_PIPED: "1" } : {}),
          },
          extendEnv: opts?.env === undefined,
          stdin:
            opts?.input !== undefined ? Stream.make(enc.encode(opts.input)) : "ignore",
          stdout: "pipe",
          stderr: "pipe",
        }),
      );
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(handle.stdout)),
          Stream.mkString(Stream.decodeText(handle.stderr)),
          handle.exitCode,
        ],
        { concurrency: "unbounded" },
      );
      return { stdout, stderr, exitCode: Number(exitCode) };
    }),
  );

/** Process environment stripped of parent agent session identity and repo PATH entries. */
const cleanEnvironment = (
  extra: Record<string, string> = {},
): Record<string, string> => {
  const env: Record<string, string> = {};
  const venvBin = Bun.env["VIRTUAL_ENV"]
    ? path.join(Bun.env["VIRTUAL_ENV"], "bin")
    : undefined;
  for (const [key, value] of Object.entries(Bun.env)) {
    if (value === undefined || IDENTITY_SET.has(key)) continue;
    if (
      /^(?:CLAUDE|CODEX_COMPANION|ANTIGRAVITY)/.test(key) &&
      key !== "CLAUDE_CONFIG_DIR" &&
      key !== "CLAUDE_CODE_OAUTH_TOKEN"
    )
      continue;
    if (key !== "PATH" && value.includes(REPO_ROOT)) continue;
    env[key] = value;
  }
  env[BROWSER_EXECUTABLE_VAR] ||= shellExecutable();
  env["LEAF_RENDER_VIEWPORT"] ??= "fixed";
  env["UV_CACHE_DIR"] ??= path.join(os.homedir(), ".cache", "uv");
  const rootPrefix = REPO_ROOT.endsWith(path.sep) ? REPO_ROOT : REPO_ROOT + path.sep;
  env["PATH"] = (env["PATH"] ?? "")
    .split(path.delimiter)
    .filter(
      (e) =>
        e &&
        e !== venvBin &&
        e !== REPO_ROOT &&
        !e.startsWith(rootPrefix) &&
        !isDir(path.join(path.dirname(e), "skills", "leaf")),
    )
    .join(path.delimiter);
  return { ...env, ...extra };
};

export const runDirectory = (parent: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(parent, { recursive: true });
    const stamp = (yield* localNowIso)
      .slice(0, 19)
      .replace(/[-:]/g, "")
      .replace("T", "-");
    return yield* fs.makeTempDirectory({ directory: parent, prefix: `run-${stamp}-` });
  });

export const armCommit = (ref?: string | null) =>
  Effect.gen(function* () {
    const res = yield* runProcess("git", [
      "-C",
      REPO_ROOT,
      "rev-parse",
      "--verify",
      "-q",
      `${ref || "HEAD"}^{commit}`,
    ]);
    if (res.exitCode !== 0)
      return yield* userError(
        ref
          ? `no commit ${JSON.stringify(ref)}; without REF, pass --base with no value`
          : res.stderr.trim() || "no commit HEAD",
      );
    return res.stdout.trim();
  });

export const pairedBaseFlag = Flag.String("base").pipe(
  Flag.withDefault(""),
  Flag.withMetavar("REF"),
  Flag.withDescription("Compare with REF instead of the merge base with origin/main."),
);
export const optionalBaseFlag = Flag.String("base").pipe(
  Flag.withOptionalValue(""),
  Flag.optional,
  Flag.withMetavar("REF"),
  Flag.withDescription(
    "Also run the merge base with origin/main, or REF (--base=REF).",
  ),
);
export const authoredFlag = Flag.Boolean("authored").pipe(
  Flag.withDefault(false),
  Flag.withDescription("Build the base's pages from its own authored sources."),
);

const runLeaf = (
  armDir: string,
  stateDir: string | null,
  args: ReadonlyArray<string>,
  input?: string,
) =>
  Effect.gen(function* () {
    const res = yield* runProcess(path.join(armDir, "bin", "leaf"), args, {
      cwd: REPO_ROOT,
      env: cleanEnvironment(stateDir !== null ? { XDG_STATE_HOME: stateDir } : {}),
      ...(input !== undefined ? { input } : {}),
    });
    if (res.exitCode !== 0)
      return yield* userError(
        `leaf ${args.join(" ")} exited ${res.exitCode}:\n${res.stdout}${res.stderr}`,
      );
    return res;
  });

const copyWorking = (dest: string) =>
  Effect.gen(function* () {
    const listed = yield* runProcess("git", [
      "-C",
      REPO_ROOT,
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ".",
    ]);
    if (listed.exitCode !== 0)
      return yield* userError(listed.stderr.trim() || "git ls-files failed");
    for (const rel of new Set(listed.stdout.split("\0"))) {
      if (!rel) continue;
      const src = path.join(REPO_ROOT, rel);
      const st = lstatSync(src, { throwIfNoEntry: false });
      if (!st || (!st.isFile() && !st.isSymbolicLink())) continue;
      const target = path.join(dest, rel);
      mkdirSync(path.dirname(target), { recursive: true });
      cpSync(src, target, { dereference: false, verbatimSymlinks: true });
    }
  });

const copyCommitted = (dest: string, commit: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(
          "git",
          [
            `--git-dir=${path.join(REPO_ROOT, ".git")}`,
            "archive",
            "--worktree-attributes",
            commit,
          ],
          {
            cwd: dest,
            stdout: "pipe",
            stderr: "pipe",
          },
        ).pipe(
          ChildProcess.pipeTo(
            ChildProcess.make("tar", ["-x", "-C", dest], {
              stdout: "ignore",
              stderr: "pipe",
            }),
          ),
        ),
      );
      const [stderr, code] = yield* Effect.all(
        [Stream.mkString(Stream.decodeText(handle.stderr)), handle.exitCode],
        {
          concurrency: "unbounded",
        },
      );
      if (Number(code) !== 0)
        return yield* userError(stderr.trim() || `git archive ${commit} failed`);
    }),
  );

const buildArm = (ref: string | null, scratch: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const commit = yield* armCommit(ref);
    const armsDir = path.join(scratch, "arms");
    yield* fs.makeDirectory(armsDir, { recursive: true });
    const dest = yield* fs.makeTempDirectory({ directory: armsDir, prefix: "arm-" });
    yield* ref === null ? copyWorking(dest) : copyCommitted(dest, commit);
    yield* Effect.scoped(
      fs
        .makeTempDirectoryScoped({ prefix: "leaf-arm-state-" })
        .pipe(Effect.flatMap((state) => runLeaf(dest, state, ["--root"]))),
    );
    return { directory: dest, commit } satisfies Arm;
  });

/** Build `head` (working tree snapshot) and optionally `base` (`base` first). */
export const chooseArms = (base: string | undefined, scratch: string) =>
  Effect.gen(function* () {
    const baseCommit =
      base === undefined ? undefined : yield* armCommit(base || mergeBase());
    const head = yield* buildArm(null, scratch);
    yield* Effect.tryPromise({
      try: () => ensureTypescriptOutputs(head.directory),
      catch: (cause) => userError(String(cause), cause),
    });
    return (
      baseCommit === undefined
        ? { head }
        : { base: yield* buildArm(baseCommit, scratch), head }
    ) as Record<string, Arm>;
  });

export const describeArms = (arms: Readonly<Record<string, Arm>>): string =>
  Object.entries(arms)
    .map(([name, arm]) => `${name} ${arm.commit.slice(0, 10)}`)
    .join(" vs ");

const assetsCheckout = (p: string): string | null => {
  let cur = path.dirname(path.resolve(p));
  while (!isFile(path.join(cur, ASSETS_LOCK))) {
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
  return cur;
};

const runPythonOne = (code: string, arg: string, failMsg: string) =>
  Effect.gen(function* () {
    const res = yield* runProcess("uv", ["run", "--frozen", "python", "-c", code, arg]);
    if (res.exitCode !== 0) return yield* userError(res.stderr.trim() || failMsg);
    return res.stdout;
  });

const refreshCorpus = (source: string) =>
  Effect.gen(function* () {
    const checkout = assetsCheckout(source);
    if (checkout && path.resolve(source) === path.join(checkout, CORPUS)) {
      yield* runPythonOne(
        "import sys; from pathlib import Path; from leaf_dev.corpus import generate; generate(Path(sys.argv[1]))",
        checkout,
        "failed to generate corpus",
      );
    }
  });

export const namedSource = (rawName: string, root: string = REPO_ROOT) =>
  Effect.gen(function* () {
    const name = rawName.endsWith(".html") ? rawName.slice(0, -5) : rawName;
    const corpusPath = path.join(root, CORPUS);
    const sources = [corpusPath];
    for (const rel of SOURCE_DIRS) {
      const dir = path.join(root, rel);
      if (!isDir(dir)) continue;
      for (const entry of readdirSync(dir).sort()) {
        const full = path.join(dir, entry);
        if (entry.endsWith(".html") && full !== corpusPath && isFile(full))
          sources.push(full);
      }
    }
    const found = sources.filter((p) => fileStem(p) === name);
    if (found.length > 1)
      return yield* userError(
        `${name} names more than one source: ${found.join(", ")}`,
      );
    if (found.length === 0) {
      return yield* userError(
        `no source named ${name}; available: ${[...new Set(sources.map(fileStem))].sort().join(", ")}`,
      );
    }
    if (found[0] === corpusPath) yield* refreshCorpus(found[0]);
    return found[0]!;
  });

const pinnedAssets = (checkout: string) =>
  Effect.gen(function* () {
    const { revision } = JSON.parse(
      readFileSync(path.join(checkout, ASSETS_LOCK), "utf8"),
    ) as { revision: string };
    const target = path.join(
      Bun.env["XDG_CACHE_HOME"] || path.join(os.homedir(), ".cache"),
      "leaf-dev",
      "leaf-assets",
      revision,
    );
    return isDir(target)
      ? target
      : (yield* runPythonOne(
          "import sys; from pathlib import Path; from leaf_dev.leaf_assets import pinned_assets; print(pinned_assets(Path(sys.argv[1])))",
          checkout,
          "failed to fetch pinned assets",
        )).trim();
  });

const pinnedCopy = (p: string) =>
  Effect.gen(function* () {
    const checkout = assetsCheckout(p);
    return checkout
      ? path.join(
          yield* pinnedAssets(checkout),
          path.relative(checkout, path.resolve(p)),
        )
      : null;
  });

const dirManifests = (pageDir: string) => [
  path.join(pageDir, "layer.json"),
  ...(pageDir.endsWith(DEVELOPER_GALLERIES)
    ? [path.join(path.dirname(pageDir), "layer.json")]
    : []),
];

const sourcePackages = (source: string) =>
  Effect.gen(function* () {
    const pageDir = path.dirname(source);
    const stored = yield* readLayerPackagesRaw(pageDir).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (stored !== null)
      return stored.map((v) =>
        HTML_NAME_RE.test(v) ? v : path.relative(REPO_ROOT, path.join(pageDir, v)),
      );
    const manifest =
      [replaceSuffix(source, ".layer.json"), ...dirManifests(pageDir)].find(isFile) ??
      DEFAULT_PACKAGES;
    return JSON.parse(readFileSync(manifest, "utf8")) as Array<string>;
  });

const mediaSource = (source: string) =>
  Effect.gen(function* () {
    const pageDir = path.dirname(source);
    const own = path.join(pageDir, MEDIA_DIR);
    if (isDir(own)) return own;
    const checkout = assetsCheckout(source);
    const manifest =
      dirManifests(pageDir).find(isFile) ??
      (checkout
        ? path.join(checkout, path.relative(REPO_ROOT, DEFAULT_PACKAGES))
        : null);
    if (!manifest) return own;
    const sibling = path.join(path.dirname(manifest), MEDIA_DIR);
    return isDir(sibling) ? sibling : ((yield* pinnedCopy(sibling)) ?? own);
  });

const exampleVersions = (source: string): Array<string> => {
  const dir = path.join(path.dirname(source), "versions");
  if (!isDir(dir)) return [source];
  const stem = fileStem(source);
  const priors = readdirSync(dir)
    .flatMap((f) => {
      const m =
        f.startsWith(`${stem}.v`) && f.endsWith(".html")
          ? PRIOR_VERSION_RE.exec(f.slice(0, -5))
          : null;
      return m ? [{ num: Number(m[1]), file: path.join(dir, f) }] : [];
    })
    .sort((a, b) => a.num - b.num);
  return [...priors.map((p) => p.file), source];
};

const authoredMarkup = (file: string) =>
  Effect.gen(function* () {
    const checkout = assetsCheckout(file);
    return checkout && path.dirname(path.resolve(file)) === path.join(checkout, "docs")
      ? yield* runPythonOne(
          "import sys; from pathlib import Path; from leaf_dev import docs; p = Path(sys.argv[1]); sys.stdout.write(docs.compose(p, p.read_text('utf-8')))",
          file,
          `docs.compose failed for ${file}`,
        )
      : readFileSync(file, "utf8");
  });

const importReferencedMedia = (
  pageDir: string,
  documents: ReadonlyArray<string>,
  source: string,
  armDir: string,
  stateDir: string,
) =>
  Effect.gen(function* () {
    const checkout = assetsCheckout(source);
    if (!checkout) return;
    const refs = new Set<string>();
    const addRef = (r: string) => {
      if (r.startsWith(`/${MEDIA_DIR}/`)) refs.add(r.slice(MEDIA_DIR.length + 2));
    };
    for (const html of documents) {
      const doc = parseSourceDocument(html);
      for (const r of [...doc.resourceRefs, ...doc.authoring.mediaRefs]) addRef(r);
      for (const m of html.matchAll(/\/media\/[a-f0-9]{16}\.[a-z0-9]+/gi)) addRef(m[0]);
    }
    const pageSub = path.join(pageDir, "page");
    if (isDir(pageSub)) {
      const empty = new Set<string>();
      for (const rel of readdirSync(pageSub, { recursive: true, encoding: "utf8" })) {
        const full = path.join(pageSub, rel);
        if (!rel.endsWith(".css") || !isFile(full)) continue;
        for (const r of analyzeCss(readFileSync(full, "utf8"), `/page/${rel}`)
          .references) {
          const res = resolveDependency(r, `/page/${rel}`, empty);
          if (Result.isSuccess(res) && res.success) addRef(res.success);
        }
      }
    }
    const missing = [...refs].filter((n) => !isFile(path.join(pageDir, MEDIA_DIR, n)));
    if (missing.length === 0) return;
    const assetsDir = yield* pinnedAssets(checkout);
    const byName = new Map<string, string>();
    for (const rel of readdirSync(assetsDir, { recursive: true, encoding: "utf8" })) {
      const ext = path.extname(rel).toLowerCase();
      const full = path.join(assetsDir, rel);
      if (!(ext in MEDIA_TYPES) || !isFile(full)) continue;
      const digest = sha256Hex(readFileSync(full)).slice(0, MEDIA_DIGEST) + ext;
      if (!byName.has(digest)) byName.set(digest, full);
    }
    for (const name of missing) {
      const candidate = byName.get(name);
      if (candidate)
        yield* runLeaf(armDir, stateDir, ["page", "media", pageDir, candidate]);
    }
  });

const readDataOperations = (source: string, armDir: string, stateDir: string) =>
  Effect.gen(function* () {
    const companion = replaceSuffix(source, ".data.json");
    if (!isFile(companion))
      return [] as Array<{ readonly source: string; readonly value: unknown }>;
    const doc = JSON.parse(readFileSync(companion, "utf8")) as Record<string, unknown>;
    const ops: Array<{ readonly source: string; readonly value: unknown }> = [];
    const captures = (doc["$captures"] ?? {}) as Record<
      string,
      { file?: string; asset?: string; lines?: string; format?: string }
    >;
    const env = cleanEnvironment({ XDG_STATE_HOME: stateDir });
    for (const [name, spec] of Object.entries(captures)) {
      const filePath = spec.asset
        ? (yield* pinnedCopy(path.join(path.dirname(source), spec.asset)))!
        : path.join(path.dirname(source), spec.file!);
      const text = readFileSync(filePath, "utf8");
      let value: unknown = text;
      if (spec.format === "json") value = JSON.parse(text);
      else if (spec.format === "unified-diff") {
        const script = readdirSync(
          path.join(armDir, "packages", "diff", "scripts"),
        ).find((f) => f.startsWith("patch_manifest."));
        const res = yield* runProcess(
          path.join(armDir, "bin", "leaf"),
          ["package", "run", "diff", script!],
          { cwd: REPO_ROOT, env, input: text },
        );
        if (res.exitCode !== 0) return yield* userError(res.stderr.trim());
        value = JSON.parse(res.stdout);
      } else if (spec.lines) {
        const [s, e] = spec.lines.split(":").map(Number);
        value = (text.match(/[^\r\n]*(?:\r?\n|$)/g) ?? []).slice(s! - 1, e!).join("");
      }
      ops.push({ source: name, value });
    }
    for (const [name, value] of Object.entries(doc))
      if (name !== "$captures") ops.push({ source: name, value });
    return ops;
  });

const readEventLines = (filePath: string): Array<Record<string, unknown>> =>
  readFileSync(filePath, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as Record<string, unknown>);

const BUN_ADMIT = `import{BunServices}from"@effect/platform-bun";import{Effect,Layer}from"effect";import{FileLock}from"./server/platform/file-lock.ts";import{withPageTransaction}from"./server/records/transaction.ts";import{listRevisions,RevisionCache}from"./server/source/revisions.ts";
const[d,s,a]=process.argv.slice(2);const evs=JSON.parse(await Bun.stdin.text());
console.log(await Effect.runPromise(withPageTransaction(d,{},tx=>Effect.gen(function*(){const newest=listRevisions(tx.events).at(-1)??0;let n=0;for(const e of evs){if(s==="1"&&typeof e.revision==="number"&&e.revision>newest)break;yield*tx.appendAdmitted(e);n++}const last=tx.events.at(-1)?.seq??0;if(a==="1"&&last>tx.cursor)yield*tx.appendAdmitted({kind:"ack",author:"page",through:last});return n})).pipe(Effect.provide(Layer.mergeAll(BunServices.layer,FileLock.layer,RevisionCache.layer)))));`;

const admitEvents = (
  armDir: string,
  pageDir: string,
  events: ReadonlyArray<Record<string, unknown>>,
  opts: {
    readonly log: string;
    readonly stateDir: string;
    readonly stamped: boolean;
    readonly acknowledge: boolean;
  },
) =>
  Effect.gen(function* () {
    const res = yield* runProcess(
      process.execPath,
      [
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        `--tsconfig-override=${path.join(armDir, "server", "vendor", "tsconfig.json")}`,
        "-e",
        BUN_ADMIT,
        pageDir,
        opts.stamped ? "1" : "0",
        opts.acknowledge ? "1" : "0",
      ],
      {
        cwd: armDir,
        env: cleanEnvironment({ XDG_STATE_HOME: opts.stateDir }),
        input: JSON.stringify(events),
      },
    );
    if (res.exitCode !== 0)
      return yield* userError(`admitting ${opts.log}: ${res.stderr.trim()}`);
    return Number.parseInt(res.stdout.trim(), 10);
  });

/** Build `source` under `scratch` and serve with a temporary server. */
export const servingSource = (armDir: string, source: string, scratch: string) =>
  Effect.gen(function* () {
    const stateDir = path.join(scratch, "state");
    const pageDir = path.join(scratch, "page");
    yield* refreshCorpus(source);
    const packages = yield* sourcePackages(source);
    yield* runLeaf(armDir, stateDir, [
      "page",
      "init",
      ...(packages.length > 0
        ? packages.flatMap((p) => ["--package", p])
        : ["--no-packages"]),
      pageDir,
    ]);
    const pageComp = replaceSuffix(source, ".page");
    for (const tree of [yield* pinnedCopy(pageComp), pageComp])
      if (tree && isDir(tree))
        cpSync(tree, path.join(pageDir, "page"), { recursive: true });
    const boundDir = replaceSuffix(source, ".files");
    if (isDir(boundDir))
      cpSync(boundDir, path.join(pageDir, "files"), { recursive: true });
    const bindingsPath = replaceSuffix(source, ".files.json");
    if (isFile(bindingsPath)) {
      for (const [b, rel] of Object.entries(
        JSON.parse(readFileSync(bindingsPath, "utf8")) as Record<string, string>,
      )) {
        yield* runLeaf(armDir, stateDir, [
          "file",
          "bind",
          pageDir,
          b,
          path.join(pageDir, "files", rel),
        ]);
      }
    }
    const versions = exampleVersions(source);
    const markups = new Map<string, string>();
    for (const v of versions) markups.set(v, yield* authoredMarkup(v));
    writeFileSync(path.join(pageDir, "index.html"), markups.get(source)!, "utf8");
    const media = yield* mediaSource(source);
    if (isDir(media)) cpSync(media, path.join(pageDir, MEDIA_DIR), { recursive: true });
    yield* importReferencedMedia(
      pageDir,
      [...markups.values()],
      source,
      armDir,
      stateDir,
    );
    for (const op of yield* readDataOperations(source, armDir, stateDir)) {
      yield* runLeaf(
        armDir,
        stateDir,
        ["data", "set", pageDir, op.source],
        JSON.stringify(op.value),
      );
    }
    const seedPath = replaceSuffix(source, ".jsonl");
    const pending = isFile(seedPath) ? readEventLines(seedPath) : [];
    for (let i = 0; i < versions.length; i++) {
      const last = i === versions.length - 1;
      writeFileSync(
        path.join(pageDir, "index.html"),
        markups.get(versions[i]!)!,
        "utf8",
      );
      yield* runLeaf(armDir, stateDir, [
        "page",
        "stamp",
        pageDir,
        "--text",
        last ? "Draft as authored" : "Earlier draft",
      ]);
      if (isFile(seedPath) && (pending.length > 0 || last)) {
        pending.splice(
          0,
          yield* admitEvents(armDir, pageDir, pending, {
            log: seedPath,
            stateDir,
            stamped: !last,
            acknowledge: last,
          }),
        );
      }
    }
    yield* appendObservations(pageDir, [
      {
        source: "developer",
        type: "run_context",
        purpose: "automated",
        run: path.resolve(stateDir),
        authored_source: path.resolve(source),
      },
    ]).pipe(Effect.mapError((err) => userError(String(err), err)));
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(
        path.join(armDir, "bin", "leaf"),
        ["server", "run", "--lifetime", "temporary", pageDir],
        {
          cwd: REPO_ROOT,
          env: cleanEnvironment({ XDG_STATE_HOME: stateDir }),
          extendEnv: false,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "ignore",
        },
      ),
    );
    const firstLine = yield* Deferred.make<string, CliError.UserError>();
    yield* Effect.forkScoped(
      Stream.runForEach(
        handle.stdout.pipe(Stream.decodeText(), Stream.splitLines),
        (line) =>
          line.trim()
            ? Deferred.succeed(firstLine, line).pipe(Effect.asVoid)
            : Effect.void,
      ).pipe(
        Effect.andThen(
          Deferred.fail(
            firstLine,
            userError("temporary page server exited without URL"),
          ),
        ),
        Effect.ignore,
      ),
    );
    // Kill child before scope teardown interrupts the stdout reader fiber (LIFO).
    yield* Effect.addFinalizer(() => handle.kill().pipe(Effect.ignore));
    const { url } = JSON.parse(yield* Deferred.await(firstLine)) as {
      readonly url: string;
    };
    return { address: url };
  });
