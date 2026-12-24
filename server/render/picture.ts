/**
 * Drawing-comment picture capture (`leaf page picture`): renders a comment's
 * immutable revision at its recorded viewport and color scheme, centers its
 * ink across enclosing scrollers, and crops to the ink plus `CONTEXT` pixels
 * (`src/leaf/pages/render_check/picture.py`).
 */
import { Effect, FileSystem, Path } from "effect";
import type * as Playwright from "playwright-core";
import { servedJson } from "./console";
import {
  askedAgain,
  closeRenderPage,
  type HeldServerState,
  openRenderPage,
  rendered,
  tryPlaywright,
  waitUntilReady,
} from "./probes";
import { pageFilesDir } from "./screens";
import { StateHome } from "../storage/state-home";

/** CSS pixels of page context preserved around each side of the drawing ink. */
const CONTEXT = 120;

interface PictureRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface PictureElement {
  readonly style: {
    readonly positionAnchor: string;
    readonly anchorName: string;
  };
  readonly parentElement: PictureElement | null;
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly dataset: Readonly<Record<string, string | undefined>>;
  getBoundingClientRect(): PictureRect;
  scrollBy(options: {
    readonly left: number;
    readonly top: number;
    readonly behavior: string;
  }): void;
}

type PictureBrowserGlobal = typeof globalThis & {
  readonly window: {
    scrollBy(options: {
      readonly left: number;
      readonly top: number;
      readonly behavior: string;
    }): void;
  };
  readonly document: {
    readonly body: PictureElement;
    readonly documentElement: PictureElement;
    querySelectorAll(selector: string): Iterable<PictureElement>;
  };
  getComputedStyle(element: PictureElement): {
    readonly overflowX: string;
    readonly overflowY: string;
  };
};

const annotationsModeFn = (): string | undefined =>
  (globalThis as PictureBrowserGlobal).document.body.dataset["annotations"];

const centerInkFn = (el: PictureElement): void => {
  const g = globalThis as PictureBrowserGlobal;
  const middle = (box: PictureRect): readonly [number, number] => [
    box.left + box.width / 2,
    box.top + box.height / 2,
  ];
  const toMiddle = (
    scroller: {
      scrollBy(opts: {
        readonly left: number;
        readonly top: number;
        readonly behavior: string;
      }): void;
    },
    [x, y]: readonly [number, number],
    [left, top]: readonly [number, number],
  ) => {
    scroller.scrollBy({ left: x - left, top: y - top, behavior: "instant" });
  };
  const name = el.style.positionAnchor;
  const holder = [...g.document.querySelectorAll("[style]")].find((node) =>
    node.style.anchorName.split(",").some((part) => part.trim() === name),
  );
  if (!holder) return;
  const [x, y] = middle(el.getBoundingClientRect());
  const at = holder.getBoundingClientRect();
  const ink = (): readonly [number, number] => {
    const now = holder.getBoundingClientRect();
    return [now.left + x - at.left, now.top + y - at.top];
  };
  for (let pane = holder.parentElement; pane; pane = pane.parentElement) {
    if (pane === g.document.body || pane === g.document.documentElement) break;
    const { overflowX, overflowY } = g.getComputedStyle(pane);
    if (/auto|scroll/.test(overflowX + overflowY)) {
      toMiddle(pane, ink(), middle(pane.getBoundingClientRect()));
    }
  }
  const { clientWidth, clientHeight } = g.document.documentElement;
  toMiddle(g.window, ink(), [clientWidth / 2, clientHeight / 2]);
};

const clipInkFn = (
  el: PictureElement,
  context: number,
): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
} | null => {
  const g = globalThis as PictureBrowserGlobal;
  const box = el.getBoundingClientRect();
  const { clientWidth, clientHeight } = g.document.documentElement;
  const x = Math.max(0, Math.floor(box.left - context));
  const y = Math.max(0, Math.floor(box.top - context));
  const right = Math.min(clientWidth, Math.ceil(box.right + context));
  const bottom = Math.min(clientHeight, Math.ceil(box.bottom + context));
  return right > x && bottom > y
    ? { x, y, width: right - x, height: bottom - y }
    : null;
};

export interface CapturePictureOptions {
  readonly pageDir: string;
  readonly message: string;
  readonly revision: number;
  readonly anchorElement: string;
  readonly viewport: readonly [width: number, height: number];
  readonly scheme: "light" | "dark";
}

export type CapturePictureResult =
  | { readonly ok: true; readonly file: string }
  | { readonly ok: false; readonly error: string };

/**
 * Draw `message`'s ink at `url` into the page's state-home `pictures/` directory,
 * returning `{ ok: true, file }` or `{ ok: false, error }`.
 */
export const capturePicture = (
  browser: Playwright.Browser,
  url: string,
  options: CapturePictureOptions,
): Effect.Effect<
  CapturePictureResult,
  never,
  FileSystem.FileSystem | Path.Path | StateHome
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dirOutcome = yield* pageFilesDir("pictures", options.pageDir).pipe(
      Effect.tap((dir) => fs.makeDirectory(dir, { recursive: true })),
      Effect.result,
    );
    if (dirOutcome._tag === "Failure") {
      return { ok: false, error: String(dirOutcome.failure) } as const;
    }
    const outPath = pathService.join(dirOutcome.success, `${options.message}.png`);
    const [width, height] = options.viewport;

    const pageOutcome = yield* openRenderPage(browser, {
      viewport: { width, height },
      colorScheme: options.scheme,
      reducedMotion: "reduce",
    }).pipe(Effect.result);
    if (pageOutcome._tag === "Failure") {
      return { ok: false, error: pageOutcome.failure.message } as const;
    }
    const page = pageOutcome.success;

    return yield* Effect.gen(function* () {
      yield* tryPlaywright(() => page.goto(askedAgain(url)));
      const state = yield* servedJson<HeldServerState>(page, url, "/api/state");
      yield* waitUntilReady(page, state, { fixedServer: true });
      yield* rendered(page);
      const ink = page.locator(
        `.lf-drawing-posted[data-lf-thread="${options.message}"]`,
      );
      const count = yield* tryPlaywright(() => ink.count());
      if (count === 0) {
        const annotations = yield* tryPlaywright(() =>
          page.evaluate(annotationsModeFn),
        );
        if (annotations === "page") {
          return {
            ok: false,
            error:
              "this page presents its own annotations, which draw no Leaf ink",
          } as const;
        }
        return {
          ok: false,
          error: `its element #${options.anchorElement} does not resolve on r${options.revision} at ${width}x${height}`,
        } as const;
      }
      yield* tryPlaywright(() => ink.evaluate(centerInkFn));
      yield* rendered(page);
      const clip = yield* tryPlaywright(() => ink.evaluate(clipInkFn, CONTEXT));
      if (clip === null) {
        return {
          ok: false,
          error: "its ink lies outside the window it was drawn in",
        } as const;
      }
      yield* tryPlaywright(() => page.screenshot({ path: outPath, clip }));
      return { ok: true, file: outPath } as const;
    }).pipe(
      Effect.catchTags({
        PageNotReadyError: (err) =>
          Effect.succeed({ ok: false, error: err.message } as const),
        ProbeTimeoutError: (err) =>
          Effect.succeed({ ok: false, error: err.message } as const),
        PlaywrightOpError: (err) =>
          Effect.succeed({ ok: false, error: err.message } as const),
      }),
      Effect.ensuring(closeRenderPage(page)),
    );
  });
