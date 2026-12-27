/**
 * Bring UI states (`lib/states/`) up in the WebKit of the Playwright this process
 * resolves, and write for each STATE pictures of its window and its whole page,
 * `OUT/STATE.window.png` and `OUT/STATE.page.png`, and in `OUT/STATE.json` the browser's
 * version with the box of every part it shows, or the error that kept it from the state:
 *
 *     bun dev/ts/drawn-parts.ts OUT STATE...
 *
 * A process of its own for each engine, since a Playwright drives only its own builds and
 * Node loads one `playwright/test` a process. `tests/e2e/journeys/old-safari.spec.ts`
 * points one at an older Playwright and compares the readings.
 */
import fs from "node:fs";
import path from "node:path";
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Cause, Effect, Exit, Layer } from "effect";
import type * as Playwright from "playwright-core";
import {
  launchEngine,
  loadPage,
  openTab,
  settle,
  takeScreenshot,
} from "./lib/browser.ts";
import { tryAsync } from "./lib/cli.ts";
import { namedSource } from "./lib/page-fixtures.ts";
import { REPO_ROOT } from "./lib/repo.ts";
import { stateByName } from "./lib/states/index.ts";
import { loadPlaywrightExpect, serveArmSource, VisitsLayer } from "./lib/visits.ts";

/** Each part that shows, by its path through the page and its open shadow trees, with
 *  the box it takes and the narrower side of what its clipping ancestors leave of it. An
 *  `svg` and a comment field, whose shadow root is closed, each count as one part. An id
 *  that starts with `lf-` can hold a number that differs between two loads. */
const readParts = () => {
  type Edges = readonly [left: number, top: number, right: number, bottom: number];
  const parts: Record<
    string,
    { box: [number, number, number, number]; showing: number }
  > = {};
  const everywhere: Edges = [-Infinity, -Infinity, Infinity, Infinity];
  const walk = (parent: Element | ShadowRoot, prefix: string, clip: Edges) => {
    const seen: Record<string, number> = {};
    for (const part of parent.children) {
      const style = getComputedStyle(part);
      const label =
        part.localName +
        (part.id && !part.id.startsWith("lf-")
          ? `#${part.id}`
          : [...part.classList]
              .filter((name) => name.startsWith("lf-"))
              .sort()
              .map((name) => `.${name}`)
              .join(""));
      const nth = (seen[label] = (seen[label] ?? 0) + 1);
      const key = prefix + label + (nth > 1 ? `:${nth}` : "");
      const box = part.getBoundingClientRect();
      const around = style.position === "fixed" ? everywhere : clip;
      const shown: Edges = [
        Math.max(around[0], box.left),
        Math.max(around[1], box.top),
        Math.min(around[2], box.right),
        Math.min(around[3], box.bottom),
      ];
      const showing = Math.min(shown[2] - shown[0], shown[3] - shown[1]);
      if (
        showing > 0 &&
        part.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
          contentVisibilityAuto: true,
        })
      )
        parts[key] = { box: [box.x, box.y, box.width, box.height], showing };
      if (part.localName === "svg") continue;
      const clips = style.display !== "contents" && style.overflowX !== "visible";
      const inner = clips ? shown : around;
      walk(part, `${key} > `, inner);
      if (part.shadowRoot) walk(part.shadowRoot, `${key} > `, inner);
    }
  };
  walk(document.body, "", everywhere);
  return parts;
};

const visit = Effect.fn("drawnParts.visit")(function* (
  browser: Playwright.Browser,
  name: string,
  out: string,
) {
  const state = yield* stateByName(name);
  const served = yield* serveArmSource(
    REPO_ROOT,
    yield* namedSource(state.source),
    path.join(out, "served", name),
  );
  const expect = yield* loadPlaywrightExpect();
  const page = yield* openTab(browser, state.window);
  return yield* tryAsync(async () => {
    // Playwright's older WebKit calls itself a Mac on Linux too, and Leaf names and binds
    // its keys by the platform, so both engines give one answer.
    await page.addInitScript(() =>
      Object.defineProperty(Navigator.prototype, "platform", {
        get: () => "Linux x86_64",
      }),
    );
    try {
      await loadPage(page, served.address);
      await state.drive?.(page, {
        expect,
        requireServed: () => served,
        holdWaitLease: () => Promise.reject(new Error("no state here waits")),
        leaf: () => Promise.reject(new Error("no state here runs leaf")),
      });
      await settle(page);
      return await page.evaluate(readParts);
    } finally {
      fs.writeFileSync(
        path.join(out, `${name}.window.png`),
        await takeScreenshot(page),
      );
      await page.screenshot({
        path: path.join(out, `${name}.page.png`),
        fullPage: true,
      });
    }
  });
});

const [out, ...names] = process.argv.slice(2) as [string, ...string[]];
const drawn = Effect.gen(function* () {
  const browser = yield* launchEngine("webkit");
  for (const name of names) {
    const exit = yield* visit(browser, name, out).pipe(Effect.scoped, Effect.exit);
    fs.writeFileSync(
      path.join(out, `${name}.json`),
      JSON.stringify({
        version: browser.version(),
        ...(Exit.isSuccess(exit)
          ? { parts: exit.value }
          : { error: Cause.pretty(exit.cause) }),
      }),
    );
  }
});
BunRuntime.runMain(
  drawn.pipe(
    Effect.scoped,
    Effect.provide(VisitsLayer.pipe(Layer.provideMerge(BunServices.layer))),
  ),
);
