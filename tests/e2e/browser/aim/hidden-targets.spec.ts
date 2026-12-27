/** An open comment whose subject leaves: hidden by its view, by CSS or by a scroll, or its
 *  words changed. The box stays with the user writing in it, and keeps what they wrote. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as Quotes from "../../../../dev/leaf_dev/in_page/quotes.ts";
import { openPanelThread, panelField, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import {
  openPage,
  rendered,
  resized,
  sending,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { storedDraft, storedDraftText } from "../drafts/helpers.ts";
import { expectNear } from "../margin/helpers.ts";
import { boxOf } from "../widgets/helpers.ts";
import {
  altClick,
  anchoredBox,
  anchorsInPage,
  COMMENT_BAR,
  COMMENT_FIELD,
  dragWords,
  lastComment,
  openSource,
  renderAim,
} from "./helpers.ts";

test.use({ watchShifts: false });

const quotes = inPage<typeof Quotes>("dev/leaf_dev/in_page/quotes.js");

const PLANE = "data-lf-plane";
const CONTENTS_LINK = "#bg-contents a[href='#first']";
const CONTENTS_DRAFT = 'comment:[["element","bg-contents"]]';

// The contents outline hides in a window 800px wide or less.
const ATTACHMENT_PAGE = leafPage(
  "An open comment keeps its writer",
  `<lf-toc id="bg-contents" max-level="2"></lf-toc>
<h1 id="title">Resize an active comment</h1>
<h2 id="first">First section</h2>
<p id="ordinary" tabindex="0">An ordinary paragraph remains visible at both widths.</p>
<h2 id="second">Second section</h2><p>Another section gives the outline destinations.</p>
<details id="disclosure" open><summary>Disclosure</summary><p id="detail-word" tabindex="0">A comment target inside a disclosure.</p></details>
<section id="tabbed-section"><h2 id="views-title">A tabbed section</h2>
<lf-tabs id="views"><lf-tab id="active-view" label="First view"><p id="tab-word" tabindex="0">A comment target in the first view.</p></lf-tab>
<lf-tab id="other-view" label="Other view"><p>The other view can appear without closing a draft.</p></lf-tab></lf-tabs></section>
<p id="offscreen-word" tabindex="0">A comment target whose paragraph can scroll away.</p>
<p id="quote-holder" style="height:72px;overflow:auto">Quoted words stay attached to this paragraph.${"<br> More lines inside its reading region.".repeat(9)}</p>
<section id="reading-space" style="min-height:1400px"><h2 id="reading-title">Reading space</h2><p>Scroll downward while a comment remains open, then return.</p></section>
`,
  {
    head: `<style>
@media (max-width: 800px) { #bg-contents {display:none} }
</style>`,
  },
);

/** The user is writing `words` in `field`, all of it in the window. */
async function expectWriting(field: Locator, words: string): Promise<void> {
  await expect(field).toHaveJSProperty("value", words);
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 1 });
}

/** Open the attachment page, once Leaf's own notice is off the panel's field. */
async function openAttachmentPage(page: Page, serve: ServeFixture) {
  const served = await serve(ATTACHMENT_PAGE);
  await openPage(page, served.url);
  await rendered(page);
  await expect(page.locator(".lf-fp-field leaf-text")).not.toHaveAttribute(
    "data-lf-says",
    "notice",
  );
}

/** Open the attachment page, reach `target` by Tab, press `c`, and write a draft. */
async function openDraftOn(
  page: Page,
  serve: ServeFixture,
  target: string,
): Promise<string> {
  await openAttachmentPage(page, serve);
  const destination = page.locator(target).first();
  const reached = () => destination.evaluate((el) => el.matches(":focus-within"));
  for (let stop = 0; stop < 50 && !(await reached()); stop += 1)
    await page.keyboard.press("Tab");
  expect(await reached(), target).toBe(true);
  return writeDraft(page, `A draft about ${target}`);
}

async function writeDraft(page: Page, words: string): Promise<string> {
  await page.keyboard.press("c");
  await rendered(page);
  await page.keyboard.type(words);
  await rendered(page);
  return words;
}

