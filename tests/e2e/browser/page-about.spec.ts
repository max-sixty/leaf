/** About this page says what a user pastes to tell of a fault, and nothing private. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import { overPlainHttp, pastePngFromClipboard } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, type ServedPage } from "../harness/serve.ts";
import {
  allowClipboard,
  compose,
  contentFrameOf,
  copiedText,
  openPage,
  panelControl,
  panelMenu,
  panelView,
  putPreviewAway,
  refuse,
  tabOnto,
} from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";
import { claimPage } from "./margin/helpers.ts";

const ENGINES = { tag: ["@firefox", "@webkit"] };
const PRICES = '<h1>Prices</h1><p id="rye">A rye loaf is £4.</p>';
const WIDE = `${PRICES}<div style="width:1508px">The week’s bakes</div>`;

const OPENING = [
  /^Leaf: ([0-9a-f]{12}, )?(\d{1,2} \w+ \d{4}, )?protocol \d+\.\d+$/,
  /^Browser: (Chrome|Firefox|Safari) \d+ on (Linux|macOS|Windows), 1200 × 900 window, light, mouse$/,
  /^Page: r1$/,
  /^Packages: reading, diff$/,
];

const dialogOf = (page: Page) =>
  page.getByRole("dialog", { name: "About this page", exact: true });

async function openAbout(page: Page): Promise<Locator> {
  await (await panelControl(page, "about")).click();
  await expect(dialogOf(page)).toBeVisible();
  return dialogOf(page);
}

// WebKit lets no script read the clipboard, so there the copy is pasted.
async function expectCopied(control: Locator, text: string): Promise<void> {
  const context = control.page().context();
  if (context.browser()!.browserType().name() !== "webkit") {
    expect(await copiedText(control)).toBe(text);
    return;
  }
  await control.click();
  const paper = await context.newPage();
  await paper.setContent("<textarea></textarea>");
  const words = paper.locator("textarea");
  await expect(async () => {
    await words.fill("");
    await words.press("ControlOrMeta+v");
    expect(await words.inputValue()).toBe(text);
  }).toPass();
  await paper.close();
}

const diagnosticsOf = (about: Locator) => about.locator("details dl");
const foldOf = (about: Locator) => about.locator("summary", { hasText: "Diagnostics" });

async function unfoldDiagnostics(about: Locator): Promise<Locator> {
  if (!(await diagnosticsOf(about).isVisible())) await foldOf(about).click();
  await expect(diagnosticsOf(about)).toBeVisible();
  return diagnosticsOf(about);
}

// The diagnostics' lines, which the dialog shows as facts, copies, and fills an issue with.
async function diagnosticsIn(about: Locator): Promise<string[]> {
  const facts = (await unfoldDiagnostics(about)).locator(":scope > div");
  const lines = await facts.evaluateAll((all) =>
    all.map((fact) =>
      [...fact.children].map((part) => (part as HTMLElement).innerText).join(": "),
    ),
  );
  const copied = lines.join("\n");
  await allowClipboard(about.page().context());
  await expectCopied(
    about.getByRole("button", { name: "Copy diagnostics", exact: true }),
    copied,
  );
  const link = about.getByRole("link", { name: "Open an issue", exact: true });
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noreferrer");
  const issue = new URL((await link.getAttribute("href"))!);
  expect(issue.origin + issue.pathname).toBe(
    "https://github.com/max-sixty/leaf/issues/new",
  );
  expect(issue.searchParams.get("body")).toBe(
    `What happened, and what did you expect? Paste a screenshot if you can.\n\n\n\`\`\`\n${copied}\n\`\`\``,
  );
  return lines;
}

async function refuseAnImage(page: Page): Promise<void> {
  await page.route("**/api/media", refuse);
  await compose(page, "#rye");
  await pastePngFromClipboard(page, 8, 8);
  await expect(
    page.locator(".lf-anchored-comment-box .lf-compose-error"),
  ).toContainText("Image not added");
  await page.keyboard.press("Escape");
}

