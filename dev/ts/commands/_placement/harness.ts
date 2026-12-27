/**
 * Shared arm-building, page-serving, canvas PNG marking/cropping, and gallery
 * helpers for `leaf-dev placement` (`cards`, `marks`, `pins`).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Cause, Effect, Exit } from "effect";
import { type CliError, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import { firstLine, scopedRenderPage } from "../../../../server/render/probes.ts";
import { escapeHtml } from "../../../../server/source/html.ts";
import {
  type Arm,
  armEntries,
  type Arms,
  chooseArms,
  optionalBaseFlag as baseFlag,
  runArmLeaf,
  spawnTempServer,
} from "../../lib/arms.ts";
import { browserProbes, ENGINES } from "../../lib/browser.ts";
import { asUserError, tryAsync, tryUser, userError } from "../../lib/cli.ts";
import { makePageClient } from "../../lib/page-client.ts";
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

  const url = yield* spawnTempServer(arm.directory, stateDir, pageDir);
  const client = makePageClient(url);

  return {
    pageDir,
    url,
    leaf: (args: ReadonlyArray<string>) => runArmLeaf(arm.directory, stateDir, args),
    getState: client.state,
    postEvent: (event: Readonly<Record<string, unknown>>) =>
      client.post(event).pipe(Effect.asVoid),
  };
});
export type ServedArmPage = Effect.Success<ReturnType<typeof serveArmPage>>;

// --- Canvas PNG marking/cropping over `dev/leaf_dev/in_page/browser_probes.js` ---

export const openPngEditor = Effect.fn(function* (browser: Playwright.Browser) {
  const page = yield* scopedRenderPage(browser).pipe(Effect.mapError(asUserError));
  const edit: PngEditor = (data, opts) =>
    tryAsync(async () => {
      const out = await browserProbes.call("editPngInCanvas", page, {
        b64: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString(
          "base64",
        ),
        ...opts,
      });
      return new Uint8Array(Buffer.from(out, "base64"));
    }).pipe(Effect.mapError((err) => userError(`marking PNG: ${err.message}`, err)));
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
