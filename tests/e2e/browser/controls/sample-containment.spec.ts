/** What a live sample leaves alone in the page around it: the host's scroll and focus
 *  through the child's own moves, host commands and Reset, and the opaque origin between
 *  the two. Its log, drafts and Full view are in `journeys/sample-practice.spec.ts`. */
import type { Frame, Locator, Page } from "playwright/test";
import type * as RenderControls from "../../../in_page/render_controls.ts";
import { PANEL_THREAD, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  contentFrameOf,
  evaluateProbe,
  holdMatching,
  openPage,
  rendered,
  resized,
  scrollSettled,
  waitUntilReady,
} from "../../harness/waits.ts";

test.use({ watchShifts: false });

const renderControls = inPage<typeof RenderControls>(
  "tests/in_page/render_controls.js",
);

const QUESTION = `${PANEL_THREAD}[data-lf-thread="question"]`;

/** Reports its fixture's failure to the host when its document's address asks. */
const STARTUP_FAILURE = `<script type="module">
if (new URL(location.href).searchParams.has('startup-failure'))
  window.dispatchEvent(new CustomEvent('lf-startup-failed', {
    detail: {reason: 'Practice could not start'},
  }));
</script>`;

/** A host whose controls change a child far below them, and a child whose passage
 *  stands in a scroller of its own. */
const CONTAINED_PAGE = leafPage(
  "Contained practice",
  `<h1>Contained practice</h1>
<div id="host-controls">
  <button id="show-page" type="button" commandfor="practice" command="--show-thread" value="page:question">Show page conversation</button>
  <button id="show-panel" type="button" commandfor="practice" command="--show-thread" value="panel:question">Show panel conversation</button>
  <button id="reset-child" type="button">Restart conversation</button>
</div>
<div style="height: 1100px"></div>
<lf-sample id="practice" label="Contained conversation" window>
  <template id="practice-source" data-sample data-sample-events="history">
    <h1>Child conversation</h1>
    <div style="height: 900px"></div>
    <div id="nested-reading" style="height: 240px; overflow: auto">
      <div style="height: 900px"></div>
      <p id="destination">Nested landing target.</p>
      <div style="height: 300px"></div>
    </div>
    <div style="height: 800px"></div>
  </template>
</lf-sample>
<div style="height: 1400px"></div>`,
  {
    head: `<style>#host-controls { position: fixed; top: 90px; left: 20px; z-index: 2;
  background: white; padding: 8px; }</style>
<script id="history" type="application/json">
  [{"id":"question","kind":"comment","anchor":{"element":"destination"},
    "text":"Can you check the destination?"},
   {"kind":"reply","author":"agent","parent":"question",
    "text":"The destination is inside the nested reading region.\\n\\n<details><summary>Read the checks</summary><p>The reading region contains the destination.</p></details>"}]
</script>
<script type="module">
  document.querySelector('#reset-child').addEventListener('click', () => {
    document.querySelector('#practice .lf-sample-controls button')?.click();
  });
</script>`,
  },
);

const childOf = (sample: Locator): Promise<Frame> =>
  contentFrameOf(sample.locator("iframe"));
const control = (sample: Locator, name: string): Locator =>
  sample.getByRole("button", { name, exact: true });
const ready = (sample: Locator) =>
  expect(sample).toHaveAttribute("data-lf-load-state", "ready");
const scrolledTo = (target: Page | Frame) => target.evaluate(() => window.scrollY);

