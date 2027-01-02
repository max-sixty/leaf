/** Playback, the view of the last half minute that About this page leads to
 *  (`browser/runtime/panel/page-views/playback.ts`): it ends where the page did, there and
 *  in the file, and no secret is in it. */
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import type { Locator, Page, TestInfo } from "playwright/test";
import type * as Recorder from "../../in_page/recorder.ts";
import { pageComment } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, panelControl, sending } from "../harness/waits.ts";
import { drainBrowserErrors } from "../harness/watches.ts";

const recorder = inPage<typeof Recorder>("tests/in_page/recorder.js");

const PLAN = leafPage(
  "Plan",
  '<h1 id="plan">Plan</h1>' +
    '<lf-group id="day" label="Which day?"><h2 id="day-h">Which day?</h2>' +
    '<lf-options id="days"><lf-option id="monday" label="Monday">Monday</lf-option>' +
    '<lf-option id="tuesday" label="Tuesday">Tuesday</lf-option></lf-options></lf-group>' +
    '<p>The plan’s picture <img id="picture" alt="A square" width="9" height="9" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></p>' +
    '<button id="more" popovertarget="notes">Notes</button>' +
    '<div id="notes" popover>After the standup</div>',
);

const stageOf = (page: Page) => page.frameLocator('iframe[title="The page as it was"]');
async function openPlayback(page: Page) {
  await (await panelControl(page, "about")).click();
  await page
    .getByRole("dialog", { name: "About this page", exact: true })
    .getByRole("button", { name: "Playback", exact: true })
    .click();
  const window = page.getByRole("dialog", { name: "This page", exact: true });
  await expect(window.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  return window;
}

async function download(page: Page, testInfo: TestInfo) {
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download", exact: true }).click(),
  ]);
  const file = testInfo.outputPath("playback.html");
  await saved.saveAs(file);
  // Chromium and WebKit say the one as a picture is drawn in a frame that may run no
  // script, and Firefox the other of the empty document each picture is drawn in.
  drainBrowserErrors(page, "Blocked script execution", "This page is in Quirks Mode");
  return file;
}

/** What a downloaded file holds, its recording read out of its base64. */
const held = (file: string) =>
  fs
    .readFileSync(file, "utf8")
    .replace(/base64,([\w+/=]+)/g, (_, bytes) =>
      Buffer.from(bytes, "base64").toString("latin1"),
    );

// What the gestures below did, met again on the way back from where they left the page.
async function expectPlan(page: Page) {
  const stage = stageOf(page);
  const time = page.getByLabel("Time");
  let at = Number(await time.getAttribute("max"));
  // A slow machine takes longer over the gestures, and as many steps back.
  const step = 100 * Math.ceil(at / 10_000);
  await time.fill(String(at));
  await expect(stage.locator("#tuesday")).toHaveAttribute("selected", "");
  const backTo = async (shown: Locator) => {
    while (at > 0 && !(await shown.isVisible())) await time.fill(String((at -= step)));
    expect(at).toBeGreaterThan(0);
  };
  // Opening the menu closed it.
  await backTo(stage.locator("#notes"));
  await backTo(stage.locator("leaf-text", { hasText: "Why not Fri" }).first());
  await time.fill("0");
  await expect(stage.locator("#tuesday")).not.toHaveAttribute("selected", "");
  await expect(stage.getByText("Why not Fri")).toHaveCount(0);
  await expect(stage.locator("#notes")).toBeHidden();
}

