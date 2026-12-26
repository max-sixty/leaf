/** A page shown to other people: hidden annotations stay hidden on that page in this
 *  browser, Undo quotes nobody's comment while they are, and the page prints without
 *  the marks Leaf paints over its words. */
import zlib from "node:zlib";
import type { BrowserContext, Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, type ServeFixture } from "../harness/serve.ts";
import {
  openPage,
  panelControl,
  panelMenu,
  rendered,
  sending,
} from "../harness/waits.ts";

const QUOTE = "The store costs 6,400 a month";
const PRIVATE = "Rowan cannot take more hours";
const HIDDEN = ".lf-chrome[data-lf-annotations-hidden]";

async function serveCommented(serve: ServeFixture) {
  const served = await serve(
    leafPage("Costs", `<h1 id="t">Costs</h1><p id="cost">${QUOTE} to run.</p>`),
    { packages: [] },
  );
  await served.postEvent({
    kind: "comment",
    revision: 1,
    anchor: { element: "cost", quote: QUOTE },
    text: PRIVATE,
  });
  return served;
}

const markedWords = (page: Page) =>
  page.evaluate(() =>
    [...(CSS.highlights.get("lf-mark") ?? [])].map((range) => range.toString()),
  );

async function toggleAnnotations(page: Page, hidden: boolean) {
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+H");
  await expect(page.locator(HIDDEN)).toHaveCount(hidden ? 1 : 0);
  await expect.poll(() => markedWords(page)).toEqual(hidden ? [] : [QUOTE]);
}

async function openWindow(context: BrowserContext, url: string): Promise<Page> {
  return openPage(await context.newPage(), url);
}

test("annotations hidden on a page stay hidden as it opens again", async ({
  context,
  serve,
}) => {
  const { url } = await serveCommented(serve);
  const first = await openWindow(context, url);
  await expect.poll(() => markedWords(first)).toEqual([QUOTE]);
  await toggleAnnotations(first, true);

  const second = await openWindow(context, url);
  await expect(second.locator(HIDDEN)).toHaveCount(1);
  expect(await markedWords(second)).toEqual([]);
  await first.close();
  await second.close();

  const reopened = await openWindow(context, url);
  await expect(reopened.locator(HIDDEN)).toHaveCount(1);
  expect(await markedWords(reopened)).toEqual([]);
  await expect(reopened.locator(".lf-fp-field leaf-text")).toHaveAttribute(
    "placeholder",
    /^Annotations hidden/,
  );
  const group = await panelControl(reopened, "group:annotate");
  await expect(group).toContainText("Hidden");
  await group.click();
  await reopened.locator(".lf-fp-item", { hasText: "Show annotations" }).click();
  await expect(reopened.locator(HIDDEN)).toHaveCount(0);
  await expect.poll(() => markedWords(reopened)).toEqual([QUOTE]);
  await reopened.close();

  const shown = await openWindow(context, url);
  await expect.poll(() => markedWords(shown)).toEqual([QUOTE]);
  await expect(shown.locator(HIDDEN)).toHaveCount(0);
});

test("Undo quotes no comment while annotations are hidden", async ({ page, serve }) => {
  const served = await serveCommented(serve);
  await openPage(page, served.url);
  await expect.poll(() => markedWords(page)).toEqual([QUOTE]);
  const undo = "command:history.undo";
  const label = async () => (await panelControl(page, undo)).locator(".lf-fp-label");
  await expect(await label()).toHaveText(`Undo: commented “${PRIVATE}”`);
  await page.keyboard.press("Escape");

  await toggleAnnotations(page, true);
  await expect(await label()).toHaveText("Undo");
  await expect(await panelMenu(page)).not.toContainText(PRIVATE);
  await page.keyboard.press("Escape");

  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference-row", { hasText: "undo" });
  await expect(reference.first()).toBeVisible();
  for (const row of await reference.all()) await expect(row).not.toContainText(PRIVATE);
  await page.keyboard.press("Escape");

  await sending(page, "undo", () => page.keyboard.press("ControlOrMeta+z"));
  await expect(page.locator(".lf-live")).toHaveText("Undone");
});

// Every colour a PDF fills with, from the page's drawing in its compressed streams. A
// marked passage draws as text runs of its own even where the mark paints nothing, so
// the drawings themselves differ.
function pdfFills(pdf: Buffer): string[] {
  const fills = new Set<string>();
  for (let at = pdf.indexOf("stream\n"); at >= 0;) {
    const start = at + "stream\n".length;
    const end = pdf.indexOf("endstream", start);
    const drawing = zlib.inflateSync(pdf.subarray(start, end)).toString("latin1");
    for (const [fill] of drawing.matchAll(/[\d.]+ [\d.]+ [\d.]+ rg\b/g))
      fills.add(fill);
    at = pdf.indexOf("stream\n", end + "endstream".length);
  }
  return [...fills].toSorted();
}

test(
  "commented words print as the page has them",
  { tag: "@firefox" },
  async ({ page, serve, browserName }) => {
    const served = await serveCommented(serve);
    await openPage(page, served.url);
    await expect.poll(() => markedWords(page)).toEqual([QUOTE]);
    const words = page.locator("#cost");
    const drawn = async (media: "print" | "screen") => {
      await page.emulateMedia({ media });
      await rendered(page);
      return (await words.screenshot()).toString("base64");
    };
    const pdf = async () => {
      await page.emulateMedia({ media: null });
      return pdfFills(await page.pdf({ printBackground: true }));
    };

    const marked = { print: await drawn("print"), screen: await drawn("screen") };
    const markedPdf = browserName === "chromium" ? await pdf() : null;
    await toggleAnnotations(page, true);
    const plain = { print: await drawn("print"), screen: await drawn("screen") };
    expect(marked.screen === plain.screen, "the mark shows on screen").toBe(false);
    expect.soft(marked.print === plain.print, "print draws no mark").toBe(true);
    if (markedPdf !== null) {
      expect(markedPdf).not.toEqual([]);
      expect.soft(markedPdf, "the PDF draws no mark").toEqual(await pdf());
    }
  },
);