test("host commands and Reset change a child without moving the host's reader", async ({
  page,
  serve,
}) => {
  const served = await serve(CONTAINED_PAGE);
  await openPage(page, served.url);
  await resized(page, 1400, 720);
  const sample = page.locator("#practice");
  // Wide enough for the child's page to draw a thread in its margin rather than its panel.
  await sample.evaluate((el) => {
    el.style.width = "1100px";
  });
  await evaluateProbe(page, "startNearWork");
  await ready(sample);
  const frame = sample.locator("iframe");
  for (const position of ["offscreen", "partial"] as const) {
    await frame.evaluate((el, at) => {
      scrollTo({
        top: at === "offscreen" ? 0 : scrollY + el.getBoundingClientRect().top - 350,
        behavior: "instant",
      });
    }, position);
    const box = (await frame.boundingBox())!;
    if (position === "offscreen") expect(box.y).toBeGreaterThan(720);
    else {
      expect(box.y).toBeLessThan(720);
      expect(box.y + box.height).toBeGreaterThan(720);
    }
    const changes =
      position === "offscreen"
        ? ["show-page", "show-panel"]
        : ["show-page", "show-panel", "reset-child"];
    for (const id of changes) {
      const button = page.locator(`#${id}`);
      const before = await scrolledTo(page);
      await button.click();
      await ready(sample);
      const child = sample.frameLocator("iframe");
      if (id === "show-page") {
        await expect(
          child
            .locator(".lf-margin-preview")
            .getByText("Can you check the destination?", { exact: true }),
        ).toBeVisible();
        await expect(child.locator(PANEL_THREAD)).toHaveCount(0);
      } else {
        await expect(child.locator(QUESTION)).toBeVisible();
      }
      await expect(button).toBeFocused();
      expect(await scrolledTo(page), `${id} ${position}`).toBe(before);
    }
  }
});

test("a child's landing, disclosure and typing scroll only the child", async ({
  page,
  serve,
}) => {
  const served = await serve(CONTAINED_PAGE);
  await openPage(page, served.url);
  await resized(page, 1000, 720);
  const sample = page.locator("#practice");
  await evaluateProbe(page, "startNearWork");
  await ready(sample);
  await page.locator("#show-panel").click();
  await sample.locator("iframe").evaluate((el) => {
    scrollTo({
      top: scrollY + el.getBoundingClientRect().top - 150,
      behavior: "instant",
    });
  });
  const child = await childOf(sample);
  const hostStays = async (gesture: () => Promise<void>) => {
    const before = await scrolledTo(page);
    await gesture();
    await rendered(child);
    await rendered(page);
    expect(await scrolledTo(page)).toBe(before);
  };

  const show = child
    .locator(".lf-fp-head")
    .getByRole("button", { name: "Show on page" });
  await show.scrollIntoViewIfNeeded();
  await hostStays(async () => {
    await show.click();
    // Shown whole through both of the child's scrollers.
    await expect(child.locator("#destination")).toBeInViewport({ ratio: 0.95 });
  });
  expect(await scrolledTo(child)).toBeGreaterThan(0);
  expect(
    await child.locator("#nested-reading").evaluate((el) => el.scrollTop),
  ).toBeGreaterThan(0);

  await page.locator("#show-panel").click();
  await expect(child.locator(QUESTION)).toBeVisible();
  const expand = child
    .locator(".lf-fp-view summary")
    .filter({ hasText: "Read the checks" });
  await expand.scrollIntoViewIfNeeded();
  await hostStays(async () => {
    await expand.press("Enter");
    await expect(child.locator(".lf-fp-view details")).toHaveAttribute("open", "");
    await expect(expand).toBeFocused();
    await expect(expand).toBeInViewport();
  });

  const editor = child.locator('.lf-fp-field leaf-text[name="reply"]');
  await editor.scrollIntoViewIfNeeded();
  await hostStays(async () => {
    await writeField(
      editor,
      Array.from({ length: 30 }, (_, i) => `Line ${i} of the reply`).join("\n"),
    );
    await expect
      .poll(() => editor.evaluate((el) => el.scrollTop), {
        message: "the reply's own box scrolls to its caret",
      })
      .toBeGreaterThan(0);
    await expect(editor).toBeFocused();
  });
});

test(
  "moving onto a child's editor scrolls no host and keeps the caret",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Editor focus containment",
        `<h1>Containing page</h1><div style="height:1400px"></div>
<lf-sample id="practice" label="Editor practice" window>
  <template id="practice-source" data-sample>
    <h1>Practice page</h1><button id="entry">Enter practice</button>
  </template>
</lf-sample>`,
      ),
    );
    await openPage(page, served.url);
    await evaluateProbe(page, "startNearWork");
    const sample = page.locator("#practice");
    await ready(sample);
    const child = await childOf(sample);
    await child.evaluate(() => {
      const editor = Object.assign(document.createElement("leaf-text"), {
        id: "editor",
        value: "Words stay here",
      }) as HTMLElement & { setSelectionRange(from: number, to: number): void };
      document.querySelector("main")!.append(editor);
      editor.setSelectionRange(6, 10);
    });
    const editor = child.locator("#editor");
    await child.locator("#entry").click();
    await page.evaluate(() => scrollTo(0, 0));
    await scrollSettled(page);
    expect(await child.evaluate(() => document.hasFocus())).toBe(true);
    await renderControls.call("moveOnto", editor);
    await expect(editor).toBeFocused();
    await rendered(page);
    expect(await scrolledTo(page)).toBe(0);
    await page.keyboard.type("remain");
    await expect(editor).toHaveJSProperty("value", "Words remain here");
  },
);

