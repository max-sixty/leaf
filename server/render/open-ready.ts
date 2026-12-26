/**
 * Open a page Leaf serves, bring it to ready, and hear everything it reports until its
 * scope closes.
 */
import { Effect } from "effect";
import type * as Playwright from "playwright-core";
import { collectPageErrors, standInOtherPages } from "./console";
import type { RenderFinding } from "./findings";
import {
  askedAgain,
  scopedRenderPage,
  startNearWork,
  tryPlaywright,
  waitUntilReady,
} from "./probes";

export interface ReadyLook extends Playwright.BrowserContextOptions {
  readonly liveOrigins?: ReadonlyArray<string> | undefined;
}

/** The ready page, and the one list that everything it reports lands in. */
export const openReady = (
  browser: Playwright.Browser,
  url: string,
  { liveOrigins, ...look }: ReadyLook,
) =>
  Effect.gen(function* () {
    const page = yield* scopedRenderPage(browser, look);
    yield* standInOtherPages(page, liveOrigins ?? []);
    const reported: Array<RenderFinding> = [];
    collectPageErrors(page, reported, false);
    yield* tryPlaywright(() => page.goto(askedAgain(url)));
    yield* waitUntilReady(page, undefined, { fixedServer: true });
    yield* startNearWork(page, undefined, { fixedServer: true });
    return { page, reported };
  });