async function resumeWriting(page: Page): Promise<void> {
  await page.keyboard.press("g");
  await page.keyboard.press("i");
}

test("a comment on quoted words follows them as their paragraph scrolls", async ({
  page,
  serve,
}) => {
  await openAttachmentPage(page, serve);
  const holder = page.locator("#quote-holder");
  await holder.scrollIntoViewIfNeeded();
  await dragWords(page, holder, 0, 11);
  await rendered(page);
  const words = await writeDraft(page, "A draft about quoted words");
  const field = page.locator(COMMENT_FIELD);
  const bar = page.locator(COMMENT_BAR);
  const scrollHolder = async (to: number) => {
    const at = await holder.evaluate((el, top) => {
      el.scrollTop = top;
      return el.scrollTop;
    }, to);
    await rendered(page);
    return at;
  };
  const before = await boxOf(bar);
  const moved = await scrollHolder(200);
  await expect(field).toHaveJSProperty("value", words);
  await expect(field).toBeFocused();
  expectNear((await boxOf(bar)).y - before.y, -moved, 1);
  await expect(bar).toHaveAttribute(PLANE, "page");
  await scrollHolder(0);
  await expectWriting(field, words);
  await expect(bar).toHaveAttribute(PLANE, "page");
});

test("a draft whose subject hides keeps editing and its deliberate dismissal", async ({
  page,
  serve,
}) => {
  let words = await openDraftOn(page, serve, CONTENTS_LINK);
  const field = page.locator(COMMENT_FIELD);
  expect(await storedDraftText(page, CONTENTS_DRAFT)).toBe(words);
  await resized(page, 480, 900);
  await expect(page.locator("#bg-contents")).toBeHidden();
  await expectWriting(field, words);
  await expect(page.locator(COMMENT_BAR)).toHaveAttribute(PLANE, "window");
  expect(await storedDraftText(page, CONTENTS_DRAFT)).toBe(words);
  await resized(page, 1200, 900);
  await expectWriting(field, words);
  await expect(page.locator(COMMENT_BAR)).toHaveAttribute(PLANE, "window");
  await page.keyboard.press("Escape");
  await resumeWriting(page);
  await expectWriting(field, words);
  await page.keyboard.type(" and more words");
  words += " and more words";
  await rendered(page);
  await expectWriting(field, words);
  expect(await storedDraft(page, CONTENTS_DRAFT)).toMatchObject({
    payload: { anchor: { element: "bg-contents" } },
    text: words,
  });
  await page.keyboard.press("Escape");
  await rendered(page);
  await expect(field).toBeHidden();
  expect(await storedDraftText(page, CONTENTS_DRAFT)).toBe(words);
});

for (const reopen of ["resume", "reload", "open"]) {
  test(`a draft on a subject the CSS hides opens at the window's corner (${reopen})`, async ({
    page,
    serve,
  }) => {
    const words = await openDraftOn(page, serve, CONTENTS_LINK);
    const field = page.locator(COMMENT_FIELD);
    if (reopen !== "open") {
      await page.keyboard.press("Escape");
      await page.mouse.click(5, 600);
    }
    await resized(page, 480, 900);
    if (reopen === "reload") {
      await page.reload();
      await waitUntilReady(page);
      // The box the user put away stays shut until they resume writing.
      await expect(field).toBeHidden();
    }
    if (reopen !== "open") await resumeWriting(page);
    await expectWriting(field, words);
    await expect(page.locator(COMMENT_BAR)).toHaveAttribute(PLANE, "window");
  });
}

test("a comment box observes its target's visibility without a layout change", async ({
  page,
  serve,
}) => {
  const words = await openDraftOn(page, serve, "#ordinary");
  const field = page.locator(COMMENT_FIELD);
  const target = page.locator("#ordinary");
  for (const [visibility, plane] of [
    ["hidden", "window"],
    ["visible", "page"],
  ] as const) {
    await target.evaluate((el: HTMLElement, value) => {
      el.style.visibility = value;
    }, visibility);
    await expect(page.locator(COMMENT_BAR)).toHaveAttribute(PLANE, plane);
    await expectWriting(field, words);
  }
});