test("Reset holds its keyboard stop through loading and failure, and never takes it back", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Practice reset",
      `<h1>Practice reset</h1>
<button id="onward" type="button">Continue reading</button>
<lf-sample id="practice" label="Practice page">
  <template id="practice-source" data-sample><p>Start again here.</p>${STARTUP_FAILURE}</template>
</lf-sample>`,
    ),
  );
  await openPage(page, served.url);
  const sample = page.locator("#practice");
  const reset = control(sample, "Reset");
  const onward = page.locator("#onward");
  await ready(sample);
  const navigations = await holdMatching(
    page,
    (request) =>
      request.isNavigationRequest() &&
      /\/api\/samples\/[^/]+\/$/.test(new URL(request.url()).pathname),
    "**/api/samples/**",
  );
  await onward.focus();
  await page.keyboard.press("Tab");
  await expect(reset).toBeFocused();
  const before = await scrolledTo(page);

  await page.keyboard.press("Enter");
  const replacement = await navigations.next();
  await expect(reset).toBeDisabled();
  await expect(reset).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await rendered(page, ["updatesSettled"]);
  expect(navigations.pending).toBe(0);
  await expect(reset).toBeFocused();
  expect(await scrolledTo(page)).toBe(before);

  await page.keyboard.press("Shift+Tab");
  await expect(onward).toBeFocused();
  await replacement.continue();
  await expect(reset).toBeEnabled();
  await expect(onward).toBeFocused();

  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  const failing = await navigations.next();
  // A redirect keeps native document delivery: Chromium refuses the loopback resources
  // of a synthetic response's opaque origin.
  await failing.fulfill({
    status: 307,
    headers: { Location: `${failing.request().url()}?startup-failure` },
  });
  await expect(sample.getByRole("status")).toHaveText("Practice could not start");
  await expect(reset).toBeEnabled();
  await expect(reset).toBeFocused();
  expect(await scrolledTo(page)).toBe(before);
  await navigations.release();
  await page.keyboard.press("Enter");
  await ready(sample);
  await expect(reset).toBeFocused();
});

test("a sample a live revision adds is allocated from that revision, and Reset draws it again", async ({
  page,
  serve,
}) => {
  const source = leafPage("Practice pages", '<h1 id="heading">Practice</h1>');
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  const revised = source.replace(
    "</main>",
    `<lf-sample id="arriving" label="New practice">
  <template id="arriving-source" data-sample><h1 id="arrival">Added in the revision</h1></template>
</lf-sample></main>`,
  );
  const allocation = page.waitForRequest("**/api/samples");
  await served.publish(2, revised, "Add a practice page.");
  // The template is only in the arriving revision's document.
  expect(await (await allocation).headerValue("Leaf-View-Revision")).toBe("2");
  const sample = page.locator("#arriving");
  const arrival = sample.frameLocator("iframe").locator("#arrival");
  await expect(arrival).toHaveText("Added in the revision");
  await waitUntilReady(page);
  const childUrl = (await sample.locator("iframe").getAttribute("src"))!;

  // A later revision keeps this node and leaves its template alone.
  await served.publish(
    3,
    revised.replace(">Practice<", ">Practice together<"),
    "Reword.",
  );
  await expect(page.locator("#heading")).toHaveText("Practice together");
  await waitUntilReady(page);
  await control(sample, "Reset").click();
  await expect(sample.locator("iframe")).not.toHaveAttribute("src", childUrl);
  await expect(arrival).toHaveText("Added in the revision");
});

