/**
 * Shared browser, arm-building, page-serving, canvas PNG marking/cropping, and gallery
 * helpers for `leaf-dev placement` (`cards`, `marks`, `pins`).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  Cause,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Option,
  type Path,
  Scope,
  Stream,
} from "effect";
import { type CliError, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright-core";
import { ensureTypescriptOutputs } from "../../../../build/typescript.mjs";
import { SCRUBBED_IDENTITY_OVERLAY } from "../../../../server/agents/harnesses/types.ts";
import {
  firstLine,
  type HeldServerState,
  oneFrame,
  type PageNotReadyError,
  type PlaywrightOpError,
  type ProbeTimeoutError,
  scopedRenderContext,
  scopedRenderPage,
  SERVED_TIMEOUT_MS,
  tryPlaywright,
  waitForProbe,
  waitUntilReady,
} from "../../../../server/render/probes.ts";
import { escapeHtml } from "../../../../server/source/html.ts";
import { tryUser, userError } from "../../lib/cli.ts";
import { mergeBase, REPO_ROOT } from "../../lib/repo.ts";
import { type Box, PIN_VIEWPORTS } from "./pin-cases.ts";

export interface ViewportWindow {
  readonly size: readonly [width: number, height: number];
  readonly touch?: boolean;
}
export const WINDOWS = {
  macbook: { size: [1440, 900] },
  ...PIN_VIEWPORTS,
} as const satisfies Record<string, ViewportWindow>;

const ENGINES = ["chromium", "firefox", "webkit"] as const;
export type Engine = (typeof ENGINES)[number];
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

const asUserError =
  (prefix = "") =>
  <A, E, R>(eff: Effect.Effect<A, E, R>): Effect.Effect<A, CliError.UserError, R> =>
    eff.pipe(
      Effect.mapError((err) => {
        if (
          typeof err === "object" &&
          err !== null &&
          "_tag" in err &&
          err._tag === "UserError"
        )
          return err as unknown as CliError.UserError;
        const msg = err instanceof Error ? err.message : String(err);
        return userError(prefix ? `${prefix}: ${msg}` : msg, err);
      }),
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

// --- Environment, run dirs, async ChildProcess, arms, and page serving ---

export const linuxFontEnv: Effect.Effect<
  Record<string, string>,
  CliError.UserError
> = Effect.gen(function* () {
  if (process.platform !== "linux") return {};
  for (const [fam, ital] of [
    ["DejaVuSans", "Oblique"],
    ["DejaVuSerif", "Italic"],
    ["DejaVuSansMono", "Oblique"],
  ] as const) {
    for (const s of ["", "-Bold", `-${ital}`, `-Bold${ital}`]) {
      if (!fs.existsSync(`/usr/share/fonts/truetype/dejavu/${fam}${s}.ttf`)) {
        return yield* userError(
          "Install fonts-dejavu before running Linux browser tests (core alone omits UI and serif italic faces)",
        );
      }
    }
  }
  return { FONTCONFIG_FILE: path.join(REPO_ROOT, "tests", "fonts.conf") };
});

const execProcess = (
  command: string,
  args: ReadonlyArray<string>,
  opts?: {
    readonly cwd?: string;
    readonly env?: Record<string, string | undefined>;
  },
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const child = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).spawn(
        ChildProcess.make(command, args, {
          ...(opts?.cwd !== undefined ? { cwd: opts.cwd } : {}),
          ...(opts?.env !== undefined ? { env: opts.env, extendEnv: true } : {}),
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
          forceKillAfter: Duration.seconds(5),
        }),
      );
      const [stdout, stderr, status] = yield* Effect.all(
        [
          child.stdout.pipe(Stream.decodeText(), Stream.mkString),
          child.stderr.pipe(Stream.decodeText(), Stream.mkString),
          child.exitStatus,
        ],
        { concurrency: "unbounded" },
      );
      return {
        code: status._tag === "Exited" ? Number(status.code) : 128,
        stdout,
        stderr,
      };
    }),
  ).pipe(asUserError(command));

const runGit = (args: ReadonlyArray<string>, onError?: string) =>
  execProcess("git", ["-C", REPO_ROOT, ...args]).pipe(
    Effect.flatMap((r) =>
      r.code === 0
        ? Effect.succeed(r.stdout)
        : Effect.fail(
            userError(onError ?? `git ${args.join(" ")}: ${r.stderr.trim()}`),
          ),
    ),
  );

const runArmLeaf = (armDir: string, stateDir: string, args: ReadonlyArray<string>) =>
  execProcess(path.join(armDir, "bin", "leaf"), args, {
    cwd: REPO_ROOT,
    env: { ...SCRUBBED_IDENTITY_OVERLAY, XDG_STATE_HOME: stateDir },
  }).pipe(
    Effect.flatMap((r) => {
      if (r.code === 0) return Effect.succeed(r.stdout);
      const output = `${r.stdout}\n${r.stderr}`.trim();
      const last = output
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .at(-1);
      const head =
        last !== undefined
          ? `${last} (leaf ${args.join(" ")} exited ${r.code})`
          : `leaf ${args.join(" ")} exited ${r.code}`;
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
        ? yield* tryUser(() => mergeBase(REPO_ROOT))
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
  yield* Effect.tryPromise(() => ensureTypescriptOutputs(headDir)).pipe(asUserError());
  yield* runArmLeaf(headDir, path.join(scratch, "check-head"), ["--root"]);
  const head: Arm = { directory: headDir, commit: headCommit };
  if (baseCommit === undefined) return { head } as Arms;

  const baseDir = path.join(scratch, "arms", "base");
  fs.mkdirSync(baseDir, { recursive: true });
  const tar = path.join(scratch, "base.tar");
  yield* runGit(["archive", "--worktree-attributes", "-o", tar, baseCommit, "."]);
  const extracted = yield* execProcess("tar", ["-x", "-f", tar, "-C", baseDir]);
  if (extracted.code !== 0)
    return yield* userError(`tar extract failed: ${extracted.stderr.trim()}`);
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
    .pipe(asUserError("server start"));

  const first = yield* server.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runHead,
    Effect.timeoutOrElse({
      duration: Duration.millis(SERVED_TIMEOUT_MS),
      orElse: () => Effect.fail(userError("leaf server run did not print its URL")),
    }),
    asUserError("reading server URL"),
  );
  const raw = Option.isSome(first) ? first.value.trim() : "";
  const url = raw ? (JSON.parse(raw) as { readonly url?: unknown }).url : undefined;
  if (typeof url !== "string" || !url)
    return yield* userError(`missing url in server record: ${raw}`);

  const parsed = new URL(url);
  const token = encodeURIComponent(parsed.searchParams.get("t") ?? "");
  const getState = Effect.tryPromise(async () => {
    const res = await fetch(`${parsed.origin}/api/state?t=${token}`);
    if (!res.ok) throw new Error(`GET /api/state: HTTP ${res.status}`);
    return (await res.json()) as HeldServerState & {
      readonly active?: { readonly revision?: number };
    };
  }).pipe(asUserError());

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
        return yield* Effect.tryPromise(async () => {
          const res = await fetch(`${parsed.origin}/api/event?t=${token}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          if (!res.ok)
            throw new Error(
              `posting ${JSON.stringify(payload)}: HTTP ${res.status} ${await res.text()}`,
            );
        }).pipe(asUserError());
      }),
  };
});
export type ServedArmPage = Effect.Success<ReturnType<typeof serveArmPage>>;

// --- Playwright launch, tabs, canvas PNG editor, settle, screenshot, and /__lf_in_page/ RPC ---

const FIREFOX_PREFS = {
  "ui.prefersReducedMotion": 0,
  "privacy.bounceTrackingProtection.mode": 0,
  "dom.events.testing.asyncClipboard": true,
  "mousewheel.transaction.timeout": 0,
} as const;
const HELD_CSS = `* { caret-animation: manual !important; }\n@supports not (caret-animation: manual) { * { caret-color: transparent !important; } }`;
const POINTER_INIT = `for (const t of ["pointermove","pointerdown","pointerup","dragend"]) addEventListener(t, (e) => { if ((e.pointerType ?? "mouse") === "mouse") globalThis.__lfPointer = { x: e.clientX, y: e.clientY, buttons: e.buttons }; }, { capture: true, passive: true });`;
const PERSON_INIT =
  'Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });';

/** Minimal structural view of browser DOM inside Playwright evaluate functions. */
export interface DomEl {
  readonly localName: string;
  readonly id: string;
  readonly assignedSlot: DomEl | null;
  readonly parentElement: DomEl | null;
  readonly shadowRoot: { readonly activeElement: DomEl | null } | null;
  readonly clientLeft: number;
  readonly clientTop: number;
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly scrollLeft: number;
  readonly scrollTop: number;
  readonly scrollWidth: number;
  readonly scrollHeight: number;
  readonly textContent: string | null;
  readonly control?: DomEl | null;
  getRootNode(): { readonly host?: DomEl | null };
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  getBoundingClientRect(): Box & { readonly width: number; readonly height: number };
  checkVisibility(): boolean;
  closest(selector: string): DomEl | null;
  contains(other: unknown): boolean;
  querySelectorAll(selector: string): Iterable<DomEl>;
  scrollIntoView(opts: { readonly block: string; readonly behavior: string }): void;
  blur(): void;
  matches(selector: string): boolean;
}
export interface BrowserDom {
  __lfPointer?: { readonly x: number; readonly y: number; readonly buttons: number };
  __lfScrollStill?: { readonly at: number; readonly frames: number };
  readonly scrollY: number;
  readonly innerHeight: number;
  scrollBy(x: number, y: number): void;
  requestAnimationFrame(cb: () => void): number;
  readonly performance: { now(): number };
  readonly HTMLIFrameElement: new (...args: ReadonlyArray<never>) => DomEl;
  readonly ShadowRoot: new (...args: ReadonlyArray<never>) => unknown;
  readonly NodeFilter: { readonly SHOW_TEXT: number };
  atob(data: string): string;
  createImageBitmap(
    blob: Blob,
  ): Promise<{ readonly width: number; readonly height: number; close(): void }>;
  getComputedStyle(el: DomEl): {
    readonly outlineStyle: string;
    readonly outlineWidth: string;
    readonly outlineOffset: string;
    readonly borderImageSource: string;
    readonly borderImageOutset: string;
    readonly borderImageWidth: string;
    readonly overflowX: string;
    readonly overflowY: string;
  };
  readonly document: {
    readonly baseURI: string;
    readonly documentElement: DomEl;
    readonly body: DomEl;
    readonly activeElement: DomEl | null;
    readonly fonts: { readonly ready: Promise<unknown> };
    createElement(tag: "canvas"): {
      width: number;
      height: number;
      getContext(kind: "2d"): {
        fillStyle: string;
        strokeStyle: string;
        lineWidth: number;
        save(): void;
        restore(): void;
        translate(x: number, y: number): void;
        drawImage(img: unknown, dx: number, dy: number): void;
        fillRect(x: number, y: number, w: number, h: number): void;
        beginPath(): void;
        roundRect(x: number, y: number, w: number, h: number, r: number): void;
        stroke(): void;
      };
      toDataURL(type: string): string;
    };
    querySelector(selector: string): DomEl | null;
    querySelectorAll(selector: string): Iterable<DomEl>;
    elementFromPoint(x: number, y: number): DomEl | null;
    createTreeWalker(
      root: DomEl,
      whatToShow: number,
    ): { nextNode(): { readonly data: string } | null };
    createRange(): {
      selectNodeContents(node: unknown): void;
      getClientRects(): Iterable<
        Box & { readonly width: number; readonly height: number }
      >;
    };
  };
}

