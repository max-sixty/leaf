/** Words half typed in a field a widget draws only once its form is open: they stay the
 *  widget's while it stands on the page, over a reload that shuts the form, and join the
 *  page's comment only once it is gone. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { storedDrafts } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { openPage, panelSettled, told, waitUntilReady } from "../../harness/waits.ts";
import { panelMenuAt } from "../floating-panel/helpers.ts";
import {
  expectPanelSays,
  fieldPress,
  press,
  storedDraftText,
} from "../drafts/helpers.ts";

const DRAFT = "widget:answer:ask";
const DESKTOP = { viewport: { width: 1280, height: 800 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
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
          properties: { opens: { enum: ["shut", "kept", "never"] } },
          required: ["id", "opens"],
        },
        content: "empty",
        verbs: { answer: { record: { attr: "opens" } } },
      },
    }),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, "tests/fixtures/widgets/folded-answer.js"),
    path.join(pageFilesDir, "widgets/lf-folded.js"),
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

async function standInWidget(page: Page) {
  expect(Object.keys(await storedDrafts(page))).toEqual([DRAFT]);
  await expect(comment(page)).toHaveJSProperty("value", "");
  await page.locator("#ask button").first().click();
  await expect(field(page)).toHaveJSProperty("value", WORDS);
}

test("a reload that shuts a widget's form leaves its words with the widget", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await halfTyped(page, serve, isolatedSession.dir, "shut");
  await page.reload();
  await waitUntilReady(page);
  await expect(field(page)).toHaveCount(0);
  await standInWidget(page);
});

test("a widget that opens on its kept words has the user back in them after a reload", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await halfTyped(page, serve, isolatedSession.dir, "kept");
  await page.reload();
  await waitUntilReady(page);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(" again");
  await expect(field(page)).toHaveJSProperty("value", `${WORDS} again`);
});

test("resume writing goes to the widget whose form is shut", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await halfTyped(page, serve, isolatedSession.dir, "shut");
  await page.locator("#ask button").first().click();
  await expect(field(page)).toHaveCount(0);
  await page.locator("h1").click();
  await press(page, "g", "i");
  await expectPanelSays(page, "Words kept here");
  await expect(fieldPress(page)).toHaveText("Move to a comment");
  await standInWidget(page);
  await expect(fieldPress(page)).toHaveCount(0);
});

for (const by of ["mouse", "finger"] as const)
  test(`words of a widget that offers no field move to a comment by ${by}`, async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    const page = await browser.newPage(by === "finger" ? PHONE : DESKTOP);
    // The notice's time never runs out, so a slow machine still finds its press.
    await page.addInitScript((time) => {
      const later = setTimeout;
      window.setTimeout = ((run: TimerHandler, after?: number, ...rest: unknown[]) =>
        after === time ? 0 : later(run, after, ...rest)) as typeof setTimeout;
    }, 4000);
    const served = await halfTyped(page, serve, isolatedSession.dir, "shut");
    if (by === "finger") {
      const menu = await panelMenuAt(page, undefined, { touch: true });
      await menu.locator(".lf-fp-item", { hasText: "Fold to the icon" }).tap();
      await panelSettled(page, false);
    }
    await served.publish(2, PAGE("never"), "answer");
    await openPage(page, served.baseUrl);
    await expect(page.locator("#ask")).toHaveText("Answered");
    const move = fieldPress(page);
    if (by === "finger") {
      const go = await panelMenuAt(page, "navigate", { touch: true });
      await go.locator(".lf-fp-item", { hasText: "Resume writing" }).tap();
      await expect(page.locator(".lf-fp-peek")).toHaveText("Words kept here");
      await page.locator(".lf-fp-icon").tap();
      await move.tap();
    } else {
      await press(page, "g", "i");
      await expectPanelSays(page, "Words kept here");
      expect(await storedDraftText(page, DRAFT)).toBe(WORDS);
      await move.click();
    }
    await expect(comment(page)).toBeFocused();
    await expect(comment(page)).toHaveJSProperty("value", WORDS);
    expect(await storedDraftText(page, DRAFT)).toBeNull();
    await page.close();
  });

test("words of a widget a new version drops join the page's comment", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await halfTyped(page, serve, isolatedSession.dir, "shut");
  await page.locator("#ask button").first().click();
  await served.publish(
    2,
    PAGE("shut").replace(/<lf-folded.*<\/lf-folded>/, ""),
    "drop",
  );
  await told(page);
  await expect(page.locator("#ask")).toHaveCount(0);
  await press(page, "g", "i");
  await expect(comment(page)).toHaveJSProperty("value", WORDS);
  expect(await storedDraftText(page, DRAFT)).toBeNull();
});

test("words of a verb the widget no longer has join the page's comment", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await halfTyped(page, serve, isolatedSession.dir, "shut");
  await page.locator("#ask button").first().click();
  const registry = path.join(served.pageDir, "page/registry.json");
  fs.writeFileSync(
    registry,
    fs.readFileSync(registry, "utf8").replace('"answer"', '"reply"'),
  );
  await served.publish(2, PAGE("shut").replace("Say why.", "Say more."), "rename");
  await openPage(page, served.baseUrl);
  await expect(page.locator("#ask")).toHaveCount(1);
  await press(page, "g", "i");
  await expect(comment(page)).toHaveJSProperty("value", WORDS);
  expect(await storedDraftText(page, DRAFT)).toBeNull();
});

test("the notice of kept words stands whole beside its press on a phone", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const page = await browser.newPage(PHONE);
  await halfTyped(page, serve, isolatedSession.dir, "shut");
  await page.reload();
  await waitUntilReady(page);
  await expect(fieldPress(page)).toHaveText("Move to a comment");
  const words = page.locator(".lf-fp-field").getByText("Words kept here");
  await expect(words).toBeVisible();
  const end = await words.evaluate((el) => {
    const said = document.createRange();
    said.selectNodeContents(el);
    return said.getBoundingClientRect().right;
  });
  expect(end).toBeLessThanOrEqual((await fieldPress(page).boundingBox())!.x);
  await page.close();
});

test("resume writing with the form open goes to its field", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await halfTyped(page, serve, isolatedSession.dir, "shut");
  await page.locator("h1").click();
  await press(page, "g", "i");
  await expect(field(page)).toBeFocused();
  expect(await storedDraftText(page, DRAFT)).toBe(WORDS);
});
