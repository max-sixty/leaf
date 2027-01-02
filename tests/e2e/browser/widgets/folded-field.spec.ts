/** Words half typed in a field a widget draws only once its form is open: a reload leaves
 *  them with the widget while it stands, and moves them to the page's comment once it or
 *  its verb is gone. Resume writing brings them to the page's comment where no form is
 *  open to take them. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import {
  openThreads,
  pressKeys,
  storedDrafts,
  storedDraftText,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import {
  expectPanelSays,
  holdRoutes,
  openPage,
  panelMenu,
  waitUntilReady,
} from "../../harness/waits.ts";
import { fieldPress, readCaret } from "../drafts/helpers.ts";

const DRAFT = "widget:answer:ask";
const WORDS = "Because the old one leaks";
const PAGE = (opens: string) =>
  leafPage(
    "Roof",
    `<h1 id="t">Roof</h1><p>Say why.</p><lf-folded id="ask" opens="${opens}"></lf-folded>`,
  );

async function halfTyped(page: Page, serve: ServeFixture, dir: string, opens: string) {
  const pageFilesDir = path.join(dir, "folded");
  fs.mkdirSync(path.join(pageFilesDir, "widgets"), { recursive: true });
  fs.writeFileSync(
    path.join(pageFilesDir, "registry.json"),
    JSON.stringify({
      "lf-folded": {
        description: "An answer behind a button.",
        attributes: {
          properties: { opens: { enum: ["shut", "kept"] } },
          required: ["id", "opens"],
        },
        content: "empty",
        verbs: { answer: { record: { attr: "opens" } } },
      },
    }),
  );
  fs.writeFileSync(
    path.join(pageFilesDir, "widgets/lf-folded.js"),
    widgetFixture("folded-answer"),
    "utf8",
  );
  const served = await serve(PAGE(opens), { pageFilesDir });
  await openPage(page, served.baseUrl);
  await page.locator("#ask button").first().click();
  await field(page).click();
  await page.keyboard.type(WORDS);
  await expect.poll(() => storedDraftText(page, DRAFT)).toBe(WORDS);
  return served;
}

const field = (page: Page) => page.locator("#ask leaf-text");
const comment = (page: Page) => page.locator('.lf-fp-field leaf-text[name="comment"]');

async function reloaded(page: Page) {
  await page.reload();
  await waitUntilReady(page);
}
/** Publishes a version the tab hears nothing of before it reloads onto it. */
async function publishUnheard(page: Page, publish: () => Promise<unknown>) {
  let held = true;
  await page.route("**/api/state*", (route) => (held ? undefined : route.continue()));
  await publish();
  held = false;
  await reloaded(page);
}
async function inComment(page: Page) {
  await expect(comment(page)).toBeFocused();
  await expect(comment(page)).toHaveJSProperty("value", WORDS);
  expect(await readCaret(comment(page))).toEqual([WORDS.length, WORDS.length]);
  await expect(page.locator(".lf-live")).toHaveText(
    "Draft moved to the page’s comment box",
  );
  expect(await storedDraftText(page, DRAFT)).toBeNull();
}

test("a reload that shuts a widget's form leaves its words with the widget", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await halfTyped(page, serve, isolatedSession.dir, "shut");
  await reloaded(page);
  await expectPanelSays(page, "Draft kept");
  expect(Object.keys(await storedDrafts(page))).toEqual([DRAFT]);
  await expect(comment(page)).toHaveJSProperty("value", "");
  await page.locator("#ask button").first().click();
  await expect(field(page)).toHaveJSProperty("value", WORDS);
});

test("words a widget no longer shows are listed with the user's drafts", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await halfTyped(page, serve, isolatedSession.dir, "shut");
  const mark = page.locator(".lf-fp-icon");
  const write = page.locator("#ask button").first();
  const row = page.locator(`.lf-fp-draft[data-lf-draft="${DRAFT}"]`);
  await expect(mark).not.toHaveAccessibleName(/draft/);

  await write.click();
  await expect(field(page)).toHaveCount(0);
  await expect(mark).toHaveAccessibleName(/1 draft unsent/);
  await write.click();
  await expect(field(page)).toHaveJSProperty("value", WORDS);
  await expect(mark).not.toHaveAccessibleName(/draft/);

  await page.locator("h1").click();
  await reloaded(page);
  await expectPanelSays(page, `Draft “${WORDS}”`);
  await expect(mark).toHaveAccessibleName(/1 draft unsent/);
  await openThreads(page);
  await expect(row).toContainText(WORDS);
  await expect(row).not.toContainText("Not on the page");
  await row.click();
  await expect(comment(page)).toBeFocused();
  await expect(comment(page)).toHaveJSProperty("value", WORDS);
  await expect(mark).not.toHaveAccessibleName(/draft/);
});