const editPngInCanvasFn = async ({
  b64,
  opts,
}: {
  readonly b64: string;
  readonly opts: PngEdit;
}): Promise<string> => {
  const g = globalThis as unknown as BrowserDom;
  const bin = g.atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const bmp = await g.createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const scale = opts.scale ?? 1;
  const [x0, y0, x1, y1] = opts.crop
    ? [
        Math.max(0, Math.min(bmp.width, Math.round(opts.crop[0] * scale))),
        Math.max(0, Math.min(bmp.height, Math.round(opts.crop[1] * scale))),
        Math.max(1, Math.min(bmp.width, Math.round(opts.crop[2] * scale))),
        Math.max(1, Math.min(bmp.height, Math.round(opts.crop[3] * scale))),
      ]
    : [0, 0, bmp.width, bmp.height];
  const canvas = g.document.createElement("canvas");
  canvas.width = Math.max(1, x1 - x0);
  canvas.height = Math.max(1, y1 - y0);
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.translate(-x0, -y0);
  ctx.drawImage(bmp, 0, 0);
  if (opts.color) {
    const [r, g2, b] = opts.color;
    ctx.fillStyle = `rgba(${r},${g2},${b},${70 / 255})`;
    for (const box of opts.filled ?? [])
      ctx.fillRect(
        scale * (box.left - 1),
        scale * box.top,
        scale * (box.right - box.left + 2),
        scale * (box.bottom - box.top),
      );
    ctx.strokeStyle = `rgb(${r},${g2},${b})`;
    ctx.lineWidth = 3 * scale;
    const inset = 1.5 * scale;
    for (const box of opts.outlined ?? []) {
      const bw = scale * (box.right - box.left + 8) - 2 * inset;
      const bh = scale * (box.bottom - box.top + 6) - 2 * inset;
      if (bw <= 0 || bh <= 0) continue;
      ctx.beginPath();
      ctx.roundRect(
        scale * (box.left - 4) + inset,
        scale * (box.top - 3) + inset,
        bw,
        bh,
        Math.max(0, 4 * scale - inset),
      );
      ctx.stroke();
    }
  }
  ctx.restore();
  bmp.close();
  return canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
};

