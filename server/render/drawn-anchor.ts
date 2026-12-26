/**
 * Single-pass drawn visual inventory (`readDrawnVisuals`), for
 * `leaf page state <page> <visual-id>` when no render check reading is cached.
 */
import { Effect, FileSystem, Path } from "effect";
import type * as Playwright from "playwright-core";
import type { DrawnVisual } from "../records/render-reading";
import { servedJson, standInOtherPages } from "./console";
import {
  askedAgain,
  evaluateProbe,
  type HeldServerState,
  RENDER_VIEWPORT,
  rendered,
  scopedRenderPage,
  startNearWork,
  tryPlaywright,
  type Viewport,
  waitUntilReady,
} from "./probes";
import { elementDeclarations } from "./readings";

type DrawnVisualsMap = Readonly<Record<string, DrawnVisual>>;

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
  Effect.scoped(
    Effect.gen(function* () {
      const page = yield* scopedRenderPage(browser, {
        viewport: options?.viewport ?? RENDER_VIEWPORT,
        reducedMotion: "reduce",
      });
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
    }),
  ).pipe(Effect.catch(() => Effect.undefined));
