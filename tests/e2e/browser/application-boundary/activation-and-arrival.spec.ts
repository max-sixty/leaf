/** What crosses a document boundary and a trip to a thread: a revision's fresh document
 *  waits for the user's sends, and Back undoes the travel to a reply. */
import fs from "node:fs";
import path from "node:path";
import { pageComment, reviseSource, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import {
  holdMatching,
  openPage,
  panelControl,
  rendered,
  resized,
  scrollSettled,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { LIVE_READING, LIVE_V1, LIVE_V2 } from "../projection/helpers.ts";
import { boundary, packageWorkspace } from "./helpers.ts";

const withModule = (source: string) =>
  source
    .replace("</head>", '<script type="module" src="/page/app.js"></script>\n</head>')
    .replace(
      `<p id="live-reading">${LIVE_READING}</p>`,
      `<p id="live-reading">${LIVE_READING}</p>
<button id="control" type="button">Inspect continuity</button>
<lf-group id="activation-ask" label="Activate the revision?"><lf-options id="activation"><lf-option id="go">Continue</lf-option><lf-option id="wait">Wait</lf-option></lf-options></lf-group>`,
    );
const LABELLED = `import { label } from "./helper.js";
globalThis.loads = (globalThis.loads ?? 0) + 1;
document.documentElement.dataset.pageModule = \`\${label}:\${globalThis.loads}\`;`;

test("a revision with new code waits for a pick on its way, then opens one fresh document", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(withModule(LIVE_V1), {
    files: {
      "page/app.js": LABELLED,
      "page/helper.js": 'export const label = "first";',
    },
  });
  await openPage(page, served.baseUrl);
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-page-module", "first:1");
  const words = "Keep this recoverable draft in the page.";
  await writeField(await pageComment(page), words);
  await page.keyboard.press("Escape");
  const reading = page.locator("#live-reading");
  await reading.evaluate((node) => {
    node.scrollIntoView({ block: "start" });
    scrollBy(0, -120);
  });
  const held = await holdMatching(page, () => true);
  await page.locator("#go .lf-pick").click();
  const pick = await held.next();
  const control = page.locator("#control");
  await control.click();
  const top = (await reading.boundingBox())!.y;
  const origin = await page.evaluate(() => performance.timeOrigin);

  fs.writeFileSync(
    path.join(served.pageDir, "page/helper.js"),
    'export const label = "second";',
  );
  const revision = await reviseSource(served, withModule(LIVE_V2));
  await told(page);
  await expect(control).toBeFocused();
  // Open latest can end a hold on the user's typing, and not one on their sends.
  await (await panelControl(page, "latest")).click();
  await told(page);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(origin);
  await expect(page).toHaveTitle(/Live first/);

  await pick.continue();
  await waitForRevision(page, revision);
  await held.release();
  await expect(root).toHaveAttribute("data-page-module", "second:1");
  expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(origin);
  // The fresh document can't know that it holds the same control, so it guesses none.
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
  await expect(page.locator("#go")).toHaveAttribute("selected", "");
  expect(Math.abs((await reading.boundingBox())!.y - top)).toBeLessThan(2);
  await expect(await pageComment(page)).toHaveJSProperty("value", words);

  const historical = await openPage(await browser.newPage(), `${served.url}&pin=1`);
  await expect(historical.locator("html")).toHaveAttribute(
    "data-page-module",
    "first:1",
  );
});

for (const { name, reader, travel, from, interrupt, throttle } of [
  { name: "travel to a package's reader", reader: true, travel: true, from: 200 },
  { name: "no travel", reader: true, travel: false, from: 200 },
  {
    name: "travel that Back interrupts before its first frame",
    reader: false,
    travel: true,
    from: 1000,
    interrupt: true,
  },
  {
    // Long frames expose the compositor's one-frame anchor delay as the card crosses
    // into the window and changes placement plane.
    name: "travel to a margin card across slow frames",
    reader: false,
    travel: true,
    from: 1000,
    throttle: 6,
  },
] as {
  name: string;
  reader: boolean;
  travel: boolean;
  from: number;
  interrupt?: boolean;
  throttle?: number;
}[])
  test.describe(() => {
    test.use({ cpuThrottle: throttle ?? null });

    test(`Back returns the user where a reply's opening took them from: ${name}`, async ({
      page,
      serve,
    }) => {
      const served = await packageWorkspace(serve, {
        beforeReader: '<p style="min-height: 1600px">Earlier page context.</p>',
        reader,
      });
      if (!reader)
        await served.appendEvent({
          id: "anchored",
          kind: "comment",
          author: "agent",
          revision: 1,
          text: "Inspect this passage.",
          anchor: { element: "notes" },
        });
      await openPage(page, served.url);
      // The short window moves the workspace's reading regions, and the page puts back
      // the place it recorded before them on the next frame.
      await resized(page, 1440, 320);
      await rendered(page);
      const heading = page.locator("h1");
      await heading.evaluate((node, top) => {
        (node as HTMLElement).tabIndex = -1;
        (node as HTMLElement).focus({ preventScroll: true });
        getSelection()!.selectAllChildren(node);
        scrollTo({ top, behavior: "instant" });
      }, from);
      const scrolled = () => page.evaluate(() => scrollY);
      const entries = await page.evaluate(() => history.length);
      if (interrupt) await boundary.call("backBeforeLanding", page);
      await boundary.call("openReply", page, reader ? "opening" : "anchored", travel);
      expect(await boundary.call("replyOpened", page)).toBe(true);
      if (!interrupt) expect(await boundary.call("replyFocused", page)).toBe(true);
      expect(await page.evaluate(() => history.length)).toBe(entries + Number(travel));
      if (!travel) {
        expect(await scrolled()).toBe(from);
        return;
      }
      if (interrupt) {
        expect(await boundary.call("backRequestedAt", page)).toBe(from);
      } else {
        await page.waitForFunction((top) => scrollY !== top, from);
        if (!reader) {
          await page.waitForFunction(() => scrollY < 200);
          await expect(page.locator("#lf-margin-preview")).toBeInViewport();
        }
        await page.goBack();
      }
      await expect(heading).toBeFocused();
      await scrollSettled(page);
      expect(await scrolled()).toBe(from);
      expect(await page.evaluate(() => getSelection()!.toString())).toBe(
        "Package reader",
      );
    });
  });