export const openPngEditor = Effect.fn(function* (browser: Playwright.Browser) {
  const page = yield* scopedRenderPage(browser).pipe(asUserError("canvas page"));
  const edit: PngEditor = (data, opts) =>
    tryPlaywright(async () => {
      const out = await page.evaluate(editPngInCanvasFn, {
        b64: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString(
          "base64",
        ),
        opts,
      });
      return new Uint8Array(Buffer.from(out, "base64"));
    }).pipe(asUserError("marking PNG"));
  return edit;
});

const hoverCaughtUpFn = (): boolean => {
  const g = globalThis as unknown as BrowserDom;
  const at = g.__lfPointer;
  if (!at || at.buttons) return true;
  const hovered = [...g.document.querySelectorAll(":hover")];
  const ends = hovered.filter((n, i) => !hovered[i + 1] || !n.contains(hovered[i + 1]));
  if (ends.some((n) => n instanceof g.HTMLIFrameElement && n.checkVisibility()))
    return true;
  const under = g.document.elementFromPoint(at.x, at.y);
  if (under === g.document.documentElement)
    return ends.every((n) => n === under || !n.checkVisibility());
  return !under || ends.some((n) => under === n || under.control === n);
};

const scrollStillFn = (): boolean => {
  const g = globalThis as unknown as BrowserDom;
  const at = g.scrollY;
  const held = g.__lfScrollStill;
  g.__lfScrollStill =
    held && held.at === at ? { at, frames: held.frames + 1 } : { at, frames: 0 };
  return g.__lfScrollStill.frames >= 3;
};