test("a card's reply moves to the panel as its target's visibility goes", async ({
  page,
  serve,
}) => {
  await openDraftOn(page, serve, "#ordinary");
  await sending(page, "the visibility target comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await page.keyboard.press("c");
  const card = page.locator(".lf-margin-preview .lf-thread-reply leaf-text");
  const words = "A reply with the same visibility owner.";
  await writeField(card, words);
  const target = page.locator("#ordinary");
  await target.evaluate((el: HTMLElement) => {
    el.style.visibility = "hidden";
  });
  await expect(card).toBeHidden();
  const field = panelField(page);
  await expect(field).toBeFocused();
  // It stays in the panel, with the user writing in it, once the target shows again.
  await target.evaluate((el: HTMLElement) => {
    el.style.visibility = "visible";
  });
  await expectWriting(field, words);
});

test("a comment on a display: contents target observes its parts' visibility", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "a display contents comment target",
      '<h1>Comment visibility</h1><div id="pair" style="display: contents">' +
        "<p><span>The first half.</span></p><p><span>The second half.</span></p></div>",
      { layout: null },
    ),
  );
  await altClick(page.locator("#pair span").first());
  const field = page.locator(COMMENT_FIELD);
  await expect(field).toBeVisible();
  await expect(field).toBeFocused();
  const words = "An unfinished comment remains with its display contents target.";
  await writeField(field, words);
  const parts = page.locator("#pair > p");
  await expect(parts).toHaveCount(2);
  for (const [visibility, plane] of [
    ["hidden", "window"],
    ["visible", "page"],
  ] as const) {
    await parts.evaluateAll((els: HTMLElement[], value) => {
      for (const el of els) el.style.visibility = value;
    }, visibility);
    await expect(page.locator(COMMENT_BAR)).toHaveAttribute(PLANE, plane);
    await expect(field).toBeVisible();
    await expect(field).toBeFocused();
    await expect(field).toHaveJSProperty("value", words);
  }
});

