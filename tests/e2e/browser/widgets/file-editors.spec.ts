/** What an `lf-file-editor` does with a reader's words when a save doesn't land. */
import fs from "node:fs";
import path from "node:path";
import type { Page, Route } from "playwright/test";
import { draftsOnServer, storedDrafts } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import type { IsolatedSession } from "../../harness/session.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import {
  openPage,
  rendered,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";

const NO_ANSWER = {
  chromiumOnly: true,
  text: "Failed to load resource: net::ERR_FAILED",
} as const;
const failPost = (route: Route) =>
  route.request().method() === "POST" ? route.abort() : route.continue();

test("words a lost signal kept from the file are saved once it is back", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Notes",
      `<h1>Notes</h1><lf-file-editor id="notes" source="a"></lf-file-editor>`,
    ),
    { packages: ["file-editor"] },
  );
  const file = path.join(isolatedSession.dir, "a.md");
  fs.writeFileSync(file, "Notes.\n", "utf8");
  await served.run(["file", "bind", served.pageDir, "a", file]);
  await openPage(page, served.baseUrl);
  const status = page.locator("#notes .lf-file-editor-status");
  await page.locator("#notes .cm-line", { hasText: "Notes." }).click();
  await page.keyboard.press("End");

  await page.route("**/api/files/*", failPost);
  await page.keyboard.type(" Lost");
  await expect(status).toContainText("Not saved");
  await page.unroute("**/api/files/*", failPost);

  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => fs.readFileSync(file, "utf8")).toBe("Notes. Lost\n");
  await expect(status).toContainText("Auto-saves");
  await consumeBrowserErrors(page, NO_ANSWER);
});

test("an editor inside a read-only sample takes no typing and writes nothing to its file", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Notes",
      `<h1>Notes</h1><lf-sample id="quoted" label="an editor"><lf-file-editor id="notes" source="a"></lf-file-editor></lf-sample>`,
    ),
    { packages: ["file-editor"] },
  );
  const file = path.join(isolatedSession.dir, "a.md");
  fs.writeFileSync(file, "Notes.\n", "utf8");
  await served.run(["file", "bind", served.pageDir, "a", file]);
  await openPage(page, served.baseUrl);
  const line = page.locator("#notes .cm-line", { hasText: "Notes." });
  await expect(line).toBeVisible();

  await expect(page.locator("#notes .cm-content")).toHaveAttribute(
    "contenteditable",
    "false",
  );
  await expect(page.locator("#notes .lf-file-editor-status")).not.toContainText(
    "Auto-saves",
  );
  await line.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Typed");
  await expect(line).toHaveText("Notes.");
  expect(fs.readFileSync(file, "utf8")).toBe("Notes.\n");
});

test("a version adds a file to an open editor, and takes one with unsaved words out and back", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const version = (source: string) =>
    leafPage(
      "Notes",
      `<h1>Notes</h1><p><a id="go-a" href="#notes:a">One</a> <a id="go-b" href="#notes:b">Two</a></p>` +
        `<lf-file-editor id="notes" source="${source}"></lf-file-editor>`,
    );
  const served = await serve(version("a"), { packages: ["file-editor"] });
  const files = ["a", "b"].map((name) => {
    const at = path.join(isolatedSession.dir, `${name}.md`);
    fs.writeFileSync(at, `Notes ${name}.\n`, "utf8");
    return at;
  });
  for (const [n, name] of ["a", "b"].entries())
    await served.run(["file", "bind", served.pageDir, name, files[n]!]);
  await openPage(page, served.baseUrl);
  const line = (text: string) => page.locator("#notes .cm-line", { hasText: text });
  const status = page.locator("#notes .lf-file-editor-status");
  await line("Notes a.").click();
  await page.keyboard.press("End");
  await page.route("**/api/files/*", failPost);
  await page.keyboard.type(" Kept");
  await expect(status).toContainText("Not saved");
  await page.locator("h1").click();

  // The added file opens, and is saved as any other is.
  await served.publish(2, version("a b"), "add the second file");
  await waitForRevision(page, 2);
  await expect(line("Notes a. Kept")).toBeVisible();
  await page.locator("#go-b").click();
  await line("Notes b.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Typed");
  await expect(status).toContainText("Not saved");
  await page.locator("h1").click();

  await served.publish(3, version("b"), "take the first file out");
  await waitForRevision(page, 3);
  page.on("dialog", (dialog) => dialog.accept());
  await page.reload();
  await expect(line("Notes b. Typed")).toBeVisible();
  await served.publish(4, version("b a"), "bring the first file back");
  await waitForRevision(page, 4);
  // The words stay kept as the reader types on in the other file before opening it.
  await line("Notes b. Typed").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" on");
  await page.locator("#go-a").click();
  await expect(line("Notes a. Kept")).toBeVisible();

  await page.unroute("**/api/files/*", failPost);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect
    .poll(() => files.map((at) => fs.readFileSync(at, "utf8")))
    .toEqual(["Notes a. Kept\n", "Notes b. Typed on\n"]);
  await consumeBrowserErrors(
    page,
    NO_ANSWER,
    ...["Notes a. Kept", "Notes b. Typed on"].map(
      (words) => ({ code: "words-left-screen", words }) as const,
    ),
  );
});