// The scope closes the browser. Playwright's own SIGINT handler would exit the process
// before the scratch directory is removed.
const OURS = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false };

const scopedBrowser = (launch: () => Promise<Playwright.Browser>) =>
  Effect.acquireRelease(
    Effect.tryPromise(launch).pipe(asUserError("launching browser")),
    (b) => Effect.promise(() => b.close().catch(() => undefined)),
  );

const importPlaywright = Effect.tryPromise(() => import("playwright-core")).pipe(
  asUserError(),
);

export const launchHeadlessShell = (env?: Readonly<Record<string, string>>) =>
  importPlaywright.pipe(
    Effect.flatMap((pw) =>
      scopedBrowser(() => pw.chromium.launch({ ...OURS, env: { ...Bun.env, ...env } })),
    ),
  );

export const launchEngine = (
  engine: Engine,
): Effect.Effect<Playwright.Browser, CliError.UserError, Scope.Scope> =>
  Effect.gen(function* () {
    const pw = yield* importPlaywright;
    if (engine === "firefox")
      return yield* scopedBrowser(() =>
        pw.firefox.launch({ ...OURS, firefoxUserPrefs: { ...FIREFOX_PREFS } }),
      );
    if (engine === "webkit") return yield* scopedBrowser(() => pw.webkit.launch(OURS));
    const features = yield* Effect.scoped(
      Effect.gen(function* () {
        const plain = yield* scopedBrowser(() =>
          pw.chromium.launch({ ...OURS, args: ["--enable-automation"] }),
        );
        return yield* Effect.tryPromise(async () => {
          const cdp = await plain.newBrowserCDPSession();
          try {
            const { arguments: args } = (await cdp.send(
              "Browser.getBrowserCommandLine",
            )) as {
              readonly arguments: ReadonlyArray<string>;
            };
            const flag = args.find((a) => a.startsWith("--disable-features="));
            if (!flag) throw new Error("missing --disable-features in Chromium args");
            return flag;
          } finally {
            await cdp.detach().catch(() => undefined);
          }
        }).pipe(asUserError());
      }),
    );
    return yield* scopedBrowser(() =>
      pw.chromium.launch({
        ...OURS,
        ignoreDefaultArgs: ["--hide-scrollbars", features],
        args: [`${features},ScrollbarAnimations`],
      }),
    );
  });

