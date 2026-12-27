/** The floating panel's views over the page: wheel scrolling an open view, keeping
 *  page selections off the chrome layer, and surviving live document replacement. */
import type * as PanelMotion from "../../../in_page/panel_motion.ts";
import { openPanelThread, openQuestions, PANEL_THREAD } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { LONG_PAGE } from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import {
  openPage,
  panelSettled,
  rendered,
  resized,
  select,
  told,
} from "../../harness/waits.ts";

test.use({ watchShifts: false });

const panelMotion = inPage<typeof PanelMotion>("tests/in_page/panel_motion.js");

const ONE_QUESTION =
  '<lf-group id="go-decision" label="Ship it?"><h2 id="go-decision-h">Ship it?</h2>' +
  '<lf-options id="go">' +
  '<lf-option id="go-yes" label="Yes"><strong>Yes</strong></lf-option>' +
  '<lf-option id="go-no" label="No"><strong>No</strong></lf-option>' +
  "</lf-options></lf-group>";

test("a wheel over an open view scrolls the view and not the page", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 30 });
  await openPage(page, served.url);
  await resized(page, 400, 600);

  // A reading position first, so surviving the view is observable.
  await page.mouse.move(120, 200);
  await page.mouse.wheel(0, 600);
  await expect
    .poll(() => page.evaluate(() => document.scrollingElement?.scrollTop ?? 0))
    .toBeGreaterThan(0);
  const before = await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0);

  await rendered(page);
  await page.locator(".lf-fp-icon").click();
  await panelMotion.waitFor("settled", page, [true, "threads"], {
    polling: PROBE_POLL_MS,
  });

  const scroller = await page.evaluateHandle(() => {
    const view = document.querySelector(".lf-fp-view");
    if (!view) return null;
    return (
      [view, ...view.querySelectorAll("*")].find(
        (node) =>
          node.scrollHeight > node.clientHeight + 1 &&
          ["auto", "scroll"].includes(getComputedStyle(node).overflowY),
      ) ?? null
    );
  });
  try {
    expect(
      await scroller.evaluate((node) => Boolean(node)),
      "the open view holds every thread, so nothing is proved",
    ).toBe(true);
    const row = await page.locator(".lf-fp-thread").nth(2).boundingBox();
    expect(row).not.toBeNull();
    if (!row) throw new Error("missing third thread row bounding box");
    await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
    await page.mouse.wheel(0, 200);
    await expect
      .poll(() => scroller.evaluate((node) => node?.scrollTop ?? 0))
      .toBeGreaterThan(0);
    expect(
      await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0),
      "the page scrolled behind the open view",
    ).toBe(before);
  } finally {
    await scroller.dispose();
  }

  await page.locator(".lf-fp-close").click();
  await panelMotion.waitFor("settled", page, [false, null], {
    polling: PROBE_POLL_MS,
  });
  await page.mouse.move(120, 200);
  await page.mouse.wheel(0, 200);
  await expect
    .poll(() => page.evaluate(() => document.scrollingElement?.scrollTop ?? 0))
    .toBeGreaterThan(before);
});

test("a selection that reaches the layer stops at the page", async ({
  page,
  serve,
}) => {
  // Anchored, so the thread carries both of the things a user may want out of the
  // panel: the passage it is about and the reply somebody wrote under it.
  const served = await serve(LONG_PAGE);
  const thread = (
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: "About paragraph 40.",
      anchor: { element: "p40", quote: "Paragraph 40." },
    })
  ).id;
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  await openPanelThread(page, thread);

  const aim = await page.evaluate(() => {
    const view = document
      .querySelector('.lf-fp-view[data-lf-route="thread"]')!
      .getBoundingClientRect();
    const para = [...document.querySelectorAll("main p")].find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 200 && r.top > 40 && r.bottom < view.top - 40;
    });
    if (!para) throw new Error("missing paragraph above open thread view");
    const r = para.getBoundingClientRect();
    return {
      start: [r.left + 40, r.top + 8] as const,
      end: [view.left + 40, view.top + 5] as const,
      main: document.querySelector("main")!.textContent ?? "",
      whole: (document.body.textContent ?? "").length,
    };
  });

  // Five pixels into the open view: the overshoot a user gives a drag they meant to end
  // at the foot of what they were reading.
  await select(page, aim.start, aim.end);
  const took = await page.evaluate(() => getSelection()?.toString() ?? "");
  const main = aim.main.replace(/\s+/g, " ").trim();
  const lines = took
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  expect(
    lines.length > 0 && lines.every((line) => main.includes(line)),
    `the drag took ${took.length} characters from outside the page, out of ${aim.whole} in the document: ${JSON.stringify(took.slice(0, 80))}…${JSON.stringify(took.slice(-80))}`,
  ).toBe(true);

  // Apparatus is unselectable, and what a user may copy says so for itself. The drag
  // began on the page, putting the view away, so it opens again to be read.
  await openPanelThread(page, thread);
  const openLayer = await page.evaluate(() => {
    const said = ".lf-thread-quote, .lf-msg-body";
    const used = (el: Element): string => {
      for (let at: Element | null = el; at; at = at.parentElement) {
        const value = getComputedStyle(at).userSelect;
        if (value !== "auto") return value;
      }
      return "auto";
    };
    return [...document.querySelector(".lf-chrome")!.querySelectorAll("*")]
      .filter((el) => used(el) !== "none")
      .filter((el) => !el.closest(said))
      .map((el) => (el.className || el.tagName).toString().trim().split(/\s+/)[0]);
  });
  expect(
    openLayer,
    `chrome surfaces outside a reply and its passage stayed selectable: ${JSON.stringify(openLayer)}`,
  ).toEqual([]);

  const copyable = await page.evaluate((panelThread: string) => {
    const out: Record<string, number> = {};
    for (const [name, sel] of [
      ["quote", `${panelThread} .lf-thread-quote`],
      ["reply", `${panelThread} .lf-msg-body`],
    ] as const) {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector(sel)!);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      out[name] = selection.toString().trim().length;
      selection.removeAllRanges();
    }
    return out;
  }, PANEL_THREAD);
  expect(copyable["quote"]).toBeGreaterThan(0);
  expect(copyable["reply"]).toBeGreaterThan(0);
});

test("an open view stands through a replaced document", async ({ page, serve }) => {
  const source = LONG_PAGE.replace(
    '<h1 id="t">Long</h1>',
    `<h1 id="t">Long</h1>${ONE_QUESTION}`,
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await resized(page, 500, 640);
  const view = await openQuestions(page);
  await page.locator(".lf-fp-work-item").first().focus();

  const revised = source.replace(
    '<h1 id="t">Long</h1>',
    '<h1 id="t">Long after replacement</h1>',
  );
  await served.publish(2, revised, "replace the document");
  await told(page);

  await expect(page.locator("#t")).toHaveText("Long after replacement");
  await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
    "data-lf-open",
    "work-list",
  );
  expect(
    await view.evaluate((v) => v.contains(document.activeElement)),
    "the replaced document took the user out of the view they stood in",
  ).toBe(true);

  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await expect(page.locator("#t")).toBeInViewport();
});