test("words in a field a shut disclosure hides are listed, and a press opens it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Roof",
      `<h1 id="t">Roof</h1><details id="more" open><summary>Which one?</summary>
<lf-group id="roof"><h2>Which roof?</h2><lf-options id="ask"><lf-option id="slate">Slate</lf-option><lf-option id="tile">Tile</lf-option></lf-options></lf-group></details>`,
    ),
  );
  await openPage(page, served.url);
  const mark = page.locator(".lf-fp-icon");
  const fold = page.locator("#more > summary");
  await field(page).click();
  await page.keyboard.type(WORDS);
  await expect.poll(() => storedDraftText(page, "widget:choose:ask")).toBe(WORDS);
  await expect(mark).not.toHaveAccessibleName(/draft/);
  await fold.click();
  await expect(mark).toHaveAccessibleName(/1 draft unsent/);
  await fold.click();
  await expect(mark).not.toHaveAccessibleName(/draft/);
  await fold.click();
  await reloaded(page);
  await expect(page.locator("#more[open]")).toHaveCount(0);
  await expect(mark).toHaveAccessibleName(/1 draft unsent/);
  await openThreads(page);
  const row = page.locator('.lf-fp-draft[data-lf-draft="widget:choose:ask"]');
  await expect(row).toContainText(WORDS);
  await row.click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveJSProperty("value", WORDS);
  await expect(mark).not.toHaveAccessibleName(/draft/);
});

test("resume writing brings a shut form's words to the page's comment", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await halfTyped(page, serve, isolatedSession.dir, "shut");
  await reloaded(page);
  await expectPanelSays(page, "Draft kept");
  await pressKeys(page, "g", "i");
  await inComment(page);
});

test("an answer to a question since closed stays with it until the user asks for it", async ({
  page,
  serve,
}) => {
  const question = (noOther: string) =>
    leafPage(
      "Trip",
      `<h1>Trip</h1><lf-group id="q"><h2>Where to?</h2><lf-options id="where" ${noOther}><lf-option id="north">North</lf-option><lf-option id="south">South</lf-option></lf-options></lf-group>`,
    );
  const draft = "widget:choose:where";
  const served = await serve(question(""));
  await openPage(page, served.baseUrl);
  await page.locator("#where leaf-text").click();
  await page.keyboard.type(WORDS);
  await expect.poll(() => storedDraftText(page, draft)).toBe(WORDS);
  await publishUnheard(page, () => served.publish(2, question("no-other"), "close"));
  await expect(page.locator("#where leaf-text")).toHaveCount(0);
  await expectPanelSays(page, "Draft kept");
  expect(await storedDraftText(page, draft)).toBe(WORDS);
  await fieldPress(page).click();
  await inComment(page);
  expect(await storedDraftText(page, draft)).toBeNull();
});

test("the menu's Resume writing brings them there by finger", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await halfTyped(page, serve, isolatedSession.dir, "shut");
  await reloaded(page);
  await expectPanelSays(page, "Draft kept");
  const menu = await panelMenu(page, { touch: true });
  await menu.locator(".lf-fp-item", { hasText: "Resume writing" }).tap();
  await inComment(page);
  await page.close();
});

test("resume writing with the form open goes to its field", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await halfTyped(page, serve, isolatedSession.dir, "shut");
  await page.locator("h1").click();
  await pressKeys(page, "g", "i");
  await expect(field(page)).toBeFocused();
  expect(await storedDraftText(page, DRAFT)).toBe(WORDS);
});

test("a widget that opens on its kept words has the user back in them after a reload", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await halfTyped(page, serve, isolatedSession.dir, "kept");
  await reloaded(page);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(" again");
  await expect(field(page)).toHaveJSProperty("value", `${WORDS} again`);
});

for (const gone of ["widget", "verb"])
  test(`a reload moves words whose ${gone} is gone to the page's comment`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await halfTyped(page, serve, isolatedSession.dir, "shut");
    if (gone === "verb") {
      const registry = path.join(served.pageDir, "page/registry.json");
      fs.writeFileSync(
        registry,
        fs.readFileSync(registry, "utf8").replace('"answer"', '"reply"'),
      );
    }
    await publishUnheard(page, () =>
      served.publish(
        2,
        gone === "verb"
          ? PAGE("shut").replace("Say why.", "Say more.")
          : PAGE("shut").replace(/<lf-folded.*<\/lf-folded>/, ""),
        "drop",
      ),
    );
    await expect(page.locator("#ask")).toHaveCount(gone === "verb" ? 1 : 0);
    await inComment(page);
  });

test("undo of a discard brings the words to the page's comment where the form has shut", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await halfTyped(page, serve, isolatedSession.dir, "shut");
  await page.locator("#ask button", { hasText: "Discard" }).click();
  await expect(field(page)).toHaveCount(0);
  await pressKeys(page, "ControlOrMeta+z");
  await inComment(page);
});

test("undo of a discard puts the user back in a field that stands while its draft holds words", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await halfTyped(page, serve, isolatedSession.dir, "kept");
  await page.locator("#ask button", { hasText: "Discard" }).click();
  await expect(field(page)).toHaveCount(0);
  await pressKeys(page, "ControlOrMeta+z");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveJSProperty("value", WORDS);
  await expect(comment(page)).toHaveJSProperty("value", "");
});

test("resume writing pressed before the widget has drawn leaves its words there", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await halfTyped(page, serve, isolatedSession.dir, "kept");
  await holdRoutes(page, "**/widgets/lf-folded.js*", async (held) => {
    await page.reload({ waitUntil: "commit" });
    await held;
    await expect(page.locator("#ask[inert]")).toHaveCount(1);
    await expect(comment(page)).toBeVisible();
    await pressKeys(page, "g", "i");
    await expectPanelSays(page, "Draft kept");
    expect(Object.keys(await storedDrafts(page))).toEqual([DRAFT]);
  });
  await waitUntilReady(page);
  await expect(field(page)).toHaveJSProperty("value", WORDS);
});