test("a version that takes an editor out keeps the words typed just before", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const version = (editor: string) => leafPage("Notes", `<h1>Notes</h1>${editor}`);
  const served = await serve(
    version(`<lf-file-editor id="notes" source="a"></lf-file-editor>`),
    { packages: ["file-editor"] },
  );
  const file = path.join(isolatedSession.dir, "a.md");
  fs.writeFileSync(file, "Notes.\n", "utf8");
  await served.run(["file", "bind", served.pageDir, "a", file]);
  await openPage(page, served.baseUrl);
  await page.locator("#notes .cm-line", { hasText: "Notes." }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" It");
  // The version waits while they type, and goes in as they leave.
  await served.publish(2, version("<p>Done.</p>"), "take the editor out");
  await told(page);
  await page.keyboard.type(" says");
  await page.keyboard.press("Escape");
  await waitForRevision(page, 2);
  await expect(page.locator("#notes")).toHaveCount(0);
  await expect.poll(() => fs.readFileSync(file, "utf8")).toBe("Notes. It says\n");
  await consumeBrowserErrors(page, {
    code: "words-left-screen",
    words: "Notes. It says",
  } as const);
});

test("Save draft keeps the reader's words on the line both changed, and the file's on every other", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Checklist",
      `<h1>Checklist</h1><lf-file-editor id="list" source="list"></lf-file-editor>`,
    ),
    { packages: ["file-editor"] },
  );
  const file = path.join(isolatedSession.dir, "checklist.md");
  // Written aside and put in place, so no read finds half a file.
  const write = (...lines: string[]) => {
    fs.writeFileSync(`${file}.next`, `${lines.join("\n")}\n`, "utf8");
    fs.renameSync(`${file}.next`, file);
  };
  write("Gate", "Signs", "Pavement", "Pump", "Lights");
  await served.run(["file", "bind", served.pageDir, "list", file]);
  await openPage(page, served.baseUrl);
  const list = page.locator("#list");
  const lines = list.locator(".lf-file-editor-edit .cm-line");
  const conflict = list.getByRole("button", { name: "Changed on disk" });

  await page.route("**/api/files/*", failPost);
  await lines.nth(2).click();
  await page.keyboard.press("End");
  await page.keyboard.type(", kerb");
  await expect(list.locator(".lf-file-editor-status")).toContainText("Not saved");
  write("Gate", "Signs", "Path swept", "Pump", "Lights on");
  await expect(conflict).toBeVisible();
  await expect(lines.nth(4)).toHaveText("Lights on");
  await page.unroute("**/api/files/*", failPost);

  // A line ticked elsewhere while the reader has yet to choose.
  write("Gate", "Signs up", "Path swept", "Pump", "Lights on");
  await expect(lines.nth(1)).toHaveText("Signs up");
  await conflict.click();
  await page.getByRole("menuitemcheckbox", { name: "Compare" }).click();
  const compared = list.locator(".lf-file-editor-comparison");
  await expect(compared.locator(".cm-deletedChunk")).toHaveText(["Path swept"]);
  await expect(compared.locator(".cm-changedLine")).toHaveText(["Pavement, kerb"]);
  await conflict.click();
  await page.getByRole("menuitem", { name: "Save draft" }).click();
  await expect
    .poll(() => fs.readFileSync(file, "utf8"))
    .toBe("Gate\nSigns up\nPavement, kerb\nPump\nLights on\n");
  await expect(conflict).toBeHidden();
  await expect(list.locator(".cm-content").first()).toBeFocused();

  // Taking the file's version instead is the reader's own change to undo.
  await page.route("**/api/files/*", failPost);
  await page.keyboard.type(", twice");
  await expect(list.locator(".lf-file-editor-status")).toContainText("Not saved");
  write("Gate", "Signs up", "Path swept", "Pump", "Lights on");
  await expect(conflict).toBeVisible();
  await page.unroute("**/api/files/*", failPost);
  await conflict.click();
  await page.getByRole("menuitem", { name: "Use file version" }).click();
  await expect(lines.nth(2)).toHaveText("Path swept");
  await expect(list.locator(".cm-content").first()).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(lines.nth(2)).toHaveText("Pavement, kerb, twice");
  await expect
    .poll(() => fs.readFileSync(file, "utf8"))
    .toBe("Gate\nSigns up\nPavement, kerb, twice\nPump\nLights on\n");
  await consumeBrowserErrors(page, NO_ANSWER, {
    code: "words-left-screen",
    words: "GateSignsPavement, kerbPumpLights",
  } as const);
});

