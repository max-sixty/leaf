/** The press check over the floating panel's views: every control in Questions and
 *  every listed thread keeps its face while its gesture travels and takes the next
 *  press without swallowing it (`AGENTS.md`, "Responsiveness"). */
import { serveShipReview } from "../browser/navigation/helpers.ts";
import {
  expandResolvedThreads,
  openPanelThread,
  openQuestions,
  openThreads,
} from "../harness/actions.ts";
import { serveExample } from "../harness/examples.ts";
import { expect, test } from "../harness/fixtures.ts";
import type { ServeFixture } from "../harness/serve.ts";
import { panelView, waitUntilReady } from "../harness/waits.ts";
import { pressEachControl } from "./pressed-controls-helper.ts";

// A view of the panel and the actions on what it shows, such as a thread's Resolve,
// but not the way out of it, its tabs, or the panel's own row.
const VIEWS = ".lf-fp-view, .lf-fp-aux";

// The pages whose questions and threads reach each kind of panel control, with the
// controls by name and the gestures whose press each page's sweep must read.
const PAGES = [
  // A single choice in Questions, and threads with Resolve, Reopen and reactions.
  {
    name: "ship-review",
    open: serveShipReview,
    controls: ["Resolve thread", "Reopen", "👍"],
    gestures: ["action", "undo", "reopen"],
  },
  // A multiple choice with Done, and a suggestion's Accept.
  {
    name: "deck",
    open: (serve: ServeFixture) => serveExample(serve, "developer/deck"),
    controls: ["Accept", "Done"],
    gestures: ["action", "undo"],
  },
  // A required draft's Edit.
  {
    name: "command-hub",
    open: (serve: ServeFixture) =>
      serveExample(serve, "../tests/fixtures/pages/command-hub"),
    controls: ["Edit"],
    gestures: ["undo"],
  },
];

for (const { name, open, controls, gestures } of PAGES) {
  test(`a pressed panel control keeps its face and takes the next press (${name})`, async ({
    serve,
    watchedBrowser,
  }) => {
    const served = await open(serve);
    const page = await watchedBrowser.unwatched.newPage({
      viewport: { width: 1200, height: 900 },
    });
    try {
      await page.goto(served.url);
      await waitUntilReady(page);
      const questions = await openQuestions(page);
      expect(await questions.locator(".lf-fp-work-item").count()).toBeGreaterThan(0);
      const { pressed, sent, failures } = await pressEachControl(page, VIEWS, () =>
        openQuestions(page),
      );

      await openThreads(page);
      const threads = page.locator(panelView("threads"));
      if ((await threads.locator(".lf-fp-settled").count()) > 0)
        await expandResolvedThreads(page);
      const keys = await threads
        .locator(".lf-fp-thread")
        .evaluateAll((rows) =>
          rows.map((row) => (row as HTMLElement).dataset["lfKey"]!),
        );
      for (const key of keys) {
        await openPanelThread(page, key);
        const sweep = await pressEachControl(page, VIEWS, () =>
          openPanelThread(page, key),
        );
        for (const each of sweep.pressed) pressed.add(each);
        sent.push(...sweep.sent);
        failures.push(...sweep.failures);
        if (!sweep.sent.some(({ kind }) => kind === "resolve" || kind === "reopen"))
          failures.push(`no settlement was checked for thread ${key}`);
      }

      expect(failures).toEqual([]);
      const words = [...pressed].map((each) => each.slice(each.indexOf(" ") + 1));
      expect(words).toEqual(
        expect.arrayContaining(controls.map((label) => JSON.stringify(label))),
      );
      expect(sent.map(({ kind }) => kind)).toEqual(expect.arrayContaining(gestures));
    } finally {
      await page.close();
    }
  });
}
