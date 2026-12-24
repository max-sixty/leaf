/** What a widget shows while its page is still opening, read with one of its files
 *  held: the words the author wrote stand, and what follows the widget is where it
 *  will stay. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { holdRoutes, waitUntilReady } from "../../harness/waits.ts";

async function displayed(page: Page): Promise<void> {
  const handle = await page.waitForFunction(() =>
    performance
      .getEntriesByType("paint")
      .some((entry) => entry.name === "first-contentful-paint"),
  );
  await handle.dispose();
}

async function opening(
  page: Page,
  url: string,
  file: string,
  whileHeld: () => Promise<void>,
): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await holdRoutes(page, `**${file}`, async (held) => {
    await Promise.all([held, page.goto(url, { waitUntil: "commit" })]);
    await displayed(page);
    await whileHeld();
  });
  await waitUntilReady(page);
}

function tops(page: Page, selector: string): Promise<number[]> {
  return page
    .locator(selector)
    .evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().top + scrollY)),
    );
}

test("a code block keeps its note and place while its colours load", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Code",
      '<h1>Code</h1><lf-code id="code" class="language-python"><pre>' +
        "def retry():\n    return charge()</pre>" +
        '<lf-note at="1">Every tap charges.</lf-note></lf-code><p id="after">After.</p>',
    ),
  );
  let before: number[] = [];
  await opening(page, served.url, "/vendor/syntax.esm.js", async () => {
    await expect(page.locator("#code")).toContainText("return charge()");
    await expect(page.getByText("Every tap charges.")).toBeVisible();
    await expect(page.locator("#code [data-lf-syn]")).toHaveCount(0);
    before = await tops(page, "#code lf-note, #after");
  });
  await expect(page.locator("#code [data-lf-syn]").first()).toBeVisible();
  expect(await tops(page, "#code lf-note, #after")).toEqual(before);
});

test("a code block stands where it will while its module loads", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Code",
      '<h1>Code</h1><lf-code id="code"><pre>first line\nsecond line</pre>' +
        '<lf-note at="2">A note.</lf-note></lf-code><p id="after">After.</p>',
    ),
  );
  const readLeft = () =>
    page.evaluate(() => {
      const code = document.getElementById("code");
      if (!code) throw new Error("missing #code");
      const words = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      for (
        let node = words.nextNode() as Text | null;
        node;
        node = words.nextNode() as Text | null
      ) {
        if (node.data.includes("first line")) {
          const range = document.createRange();
          range.selectNodeContents(node);
          const rect = range.getClientRects()[0];
          if (!rect) throw new Error("first line has no client rect");
          return Math.round(rect.left);
        }
      }
      throw new Error("missing first line text node");
    });

  let beforeLeft = 0;
  let beforeTops: number[] = [];
  await opening(page, served.url, "/widgets/lf-code.js", async () => {
    await expect(page.locator("#code[inert]")).toBeVisible();
    beforeLeft = await readLeft();
    beforeTops = await tops(page, "#after");
  });
  await expect(page.locator("#code .lf-code-line")).toHaveCount(2);
  expect([await readLeft(), await tops(page, "#after")]).toEqual([
    beforeLeft,
    beforeTops,
  ]);
});

test("a closed worktree opens folded under its name", async ({ page, serve }) => {
  const worktree = (name: string) =>
    `<lf-worktree id="${name}" label="${name}" path="/tmp/${name}" status="clean">` +
    `<p>Evidence of ${name}.</p></lf-worktree>`;
  const served = await serve(
    leafPage(
      "Worktrees",
      '<h1>Worktrees</h1><lf-worktree-diffs id="trees">' +
        `${worktree("north")}${worktree("south")}` +
        '</lf-worktree-diffs><p id="after">After.</p>',
    ),
    { packages: ["diff"] },
  );

  let before: number[] = [];
  await opening(page, served.url, "/widgets/lf-worktree.js", async () => {
    await expect(page.locator("#north[inert]")).toBeVisible();
    const label = await page
      .locator("#north")
      .evaluate((el) => getComputedStyle(el, "::before").content);
    expect(label).toBe('"north"');
    await expect(page.getByText("Evidence of north.")).toBeHidden();
    before = await tops(page, "#south, #after");
  });
  await expect(page.locator("#north summary")).toBeVisible();
  await expect(page.getByText("Evidence of north.")).toBeHidden();
  expect(await tops(page, "#south, #after")).toEqual(before);
});

test("an open worktree shows its evidence where it will stay", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Worktrees",
      '<h1>Worktrees</h1><lf-worktree-diffs id="trees">' +
        '<lf-worktree id="north" label="north" path="/tmp/north" status="clean" open>' +
        '<p id="evidence">Evidence.</p></lf-worktree>' +
        '</lf-worktree-diffs><p id="after">After.</p>',
    ),
    { packages: ["diff"] },
  );

  let before: number[] = [];
  await opening(page, served.url, "/widgets/lf-worktree.js", async () => {
    await expect(page.locator("#north[inert] #evidence")).toBeVisible();
    before = await tops(page, "#evidence, #after");
  });
  await expect(page.locator("#north summary")).toBeVisible();
  const after = await tops(page, "#evidence, #after");
  expect(after).toHaveLength(before.length);
  for (let i = 0; i < before.length; i += 1) {
    expect(Math.abs(after[i]! - before[i]!)).toBeLessThanOrEqual(1);
  }
});

test("a file tree claims nothing about files it is still waiting for", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const examplesDir = path.join(REPO_ROOT, "examples");
  const html = fs.readFileSync(path.join(examplesDir, "deploy-config.html"), "utf8");
  const packages = JSON.parse(
    fs.readFileSync(path.join(examplesDir, "deploy-config.layer.json"), "utf8"),
  ) as string[];
  const bindings = JSON.parse(
    fs.readFileSync(path.join(examplesDir, "deploy-config.files.json"), "utf8"),
  ) as Record<string, string>;

  const served = await serve(html, {
    packages,
    reading: packages.includes("reading"),
  });
  const filesDir = path.join(served.pageDir, "files");
  fs.cpSync(path.join(examplesDir, "deploy-config.files"), filesDir, {
    recursive: true,
  });
  for (const [binding, relPath] of Object.entries(bindings)) {
    await runLeaf(
      ["file", "bind", served.pageDir, binding, path.join(filesDir, relPath)],
      isolatedSession.env,
    );
  }

  const tree = page.locator("#dc-files");
  await opening(page, served.url, "/widgets/lf-file-editor.js", async () => {
    await expect(tree.locator(".lf-file-tree")).toBeAttached();
    await expect(tree).toContainText("No files yet.");
  });
  await expect(tree.getByText("values-production.yaml")).toBeVisible();
});
