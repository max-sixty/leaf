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
import { SCRUBBED_IDENTITY_OVERLAY } from "../../../../server/agents/harnesses/types.ts";
import {
  firstLine,
  type HeldServerState,
  scopedRenderPage,
  SERVED_TIMEOUT_MS,
} from "../../../../server/render/probes.ts";
import { escapeHtml } from "../../../../server/source/html.ts";
import {
  type Arm,
  armEntries,
  type Arms,
  chooseArms,
  optionalBaseFlag as baseFlag,
  runArmLeaf,
} from "../../lib/arms.ts";
import { browserProbes, ENGINES } from "../../lib/browser.ts";
import { asUserError, tryAsync, tryUser, userError } from "../../lib/cli.ts";
import { packageSelectionArgs } from "../../lib/page-fixtures.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import type { Box } from "./pin-cases.ts";

export { type Arm, armEntries, type Arms, baseFlag, chooseArms };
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

// --- Page serving ---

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
    ...packageSelectionArgs(DEFAULT_PACKAGES),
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

export const openPngEditor = Effect.fn(function* (browser: Playwright.Browser) {
  const page = yield* scopedRenderPage(browser).pipe(Effect.mapError(asUserError));
  const edit: PngEditor = (data, opts) =>
    browserProbes
      .call("editPngInCanvas", page, {
        b64: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString(
          "base64",
        ),
        ...opts,
      })
      .pipe(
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
