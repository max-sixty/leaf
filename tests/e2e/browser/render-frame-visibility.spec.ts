/** A framed Leaf document reads as visible while its frame shows on screen, whatever
 *  its own styles do, and places focus only once the user enters it. */
import type * as FrameVisibility from "../../in_page/frame_visibility.ts";
import { openThreads } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import {
  contentFrameOf,
  expectNews,
  openPage,
  panelSettled,
} from "../harness/waits.ts";
import {
  expectReadBySample,
  expectStillUnread,
  leafIcon,
  messageBody,
  openFirstUnread,
  openSampleReadingPage,
  scrollToMessage,
} from "./sample-reading-helpers.ts";

const frameVisibility = inPage<typeof FrameVisibility>(
  "tests/in_page/frame_visibility.js",
);

interface SampleProbeWindow extends Window {
  rootLeft?: boolean;
}

interface NavigationProbeWindow extends Window {
  travelled?: Promise<unknown>;
}

test("a window sample scrolled past its first screen stays visible", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Scrolling sample",
      `
<h1>Containing page</h1>
<lf-sample id="practice" label="Practice" window>
  <template id="practice-source" data-sample>
    <style>html { transform: scale(1); }</style>
    <h1>Practice page</h1><div style="height: 4000px"></div>
  </template>
</lf-sample>
<div style="height: 2000px"></div>
`,
    ),
  );
  await openPage(page, served.url);

  const sample = page.locator("#practice");
  await expect(sample.frameLocator("iframe").locator("body")).toHaveAttribute(
    "data-lf-presented",
    "1",
  );
  await expect(sample.locator(".lf-sample-status")).toHaveText("");

  const frame = sample.locator("iframe");
  const child = await contentFrameOf(frame);
  await child.evaluate(() => {
    const win = window as SampleProbeWindow;
    win.rootLeft = false;
    new IntersectionObserver(
      ([entry]) => {
        if (entry) win.rootLeft = entry.intersectionRect.height === 0;
      },
      { threshold: [0, Number.EPSILON] },
    ).observe(document.documentElement);
  });
  await frameVisibility.waitFor("visibleIs", child, [true]);

  const box = await frame.boundingBox();
  if (!box) throw new Error("sample iframe has no bounding box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 2 * box.height);
  await expect
    .poll(() => child.evaluate(() => Boolean((window as SampleProbeWindow).rootLeft)))
    .toBe(true);
  expect(await frameVisibility.call("visibleIs", child, true)).toBe(true);

  // Control: the containing page scrolling the frame off screen hides the sample.
  await page.mouse.move(box.x / 2, box.y / 2);
  await page.mouse.wheel(0, box.y + box.height + 100);
  // Chrome stops running animation frames in a cross-origin frame off screen, so
  // the wait polls on a timer.
  await frameVisibility.waitFor("visibleIs", child, [false], { polling: 100 });
});

test("a same-origin frame reads hidden and settled off screen", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Embedding page",
      `
<h1>Embedding page</h1>
<div id="pane" style="height: 300px; overflow: auto">
  <iframe id="outer" title="Outer" style="width: 600px; height: 250px"></iframe>
  <div style="height: 2000px"></div>
</div>
`,
    ),
  );
  await openPage(page, served.url);

  const outer = page.locator("#outer");
  await outer.evaluate((iframe: HTMLIFrameElement) => {
    const doc = iframe.contentDocument;
    if (!doc) throw new Error("outer iframe has no contentDocument");
    const inner = doc.createElement("iframe");
    inner.style.cssText = "width: 500px; height: 200px";
    inner.src = location.href;
    doc.body.append(inner);
  });

  const inner = outer.contentFrame().locator("iframe");
  const embedded = await contentFrameOf(inner);
  await expect(embedded.locator("body")).toHaveAttribute("data-lf-presented", "1");
  await frameVisibility.waitFor("visibleIs", embedded, [true]);

  await page.locator("#pane").evaluate((pane) => {
    pane.scrollTop = 1000;
  });
  await frameVisibility.waitFor("visibleIs", embedded, [false], { polling: 100 });
  await page.locator("#pane").evaluate((pane) => {
    pane.scrollTop = 0;
  });
  await frameVisibility.waitFor("visibleIs", embedded, [true]);

  await frameVisibility.call("hear", embedded);
  await outer.evaluate((iframe: HTMLIFrameElement) => {
    iframe.style.visibility = "hidden";
  });
  await frameVisibility.waitFor("lastHeardIs", embedded, [false]);
  expect(await frameVisibility.call("visibleIs", embedded, false)).toBe(true);
  await outer.evaluate((iframe: HTMLIFrameElement) => {
    iframe.style.visibility = "";
  });
  await frameVisibility.waitFor("lastHeardIs", embedded, [true]);

  await inner.evaluate((iframe: HTMLIFrameElement) => {
    iframe.style.contentVisibility = "hidden";
  });
  // A resize asks the runtime for a rendering update the hidden frame never gets.
  expect(await frameVisibility.call("settledThroughResize", embedded)).toBe(true);
});

