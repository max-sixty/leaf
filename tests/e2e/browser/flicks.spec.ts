/** A finger on a thread that scrolls: a flick as the agent's answer draws, and a tap
 *  that slides a little (dom/scrolling.js, `fingerWheel`). Chromium alone takes a real
 *  touch from a test. */
import type { Browser, Locator, Page } from "playwright/test";
import {
  centre,
  dispatchTouch,
  openDevtools,
  PANEL_THREAD,
  postUserEvent,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { oneFrame, openPage, rendered, scrollSettled } from "../harness/waits.ts";

const MARKER = '[data-lf-margin-for="open"] .lf-margin-marker';
const CARD = ".lf-margin-preview .lf-thread-transcript";

const LONG_THREAD_PAGE = leafPage(
  "Long thread",
  `
<h1 id="title">Long thread</h1>
<p>The open questions follow.</p>
<section id="open"><h2>What this leaves open</h2>
<p>Two layers close onto the control that opened them rather than the page.</p>
</section>
`,
);

const LONG_AGENT_REPLY = Array.from(
  { length: 12 },
  (_, index) =>
    `${index + 1}. A layer the mouse opened closes to the page, so the Escape that ` +
    "follows a click lands where the user was reading rather than on the button they pressed.",
).join("\n\n");

interface AnswerWaitWindow extends Window {
  answerWaits?: boolean;
}

async function seedLongThread(
  baseUrl: string,
  pageDir: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const root = await postUserEvent(baseUrl, {
    kind: "comment",
    revision: 1,
    text: "What should we do about these, and why are they hard to follow?",
    anchor: { element: "open" },
  });
  await runLeaf(["thread", "reply", pageDir, root.id, "--text", LONG_AGENT_REPLY], env);
  await postUserEvent(baseUrl, {
    kind: "reply",
    parent: root.id,
    revision: 1,
    text: "Start with the first two.",
  });
  return root.id;
}

async function openLongThread(
  browser: Browser,
  url: string,
  surface: "card" | "panel",
): Promise<{ readonly page: Page; readonly box: Locator; readonly selector: string }> {
  const phone = surface === "panel";
  const context = await browser.newContext({
    viewport: { width: phone ? 390 : 1440, height: 844 },
    hasTouch: true,
    isMobile: phone,
  });
  const page = await openPage(await context.newPage(), url);
  if (phone) {
    await page.locator("body").focus();
    await page.keyboard.press("t");
    await page.locator(".lf-margin-preview-expand").click();
  } else {
    await page.locator(MARKER).tap();
  }
  const selector = phone ? PANEL_THREAD : CARD;
  const box = page.locator(selector);
  await expect(box.locator(".lf-msg").last()).toBeInViewport();
  await rendered(page);
  await scrollSettled(page, selector);
  const slack = await box.evaluate(
    (v) => v.scrollHeight - v.clientHeight - v.scrollTop,
  );
  expect(slack).toBeLessThanOrEqual(2);
  return { page, box, selector };
}

for (const surface of ["card", "panel"] as const) {
  test(`a flick up a thread as its answer draws goes where it takes the reader (${surface})`, async ({
    browser,
    browserName,
    isolatedSession,
    serve,
  }) => {
    if (surface === "panel") {
      test.skip(browserName !== "chromium", "isMobile touch context is Chromium-only");
    }
    const served = await serve(LONG_THREAD_PAGE);
    const rootId = await seedLongThread(
      served.baseUrl,
      served.pageDir,
      isolatedSession.env,
    );
    const { page, box, selector } = await openLongThread(browser, served.url, surface);
    const stood = await box.evaluate((v) => v.scrollTop);

    // Hold each state the page asks for until a finger next moves, and stop the clock
    // there until the answer has drawn, so a slow host's draw cannot outlast the wait
    // for a scroll that may never come (dom/arrivals.js, `SETTLE_MS`).
    await page.evaluate(() => {
      const fetched = window.fetch;
      const moved = Promise.withResolvers<void>();
      window.fetch = async (input, init) => {
        const answer = await fetched(input, init);
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (!url.includes("/api/state")) return answer;
        (window as AnswerWaitWindow).answerWaits = true;
        await moved.promise;
        return answer;
      };
      addEventListener(
        "touchmove",
        () => {
          const now = performance.now();
          performance.now = () => now;
          moved.resolve();
        },
        { capture: true, passive: true, once: true },
      );
    });

    await runLeaf(
      [
        "thread",
        "reply",
        served.pageDir,
        rootId,
        "--text",
        "Done: both close to the page now.",
      ],
      isolatedSession.env,
    );
    const waited = await page.waitForFunction(() =>
      Boolean((window as AnswerWaitWindow).answerWaits),
    );
    await waited.dispose();

    const [x, y] = await centre(box);
    const cdp = await openDevtools(page);
    try {
      // Explicit 100ms-spaced event timestamps keep Chromium's ScrollPredictor from
      // extrapolating overshoot when async CDP calls arrive within one frame.
      let touchTime = Date.now() / 1000;
      await dispatchTouch(cdp, "touchStart", [[x, y]], touchTime);
      touchTime += 0.1;
      await dispatchTouch(cdp, "touchMove", [[x, y + 20]], touchTime);
      await expect(
        box.locator(".lf-msg", { hasText: "Done: both close" }),
      ).toBeAttached();

      // The thread places an answer in the frame it draws in and again as its box refits.
      for (let i = 0; i < 4; i += 1) {
        await oneFrame(page);
      }
      await page.evaluate(() => {
        Reflect.deleteProperty(performance, "now");
      });
      touchTime = Math.max(touchTime + 0.1, Date.now() / 1000);
      for (let travel = 40; travel <= 200; travel += 20) {
        await dispatchTouch(cdp, "touchMove", [[x, y + travel]], touchTime);
        touchTime += 0.1;
      }
      // Chromium keeps the finger's first 15px for telling a scroll from a tap. The
      // finger is still down, so the thread stands where it has taken it, with no glide.
      await scrollSettled(page, selector);
      const nowTop = await box.evaluate((v) => v.scrollTop);
      expect(Math.abs(nowTop - (stood - 185))).toBeLessThanOrEqual(5);
      await dispatchTouch(cdp, "touchEnd", [], touchTime);
    } finally {
      await cdp.detach();
    }
    await expect(page.locator(".lf-new-reply")).toHaveText("New reply");
  });
}

test("a tap that slides a little presses what it landed on", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE);
  await seedLongThread(served.baseUrl, served.pageDir, isolatedSession.env);
  const context = await browser.newContext({
    viewport: { width: 1440, height: 844 },
    hasTouch: true,
  });
  const page = await openPage(await context.newPage(), served.url);
  const cdp = await openDevtools(page);

  const slidingTap = async (control: Locator) => {
    const [x, y] = await centre(control);
    await dispatchTouch(cdp, "touchStart", [[x, y]]);
    await dispatchTouch(cdp, "touchMove", [[x, y + 4]]);
    await dispatchTouch(cdp, "touchEnd", []);
  };

  try {
    await slidingTap(page.locator(MARKER));
    const box = page.locator(CARD);
    await expect(box.locator(".lf-msg").last()).toBeInViewport();
    await rendered(page);
    await scrollSettled(page, CARD);
    expect(await box.evaluate((v) => v.scrollTop)).toBeGreaterThan(100);
    await slidingTap(page.locator('.lf-margin-preview [data-lf-jump="start"]'));
    await expect(box).toHaveJSProperty("scrollTop", 0);
  } finally {
    await cdp.detach();
  }
});