test(
  "a pick, the words of a comment as they were typed and a popover play back, here and from the file",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve, watchedBrowser }, testInfo) => {
    await page.route("**/square.svg", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
      }),
    );
    const served = await serve(PLAN);
    await openPage(page, served.baseUrl);
    await recorder.call("recording", page);
    await sending(page, "pick", () => page.locator("#tuesday").click());
    const box = await pageComment(page);
    await box.pressSequentially("Why not Friday?");
    await sending(page, "comment", () => page.keyboard.press("ControlOrMeta+Enter"));
    await page.locator("#picture").evaluate((picture: HTMLImageElement) => {
      picture.src = "/square.svg";
    });
    await page.locator("#more").click();
    await expect(page.locator("#notes")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator("#more").click();
    const logged = (await served.readEvents()).length;

    const window = await openPlayback(page);
    await expectPlan(page);
    await expect(window.getByText("Why not Friday?", { exact: true })).toBeVisible();
    await window.getByRole("button", { name: "Play", exact: true }).click();
    await expect(
      window.getByRole("button", { name: "Pause", exact: true }),
    ).toBeVisible();
    await expect(
      window.getByRole("button", { name: "Play", exact: true }),
    ).toBeVisible();
    // Playing it did none of it again.
    expect((await served.readEvents()).length).toBe(logged);

    const alone = await (await watchedBrowser.unwatched.newContext()).newPage();
    const asked: string[] = [];
    alone.on("request", (request) => asked.push(new URL(request.url()).protocol));
    const file = await download(page, testInfo);
    // Nothing in its styles names a file it would have to ask for.
    expect(fs.readFileSync(file, "utf8")).not.toMatch(/url\(\\*["']?\//);
    await alone.goto(pathToFileURL(file).href);
    await expectPlan(alone);
    await alone.getByLabel("Time").press("End");
    await expect(stageOf(alone).locator("#picture")).toHaveAttribute("src", /^data:/);
    expect(asked.filter((protocol) => protocol.startsWith("http"))).toEqual([]);
    await alone.context().close();
  },
);

test(
  "a recording never holds a secret, or the key to the user's pages",
  { tag: "@firefox" },
  async ({ page, serve }, testInfo) => {
    const served = await serve(
      leafPage(
        "Keys",
        '<h1 id="keys">Keys</h1><input id="name" aria-label="Name">' +
          '<input id="token" type="password" aria-label="Token">' +
          '<textarea id="code" autocomplete="one-time-code" aria-label="Code">sent-in</textarea>' +
          '<input id="card" autocomplete="cc-number" aria-label="Card">' +
          '<img alt="Not chosen yet" src=""><p id="link">The link</p>',
      ),
    );
    await openPage(page, served.baseUrl);
    const token = page.getByLabel("Token");
    await page.getByLabel("Code").fill("");
    await recorder.call("recording", page);
    await page.getByLabel("Name").pressSequentially("plainwords");
    await page.getByLabel("Card").pressSequentially("41111111");
    await token.pressSequentially("hunter2");
    await token.evaluate((field: HTMLInputElement) => {
      field.type = "text";
    });
    await token.press("End");
    await token.pressSequentially("plugh");
    const { origin, searchParams } = new URL(served.baseUrl);
    // As About this page shows it.
    await page.locator("#link").evaluate((words, link) => {
      words.textContent = link;
    }, served.baseUrl);

    await openPlayback(page);
    const file = held(await download(page, testInfo));
    expect(file).toContain("plainwords");
    const typed = ["hunter2", "plugh", "41111111", "sent-in"];
    for (const secret of [...typed, searchParams.get("t")!, origin])
      expect(file.includes(secret), secret).toBe(false);
  },
);

test(
  "a recording leaves out what a frame of the page's origin holds, secrets and all",
  { tag: "@firefox" },
  async ({ page, serve }, testInfo) => {
    const served = await serve(
      leafPage(
        "Form",
        '<h1 id="form">Form</h1><iframe title="The form" srcdoc="<p>written-in</p>"></iframe>',
      ),
    );
    await openPage(page, served.baseUrl);
    await recorder.call("recording", page);
    await openPlayback(page);
    await expect(stageOf(page).getByTitle("The form")).toBeVisible();
    expect(held(await download(page, testInfo))).not.toContain("written-in");
    // Chromium's context never closes while Playback draws an empty frame.
    await page.keyboard.press("Escape");
    await expect(page.getByTitle("The page as it was")).toHaveCount(0);
  },
);

test("a recording opens at the last half minute, and holds nothing it doesn't play", async ({
  page,
  serve,
}, testInfo) => {
  const served = await serve(
    leafPage(
      "Words",
      '<h1 id="words">Words</h1><p id="p">one</p>' +
        '<input type="password" aria-label="Token" value="written-in">',
    ),
  );
  await page.clock.install();
  await openPage(page, served.baseUrl);
  await recorder.call("recording", page);
  // The pictures from here on are of a field emptied of what it was written with.
  await page.getByLabel("Token").fill("");
  const shown = page.locator("#p");
  const say = (words: string) =>
    shown.evaluate((p, words) => (p.textContent = words), words);
  for (const words of ["two", "three", "four"]) {
    await say(`${words} words`);
    await page.clock.runFor(40_000);
  }
  await say("five words");
  await page.clock.runFor(1_000);

  const window = await openPlayback(page);
  const time = window.getByLabel("Time");
  const played = stageOf(page).locator("#p");
  await expect(played).toHaveText("four words");
  await time.press("End");
  await expect(played).toHaveText("five words");
  // What it holds from before the half minute plays too.
  await time.press("Home");
  const first = await played.textContent();
  const file = fs.readFileSync(await download(page, testInfo), "utf8");
  for (const words of ["two words", "three words"])
    expect(file.includes(words), words).toBe(words === first);
  expect(file).not.toContain("written-in");

  // From its end, which may fall between the slider's steps, it plays from the start.
  await time.press("End");
  await window.getByRole("button", { name: "Play", exact: true }).click();
  await expect(played).toHaveText(first!);
  // Playing draws further pictures, which Firefox warns of as it did the first.
  drainBrowserErrors(page, "Blocked script execution", "This page is in Quirks Mode");
});
