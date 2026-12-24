/** A framed Leaf document reads as visible while its frame shows on screen, whatever
 *  its own styles do, and places focus only once the user enters it.
 *
 *  Migrated from `tests/browser/test_render_frame_visibility.py`. */
import type { Frame, Locator } from "playwright/test";
import type * as FrameVisibility from "../../in_page/frame_visibility.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage } from "../harness/waits.ts";

const frameVisibility = inPage<typeof FrameVisibility>(
  "tests/in_page/frame_visibility.js",
);

interface SampleProbeWindow extends Window {
  rootLeft?: boolean;
}

interface NavigationProbeWindow extends Window {
  travelled?: Promise<unknown>;
}

async function contentFrameOf(iframe: Locator): Promise<Frame> {
  const handle = await iframe.elementHandle();
  if (!handle) throw new Error("iframe element not attached");
  try {
    const frame = await handle.contentFrame();
    if (!frame) throw new Error("iframe has no contentFrame");
    return frame;
  } finally {
    await handle.dispose();
  }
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
  await child.waitForFunction(() => Boolean((window as SampleProbeWindow).rootLeft));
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

  const outerFrame = await contentFrameOf(outer);
  const inner = outerFrame.locator("iframe");
  const embedded = await contentFrameOf(inner);
  await embedded.waitForFunction(() =>
    Boolean(document.body?.hasAttribute("data-lf-presented")),
  );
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

test("a framed page moves nobody until the user enters it", async ({
  page,
  serve,
}) => {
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
  await embedded.waitForFunction(() =>
    Boolean(document.body?.hasAttribute("data-lf-presented")),
  );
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
    await (window as NavigationProbeWindow).travelled;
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