const raise = (page: Page, words: string) =>
  page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent("lf-error", { detail })),
    words,
  );

test(
  "a wide page that refused an image says both",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(leafPage("Bakery prices", WIDE), { packages: ["diff"] });
    await openPage(page, served.url);
    await refuseAnImage(page);
    const past = await page.evaluate(() => {
      scrollTo({ left: 1e6, behavior: "instant" });
      const end = scrollX;
      scrollTo({ left: 0, behavior: "instant" });
      return end;
    });
    expect(past).toBeGreaterThan(0);

    // An error is what brings the user here, so it shows without a press.
    const about = await openAbout(page);
    await expect(diagnosticsOf(about)).toBeVisible();
    await expect(diagnosticsOf(about)).toContainText("Image not added");
    const lines = await diagnosticsIn(about);
    expect(lines).toHaveLength(6);
    for (const [at, line] of OPENING.entries()) expect(lines[at]).toMatch(line);
    expect(lines[4]).toMatch(/^Error at \d\d:\d\d: Image not added — \S.*$/);
    expect(lines[5]).toBe(`Too wide: ${past} px past the window`);
  },
);

test(
  "a small dark window's diagnostics are true and can be read to their end",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    const inner =
      '<div style="overflow-x:auto"><p style="width:3000px">Rolls</p></div>';
    const served = await serve(leafPage("Bakery prices", PRICES + inner));
    await openPage(page, served.url);
    for (let at = 1; at <= 7; at++)
      await raise(page, `Loaf ${at} not saved${" yet".repeat(30)}`);
    await page.setViewportSize({ width: 700, height: 340 });

    const about = await openAbout(page);
    const diagnostics = await unfoldDiagnostics(about);
    await expect(diagnostics).toContainText(", 700 × 340 window, dark, mouse");
    await diagnostics
      .getByText("2 not listed", { exact: true })
      .scrollIntoViewIfNeeded();
    await expect(
      diagnostics.getByText("2 not listed", { exact: true }),
    ).toBeInViewport();
    expect(
      await diagnostics.evaluate((el) => [
        el.scrollHeight - el.clientHeight,
        el.scrollWidth - el.clientWidth,
      ]),
    ).toEqual([0, 0]);
    await about.getByRole("button", { name: "Copy link", exact: true }).click();
  },
);

test("the diagnostics leave out what is private", async ({
  page,
  serve,
  isolatedSession: { env },
}) => {
  const sessions = path.join(env["CLAUDE_CONFIG_DIR"]!, "sessions");
  fs.mkdirSync(sessions, { recursive: true });
  fs.writeFileSync(
    path.join(sessions, `${process.pid}.json`),
    JSON.stringify({
      pid: process.pid,
      sessionId: env["CLAUDE_CODE_SESSION_ID"],
      name: "Croissant costs",
      statusUpdatedAt: Date.now(),
      status: "idle",
    }),
  );
  const served: ServedPage = await serve(leafPage("Bakery prices", PRICES), {
    packages: ["diff"],
  });
  await claimPage(served, env);
  await openPage(page, served.url);
  await raise(page, `Copy of ${served.url} failed`);
  await raise(page, "Could not read /Users/ann lee/My Bakery/rye loaf.png: denied");
  await raise(page, "“Bakery prices” wasn’t sent to Claude’s Croissant costs");

  const about = await openAbout(page);
  const rows = about.locator("dl").first();
  const link = rows.getByRole("link");
  await expect(link).toHaveAttribute("href", await link.innerText());
  await expect(link).toContainText(served.url.split("?")[1]!);
  await expect(rows).toContainText("“Croissant costs”");
  const lines = await diagnosticsIn(about);
  expect(lines.slice(4).map((line) => line.replace(/\d\d:\d\d/, "TIME"))).toEqual([
    "Error at TIME: “(removed)” wasn’t sent to (removed)’s (removed)",
    "Error at TIME: Could not read (removed): denied",
    "Error at TIME: Copy of (removed) failed",
  ]);

  await page.keyboard.press("Escape");
  await (await panelMenu(page)).locator('[data-lf-row="errors"]').click();
  const listed = page.locator(panelView("errors")).locator(".lf-fp-error").last();
  await expectCopied(
    listed.getByRole("button", { name: /^Copy with diagnostics/ }),
    [...lines.slice(0, 4), lines[6]].join("\n"),
  );
});