test("a framed page moves nobody until the user enters it", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Embedding page",
      `
<h1>Embedding page</h1>
<button id="here" type="button">Stay here</button>
<a id="go" href="#far" target="embedded">Read on in the frame</a>
<iframe id="frame" name="embedded" title="Embedded page"
  style="width: 600px; height: 250px"></iframe>
<p id="passage">A passage to comment on.</p>
<h2 id="far" style="margin-top: 1500px">Far heading</h2>
`,
    ),
  );
  await openPage(page, served.url);

  const here = page.locator("#here");
  await here.click();
  await page.locator("#frame").evaluate((iframe: HTMLIFrameElement) => {
    iframe.src = location.href;
  });
  const embedded = await contentFrameOf(page.locator("#frame"));
  await expect(embedded.locator("body")).toHaveAttribute("data-lf-presented", "1");
  await expect(here).toBeFocused();

  const go = page.locator("#go");
  await go.evaluate((link: HTMLAnchorElement, url: string) => {
    link.href = `${url}#far`;
  }, embedded.url());
  // Travel is the navigation's handler (records/history.js), so the navigation succeeds
  // once travel has landed and put focus wherever it was going to.
  await embedded.evaluate(() => {
    const win = window as NavigationProbeWindow;
    win.travelled = new Promise((resolve) => {
      window.navigation.addEventListener("navigatesuccess", resolve, { once: true });
    });
  });
  await go.click();

  const hash = await embedded.evaluate(async () => {
    const travelled = (window as NavigationProbeWindow).travelled;
    if (!travelled) throw new Error("missing travelled promise");
    await travelled;
    return location.hash;
  });
  expect(hash).toBe("#far");
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("go");
  expect(await embedded.evaluate(() => document.hasFocus())).toBe(false);

  await embedded.locator("#passage").click({ modifiers: ["Alt"] });
  await expect(
    embedded.locator(".lf-anchored-comment-box-draft leaf-text"),
  ).toBeFocused();
});

test.describe("layout-changing clip resize", () => {
  test.use({ watchShifts: false });

  test("narrowing a partially clipped sample does not acknowledge hidden words", async ({
    page,
    serve,
  }) => {
    const { child } = await openSampleReadingPage(
      page,
      serve,
      (sample) => `<h1>Current clipping</h1><div id="clip">${sample}</div>`,
      "#clip { width: 950px; height: 500px; overflow: hidden; }" +
        "#clip iframe { min-width: 900px; }",
    );

    await page.locator("#clip").evaluate((clip: HTMLElement) => {
      clip.style.width = "250px";
    });
    await leafIcon(child).evaluate((mark: HTMLElement) =>
      mark.focus({ preventScroll: true }),
    );
    await openFirstUnread(page, child);
    await scrollToMessage(page, child, "#clip");
    await expectStillUnread(page, child);

    await page.locator("#clip").evaluate((clip: HTMLElement) => {
      clip.style.width = "950px";
    });
    await expectReadBySample(page, child);
  });
});

