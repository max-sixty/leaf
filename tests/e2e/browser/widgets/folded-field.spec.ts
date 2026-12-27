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
import { openPage, told, waitUntilReady } from "../../harness/waits.ts";
import { expectPanelSays, press, storedDraftText } from "../drafts/helpers.ts";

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
  await expectPanelSays(page, "Your words are kept here");
  await standInWidget(page);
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