test("the diagnostics copy over plain HTTP on a machine's name", async ({
  browser,
  serve,
}) => {
  const served = await serve(leafPage("Bakery prices", PRICES), { packages: ["diff"] });
  const { context, url } = await overPlainHttp(browser, served.url);
  await allowClipboard(context);
  const page = await openPage(await context.newPage(), url);
  expect(await page.evaluate(() => navigator.clipboard === undefined)).toBe(true);
  const about = await openAbout(page);
  await unfoldDiagnostics(about);
  await about.getByRole("button", { name: "Copy diagnostics", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.goto(served.url);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /^Leaf: .*\nBrowser: .*\nPage: r1\nPackages: reading, diff$/,
  );
});

test("a script's close, keyboard route, backdrop click, and going back end About this page", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Bakery prices", PRICES), { packages: [] });
  await openPage(page, served.url);

  await test.step("keyboard opens About, tabs through its controls, toggles Diagnostics, and Escape returns focus", async () => {
    await (await panelControl(page, "about")).press("Enter");
    const about = dialogOf(page);
    await expect(
      about.getByRole("button", { name: "Close About this page", exact: true }),
    ).toBeFocused();
    if (page.context().browser()!.browserType().name() !== "webkit") {
      await tabOnto(about.getByRole("button", { name: "Copy link", exact: true }));
      await putPreviewAway(page);
      const presses = ["Turn on inspector", "Copy diagnostics"].map((name) =>
        about.getByRole("button", { name, exact: true }),
      );
      for (const press of presses) await expect(press).toHaveCount(0);
      await tabOnto(foldOf(about));
      await page.keyboard.press("Enter");
      await expect(diagnosticsOf(about)).toBeVisible();
      for (const press of presses) await tabOnto(press);
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(foldOf(about)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(diagnosticsOf(about)).toBeHidden();
      await tabOnto(about.getByRole("link", { name: "Open an issue", exact: true }));
    }
    await page.keyboard.press("Escape");
    await expect(about).toHaveCount(0);
    await expect(page.locator(".lf-fp-icon")).toBeFocused();
  });

  await test.step("a script's close ends the dialog, which opens again", async () => {
    const about = await openAbout(page);
    await about.evaluate((dialog: HTMLDialogElement) => dialog.close());
    await expect(about).toHaveCount(0);
  });

  await test.step("a click on the backdrop dismisses the dialog and returns focus", async () => {
    const about = await openAbout(page);
    await page.mouse.click(2, 2);
    await expect(about).toHaveCount(0);
    await expect(page.locator(".lf-fp-icon")).toBeFocused();
  });

  await test.step("going back closes it", async () => {
    await page.evaluate(() => {
      location.hash = "first";
      location.hash = "second";
    });
    await page.waitForURL(/#second$/);
    const about = await openAbout(page);
    await page.goBack();
    await page.waitForURL(/#first$/);
    await expect(about).toHaveCount(0);
  });
});

test(
  "the inspector lists what the page does from the press that turns it on until the next",
  ENGINES,
  async ({ page, serve }) => {
    const loads: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("devtools")) loads.push(request.url());
    });
    // Words at the left, which the open inspector leaves clear.
    const loaf = '<h1>Prices</h1><p><b id="rye">A rye loaf</b> is £4.</p>';
    const served = await serve(leafPage("Bakery prices", loaf), { packages: [] });
    await openPage(page, served.url);
    const named = (name: string) =>
      dialogOf(page).getByRole("button", { name, exact: true });
    const frame = page.locator("iframe[data-effect-ui-devtools]");
    const inspector = frame.contentFrame();

    expect(loads).toEqual([]);
    // Each press leaves the dialog open, which shows what the next one does. By key, since
    // Safari moves no focus to a button the pointer presses.
    await unfoldDiagnostics(await openAbout(page));
    await named("Turn on inspector").press("Enter");
    await expect(named("Turn off inspector")).toBeFocused();
    await expect(frame).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(dialogOf(page)).toHaveCount(0);
    await inspector
      .getByRole("button", { name: "Open the Effect UI inspector" })
      .click();
    await expect(inspector.getByText("Effect UI inspector")).toBeVisible();
    // It draws only the rows in view, so the list is cut to the one looked for.
    await inspector.getByPlaceholder("Find an instance").fill("CommentField");
    const field = inspector.getByText("CommentField[comment:").first();
    await expect(field).toHaveCount(0);
    await compose(page, "#rye");
    await expect(field).toBeVisible();
    await page.keyboard.press("Escape");

    await unfoldDiagnostics(await openAbout(page));
    await named("Turn off inspector").press("Enter");
    await expect(named("Turn on inspector")).toBeFocused();
    await expect(frame).toHaveCount(0);
    await page.keyboard.press("Escape");
    await compose(page, "#rye");
  },
);