for (const change of ["none", "text", "replacement", "revision"] as const) {
  test(`a detached selection still has a live, writable comment box (change: ${change})`, async ({
    page,
    serve,
  }) => {
    // The native Range places the box; what the words name stays ambiguous throughout.
    const served = await serve(
      leafPage(
        "Repeated fenced passages",
        '<h1>Runs</h1><lf-sample id="runs"><p>Repeated passed text.</p>' +
          '<p>Repeated passed text.</p></lf-sample><div style="height:2000px"></div>',
      ),
    );
    await openPage(page, served.baseUrl);
    expect(
      await quotes.call("selectWords", page, "#runs p:nth-of-type(2)", "passed"),
    ).toBe("passed");
    const { anchor, detached } = (await anchorsInPage.call("selectedPassage", page))!;
    const resolves = () => anchorsInPage.call("resolved", page, anchor);
    expect(await resolves(), "the fixture must stay ambiguous").toBeNull();
    expect(detached).toBe(true);
    const words = "Review the second occurrence.";
    const field = page.locator(COMMENT_FIELD);
    await page.keyboard.press("c");
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport();
    await writeField(field, words);
    await resized(page, 1000, 800);
    await expect(field).toBeInViewport();
    await expect(field).toBeFocused();
    await page.evaluate(() => window.scrollTo(0, 500));
    await expect(field).not.toBeInViewport();
    await anchoredBox.call("bringBack", field);
    await expect(field).toBeInViewport();

    if (change === "revision") {
      await page.keyboard.press("Escape");
      const source = fs.readFileSync(path.join(served.pageDir, "index.html"), "utf8");
      const stamp = await served.publish(
        2,
        source.replace(
          "</p><p>Repeated passed text.</p>",
          "</p><p>Replacement passage.</p>",
        ),
        "Replace the selected occurrence",
      );
      await waitForRevision(page, stamp.revision);
    } else if (change !== "none") {
      const scrolled = await renderAim.call(
        "changeThenBringBack",
        page.locator("#runs p").nth(1),
        change,
      );
      expect(scrolled.after).toBe(scrolled.before);
      expect(await resolves()).toBeNull();
    }
    if (change !== "none") {
      // Losing the Range never abandons the editor's words or their uncertainty.
      await page.keyboard.press("Escape");
      await resumeWriting(page);
      await expect(field).toBeFocused();
      await expect(field).toBeInViewport();
      await expect(field).toHaveJSProperty("value", words);
    }
    await sending(page, "the detached quoted comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const event = await lastComment(served);
    expect(event.anchor).toEqual(anchor);
    expect(await resolves()).toBeNull();
    if (change === "revision") {
      // Its words gone from the page, the thread is still reached in the panel.
      await expect(await openPanelThread(page, event.id)).toContainText(words);
    }
  });
}

test("an open draft on a visible target keeps its plane across responsive widths", async ({
  page,
  serve,
}) => {
  const words = await openDraftOn(page, serve, "#ordinary");
  const field = page.locator(COMMENT_FIELD);
  await expectWriting(field, words);
  for (const width of [480, 1200] as const) {
    await resized(page, width, 900);
    await rendered(page);
    await expect(page.locator(COMMENT_BAR)).toHaveAttribute(PLANE, "page");
    await expectWriting(field, words);
  }
});

test("an open reply moves to the panel at phone width and returns with its caret", async ({
  browser,
  serve,
}) => {
  for (const target of ["#ordinary", CONTENTS_LINK] as const) {
    await test.step(target, async () => {
      const page = await browser.newPage();
      await openDraftOn(page, serve, target);
      await sending(page, "the responsive-target comment", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );
      const preview = page.locator(".lf-margin-preview");
      await expect(preview).toBeVisible();
      await rendered(page);
      await page.keyboard.press("c");
      const cardField = preview.locator("leaf-text").first();
      await expect(cardField).toBeFocused();
      const words = `A reply about ${target}`;
      await writeField(cardField, words);
      await page.keyboard.press("ArrowLeft");
      await rendered(page);
      await expectWriting(cardField, words);

      await resized(page, 480, 900);
      await rendered(page);
      const panelReply = panelField(page);
      await expect(page.locator(".lf-fp-view")).toHaveCount(1);
      await expectWriting(panelReply, words);
      expect(
        await panelReply.evaluate((el) => (el as HTMLTextAreaElement).selectionStart),
      ).toBe(words.length - 1);

      await resized(page, 1200, 900);
      await rendered(page);
      await page.getByRole("button", { name: "Show on page", exact: true }).click();
      await expect(page.locator(".lf-fp-view")).toHaveCount(0);
      await expectWriting(cardField, words);
      expect(
        await cardField.evaluate((el) => (el as HTMLTextAreaElement).selectionStart),
      ).toBe(words.length - 1);
    });
  }
});

test("resume reveals an open draft when its existing subject hides", async ({
  browser,
  serve,
}) => {
  const cases: readonly {
    readonly name: string;
    readonly target: string;
    readonly hide: (page: Page) => Promise<void>;
  }[] = [
    {
      name: "disclosure",
      target: "#detail-word",
      hide: (p) =>
        p.evaluate(() => {
          (document.getElementById("disclosure") as HTMLDetailsElement).open = false;
        }),
    },
    {
      name: "inactive-tab",
      target: "#tab-word",
      hide: (p) => renderAim.call("revealView", p.locator("#other-view")),
    },
    {
      name: "offscreen",
      target: "#offscreen-word",
      hide: (p) =>
        p.evaluate(() => {
          scrollTo(0, document.documentElement.scrollHeight);
        }),
    },
  ];

  for (const { name, target, hide } of cases) {
    await test.step(name, async () => {
      const page = await browser.newPage();
      const words = await openDraftOn(page, serve, target);
      await hide(page);
      await rendered(page);
      const field = page.locator(COMMENT_FIELD);
      await expect(field).toHaveJSProperty("value", words);
      await page.keyboard.press("Escape");
      await resumeWriting(page);
      await expectWriting(field, words);
      await expect(page.locator(COMMENT_BAR)).toHaveAttribute(PLANE, "page");
    });
  }
});
