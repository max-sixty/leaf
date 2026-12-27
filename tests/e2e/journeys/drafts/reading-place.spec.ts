/** Reading-place continuity journeys for seated widget editors and unsettled pages. */
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { currentLocationRing, ringFaults } from "../../harness/rings.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  oneFrame,
  openPage,
  rendered,
  resized,
  scrollSettled,
} from "../../harness/waits.ts";
import { BOX, chooseCommentTarget } from "../../browser/drafts/helpers.ts";
import { SEAT_DIFF, SEAT_FILLER } from "../../browser/threads/support.ts";

test.use({ watchShifts: false });

function readingSectionPage(title: string, before = ""): string {
  const lead = Array.from(
    { length: 30 },
    (_, n) =>
      `<p>Lead paragraph ${n} has enough words to rewrap at a phone width and push what follows further down the page.</p>`,
  ).join("");
  const body = Array.from(
    { length: 40 },
    (_, n) =>
      `<p>Body paragraph ${n} has enough words to rewrap at a phone width and push what follows further down the page.</p>`,
  ).join("");
  return leafPage(
    title,
    `${before}${lead}<section id="read"><h2>The section the reader reads</h2>${body}</section>`,
  );
}

const readHeading = (page: Page) =>
  page.evaluate(
    () =>
      document.querySelector("#read h2")!.getBoundingClientRect().top -
      (Number.parseFloat(
        getComputedStyle(document.scrollingElement!).scrollPaddingTop,
      ) || 0),
  );

const growAboveAndScroll = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => {
          const late = document.createElement("div");
          late.style.height = "300px";
          const section = document.getElementById("read")!;
          section.parentNode!.insertBefore(late, section);
          document.scrollingElement!.scrollBy(0, 800);
          done();
        });
      }),
  );

async function assertKeyboardFocus(page: Page, control: Locator): Promise<void> {
  // The focused destination declares a visible treatment, stands whole in the window,
  // is not covered, and wears an uncut keyboard ring. Chrome never gives a host that
  // delegates focus `:focus-visible`, so `leaf-text` keys on `:focus`.
  await expect(control).toBeFocused();
  const focus = await control.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const hit = (node.getRootNode() as Document | ShadowRoot).elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    const shown = node.localName === "leaf-text" ? ":focus" : ":focus-visible";
    return {
      focusVisible: node.matches(shown),
      unobscured: Boolean(hit && (hit === node || node.contains(hit))),
      inViewport:
        box.top >= 0 &&
        box.left >= 0 &&
        box.bottom <= innerHeight &&
        box.right <= innerWidth,
    };
  });
  expect(
    focus,
    `the keyboard destination has no visible, reachable focus treatment: ${JSON.stringify(focus)}`,
  ).toEqual({
    focusVisible: true,
    unobscured: true,
    inViewport: true,
  });
  const ring = await currentLocationRing(page);
  expect(ring, "the focused destination paints no keyboard ring").not.toBeNull();
  const faults = ringFaults([ring!], "the focused destination");
  expect(faults, faults.join("\n")).toEqual([]);
}

