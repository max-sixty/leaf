/** Shared helpers for framed live-sample read-state and visibility specs. */
import type { Frame, Locator, Page } from "playwright/test";
import type * as PanelMotion from "../../in_page/panel_motion.ts";
import type * as WidgetPreparation from "../../in_page/widget_preparation.ts";
import { PANEL_THREAD } from "../harness/actions.ts";
import { expect } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../harness/serve.ts";
import { PROBE_POLL_MS } from "../harness/session.ts";
import {
  contentFrameOf,
  expectNews,
  openPage,
  panelView,
  readTraffic,
  rendered,
  roundTrip,
} from "../harness/waits.ts";

const panelMotion = inPage<typeof PanelMotion>("tests/in_page/panel_motion.js");
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

const SAMPLE_READER = "a1b2c3d4";

/** The panel's control at rest, focused to stand the user in the panel. */
export function leafIcon(target: Page | Frame): Locator {
  return target.locator(".lf-fp-icon");
}

export const childOf = (sample: Locator): Promise<Frame> =>
  contentFrameOf(sample.locator("iframe"));
export const sampleControl = (sample: Locator, name: string): Locator =>
  sample.getByRole("button", { name, exact: true });
/** Press a sample's control as a mouse does, which points at the sample to see it. */
export async function pressSampleControl(sample: Locator, name: string): Promise<void> {
  await sample.locator("iframe").hover({ position: { x: 8, y: 8 } });
  await sampleControl(sample, name).click();
}
export const sampleReady = (sample: Locator) =>
  expect(sample).toHaveAttribute("data-lf-load-state", "ready");
export const scrolledTo = (target: Page | Frame): Promise<number> =>
  target.evaluate(() => window.scrollY);
export const readEvents = async (served: ServedPage) =>
  (await served.readEvents()).filter((event) => event.kind === "read");

async function hasNews(target: Page | Frame): Promise<boolean> {
  return (
    (await target.locator(".lf-fp-news-dot").getAttribute("data-lf-shown")) !== null
  );
}

/** A page holding one live sample whose child page is taller than the window and
 *  carries one agent message, so its thread panel stands the message near the frame's
 *  foot. `style` places the sample. */
export async function openSampleReadingPage(
  page: Page,
  serve: ServeFixture,
  body: (sample: string) => string,
  style: string,
): Promise<{ readonly frame: Locator; readonly child: Frame }> {
  const sample = `<lf-sample id="read-practice" label="Read practice">
  <template id="read-source" data-sample data-sample-threads="${SAMPLE_READER}">
    <style>#child-rest { height: 3000px; }</style>
    <h1>Child page</h1>
    <div id="child-rest"></div>
  </template>
</lf-sample>`;
  const served = await serve(
    leafPage(
      "Sample reading practice",
      body(sample),
      style ? { head: `<style>${style}</style>` } : undefined,
    ),
    {
      events: [
        {
          id: SAMPLE_READER,
          kind: "comment",
          author: "agent",
          agent: "Agent",
          revision: 1,
          text: "A framed answer for the user.",
        },
      ],
    },
  );
  await openPage(page, served.url);
  const frame = page.locator("#read-practice iframe");
  const child = await contentFrameOf(frame);
  await expectNews(child, true);
  return { frame, child };
}

export function messageBody(child: Frame): Locator {
  return child.locator(
    `${PANEL_THREAD} .lf-msg[data-lf-message="${SAMPLE_READER}"] .lf-msg-body`,
  );
}

/** Open the sample's Threads from its focused mark and jump to its first unread
 *  message by key (`g u`). Once settled, the message stands whole in the child's own
 *  viewport so only what the containing page shows of the frame can keep it unread. */
export async function openFirstUnread(page: Page, child: Frame): Promise<void> {
  await page.keyboard.press("Enter");
  await expect(child.locator(panelView("threads"))).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("u");
  await expect(
    child.locator(`${PANEL_THREAD}[data-lf-thread="${SAMPLE_READER}"]`),
  ).toBeVisible();
  await panelMotion.waitFor("settled", child, [true, "thread"], {
    polling: PROBE_POLL_MS,
  });
  const wholeInChild = await messageBody(child).evaluate((body) => {
    const box = body.getBoundingClientRect();
    return (
      box.top >= 0 &&
      box.bottom <= innerHeight &&
      box.left >= 0 &&
      box.right <= innerWidth
    );
  });
  expect(wholeInChild, "the message is not whole in the child's own viewport").toBe(
    true,
  );
}

/** Scroll `scrollerSelector` (or the document scrolling element when `null`) in the
 *  containing page until the sample's message stands in the middle of what it shows. */
export async function scrollToMessage(
  page: Page,
  child: Frame,
  scrollerSelector: string | null,
): Promise<void> {
  const top = await messageBody(child).evaluate(
    (body) => body.getBoundingClientRect().top,
  );
  await page.evaluate(
    ([selector, messageTop]: readonly [string | null, number]) => {
      const scroller = selector
        ? document.querySelector(selector)
        : document.scrollingElement;
      if (!scroller) throw new Error(`missing scroller ${selector ?? "document"}`);
      const box =
        scroller === document.scrollingElement
          ? { top: 0, height: innerHeight }
          : scroller.getBoundingClientRect();
      const frameTop = document
        .querySelector("#read-practice iframe")!
        .getBoundingClientRect().top;
      scroller.scrollBy(0, frameTop + messageTop - box.top - box.height / 2);
    },
    [scrollerSelector, top] as const,
  );
}

/** Deliver the owner's viewport, then wait for the child's renderable work. */
async function settled(page: Page, child: Frame): Promise<void> {
  await rendered(page);
  await widgetPreparation.waitFor("renderingSettled", child, {
    polling: PROBE_POLL_MS,
  });
}

/** Once both pages settle, assert the message remained unread with zero sends. */
export async function expectStillUnread(page: Page, child: Frame): Promise<void> {
  await settled(page, child);
  expect(await hasNews(child)).toBe(true);
  expect((await readTraffic(child)).sends).toBe(0);
}

/** Control: assert the child sends the message read and its server holds it read. */
export async function expectReadBySample(page: Page, child: Frame): Promise<void> {
  await expectNews(child, false);
  await roundTrip(child);
  const stateUrl = await child.evaluate(
    () => new URL("api/state", document.baseURI).href,
  );
  const response = await page.request.get(stateUrl);
  try {
    expect(response.ok()).toBe(true);
    const state = (await response.json()) as {
      browser: {
        views: Record<
          string,
          {
            thread: {
              threads: Array<{ id: string; unread: Record<string, unknown> }>;
            };
          }
        >;
      };
    };
    const views = Object.values(state.browser.views);
    expect(views).toHaveLength(1);
    const threads = views[0]!.thread.threads;
    expect(threads).toHaveLength(1);
    expect(threads[0]!.id).toBe(SAMPLE_READER);
    expect(threads[0]!.unread).toEqual({});
  } finally {
    await response.dispose();
  }
}