// Firefox computes no style in a document with no rendering, so a panel fade there would
// hand `Element.animate` a NaN duration, which it throws on.
test(
  "a sample in a hidden part of the page opens its panel thread without an error",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Hidden study",
        `<h1>Hidden study</h1><div hidden>
<lf-sample id="hidden-history" label="hidden treatment" thread-target="panel:question" window>
  <template id="hidden-page" data-sample data-sample-events="history">
    <h1>Weekend service</h1><p id="timetable">Trains run hourly.</p>
  </template>
</lf-sample></div>`,
        {
          head: `<script id="history" type="application/json">
  [{"id":"question","kind":"comment","anchor":{"element":"timetable"},
    "text":"Does Sunday keep this timetable?"}]
</script>`,
        },
      ),
    );
    await openPage(page, served.url);
    await evaluateProbe(page, "startNearWork");
    const sample = page.locator("#hidden-history");
    await ready(sample);
    await expect(sample.frameLocator("iframe").locator(QUESTION)).toBeAttached();
    await waitUntilReady(page);
  },
);

const ISOLATED_PAGE = leafPage(
  "Isolated sample",
  `<h1>Review page</h1><button id="outer-control">Choose a conversation</button>
<div style="height:800px"></div>
<lf-sample id="practice" label="Isolated practice" window>
  <template id="practice-source" data-sample>
    <h1>Practice page</h1><button id="child-control">Practice action</button>
    ${Array.from({ length: 40 }, (_, n) => `<p>Child passage ${n}.</p>`).join("")}
    <div id="inner-scroll" tabindex="0" style="height:160px;overflow:auto">
      <div style="height:600px"></div><button id="deep-control">Nested action</button>
    </div>
    <svg><a id="svg-control" href="#child-control" tabindex="0"><text y="20">SVG action</text></a></svg>
    <dialog id="practice-modal"><input></dialog>
    <dialog id="practice-inner-modal"><input></dialog>
    <div id="practice-popover" popover><input></div>
    <script type="module">
      for (const input of document.querySelectorAll('dialog input, [popover] input'))
        input.autofocus = true;
      window.iconFocusEvents = [];
      document.addEventListener('focusin', event => iconFocusEvents.push(event.target.id), true);
    </script>
  </template>
</lf-sample>`,
);

interface FocusLogWindow extends Window {
  iconFocusEvents: string[];
  outerTransitions: string[];
}

/** Open `ISOLATED_PAGE` with its child answering `answerFocusAttempts`. */
async function openIsolated(page: Page, url: string) {
  await openPage(page, url);
  await evaluateProbe(page, "startNearWork");
  const sample = page.locator("#practice");
  await ready(sample);
  const child = await childOf(sample);
  await renderControls.call("answerFocusAttempts", child);
  await page.evaluate(() => {
    const win = window as unknown as FocusLogWindow;
    win.outerTransitions = [];
    for (const type of ["focusin", "scroll"]) {
      document.addEventListener(type, () => win.outerTransitions.push(type), true);
    }
  });
  const outer = page.locator("#outer-control");
  return {
    sample,
    child,
    outer,
    /** Run `act` with the user on the host's control, which neither moves nor scrolls. */
    async hostUntouched(act: () => Promise<void>): Promise<void> {
      await outer.click();
      await scrollSettled(page);
      await page.evaluate(() => {
        (window as unknown as FocusLogWindow).outerTransitions.length = 0;
      });
      const before = await scrolledTo(page);
      await act();
      await rendered(page);
      await expect(outer).toBeFocused();
      expect(await scrolledTo(page)).toBe(before);
      expect(
        await page.evaluate(
          () => (window as unknown as FocusLogWindow).outerTransitions,
        ),
      ).toEqual([]);
    },
    /** Post `message` to the child and return what it answers as `type`. */
    ask: (message: string, type: string) =>
      page.evaluate(
        ([sent, answered]) =>
          new Promise<Record<string, unknown>>((resolve) => {
            window.addEventListener("message", function report(event) {
              if (event.data?.type !== answered) return;
              window.removeEventListener("message", report);
              resolve(event.data);
            });
            document
              .querySelector<HTMLIFrameElement>("#practice iframe")!
              .contentWindow!.postMessage(sent, "*");
          }),
        [message, type] as const,
      ),
  };
}