// A sample's frame takes its child page's height (host/sample.js), and the Leaf menu
// opens inside that frame, so a child a few lines tall leaves the menu a sliver of a
// view with About this page out of reach. The child takes the room the menu needs.
const MENU_ROOM = '<div style="height:24rem"></div>';

test("about in a sample keeps the words a refused copy leaves", async ({
  browserName,
  page,
  serve,
}) => {
  // Chromium's clipboard permissions policy denies the write in the sample.
  // Firefox lets the sample write, so the refusal never happens there (#10165).
  test.skip(browserName !== "chromium", "Chromium-only clipboard permissions policy");
  const served = await serve(
    leafPage(
      "Copy host",
      "<h1>Parent</h1>" +
        '<lf-sample id="practice" label="Nested page"><template id="practice-source" data-sample>' +
        `<h1>Child</h1><p>Clipboard access is restricted here.</p>${MENU_ROOM}` +
        "</template></lf-sample>",
    ),
  );
  await openPage(page, served.url);
  await allowClipboard(page.context());
  const sample = page.locator("#practice");
  await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
  const child = await contentFrameOf(sample.locator("iframe"));
  const before = await page.evaluate(() => scrollY);
  await child.locator(".lf-fp-icon").click();
  await child.getByRole("button", { name: "Menu", exact: true }).click();
  const aboutRow = child
    .locator(panelView("menu"))
    .locator('.lf-fp-item[data-lf-row="about"]');
  await expect(aboutRow).toBeVisible();
  await aboutRow.click();
  const dialog = child.getByRole("dialog", { name: "About this page", exact: true });
  const diagnostics = await unfoldDiagnostics(dialog);
  await expect(dialog.getByRole("button", { name: "Turn on inspector" })).toHaveCount(
    0,
  );
  await dialog.getByRole("button", { name: "Copy diagnostics", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: "Diagnostics not copied", exact: true }),
  ).toBeVisible();
  await consumeBrowserErrors(
    page,
    "Permissions policy violation: The Clipboard API has been blocked",
  );
  // A sample has no history of its own to look back on.
  await expect(dialog.getByText("Views", { exact: true })).toHaveCount(0);
  await diagnostics.getByText(/, protocol \d+\.\d+$/).click({ clickCount: 3 });
  expect(await child.evaluate(() => getSelection()?.toString() ?? "")).toContain(
    "protocol",
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(child.locator(".lf-fp-icon")).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(before);
});
