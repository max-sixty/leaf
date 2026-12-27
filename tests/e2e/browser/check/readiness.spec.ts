/** When a page says it is ready and settled, as the check waits for it. */
import fs from "node:fs";
import path from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import type { Page, Route } from "playwright/test";
import type * as RenderCheck from "../../../in_page/render_check.ts";
import type * as WidgetPreparation from "../../../in_page/widget_preparation.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { HELD_WIDGET, HELD_WIDGET_MODULE } from "../../harness/pages.ts";
import { addTestWidgetPackage, leafPage, LONG_PAGE } from "../../harness/serve.ts";
import {
  evaluateProbe,
  holdRoutes,
  openPage,
  panelControl,
  readTraffic,
  rendered,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { readiness, takeWaitLease } from "../startup/helpers.ts";
import { REPLAY_THROWS_PAGE, replayThrowsPackages } from "./helpers.ts";

test.use({ watchShifts: false });

const renderCheck = inPage<typeof RenderCheck>("tests/in_page/render_check.js");
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

const settles = (page: Page) =>
  expect
    .poll(() => evaluateProbe<boolean>(page, "pageSettled"), {
      message: "the page never settled",
    })
    .toBe(true);

test("a widget's preparation holds readiness until it ends or its widget goes", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Current readiness",
      '<lf-suggestion id="readiness"><lf-new>A proposed change.</lf-new></lf-suggestion>',
    ),
  );
  await openPage(page, served.url);
  expect(await readiness(page)).toBeNull();
  // Said from inside the widget, the work is its preparation.
  await widgetPreparation.call("prepare", page.locator("#readiness lf-new"), "older");
  await expect(page.locator("body")).toHaveAttribute("data-lf-presented", "1");
  expect(await readiness(page)).toBe("presented");
  await page.locator("#readiness").evaluate((node) => node.remove());
  await waitUntilReady(page);
  expect(await widgetPreparation.call("settled", page, "older")).toBe(false);
  await widgetPreparation.call("finish", page, "older");
  expect(await readiness(page)).not.toBe("presented");
});

// Chrome runs IntersectionObserver callbacks in a task after one the animation frame
// queues, so a turn marked from that task would let `rendered` read a page before them.
test("a rendering turn ends after its IntersectionObserver deliveries", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(LONG_PAGE)).url);
  await rendered(page);
  expect(await renderCheck.call("turnPresentedAtObserver", page)).toBe(false);
});

// The browser reports an event's POST that a navigation ends neither as answered nor as
// failed, so a ledger carried into the next document would wait for it forever.
test("a reload while an event is out leaves the next document's ledger clean", async ({
  page,
  serve,
}) => {
  const change = (id: string, was: string, now: string) =>
    `<lf-suggestion id="${id}">${was && `<lf-old><p>${was}</p></lf-old>`}${now && `<lf-new><p>${now}</p></lf-new>`}</lf-suggestion>`;
  const served = await serve(
    leafPage(
      "retry policy",
      `<h1 id="title">Retry policy</h1>
${change("sug-rewrite", "The worker retries a failed job three times.", "The worker retries a failed job, then parks it.")}
${change("sug-insert", "", "Parked jobs are listed on the run page.")}
${change("sug-delete", "Retries are logged at debug level.", "")}`,
    ),
  );
  await openPage(page, served.url);
  // The server takes the first event in, and its answer is held past the navigation.
  const answered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(
    "**/api/event",
    async (route: Route) => {
      const response = await route.fetch();
      answered.resolve();
      await release.promise;
      await route.fulfill({ response }).catch(() => {});
    },
    { times: 1 },
  );
  try {
    await (await panelControl(page, "blanket:accept")).click();
    await answered.promise;
    await page.goto(served.url, { waitUntil: "load" });
  } finally {
    release.resolve();
  }
  await waitUntilReady(page);

  // Accept-all answers one question a trip. The new document's first trip is home once
  // its attempt leaves `pending`, the outbox's attempts with no outcome in serial order:
  // a post that fails keeps its attempt there. Whether the later trips are home would
  // turn on how many questions the page holds.
  const { sends } = await readTraffic(page);
  await (await panelControl(page, "blanket:accept")).click();
  let first: unknown;
  await expect
    .poll(
      async () => {
        const reading = await readTraffic(page);
        if (first === undefined && reading.sends > sends)
          first = reading.pending[0] ?? null;
        return first !== undefined && !reading.pending.some((one) => one === first);
      },
      { message: "the new document never heard back its first answer" },
    )
    .toBe(true);
});

