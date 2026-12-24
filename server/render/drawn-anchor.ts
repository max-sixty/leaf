/**
 * Single-pass drawn visual inventory (`drawnVisuals`), for
 * `leaf page state <page> <visual-id>` when no render check reading is cached
 * (`src/leaf/pages/render_check/drawn_anchor.py`).
 */
import { Effect, FileSystem, Path } from "effect";
import type * as Playwright from "playwright-core";
import { servedJson, standInOtherPages } from "./console";
import {
  askedAgain,
  closeRenderPage,
  evaluateProbe,
  type HeldServerState,
  openRenderPage,
  RENDER_VIEWPORT,
  rendered,
  startNearWork,
  tryPlaywright,
  type Viewport,
  waitUntilReady,
} from "./probes";
import { elementDeclarations } from "./readings";

export type DrawnVisualsMap = Readonly<
  Record<string, Readonly<Record<string, unknown>>>
>;

/**
 * Open a served revision once at `viewport`, bring it to settled presentation
 * with near work started, and return `drawnVisuals`, or `undefined` if the
 * page cannot be read.
 */
export const readDrawnVisuals = (
  browser: Playwright.Browser,
  url: string,
  options?: {
    readonly viewport?: Viewport | undefined;
    readonly liveOrigins?: ReadonlyArray<string> | undefined;
  },
): Effect.Effect<
  DrawnVisualsMap | undefined,
  never,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const viewport = options?.viewport ?? RENDER_VIEWPORT;
    const pageOutcome = yield* openRenderPage(browser, {
      viewport,
      reducedMotion: "reduce",
    }).pipe(Effect.result);
    if (pageOutcome._tag === "Failure") return undefined;
    const page = pageOutcome.success;

    return yield* Effect.gen(function* () {
      yield* standInOtherPages(page, options?.liveOrigins ?? []);
      yield* tryPlaywright(() => page.goto(askedAgain(url)));
      const state = yield* servedJson<HeldServerState>(page, url, "/api/state");
      yield* waitUntilReady(page, state, { fixedServer: true });
      yield* startNearWork(page, state, { fixedServer: true });
      yield* rendered(page);
      const registry = yield* servedJson<Readonly<Record<string, unknown>>>(
        page,
        url,
        "/registry.json",
      );
      return yield* evaluateProbe<DrawnVisualsMap>(
        page,
        "drawnVisuals",
        elementDeclarations(registry),
      );
    }).pipe(
      Effect.catch(() => Effect.undefined),
      Effect.ensuring(closeRenderPage(page)),
    );
  });
