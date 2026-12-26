/**
 * Leaf's browser checks on a page that a Python test already serves, until those tests
 * run Leaf's own commands. Reads one JSON request on stdin and prints one JSON result.
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { FileLock } from "../server/platform/file-lock";
import { launchBrowser } from "../server/platform/playwright";
import {
  type BrowserPageCheckRequest,
  liveOtherPageOrigins,
  runBrowserPageCheck,
} from "../server/render/check";
import { readDrawnVisuals } from "../server/render/drawn-anchor";
import type { SavedScreens } from "../server/render/screens";
import {
  runWidgetQuality,
  type WidgetQualityOptions,
} from "../server/render/widget-quality";
import { StateHome } from "../server/storage/state-home";

type Request = { readonly engine: "chromium" | "firefox" } & (
  | ({ readonly mode: "page" } & BrowserPageCheckRequest)
  | ({ readonly mode: "widget-quality" } & WidgetQualityOptions)
  | {
      readonly mode: "drawn-visuals";
      readonly url: string;
      readonly viewport: { readonly width: number; readonly height: number };
    }
);

const pairs = (screens: SavedScreens | null | undefined) =>
  screens
    ? {
        directory: screens.directory,
        files: screens.files.map(({ file, label }) => [file, label]),
      }
    : null;

const check = Effect.gen(function* () {
  const request: Request = yield* Effect.promise(() => Bun.stdin.json());
  const launched = yield* launchBrowser({ engine: request.engine }).pipe(Effect.result);
  if (launched._tag === "Failure") return { no_browser: launched.failure.message };
  const { browser, name } = launched.success;
  const liveOrigins = yield* liveOtherPageOrigins();
  switch (request.mode) {
    case "page": {
      const { pageCode, render, screens } = yield* runBrowserPageCheck(
        browser,
        request,
        liveOrigins,
      );
      return { browser: name, page_code: pageCode, render, screens: pairs(screens) };
    }
    case "widget-quality": {
      const { exampleOutputs, findings, screens } = yield* runWidgetQuality(browser, {
        ...request,
        liveOrigins,
      });
      return {
        browser: name,
        findings,
        example_outputs: exampleOutputs,
        screens: pairs(screens),
      };
    }
    case "drawn-visuals":
      return {
        browser: name,
        visuals: yield* readDrawnVisuals(browser, request.url, {
          viewport: request.viewport,
          liveOrigins,
        }),
      };
  }
});

console.log(
  JSON.stringify(
    await Effect.runPromise(
      Effect.scoped(check).pipe(
        Effect.provide(
          Layer.mergeAll(StateHome.layer, FileLock.layer).pipe(
            Layer.provideMerge(BunServices.layer),
          ),
        ),
      ),
    ),
  ),
);