test("a sample cannot read its host, and its own requests carry no origin or cookie", async ({
  page,
  serve,
}) => {
  const served = await serve(ISOLATED_PAGE);
  const { sample, child } = await openIsolated(page, served.url);
  expect(
    await child.evaluate(() => {
      try {
        return String(parent.document);
      } catch (error) {
        return (error as Error).name;
      }
    }),
  ).toBe("SecurityError");
  expect(
    await sample
      .locator("iframe")
      .evaluate((frame: HTMLIFrameElement) => frame.contentDocument),
  ).toBeNull();
  const remote = "https://cors.example.invalid/sample.json";
  const asked: Record<string, string>[] = [];
  await page.route(remote, async (route) => {
    asked.push(route.request().headers());
    await route.fulfill({
      headers: { "Access-Control-Allow-Origin": "*" },
      json: { reading: "external data" },
    });
  });
  expect(
    await child.evaluate(async (url) => (await fetch(url)).json(), remote),
  ).toEqual({ reading: "external data" });
  expect(asked).toHaveLength(1);
  expect(asked[0]!["origin"]).toBe("null");
  expect(asked[0]).not.toHaveProperty("cookie");
});

test("a sample's script moves within the sample and never takes the user from the host", async ({
  page,
  serve,
}) => {
  const served = await serve(ISOLATED_PAGE);
  const { sample, child, outer, hostUntouched, ask } = await openIsolated(
    page,
    served.url,
  );
  const childControl = child.locator("#child-control");
  const childFocuses = () =>
    child.evaluate(() => (window as unknown as FocusLogWindow).iconFocusEvents);
  const clearFocuses = () =>
    child.evaluate(() => {
      (window as unknown as FocusLogWindow).iconFocusEvents.length = 0;
    });

  await test.step("a child the user never entered", async () => {
    await clearFocuses();
    await hostUntouched(() => renderControls.call("moveWithoutInput", child));
    expect(await childFocuses()).toEqual([]);
    expect(await scrolledTo(child)).toBeGreaterThan(0);
    expect(
      await child.locator("#inner-scroll").evaluate((el) => el.scrollTop),
    ).toBeGreaterThan(0);
  });

  await test.step("the browser's own reveal still reaches through the frame", async () => {
    const before = await scrolledTo(page);
    await child.evaluate(() =>
      document.querySelector("#child-control")!.scrollIntoView({ behavior: "instant" }),
    );
    await expect.poll(() => scrolledTo(page)).toBeGreaterThan(before);
    await scrollSettled(page);
  });

  await test.step("a press enters the child, and Escape steps out to the sample", async () => {
    await childControl.click();
    await expect(childControl).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(childControl).not.toBeFocused();
    await page.keyboard.press("Escape");
    await expect(sample).toBeFocused();
  });

  await test.step("a child the user has left cannot take them back", async () => {
    await hostUntouched(async () => {
      expect(await ask("attempt-child-focus", "attempted-child-focus")).toMatchObject({
        focused: false,
        activated: true,
        focusEvents: [],
      });
    });
  });

  await test.step("closing modals the user left open returns no focus", async () => {
    await childControl.click();
    await renderControls.call("openNestedModals", child);
    await expect(child.locator("#practice-inner-modal input")).toBeFocused();
    await outer.scrollIntoViewIfNeeded();
    await hostUntouched(async () => {
      await clearFocuses();
      expect(await ask("close-child-modal", "closed-child-modal")).toMatchObject({
        focused: false,
      });
    });
    expect(await childFocuses()).toEqual([]);
    await expect(child.locator("dialog[open]")).toHaveCount(0);
  });

  await test.step("a layer the child closes under the user returns to its opener", async () => {
    await childControl.click();
    await scrollSettled(page);
    const before = await scrolledTo(page);
    await renderControls.call("closeOwnPopover", child, false);
    await expect(childControl).toBeFocused();
    await renderControls.call("closeOwnPopover", child, true);
    expect(await child.evaluate(() => document.activeElement === document.body)).toBe(
      true,
    );
    expect(await scrolledTo(page)).toBe(before);
  });
});
