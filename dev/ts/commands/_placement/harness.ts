/**
 * Shared arm-building, page-serving, canvas PNG marking/cropping, and gallery
 * helpers for `leaf-dev placement` (`cards`, `marks`, `pins`).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Cause, Duration, Effect, Exit, Option, Stream } from "effect";
import { type CliError, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright-core";
import { ensureTypescriptOutputs } from "../../../../build/typescript.mjs";
import { SCRUBBED_IDENTITY_OVERLAY } from "../../../../server/agents/harnesses/types.ts";
import {
  firstLine,
  type HeldServerState,
  scopedRenderPage,
  SERVED_TIMEOUT_MS,
} from "../../../../server/render/probes.ts";
import { escapeHtml } from "../../../../server/source/html.ts";
import { BROWSER_PROBES, callInPage, ENGINES, routeInPage } from "../../lib/browser.ts";
import { asUserError, tryAsync, tryUser, userError } from "../../lib/cli.ts";
import { mergeBase, runChecked, runProcess } from "../../lib/process.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import type { Box } from "./pin-cases.ts";

export interface Arm {
  readonly directory: string;
  readonly commit: string;
}
export interface Arms {
  readonly base?: Arm;
  readonly head: Arm;
}
export type Rect = readonly [left: number, top: number, right: number, bottom: number];
interface PngEdit {
  readonly color?: readonly [number, number, number];
  readonly outlined?: ReadonlyArray<Box>;
  readonly filled?: ReadonlyArray<Box>;
  readonly scale?: number;
  readonly crop?: Rect;
}
export type PngEditor = (
  data: Uint8Array,
  opts: PngEdit,
) => Effect.Effect<Uint8Array, CliError.UserError>;

export const armEntries = (
  arms: Arms,
): ReadonlyArray<readonly ["base" | "head", Arm]> =>
  arms.base
    ? [
        ["base", arms.base],
        ["head", arms.head],
      ]
    : [["head", arms.head]];

export const baseFlag = Flag.String("base").pipe(
  Flag.withMetavar("REF"),
  Flag.withOptionalValue(""),
  Flag.optional,
  Flag.withDescription(
    "Also run the merge base with origin/main, or REF (pass --base=REF).",
  ),
);
export const browserFlag = Flag.Literals("browser", ENGINES).pipe(
  Flag.withDefault("chromium" as const),
  Flag.withDescription(
    "The engine to run in: Playwright's Chromium shell, Firefox, or WebKit.",
  ),
);

export const capitalize = (word: string): string =>
  word ? word[0]!.toUpperCase() + word.slice(1) : word;

export const media = (directory: string, data: Uint8Array): string => {
  const name = `${crypto.createHash("sha256").update(data).digest("hex").slice(0, 16)}.png`;
  const target = path.join(directory, name);
  fs.mkdirSync(directory, { recursive: true });
  if (!fs.existsSync(target)) fs.writeFileSync(target, data);
  return `/media/${name}`;
};

export const shot = (
  id: string,
  alt: string,
  before: string | null,
  after: string,
): string =>
  before === null
    ? `<a href="${after}"><img src="${after}" alt="${escapeHtml(alt)}"></a>`
    : `<lf-shot id="${id}" before="${before}" after="${after}" alt="${escapeHtml(alt)}"></lf-shot>`;

export const frame = (
  boxes: ReadonlyArray<Box>,
  pad: number,
  width: number,
  height: number,
): Rect => [
  Math.max(0, Math.min(...boxes.map((b) => b.left)) - pad),
  Math.max(0, Math.min(...boxes.map((b) => b.top)) - pad),
  Math.min(width, Math.max(...boxes.map((b) => b.right)) + pad),
  Math.min(height, Math.max(...boxes.map((b) => b.bottom)) + pad),
];

export const galleryPage = (
  title: string,
  description: string,
  body: string,
  opts?: { readonly head?: string; readonly layout?: string },
): string =>
  `<!doctype html>\n<html lang="en">\n<head>\n<title>${escapeHtml(title)}</title>\n` +
  `<meta name="description" content="${escapeHtml(description)}">\n${opts?.head ?? ""}\n</head>\n` +
  `<body>\n<main class="${opts?.layout ?? "layout-column"}">\n${body}\n</main>\n</body>\n</html>\n`;

// --- Arms and page serving ---

const runGit = (args: ReadonlyArray<string>, onError?: string) =>
  runProcess("git", ["-C", REPO_ROOT, ...args], {
    forceKillAfter: Duration.seconds(5),
  }).pipe(
    Effect.flatMap((r) =>
      r.exitCode === 0
        ? Effect.succeed(r.stdout)
        : Effect.fail(
            userError(onError ?? `git ${args.join(" ")}: ${r.stderr.trim()}`),
          ),
    ),
  );

const runArmLeaf = (armDir: string, stateDir: string, args: ReadonlyArray<string>) =>
  runProcess(path.join(armDir, "bin", "leaf"), args, {
    cwd: REPO_ROOT,
    env: { ...SCRUBBED_IDENTITY_OVERLAY, XDG_STATE_HOME: stateDir },
    extendEnv: true,
    forceKillAfter: Duration.seconds(5),
  }).pipe(
    Effect.flatMap((r) => {
      if (r.exitCode === 0) return Effect.succeed(r.stdout);
      const output = `${r.stdout}\n${r.stderr}`.trim();
      const last = output
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .at(-1);
      const head =
        last !== undefined
          ? `${last} (leaf ${args.join(" ")} exited ${r.exitCode})`
          : `leaf ${args.join(" ")} exited ${r.exitCode}`;
      return Effect.fail(
        userError(output.includes("\n") ? `${head}\n${output}` : head),
      );
    }),
  );

export const chooseArms = Effect.fn(function* (
  baseOption: Option.Option<string>,
  scratch: string,
) {
  const baseRef = Option.getOrUndefined(baseOption);
  const headCommit = (yield* runGit(["rev-parse", "HEAD^{commit}"])).trim();
  const baseCommit =
    baseRef === undefined
      ? undefined
      : baseRef === ""
        ? yield* mergeBase(REPO_ROOT)
        : (yield* runGit(
            ["rev-parse", "--verify", "-q", `${baseRef}^{commit}`],
            `no commit ${JSON.stringify(baseRef)}`,
          )).trim();

  const headDir = path.join(scratch, "arms", "head");
  const listed = yield* runGit([
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    ".",
  ]);
  yield* tryUser(() => {
    for (const rel of new Set(listed.split("\0"))) {
      if (!rel) continue;
      const src = path.join(REPO_ROOT, rel);
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(src);
      } catch {
        continue;
      }
      if (!stat.isFile() && !stat.isSymbolicLink()) continue;
      const dst = path.join(headDir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (stat.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(src), dst);
      else {
        fs.copyFileSync(src, dst);
        fs.chmodSync(dst, stat.mode);
      }
    }
  });
  yield* tryAsync(() => ensureTypescriptOutputs(headDir));
  yield* runArmLeaf(headDir, path.join(scratch, "check-head"), ["--root"]);
  const head: Arm = { directory: headDir, commit: headCommit };
  if (baseCommit === undefined) return { head } as Arms;

  const baseDir = path.join(scratch, "arms", "base");
  fs.mkdirSync(baseDir, { recursive: true });
  const tar = path.join(scratch, "base.tar");
  yield* runGit(["archive", "--worktree-attributes", "-o", tar, baseCommit, "."]);
  yield* runChecked("tar", ["-x", "-f", tar, "-C", baseDir], {
    forceKillAfter: Duration.seconds(5),
  });
  yield* runArmLeaf(baseDir, path.join(scratch, "check-base"), ["--root"]);
  return { base: { directory: baseDir, commit: baseCommit }, head } as Arms;
});

const DEFAULT_PACKAGES = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "examples", "layer.json"), "utf8"),
) as ReadonlyArray<string>;

export const serveArmPage = Effect.fn(function* (
  arm: Arm,
  htmlSource: string,
  scratch: string,
) {
  const stateDir = path.join(scratch, "state"),
    pageDir = path.join(scratch, "page");
  yield* runArmLeaf(arm.directory, stateDir, [
    "page",
    "init",
    ...(DEFAULT_PACKAGES.length
      ? DEFAULT_PACKAGES.flatMap((p) => ["--package", p])
      : ["--no-packages"]),
    pageDir,
  ]);
  yield* tryUser(() =>
    fs.writeFileSync(path.join(pageDir, "index.html"), htmlSource, "utf8"),
  );
  yield* runArmLeaf(arm.directory, stateDir, [
    "page",
    "stamp",
    pageDir,
    "--text",
    "Draft as authored",
  ]);

  const server = yield* (yield* ChildProcessSpawner.ChildProcessSpawner)
    .spawn(
      ChildProcess.make(
        path.join(arm.directory, "bin", "leaf"),
        ["server", "run", "--lifetime", "temporary", pageDir],
        {
          cwd: REPO_ROOT,
          env: { ...SCRUBBED_IDENTITY_OVERLAY, XDG_STATE_HOME: stateDir },
          extendEnv: true,
          stdin: "ignore",
          stderr: "ignore",
          forceKillAfter: Duration.seconds(5),
        },
      ),
    )
    .pipe(Effect.mapError((err) => userError(`server start: ${String(err)}`, err)));

  const first = yield* server.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runHead,
    Effect.timeoutOrElse({
      duration: Duration.millis(SERVED_TIMEOUT_MS),
      orElse: () => Effect.fail(userError("leaf server run did not print its URL")),
    }),
    Effect.mapError((err) =>
      err._tag === "UserError"
        ? err
        : userError(`reading server URL: ${String(err)}`, err),
    ),
  );
  const raw = Option.isSome(first) ? first.value.trim() : "";
  const url = raw ? (JSON.parse(raw) as { readonly url?: unknown }).url : undefined;
  if (typeof url !== "string" || !url)
    return yield* userError(`missing url in server record: ${raw}`);

  const parsed = new URL(url);
  const token = encodeURIComponent(parsed.searchParams.get("t") ?? "");
  const getState = tryAsync(async () => {
    const res = await fetch(`${parsed.origin}/api/state?t=${token}`);
    if (!res.ok) throw new Error(`GET /api/state: HTTP ${res.status}`);
    return (await res.json()) as HeldServerState & {
      readonly active?: { readonly revision?: number };
    };
  });

  return {
    pageDir,
    url,
    leaf: (args: ReadonlyArray<string>) => runArmLeaf(arm.directory, stateDir, args),
    getState,
    postEvent: (event: Readonly<Record<string, unknown>>) =>
      Effect.gen(function* () {
        const payload = {
          ...event,
          revision: event["revision"] ?? (yield* getState).active?.revision ?? 1,
        };
        return yield* tryAsync(async () => {
          const res = await fetch(`${parsed.origin}/api/event?t=${token}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          if (!res.ok)
            throw new Error(
              `posting ${JSON.stringify(payload)}: HTTP ${res.status} ${await res.text()}`,
            );
        });
      }),
  };
});
export type ServedArmPage = Effect.Success<ReturnType<typeof serveArmPage>>;

// --- Canvas PNG marking/cropping over `dev/leaf_dev/in_page/browser_probes.js` ---

const CANVAS_ORIGIN = "http://in-page.invalid";

export const openPngEditor = Effect.fn(function* (browser: Playwright.Browser) {
  const page = yield* scopedRenderPage(browser).pipe(Effect.mapError(asUserError));
  yield* tryAsync(async () => {
    await page.route(`${CANVAS_ORIGIN}/`, (route) =>
      route.fulfill({ body: "<!doctype html>", contentType: "text/html" }),
    );
  });
  yield* routeInPage(page);
  yield* tryAsync(() => page.goto(`${CANVAS_ORIGIN}/`));
  const edit: PngEditor = (data, opts) =>
    callInPage<string>(page, BROWSER_PROBES, "editPngInCanvas", {
      b64: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString(
        "base64",
      ),
      ...opts,
    }).pipe(
      Effect.map((out) => new Uint8Array(Buffer.from(out, "base64"))),
      Effect.mapError((err) => userError(`marking PNG: ${err.message}`, err)),
    );
  return edit;
});

type CapturedOutcome<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly message: string; readonly trace: string };

/** Run `eff`, capturing both typed failures and thrown defects while propagating interrupts. */
export const captureOutcome = <A, E, R>(
  eff: Effect.Effect<A, E, R>,
): Effect.Effect<CapturedOutcome<A>, never, R> =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(eff);
    if (Exit.isSuccess(exit)) {
      return { ok: true as const, value: exit.value };
    }
    if (Cause.hasInterruptsOnly(exit.cause)) {
      return yield* Effect.interrupt;
    }
    return {
      ok: false as const,
      message: firstLine(Cause.squash(exit.cause)),
      trace: Cause.pretty(exit.cause),
    };
  });