test("words typed with no signal are there when the page is opened again", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Notes",
      `<h1>Notes</h1><lf-file-editor id="notes" source="a"></lf-file-editor>`,
    ),
    { packages: ["file-editor"] },
  );
  const file = path.join(isolatedSession.dir, "a.md");
  fs.writeFileSync(file, "One\nTwo\n", "utf8");
  await served.run(["file", "bind", served.pageDir, "a", file]);
  const context = await browser.newContext();
  const silent = () => {};
  const open = async () => openPage(await context.newPage(), served.baseUrl);
  const lines = (page: Page, text: string) =>
    page.locator("#notes .cm-line", { hasText: text });
  const status = (page: Page) => page.locator("#notes .lf-file-editor-status");
  const tabs = [await open(), await open()] as const;
  await context.route("**/api/**", silent);
  await lines(tabs[0], "Two").click();
  await tabs[0].keyboard.press("End");
  await tabs[0].keyboard.type(" and a half");
  await expect(status(tabs[0])).toContainText("Saving changes");
  await tabs[0].close();
  await lines(tabs[1], "One").click();
  await tabs[1].keyboard.press("End");
  await tabs[1].keyboard.type(" and a bit");
  await tabs[1].close();
  await context.unroute("**/api/**", silent);
  // Leaf's server takes in one tab's words at a time, so the next opening may have the
  // first's alone, and the one after has both.
  const again = await open();
  await expect(lines(again, "Two and a half")).toBeVisible();
  await expect(status(again)).toContainText("Auto-saves");
  const last = await open();
  await expect
    .poll(() => fs.readFileSync(file, "utf8"))
    .toBe("One and a bit\nTwo and a half\n");
  await expect(status(last)).toContainText("Auto-saves");
  await storedDrafts(again);
  await storedDrafts(last);

  // Once they're in the file, a later opening has the file alone.
  fs.writeFileSync(file, "One\n", "utf8");
  await expect(lines(last, "Two")).toHaveCount(0);
  const later = await open();
  await expect(status(later)).toContainText("Auto-saves");
  await expect(lines(later, "Two")).toHaveCount(0);
  await context.close();
});