test("a shadow stage withholds its package's transitions until the page presents", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const pkg = path.join(isolatedSession.dir, "staged-package");
  addTestWidgetPackage(pkg, "lf-staged", {
    moduleFixture: "shadow-staged.js",
    declaration: { shadow: true },
  });
  fs.writeFileSync(
    path.join(pkg, "widget-shadow.css"),
    ":host(lf-staged) details { transition: color 60s linear; }\n",
  );
  const served = await serve(
    leafPage(
      "Staged disclosure",
      `<h1 id="t">Staged disclosure</h1><lf-staged id="staged"><details><summary>More</summary><p>Held words.</p></details></lf-staged>${HELD_WIDGET}`,
    ),
    { packages: ["work", pkg] },
  );
  const transition = () =>
    page
      .locator("#staged details")
      .evaluate((details) => getComputedStyle(details).transitionProperty);
  await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
    await page.goto(served.url, { waitUntil: "load" });
    await held;
    await page.waitForFunction(() =>
      document.querySelector("#staged")?.shadowRoot?.querySelector("details"),
    );
    expect(await page.locator("body").getAttribute("data-lf-presented")).toBeNull();
    expect(await transition()).toBe("none");
  });
  await waitUntilReady(page);
  expect(await transition()).toBe("color");
});

test("a widget that throws on the replay fails in its seat and keeps its throw site", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(REPLAY_THROWS_PAGE, {
    packages: replayThrowsPackages(isolatedSession),
  });
  await openPage(page, served.url);
  const widget = page.locator("#w");
  await expect(widget).toHaveAttribute("data-lf-rendered", "");
  await evaluateProbe(page, "replayStates");
  await expect.poll(() => evaluateProbe<boolean>(page, "replayDrawn")).toBe(true);
  await expect(widget).toHaveAttribute("data-lf-failed", "");
  const errors = await consumeBrowserErrors(page, "replay rejected");
  expect(errors).toHaveLength(1);
  const text = String(errors[0]!.values["text"]);
  expect(text).toContain("TypeError: replay rejected");
  expect(text).toContain("replayProjection");
  expect(text).not.toContain('File "');
});

// Firefox never runs a transition in a disclosure that stays closed, and gives a
// scroll-driven animation a finite end in time, though it moves only as something
// scrolls. Read as motion, either would keep a page from ever settling.
test(
  "a transition on a hidden control leaves the page settled",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    test.skip(browserName !== "firefox", "other browsers run the transition out");
    const served = await serve(
      leafPage(
        "a transition in a closed disclosure",
        "<h1>Settles</h1><details><summary>More</summary>" +
          '<input id="hidden-field" style="transition: color 150ms; color: var(--lf-ink)"></details>',
      ),
    );
    await openPage(page, served.url);
    await page.emulateMedia({ colorScheme: "dark" });
    expect(
      await page
        .locator("#hidden-field")
        .evaluate((field) => field.getAnimations().length),
    ).toBeGreaterThan(0);
    await settles(page);
  },
);

test(
  "a scroll-driven animation leaves the page settled",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "a scroll-driven animation",
        "<h1>Settles</h1><p id='rising'>Rises as the page scrolls.</p>",
        {
          head:
            "<style>@keyframes rise { to { translate: 0 -4px; } }" +
            " #rising { animation: rise linear both; animation-timeline: view(); }</style>",
        },
      ),
    );
    await openPage(page, served.url);
    expect(
      await page
        .locator("#rising")
        .evaluate((rising) => rising.getAnimations()[0]!.playState),
    ).toBe("running");
    await settles(page);
  },
);

/** What the server holds now, as the check asks it. */
async function heldState(page: Page): Promise<{ reading: string; taken: number }> {
  const answer = await page.request.get(new URL("/api/state", page.url()).href);
  expect(answer.ok()).toBe(true);
  return (await answer.json()) as { reading: string; taken: number };
}