const IN_PAGE_PATH = "/__lf_in_page/";
const MODULE_RE = /^(?:[\w-]+\/)*in_page\/[\w-]+\.js$/;

export const openTab = Effect.fn(function* (
  browser: Playwright.Browser,
  window: ViewportWindow,
  opts?: {
    readonly motion?: "reduce" | "no-preference";
    readonly scale?: number;
  },
) {
  const [width, height] = window.size,
    touch = window.touch ?? false;
  const ctx = yield* scopedRenderContext(browser, {
    viewport: { width, height },
    deviceScaleFactor: opts?.scale ?? 1,
    colorScheme: "light",
    reducedMotion: opts?.motion ?? "reduce",
    hasTouch: touch,
    isMobile: touch,
  });
  yield* tryPlaywright(async () => {
    await ctx.addInitScript(POINTER_INIT);
    await ctx.addInitScript(PERSON_INIT);
  });
  const page = yield* scopedRenderPage(ctx);
  yield* tryPlaywright(() =>
    page.route(`**${IN_PAGE_PATH}**`, async (route) => {
      const rel = new URL(route.request().url()).pathname.slice(IN_PAGE_PATH.length);
      const file = path.join(REPO_ROOT, rel);
      if (!MODULE_RE.test(rel) || !fs.existsSync(file))
        await route.fulfill({ status: 404, body: `no in-page module ${rel}` });
      else await route.fulfill({ path: file, contentType: "text/javascript" });
    }),
  );
  return page;
});

export const settle = (
  page: Playwright.Page,
): Effect.Effect<
  void,
  PageNotReadyError | ProbeTimeoutError | PlaywrightOpError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    yield* oneFrame(page);
    yield* waitUntilReady(page);
    yield* tryPlaywright(() =>
      page.evaluate(() => (globalThis as unknown as BrowserDom).document.fonts.ready),
    );
    yield* waitForProbe(page, "pageSettled");
    yield* oneFrame(page);
    yield* waitUntilReady(page);
    if (!(yield* tryPlaywright(() => page.evaluate(hoverCaughtUpFn)))) {
      yield* tryPlaywright(() => page.waitForFunction(hoverCaughtUpFn));
      yield* settle(page);
    }
  });

export const loadPage = (page: Playwright.Page, url: string) =>
  tryPlaywright(() => page.goto(url)).pipe(Effect.andThen(settle(page)));

export const scrollSettled = (page: Playwright.Page) =>
  tryPlaywright(async () => {
    await page.evaluate(() => {
      delete (globalThis as unknown as BrowserDom).__lfScrollStill;
    });
    await page.waitForFunction(scrollStillFn);
  });

export const takeScreenshot = (page: Playwright.Page) =>
  tryPlaywright(() => page.screenshot({ caret: "initial", style: HELD_CSS }));

export const callInPage = <A>(
  page: Playwright.Page,
  modulePath: string,
  exportName: string,
  ...args: ReadonlyArray<unknown>
) =>
  tryPlaywright(async () => {
    const result = await page.evaluate(
      async ({ mod, name, params }) => {
        const doc = (globalThis as unknown as BrowserDom).document;
        const base = /^https?:/.test(doc.baseURI)
          ? doc.baseURI
          : "http://in-page.invalid";
        const loaded = (await import(
          new URL(`/__lf_in_page/${mod}`, base).href
        )) as Record<string, (...fnArgs: ReadonlyArray<unknown>) => unknown>;
        const fn = loaded[name];
        if (typeof fn !== "function")
          throw new Error(`in-page module ${mod} exports no function ${name}`);
        return fn(...params);
      },
      { mod: modulePath, name: exportName, params: args },
    );
    return result as A;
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