test("kept words end as the file takes them, without waiting for the next save of drafts", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Notes",
      `<h1>Notes</h1><lf-file-editor id="notes" source="a"></lf-file-editor>`,
    ),
    { packages: ["file-editor"] },
  );
  const file = path.join(isolatedSession.dir, "a.md");
  fs.writeFileSync(file, "One\nTwo\n", "utf8");
  await served.run(["file", "bind", served.pageDir, "a", file]);
  const context = await browser.newContext();
  const line = (page: Page) => page.locator("#notes .cm-line", { hasText: "Two" });
  const typing = await context.newPage();
  await typing.clock.install();
  await openPage(typing, served.baseUrl);
  const kept = async () =>
    Object.values(await draftsOnServer(typing)).flatMap((draft) =>
      Object.keys(draft?.payload ?? {}),
    ).length;
  const keeping = Promise.withResolvers<void>();
  await typing.route("**/api/files/*", async (route) => {
    if (route.request().method() === "POST") await keeping.promise;
    await route.continue();
  });
  await line(typing).click();
  await typing.keyboard.press("End");
  // The clock stands still from here but for the pause in the typing, so the gap between
  // two saves of the page's drafts never ends.
  await typing.clock.pauseAt(await typing.evaluate(() => Date.now() + 1000));
  await typing.keyboard.type(" and a half");
  await typing.clock.runFor(500);
  await expect.poll(kept).toBe(1);
  keeping.resolve();
  await expect.poll(() => fs.readFileSync(file, "utf8")).toBe("One\nTwo and a half\n");
  await expect.poll(kept).toBe(0);
  await typing.clock.resume();

  fs.writeFileSync(file, "One\n", "utf8");
  const later = await openPage(await context.newPage(), served.baseUrl);
  await expect(later.locator("#notes .lf-file-editor-status")).toContainText(
    "Auto-saves",
  );
  await expect(line(later)).toHaveCount(0);
  await expect(line(typing)).toHaveCount(0);
  await consumeBrowserErrors(typing, {
    code: "words-left-screen",
    words: "OneTwo and a half",
  } as const);
  await context.close();
});

test("words two tabs kept and saved don't return once the file changes back", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Notes",
      `<h1>Notes</h1><lf-file-editor id="notes" source="a"></lf-file-editor>`,
    ),
    { packages: ["file-editor"] },
  );
  const file = path.join(isolatedSession.dir, "a.md");
  fs.writeFileSync(file, "Plan.\n", "utf8");
  await served.run(["file", "bind", served.pageDir, "a", file]);
  const context = await browser.newContext();
  const status = (page: Page) => page.locator("#notes .lf-file-editor-status");
  const one = await openPage(await context.newPage(), served.baseUrl);
  await one.route("**/api/files/*", failPost);
  await one.locator("#notes .cm-line", { hasText: "Plan." }).click();
  await one.keyboard.press("End");
  await one.keyboard.type(" Old");
  await expect(status(one)).toContainText("Not saved");
  await storedDrafts(one);

  // The second tab puts the words away only once the first has heard they're in the file.
  const two = await context.newPage();
  const settled = Promise.withResolvers<void>();
  await two.route("**/api/draft", async (route) => {
    if (fs.readFileSync(file, "utf8") !== "Plan.\n") await settled.promise;
    await route.continue();
  });
  await openPage(two, served.baseUrl);
  await expect.poll(() => fs.readFileSync(file, "utf8")).toBe("Plan. Old\n");
  await one.unroute("**/api/files/*", failPost);
  await one.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(status(one)).toContainText("Auto-saves");
  await storedDrafts(one);
  settled.resolve();
  await storedDrafts(two);
  await two.close();

  fs.writeFileSync(file, "Plan.\n", "utf8");
  await one.close();
  const later = await openPage(await context.newPage(), served.baseUrl);
  await expect(status(later)).toContainText("Auto-saves");
  await expect(later.locator("#notes .cm-line").first()).toHaveText("Plan.");
  expect(fs.readFileSync(file, "utf8")).toBe("Plan.\n");
  await consumeBrowserErrors(one, NO_ANSWER);
  await context.close();
});