test("sample admission follows parent inertness and native modal", async ({
  page,
  serve,
}) => {
  const { child } = await openSampleReadingPage(
    page,
    serve,
    (sample) =>
      `<h1>Parent admission</h1><section id="owner">${sample}</section>` +
      '<dialog id="modal"><button>Modal action</button></dialog>',
    "",
  );
  await frameVisibility.waitFor("visibleIs", child, [true]);

  const owner = page.locator("#owner");
  await owner.evaluate((el: HTMLElement) => {
    el.inert = true;
  });
  await frameVisibility.waitFor("visibleIs", child, [false]);
  await owner.evaluate((el: HTMLElement) => {
    el.inert = false;
  });
  await frameVisibility.waitFor("visibleIs", child, [true]);

  await owner.evaluate((el: HTMLElement) => {
    el.style.visibility = "hidden";
  });
  expect((await frameVisibility.call("sampleReading", child)).visible).toBe(false);
  await owner.evaluate((el: HTMLElement) => {
    el.style.visibility = "";
  });
  expect((await frameVisibility.call("sampleReading", child)).visible).toBe(true);

  await owner.evaluate((el) => el.setAttribute("aria-hidden", "true"));
  expect((await frameVisibility.call("sampleReading", child)).visible).toBe(false);
  await owner.evaluate((el) => el.removeAttribute("aria-hidden"));
  expect((await frameVisibility.call("sampleReading", child)).visible).toBe(true);

  const modal = page.locator("#modal");
  await modal.evaluate((el: HTMLDialogElement) => el.showModal());
  await frameVisibility.waitFor("visibleIs", child, [false]);
  await modal.evaluate((el: HTMLDialogElement) => el.close());
  await frameVisibility.waitFor("visibleIs", child, [true]);
  await expectNews(child, true);
});

test("sample exposure preserves parent declared occlusion", async ({ page, serve }) => {
  const { child } = await openSampleReadingPage(
    page,
    serve,
    (sample) => `<h1>Containing chrome</h1>${sample}`,
    "#read-practice { min-width: 950px; }",
  );
  await openThreads(page);
  await leafIcon(child).evaluate((mark: HTMLElement) =>
    mark.focus({ preventScroll: true }),
  );
  await openFirstUnread(page, child);

  const bottom = await messageBody(child).evaluate(
    (body) => body.getBoundingClientRect().bottom,
  );
  await page.evaluate((messageBottom: number) => {
    const frameTop = document
      .querySelector("#read-practice iframe")!
      .getBoundingClientRect().top;
    const cardTop = document.querySelector(".lf-fp-card")!.getBoundingClientRect().top;
    scrollBy(0, frameTop + messageBottom - cardTop - 20);
  }, bottom);

  const messageBox = (await messageBody(child).boundingBox())!;
  const panelBox = (await page.locator(".lf-fp-card").boundingBox())!;
  expect(messageBox.y + messageBox.height).toBeGreaterThan(panelBox.y);
  await expectStillUnread(page, child);

  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await child
    .locator(".lf-fp-close")
    .evaluate((close: HTMLElement) => close.focus({ preventScroll: true }));
  await expectReadBySample(page, child);
});

test("a turned sample reads the part of its window the user sees", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Turned sample",
      `<h1>Turned sample</h1>
<div id="turn"><lf-sample id="turned" label="practice" window>
  <template id="turned-page" data-sample><h1>Practice</h1></template>
</lf-sample></div>
<div style="height: 2000px"></div>`,
      { head: "<style>#turn { rotate: 90deg; margin-block: 150px; }</style>" },
    ),
  );
  await openPage(page, served.url);
  await expect(page.locator("#turned")).toHaveAttribute("data-lf-load-state", "ready");
  const frame = page.locator("#turned iframe");
  const child = await contentFrameOf(frame);
  await expect(child.locator("body")).toHaveAttribute("data-lf-presented", "1");

  const box = await frame.evaluate((el: HTMLIFrameElement) => {
    const shown = el.getBoundingClientRect();
    scrollTo({ top: scrollY + shown.top + shown.height / 2, behavior: "instant" });
    return {
      cut: -el.getBoundingClientRect().top,
      width: el.offsetWidth,
      height: el.offsetHeight,
      left: el.clientLeft,
      top: el.clientTop,
    };
  });
  const reading = await frameVisibility.call("sampleReading", child);
  expect(reading.visible).toBe(true);
  if (!reading.visible) return;
  const expected = [
    box.cut - box.left,
    -box.top,
    box.width - box.left,
    box.height - box.top,
  ];
  const actual = [reading.left, reading.top, reading.right, reading.bottom];
  for (let i = 0; i < expected.length; i += 1) {
    expect(Math.abs(actual[i]! - expected[i]!)).toBeLessThanOrEqual(1);
  }
});