const NOTES_PAGE = leafPage(
  "moving source",
  '<h1>Notes</h1><lf-text-document id="notes" source="notes"></lf-text-document>',
);

// A reading is a digest with no order, and any process may rewrite a source, so a page
// showing an answer the server took later has caught up with the one held.
test("the state wait follows a source rewritten under it", async ({ page, serve }) => {
  const served = await serve(NOTES_PAGE);
  await served.setData("notes", "First.\n");
  await openPage(page, served.url);
  const held = await heldState(page);
  await served.setData("notes", "Second.\n");
  await expect(page.locator("#notes code")).toHaveText("Second.\n");
  await expect(page.locator("body")).not.toHaveAttribute(
    "data-lf-reading",
    held.reading,
  );
  await waitUntilReady(page, held);
});

test("the state wait follows a source back to the version the page shows", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTES_PAGE);
  await served.setData("notes", "First.\n");
  await openPage(page, served.url);
  let held: { reading: string; taken: number } | undefined;
  // The page never sees the version held, since its own read waits until that has gone.
  await holdRoutes(page, "**/api/state*", async () => {
    await served.setData("notes", "Second.\n");
    held = await heldState(page);
    await served.setData("notes", "First.\n");
  });
  await waitUntilReady(page, held);
  await expect(page.locator("#notes code")).toHaveText("First.\n");
});

// Neither a declared status nor a live watcher appends to the log or rewrites a source.
test("the state wait covers a status that moves neither log nor data", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  served.appendEvent({ kind: "handover", author: "agent" });
  const release = await takeWaitLease(served.pageDir);
  try {
    await waitUntilReady(page, await heldState(page));
    // No retry: a page caught up with the answer already shows what it carries.
    expect(await page.locator(".lf-fp-icon").getAttribute("aria-label")).toContain(
      "question",
    );
  } finally {
    await release();
  }
});

// The server compiles without the DOM's types, so its own types don't load here.
const SERVER_PROBES: string = "../../../../server/render/probes.ts";
interface ServerProbes {
  startNearWork(page: Page): Effect.Effect<void, Error, NodeServices.NodeServices>;
}

const sample =
  '<lf-sample id="practice" window><template id="practice-source" data-sample><p>Practice</p></template></lf-sample>';

// No scroll shows a sample in a shut tab, which gives its frame no box, or in a box
// clipped to nothing. The page holding it stops counting it as work, yet redraws its
// status once it upgrades, so a check that didn't wait would read a changing page.
for (const [where, holder] of [
  [
    "a shut tab",
    `<lf-tabs id="tabs"><lf-tab id="first" label="First"><p>First</p></lf-tab><lf-tab id="second" label="Second">${sample}</lf-tab></lf-tabs>`,
  ],
  [
    "a box clipped to nothing",
    `<div style="max-height: 0; overflow: hidden">${sample}</div>`,
  ],
] as const) {
  test(`a check waits for the page of a sample in ${where}`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage("Unshown sample", `<h1>Containing page</h1>${holder}`),
    );
    // The sample's page can't upgrade until the check waits for that page itself: its
    // registry is held until then.
    const asked = Promise.withResolvers<void>();
    await page.route(
      /\/api\/samples\/[^/]+\/revisions\/[^/]+\/registry\.json$/,
      async (route) => {
        await asked.promise;
        await route.continue().catch(() => {});
      },
    );
    let waited = false;
    page.on("frameattached", (frame) => {
      const wait = frame.waitForFunction.bind(frame);
      frame.waitForFunction = ((...args: Parameters<typeof wait>) => {
        waited = true;
        asked.resolve();
        return wait(...args);
      }) as typeof frame.waitForFunction;
    });
    try {
      await page.goto(served.url);
      const { startNearWork } = (await import(SERVER_PROBES)) as ServerProbes;
      await Effect.runPromise(
        startNearWork(page).pipe(Effect.provide(NodeServices.layer)),
      );
    } finally {
      asked.resolve();
    }
    expect(waited, "the check never waited for the sample's page").toBe(true);
    expect(await page.locator("#practice").getAttribute("data-lf-load-state")).toBe(
      "ready",
    );
    expect(
      await page.locator("#practice iframe").getAttribute("data-lf-unseen"),
    ).toBeNull();
  });
}