test("a line in conflict holds back no other, and a choice settles it alone, on another device that opens the page", async ({
  browser,
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Checklist",
      `<h1>Checklist</h1><lf-file-editor id="list" source="list"></lf-file-editor>`,
    ),
    { packages: ["file-editor"] },
  );
  const file = path.join(isolatedSession.dir, "checklist.md");
  const read = () => fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, "Gate\nSigns\nPump\n", "utf8");
  await served.run(["file", "bind", served.pageDir, "list", file]);
  await openPage(page, served.baseUrl);
  const line = (on: Page, text: string) =>
    on.locator("#list .lf-file-editor-edit .cm-line", { hasText: text });
  const conflict = (on: Page) => on.getByRole("button", { name: "Changed on disk" });
  const type = async (on: Page, at: string, words: string) => {
    await line(on, at).click();
    await on.keyboard.press("End");
    await on.keyboard.type(words);
  };
  await page.route("**/api/files/*", failPost);
  await type(page, "Gate", " mine");
  await expect(page.locator("#list .lf-file-editor-status")).toContainText("Not saved");
  fs.writeFileSync(`${file}.next`, "Gate theirs\nSigns\nPump\n", "utf8");
  fs.renameSync(`${file}.next`, file);
  await expect(conflict(page)).toBeVisible();
  await page.unroute("**/api/files/*", failPost);
  await told(page);

  const here = await openPage(
    await (await browser.newContext()).newPage(),
    served.baseUrl,
  );
  await expect(conflict(here)).toBeVisible();
  await type(here, "Pump", " checked");
  await expect.poll(read).toBe("Gate theirs\nSigns\nPump checked\n");
  await expect(conflict(here)).toBeVisible();
  await conflict(here).click();
  await here.getByRole("menuitem", { name: "Use file version" }).click();
  await expect(conflict(here)).toBeHidden();
  await expect(line(here, "Gate")).toHaveText("Gate theirs");
  await expect(line(here, "Pump")).toHaveText("Pump checked");
  await told(here);
  expect(read()).toBe("Gate theirs\nSigns\nPump checked\n");
  await consumeBrowserErrors(page, NO_ANSWER);
});

const NOTES = leafPage(
  "Notes",
  `<h1>Notes</h1><lf-file-editor id="notes" source="a"></lf-file-editor><div style="height: 1500px"></div>`,
);

/** A page whose file editor shows `lines`, and `write`, which saves the file as another
 * program does: written aside and put in place, so no read finds half a file. */
async function openLines(
  page: Page,
  serve: ServeFixture,
  session: IsolatedSession,
  lines: readonly string[],
) {
  const served = await serve(NOTES, { packages: ["file-editor"] });
  const file = path.join(session.dir, "a.md");
  const write = (...lines: readonly string[]) => {
    fs.writeFileSync(`${file}.next`, `${lines.join("\n")}\n`, "utf8");
    fs.renameSync(`${file}.next`, file);
  };
  write(...lines);
  await served.run(["file", "bind", served.pageDir, "a", file], { env: session.env });
  await openPage(page, served.baseUrl);
  return {
    served,
    write,
    line: (text: string) => page.locator("#notes .cm-line", { hasText: text }),
    onDisk: (...lines: readonly string[]) =>
      expect.poll(() => fs.readFileSync(file, "utf8")).toBe(`${lines.join("\n")}\n`),
  };
}

