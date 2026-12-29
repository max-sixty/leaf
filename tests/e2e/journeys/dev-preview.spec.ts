/** Tabs open on a running `leaf-dev preview` follow its source and runtime edits. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { REPLAYED_PAGE } from "../browser/aim/helpers.ts";
import { type IsolatedSession, REPO_ROOT } from "../harness/session.ts";
import { openPage, sending, waitUntilReady } from "../harness/waits.ts";
import { takeBrowserErrors } from "../harness/watches.ts";
import { expect, test } from "./leaf-dev-helper.ts";

test.use({ watchShifts: false });

/** Lay out a preview of `REPLAYED_PAGE`, in a previews root of the test's own. */
function layOut(session: IsolatedSession) {
  const source = path.join(session.dir, "watched.html");
  fs.writeFileSync(source, REPLAYED_PAGE);
  const previews = path.join(session.dir, "previews");
  session.env["LEAF_PREVIEWS_ROOT"] = previews;
  const pageDir = path.join(previews, "watched");
  const read = (name: string) => fs.readFileSync(path.join(pageDir, name), "utf8");
  return { source, read };
}

/** Copy this working tree, for a preview whose runtime the test edits. */
function copyRuntime(destination: string): string {
  const listed = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: REPO_ROOT, encoding: "utf8" },
  );
  for (const file of new Set(listed.split("\0").filter(Boolean))) {
    const from = path.join(REPO_ROOT, file);
    if (!fs.existsSync(from)) continue;
    fs.cpSync(from, path.join(destination, file), {
      recursive: true,
      verbatimSymlinks: true,
    });
  }
  fs.symlinkSync(
    path.join(REPO_ROOT, "node_modules"),
    path.join(destination, "node_modules"),
  );
  return destination;
}

const SERVING = /^(http:\/\/\S+)$/m;
const picked = (page: Page) =>
  expect(page.locator("#opt-shim")).toHaveAttribute("selected", "");
const pick = (page: Page) =>
  sending(page, "the option pick", () =>
    page.locator("#opt-shim .lf-pick").click(),
  ).then(() => picked(page));

test("an open tab follows source edits with the user's pick, and keeps the last good page past a refused one", async ({
  browser,
  isolatedSession,
  leafDev,
}) => {
  const { source, read } = layOut(isolatedSession);
  const preview = leafDev(["preview", "--source", source]);
  const [, url] = await preview.said(SERVING);
  const page = await openPage(await browser.newPage(), url!);
  await pick(page);
  const feedback = read("events.jsonl");

  const revised = REPLAYED_PAGE.replace("Rollout", "A watched revision");
  fs.writeFileSync(source, revised);
  const heading = page.getByRole("heading", { name: "A watched revision" });
  await expect(heading).toBeVisible();
  await picked(page);

  fs.writeFileSync(source, "<p>invalid source</p>");
  await preview.said(/Preview update refused/);
  await expect(heading).toBeVisible();
  expect(read("index.html")).toBe(revised);

  fs.writeFileSync(source, REPLAYED_PAGE.replace("Rollout", "Recovered source"));
  await expect(page.getByRole("heading", { name: "Recovered source" })).toBeVisible();
  await picked(page);
  expect(read("events.jsonl").startsWith(feedback)).toBe(true);
});

test("every tab follows a runtime edit, one whose start the old server failed included", async ({
  browser,
  isolatedSession,
  leafDev,
}) => {
  const { source, read } = layOut(isolatedSession);
  const runtime = copyRuntime(path.join(isolatedSession.dir, "runtime"));
  const preview = leafDev(["preview", "--source", source, "--runtime", runtime]);
  const [, url] = await preview.said(SERVING);
  const open = await openPage(await browser.newPage(), url!);
  await pick(open);
  const feedback = read("events.jsonl");

  // A tab with no kernel and a tab with no registry fail to start at different points,
  // and each waits for a server that answers.
  let replaced = false;
  const failed: Page[] = [];
  for (const missing of [["leaf.js", "registry.json"], ["registry.json"]]) {
    const page = await browser.newPage();
    for (const file of missing) {
      await page.route(`**/${file}`, (route) =>
        replaced ? route.continue() : route.abort(),
      );
    }
    await page.goto(url!, { waitUntil: "load" });
    await expect(
      page.getByText("Leaf couldn’t start. This page reloads when it can."),
    ).toBeVisible();
    failed.push(page);
  }

  // A custom property no sheet sets, so whichever tab runs the edited layer reads it.
  fs.appendFileSync(
    path.join(runtime, "packages", "reading", "theme.css"),
    "\n:root { --runtime-edit: 1; }\n",
  );
  const edited = (page: Page) =>
    expect(page.locator("html")).toHaveCSS("--runtime-edit", "1");
  await edited(open);
  replaced = true;
  for (const page of [open, ...failed]) {
    await edited(page);
    await waitUntilReady(page);
    await picked(page);
    // The words a tab reports while its server is away depend on what it was fetching.
    takeBrowserErrors(page);
  }
  expect(read("events.jsonl").startsWith(feedback)).toBe(true);
});
