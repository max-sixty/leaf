/** Off-screen chart samples wait for the reader until `startNearWork` shows them.
 *  Stays in `journeys/` because Chromium's off-screen sizing (`SIZING_MS = 20s`) and
 *  clipped-frame (`UNSHOWN_STALL_MS = 20s`) deadlines exceed the 8s browser-tier budget. */
import { NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import type { Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { rendered, waitUntilReady } from "../harness/waits.ts";

test.use({ watchShifts: false });

// The server compiles without DOM types, so load its canonical `startNearWork` dynamically.
const SERVER_PROBES: string = "../../../server/render/probes.ts";
interface ServerProbes {
  startNearWork(page: Page): Effect.Effect<void, Error, NodeServices.NodeServices>;
}

const liveSample = (id: string, attrs = "", content = "<p>Practice</p>") =>
  `<lf-sample id="${id}"${attrs}><template id="${id}-source" data-sample>${content}</template></lf-sample>`;

const CHART =
  '<lf-chart id="line" data-height="120"><pre>' +
  '{ariaLabel: "A rising line", marks: [Plot.lineY([1, 3, 2, 4])]}' +
  "</pre></lf-chart>";

test("a chart in a sample off screen waits for the reader and a check shows it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Charts",
      "<h1>Charts</h1>" +
        liveSample("shown", " window", CHART) +
        '<div id="box" style="height: 200px; overflow: auto">' +
        '<div style="height: 1200px"></div>' +
        liveSample("boxed", " window", CHART) +
        "</div>" +
        '<div style="max-height: 0; overflow: hidden">' +
        liveSample("clipped", " window", CHART) +
        "</div>" +
        liveSample("block", "", CHART) +
        '<div style="height: 900px"></div>' +
        liveSample(
          "outer",
          "",
          '<div style="height: 1600px"></div>' + liveSample("inner", " window", CHART),
        ),
    ),
  );
  await page.goto(served.url);

  const drawn = async (...samples: readonly string[]) => {
    let scope: Page | ReturnType<Page["frameLocator"]> = page;
    for (const id of samples) {
      scope = scope.locator(`#${id} iframe`).contentFrame();
    }
    return scope.locator("lf-chart[data-lf-rendered]").count();
  };

  await waitUntilReady(page);
  expect([await drawn("shown"), await drawn("boxed")]).toEqual([1, 0]);
  const clipped = page.locator("#clipped");
  const unshown = await clipped.getAttribute("data-lf-load-state");

  const { startNearWork } = (await import(SERVER_PROBES)) as ServerProbes;
  await Effect.runPromise(startNearWork(page).pipe(Effect.provide(NodeServices.layer)));

  expect([
    await drawn("boxed"),
    await drawn("block"),
    await drawn("outer", "inner"),
  ]).toEqual([1, 1, 1]);
  expect(await clipped.getAttribute("data-lf-load-state")).toBe(unshown);

  const readPlaces = () =>
    page.evaluate(() => [
      scrollY,
      document.querySelector("#box")!.scrollTop,
      document.querySelector("#outer iframe")!.getBoundingClientRect().height,
    ]);
  const after = await readPlaces();
  expect(after.slice(0, 2)).toEqual([0, 0]);
  await rendered(page);
  expect(await readPlaces()).toEqual(after);
});