for (const [doing, at] of [
  ["type in", "above the window"],
  ["type in", "in view above it"],
  ["read", "above the window"],
] as const)
  test(`the line they ${doing} stays where it is as a save adds lines ${at}`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const lines = Array.from({ length: 120 }, (_, n) => `Line ${n + 1}.`);
    const { line, onDisk, write } = await openLines(
      page,
      serve,
      isolatedSession,
      lines,
    );
    await page.locator("#notes .cm-scroller").evaluate((port) => {
      port.scrollTop = port.scrollHeight / 2;
      // Room for the page to scroll either way, which must not stand in for the editor's.
      scrollTo({ top: 100, behavior: "instant" });
    });
    const mine = line("Line 70.");
    await expect(mine).toBeInViewport();
    if (doing === "type in") {
      await mine.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" Typed");
      lines[69] += " Typed";
      await onDisk(...lines);
    }
    await told(page);
    const top = () => mine.evaluate((node) => node.getBoundingClientRect().top);
    const before = await top();
    const typedIn = lines.join("");
    // A line below shows when the save has arrived, as the added ones may be out of view.
    lines[71] += " Changed";
    write(
      ...lines.toSpliced(at === "above the window" ? 10 : 66, 0, "New", "New", "New"),
    );
    await expect(line("Line 72. Changed")).toBeVisible();
    await rendered(page);
    expect(Math.abs((await top()) - before)).toBeLessThan(1);
    if (doing === "type in")
      await consumeBrowserErrors(page, {
        code: "words-left-screen",
        words: typedIn,
      } as const);
  });

// One line wraps, so the lines' heights differ from what the editor first assumes.
const LONG = Array.from({ length: 120 }, (_, n) =>
  n % 9 ? `Line ${n + 1}.` : `Line ${n + 1}. ${"It runs on. ".repeat(30)}`,
);

test("a reload puts the reader back in the file's text, where they type on", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const { line, onDisk } = await openLines(page, serve, isolatedSession, LONG);
  await page.locator("#notes .cm-scroller").evaluate((port) => {
    port.scrollTop = port.scrollHeight / 2;
  });
  const mine = line("Line 70.");
  await mine.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Four per");
  await onDisk(...LONG.with(69, "Line 70. Four per"));
  const top = () => mine.evaluate((node) => node.getBoundingClientRect().top);
  const before = await top();
  await page.reload();
  await waitUntilReady(page);
  await expect(page.locator("#notes .cm-content")).toBeFocused();
  expect(Math.abs((await top()) - before)).toBeLessThan(2);
  await page.keyboard.type("sons.");
  await onDisk(...LONG.with(69, "Line 70. Four persons."));
});

test("a selection dragged to the foot of a file longer than its box scrolls on", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const { line } = await openLines(page, serve, isolatedSession, LONG);
  const port = page.locator("#notes .cm-scroller");
  const at = (await line("Line 2.").boundingBox())!;
  const box = (await port.boundingBox())!;
  const foot = Math.min(box.y + box.height, await page.evaluate(() => innerHeight));
  await page.mouse.move(at.x + 4, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + 4, foot - 2);
  await expect
    .poll(() => port.evaluate((node) => node.scrollTop + scrollY))
    .toBeGreaterThan(0);
  await page.mouse.up();
});

test("a reload puts the reader back in a file that is slow to load", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const { line } = await openLines(page, serve, isolatedSession, LONG);
  await page.locator("#notes .cm-scroller").evaluate((port) => {
    port.scrollTop = port.scrollHeight / 2;
  });
  const mine = line("Line 70.");
  await mine.click();
  const top = () => mine.evaluate((node) => node.getBoundingClientRect().top);
  const before = await top();
  const answered = Promise.withResolvers<void>();
  await page.route("**/api/files/*", async (route) => {
    await answered.promise;
    await route.continue();
  });
  await page.reload();
  await waitUntilReady(page);
  const text = page.locator("#notes .cm-content");
  await expect(text).toContainText("Loading file…");
  await expect(text).toBeFocused();
  answered.resolve();
  await expect(mine).toBeVisible();
  await rendered(page);
  await expect(text).toBeFocused();
  expect(Math.abs((await top()) - before)).toBeLessThan(2);
});