for (const height of [600, 760] as const) {
  test(`a comment editor seated in a widget stays in view as the window changes (height=${height})`, async ({
    page,
    serve,
  }) => {
    // A focused comment editor that a widget seats in its own outlet, here beside a
    // diff's file row, stays whole in view with its caret as narrowing the window reflows
    // the page above it, while the reader hasn't scrolled. Once the reader scrolls it
    // away, the next reflow keeps their scroll rather than pulling the editor back.
    const served = await serve(
      leafPage(
        "diff",
        `<h1 id="title">Review</h1>${SEAT_FILLER}<lf-diff id="patch" source="review-patch"></lf-diff>${SEAT_FILLER}`,
      ),
    );
    await served.setData("review-patch", {
      files: [{ path: "app.py", patch: SEAT_DIFF }],
    });
    await openPage(page, served.url);
    await resized(page, 1366, 768);
    await chooseCommentTarget(page, 'lf-diff [data-lf-datum=\'["app.py","file"]\']');
    const seated = page.locator(`lf-diff .lf-diff-file-thread-outlet ${BOX}`);
    const field = page.locator(BOX);
    await expect(seated).toBeFocused();
    await page.keyboard.type("Keep the destinations together");
    await page.keyboard.press("Shift+ArrowLeft");
    const caret = await field.evaluate((node) => {
      const ta = node as HTMLTextAreaElement;
      return [ta.selectionStart, ta.selectionEnd] as const;
    });
    await assertKeyboardFocus(page, field);

    // Narrowing rewraps the screens of reading above the diff, which would carry the
    // editor far below the window at the old offset; the reader has not scrolled.
    await resized(page, 390, height);
    await expect(field).toHaveJSProperty("value", "Keep the destinations together");
    expect(
      await field.evaluate((node) => {
        const ta = node as HTMLTextAreaElement;
        return [ta.selectionStart, ta.selectionEnd] as const;
      }),
    ).toEqual(caret);
    await assertKeyboardFocus(page, field);
    await expect(seated).toBeFocused();

    // Native scrolling can leave the same editor focused. The next reflow must
    // keep that newer reading instead of pulling the draft back into view. The pointer
    // comes back into the narrowed window first: outside it, Chromium scrolls the page
    // without sending it the wheel.
    await page.mouse.move(195, 300);
    await page.mouse.wheel(0, -10000);
    await page.waitForFunction(() => document.scrollingElement!.scrollTop === 0);
    await scrollSettled(page);
    await expect(field).toBeFocused();
    expect(
      await field.evaluate((node) => node.getBoundingClientRect().top > innerHeight),
    ).toBe(true);

    await resized(page, 420, height);
    expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);
    await expect(field).toBeFocused();
    await expect(field).toHaveJSProperty("value", "Keep the destinations together");
  });
}

test("a page that never settles lets the held place go after a while", async ({
  serve,
  watchedBrowser,
}) => {
  // A chart whose box breathes forever keeps the page's rendering from ever reading
  // settled. A width change restores the reader's place and holds it while the layout
  // settles, but no longer than a moment: well after, a script that scrolls as content
  // grows above the reader moved the page, and the next width change starts from
  // there rather than putting the held place back.
  const source = readingSectionPage(
    "A page that never settles",
    "<style>@keyframes breathe { from { width: 60%; } to { width: 100%; } }" +
      " .breathe #breathing { animation: breathe 3s linear infinite alternate; }" +
      "</style>" +
      '<div id="breathing"><lf-chart id="spin" data-height="120"><pre>\n' +
      '{ ariaLabel: "Two teams", marks: [Plot.barY([{team: "a", n: 12},' +
      ' {team: "b", n: 19}], {x: "team", y: "n"})] }\n</pre></lf-chart></div>',
  );
  const served = await serve(source);
  const page = await openPage(
    await watchedBrowser.newPage({ nativeFrames: true }),
    served.url,
  );
  await page.evaluate(() => document.documentElement.classList.add("breathe"));

  const settle = async () => {
    // The page never reads settled, so its scrolls end, its preparations land, and
    // the held place is let go: the cap's timer (`SETTLING_MS`), then two frames.
    await scrollSettled(page);
    await rendered(page, ["preparationsSettled"]);
    await page.clock.fastForward(1500);
    await oneFrame(page);
    await oneFrame(page);
  };

  await resized(page, 390, 800);
  await settle();
  await page.evaluate(() => {
    location.hash = "read";
  });
  await settle();
  const box = (await page.locator("#read p").first().boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 5);
  await page.mouse.wheel(0, 8);
  await settle();
  await resized(page, 1200, 800);
  await settle();
  const held = await readHeading(page);
  await growAboveAndScroll(page);
  await settle();
  expect(await readHeading(page), "the script's scroll was undone").toBeLessThan(
    held - 300,
  );
  await resized(page, 390, 800);
  await settle();
  expect(await readHeading(page), "the held place came back").toBeLessThan(held - 300);
});
