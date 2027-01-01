/** The last half minute, played back: it ends where the page did, in the page and in the
 *  file, and no secret is in it. What the window keeps is
 *  `tests/runtime/recording-window.test.mjs`. */
import { pathToFileURL } from "node:url";
import type { FrameLocator, Page } from "playwright/test";
import type * as Playback from "../../in_page/playback.ts";
import { boxOf, pageComment } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, sending } from "../harness/waits.ts";
import { drainBrowserErrors } from "../harness/watches.ts";

const playback = inPage<typeof Playback>("tests/in_page/playback.js");

const PLAN = leafPage(
  "Plan",
  '<h1 id="plan">Plan</h1>' +
    '<lf-group id="day" label="Which day?"><h2 id="day-h">Which day?</h2>' +
    '<lf-options id="days"><lf-option id="monday" label="Monday">Monday</lf-option>' +
    '<lf-option id="tuesday" label="Tuesday">Tuesday</lf-option></lf-options></lf-group>' +
    '<button id="more" popovertarget="notes">Notes</button>' +
    '<div id="notes" popover>After the standup</div>',
);

const strip = (page: Page, row: string) =>
  page.locator(`.lf-playback-row[data-lf-row="${row}"] .lf-playback-mark`);
const timeOf = (page: Page) => page.getByLabel("Time");
const stageOf = (page: Page): FrameLocator =>
  page.frameLocator('.lf-playback-stage[data-lf-state="ready"] iframe');

// Where the gestures below leave the page, and where they found it.
async function expectEnd(page: Page) {
  const stage = stageOf(page);
  const time = timeOf(page);
  const end = Number(await time.getAttribute("max"));
  await time.fill(String(end));
  await expect(stage.locator("#tuesday")).toHaveAttribute("selected", "");
  await expect(stage.locator("#notes")).toBeVisible();
  // The thread the comment opened stood until the press on Notes.
  let at = end;
  while (at > 0 && (await stage.getByText("Why not Friday?").count()) === 0)
    await time.fill(String((at -= 100)));
  expect(at).toBeGreaterThan(0);
  await time.fill("0");
  await expect(stage.locator("#tuesday")).not.toHaveAttribute("selected", "");
  await expect(stage.getByText("Why not Friday?")).toHaveCount(0);
  await expect(stage.locator("#notes")).toBeHidden();
}

test(
  "a pick, a typed comment and a popover play back to the same end, here and from the file",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve, watchedBrowser }, testInfo) => {
    const served = await serve(PLAN);
    await openPage(page, served.baseUrl);
    await playback.call("recording", page);
    await sending(page, "pick", () => page.locator("#tuesday").click());
    const box = await pageComment(page);
    await box.pressSequentially("Why not Friday?");
    await sending(page, "comment", () => page.keyboard.press("ControlOrMeta+Enter"));
    await expect(page.getByText("Why not Friday?").first()).toBeVisible();
    await page.locator("#more").click();
    await expect(page.locator("#notes")).toBeVisible();
    const logged = (await served.readEvents()).length;

    await playback.call("openPlayback", page);
    await expectEnd(page);
    await expect(
      strip(page, "keys").filter({ hasText: "Why not Friday?" }),
    ).toBeVisible();
    await expect(strip(page, "leaf")).toHaveCount(2);

    // Space plays from wherever the user is in it, and plays to the end.
    await page.keyboard.press("Space");
    await expect(
      page.getByRole("button", { name: "Pause", exact: true }),
    ).toBeVisible();
    await expect(stageOf(page).locator("#notes")).toBeVisible();
    await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
    // Playing it did none of it again.
    expect((await served.readEvents()).length).toBe(logged);

    // WebKit says so each time anything acts in a frame that may run no script.
    drainBrowserErrors(page, "Blocked script execution");

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download", exact: true }).click(),
    ]);
    const file = testInfo.outputPath("playback.html");
    await download.saveAs(file);
    const alone = await (await watchedBrowser.unwatched.newContext()).newPage();
    const asked: string[] = [];
    alone.on("request", (request) => asked.push(new URL(request.url()).protocol));
    await alone.goto(pathToFileURL(file).href);
    await expectEnd(alone);
    expect(asked.filter((protocol) => protocol.startsWith("http"))).toEqual([]);
    // The file brings the strip's look: the playhead's lane runs beside every row.
    const row = await boxOf(alone.locator(".lf-playback-row").first());
    const lane = await boxOf(timeOf(alone));
    expect(lane.height).toBeGreaterThan(3 * row.height);
    expect(lane.width).toBeGreaterThan(alone.viewportSize()!.width / 2);
    await alone.context().close();
  },
);

test(
  "a recording never holds a secret, or the key to the user's pages",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Keys",
        '<h1 id="keys">Keys</h1><input id="name" aria-label="Name">' +
          '<input id="token" type="password" aria-label="Token" value="written-in">' +
          '<input id="card" autocomplete="cc-number" aria-label="Card">' +
          '<p id="link">The link</p>',
      ),
    );
    await openPage(page, served.baseUrl);
    await playback.call("recording", page);
    await page.getByLabel("Name").pressSequentially("plainwords");
    await page.getByLabel("Card").pressSequentially("41111111");
    const token = page.getByLabel("Token");
    await token.fill("");
    await token.pressSequentially("hunter2");
    await token.evaluate((field: HTMLInputElement) => {
      field.type = "text";
    });
    await token.press("End");
    await token.pressSequentially("plugh");
    const key = new URL(served.baseUrl).searchParams.get("t")!;
    // As About this page shows it.
    await page.locator("#link").evaluate((words, link) => {
      words.textContent = link;
    }, served.baseUrl);

    const taken = await playback.call("takenText", page);
    expect(taken).toContain("plainwords");
    for (const secret of ["hunter2", "plugh", "41111111", "written-in", key])
      expect(taken).not.toContain(secret);
  },
);