test("a reload reopens the file the reader had open, unless the address names another", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Notes",
      `<h1>Notes</h1><h2 id="other">Other</h2><p><a id="go-a" href="#notes:a">One</a> <a id="go-b" href="#notes:b">Two</a> <a id="go-other" href="#other">Other</a></p>` +
        `<lf-file-editor id="notes" source="a b"></lf-file-editor>`,
    ),
    { packages: ["file-editor"] },
  );
  for (const name of ["a", "b"]) {
    const file = path.join(isolatedSession.dir, `${name}.md`);
    fs.writeFileSync(file, `${LONG.join("\n")}\n`, "utf8");
    await served.run(["file", "bind", served.pageDir, name, file]);
  }
  await openPage(page, served.baseUrl);
  page.on("dialog", (dialog) => dialog.accept());
  const open = page.locator("#notes .lf-file-editor-name");
  await page.locator("#go-a").click();
  await page.locator("#go-b").click();
  await expect(open).toHaveText("b.md");
  await page.locator("#go-other").click();
  await page.locator("#notes .cm-scroller").evaluate((port) => {
    port.scrollTop = port.scrollHeight / 2;
  });
  await page.locator("#notes .cm-line", { hasText: "Line 70." }).click();
  await page.keyboard.press("End");
  await page.route("**/api/files/*", failPost);
  await page.keyboard.type(" Four per");
  await expect(page.locator("#notes .lf-file-editor-status")).toContainText(
    "Not saved",
  );
  const mine = page.locator("#notes .cm-line", { hasText: "Line 70. Four per" });
  const top = () => mine.evaluate((node) => node.getBoundingClientRect().top);
  const before = await top();
  await page.reload();
  await waitUntilReady(page);
  await expect(open).toHaveText("b.md");
  await expect(page.locator("#notes .cm-content")).toBeFocused();
  expect(Math.abs((await top()) - before)).toBeLessThan(2);
  await page.keyboard.type("sons.");
  await expect(mine).toHaveText("Line 70. Four persons.");

  // Back, from another page, to the entry whose address names the first file.
  await page.goto("about:blank");
  await page.evaluate(() => history.go(-3));
  await page.waitForURL(/#notes:a$/);
  await waitUntilReady(page);
  await expect(open).toHaveText("a.md");
  await consumeBrowserErrors(page, NO_ANSWER);
});

test("a version with a changed script leaves the reader at the lines they were reading", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const { line, served } = await openLines(page, serve, isolatedSession, LONG);
  await line("Line 2.").click();
  await page.keyboard.press("Escape");
  await page.locator("#notes .cm-scroller").evaluate((port) => {
    port.scrollTop = port.scrollHeight / 2;
  });
  const mine = line("Line 70.");
  const top = () => mine.evaluate((node) => node.getBoundingClientRect().top);
  await rendered(page);
  const before = await top();
  await page.evaluate(() => Object.assign(window, { first: true }));
  await served.publish(
    2,
    NOTES.replace("</body>", "<script>window.second = true;</script></body>"),
    "add a script",
  );
  await waitForRevision(page, 2);
  await expect.poll(() => page.evaluate(() => "first" in window)).toBe(false);
  await waitUntilReady(page);
  expect(Math.abs((await top()) - before)).toBeLessThan(2);
});

test("Compare opens at the first line that differs", async ({
  browserName,
  isolatedSession,
  page,
  serve,
}) => {
  const { line, write } = await openLines(page, serve, isolatedSession, LONG);
  await page.locator("#notes .cm-scroller").evaluate((port) => {
    port.scrollTop = port.scrollHeight / 2;
  });
  await page.route("**/api/files/*", failPost);
  await line("Line 70.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" mine");
  await expect(page.locator("#notes .lf-file-editor-status")).toContainText(
    "Not saved",
  );
  write(...LONG.with(69, "Line 70. theirs"));
  const conflict = page.getByRole("button", { name: "Changed on disk" });
  await conflict.click();
  await page.getByRole("menuitemcheckbox", { name: "Compare" }).click();
  await expect(
    page.locator(".lf-file-editor-comparison .cm-inlineChangedLine"),
  ).toBeInViewport();
  // WebKit logs nothing for a request the test aborts.
  if (browserName !== "webkit") await consumeBrowserErrors(page, NO_ANSWER);
});
