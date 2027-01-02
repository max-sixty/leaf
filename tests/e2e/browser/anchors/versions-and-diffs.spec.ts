/** Version comparison cards and menu retries, diff anchoring and lazy hydration,
 *  closed-box and deck annotation withholding, and native Git diff metadata. */
import type { Locator, Page } from "playwright/test";
import {
  expectOpenThreads,
  openPanelThread,
  PANEL_THREAD,
  threadRow,
  userComment,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, patchManifest } from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import { barredIds, changeBar, changeBars } from "../../harness/change-bars.ts";
import {
  closePanelMenu,
  compareWith,
  expectPanelSays,
  goToVersions,
  holdMatching,
  marginsLaidOut,
  openPage,
  panelVersions,
  rendered,
  resized,
  scrollSettled,
  select,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
  wordBox,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";
import {
  anchorsInPage,
  commentIds,
  diffHoldsInPage,
  focusInPage,
  INLINE_PAGE,
  lineKey,
  pageWordsInPage,
  renderAnchors,
  selectedCommentMarksChosenStart,
  showOnPage,
  threadHead,
  TWO_FILE_MANIFEST,
  waitForDiffRendered,
} from "./helpers.ts";
import { escapeHtml } from "../../harness/pages.ts";

test.use({ watchShifts: false });

const TWICE_PAGE = leafPage(
  "twice",
  `<h1 id="t">Twice</h1>
<section id="repeat">
<p>Ahead of the repeat, so the copies have different neighbors before them.</p>
<p>A first copy follows. The version stamp never lands. And a first tail after it.</p>
<p>Something else entirely, so the two copies do not touch each other.</p>
<p>A second copy follows. The version stamp never lands. And a second tail after it.</p>
</section>
<lf-diff id="patch"><pre>
diff --git a/gateway/cache.py b/gateway/cache.py
--- a/gateway/cache.py
+++ b/gateway/cache.py
@@ -18,3 +18,3 @@ class Bucket:
 def key(self, request):
-    return request.path
+    return request.path, request.headers.get("Accept")
 def store(self, request):
</pre></lf-diff>`,
);

const NATIVE_METADATA_DIFF = `diff --git a/app.js b/app.js
old mode 100644
new mode 100755
--- a/app.js
+++ b/app.js
@@ -1 +1 @@
-const value = 1;
+const value = 2;
diff --git a/old-name.js b/new-name.js
similarity index 100%
rename from old-name.js
rename to new-name.js
diff --git "a/old\\tname.js" "b/new\\tname.js"
similarity index 100%
rename from "old\\tname.js"
rename to "new\\tname.js"
diff --git "a/\\357\\273\\277old.js" "b/\\357\\273\\277new.js"
similarity index 100%
rename from "\\357\\273\\277old.js"
rename to "\\357\\273\\277new.js"
diff --git a/mode.sh b/mode.sh
old mode 100644
new mode 100755
diff --git a/binary.dat b/binary.dat
index 1111111..2222222 100644
Binary files a/binary.dat and b/binary.dat differ
diff --git a/original.js b/copy.js
similarity index 100%
copy from original.js
copy to copy.js
diff --git a/original.js b/edited-copy.js
similarity index 75%
copy from original.js
copy to edited-copy.js
--- a/original.js
+++ b/edited-copy.js
@@ -1 +1 @@
-const original = 1;
+const copied = 2;
diff --git a/added-empty b/added-empty
new file mode 100644
index 0000000..e69de29
diff --git a/deleted-empty b/deleted-empty
deleted file mode 100644
index e69de29..0000000
diff --git a/type-change b/type-change
deleted file mode 100644
--- a/type-change
+++ /dev/null
@@ -1 +0,0 @@
-before
diff --git a/type-change b/type-change
new file mode 120000
--- /dev/null
+++ b/type-change
@@ -0,0 +1 @@
+target
\\ No newline at end of file
diff --git a/reverse-type b/reverse-type
deleted file mode 120000
--- a/reverse-type
+++ /dev/null
@@ -1 +0,0 @@
-target
\\ No newline at end of file
diff --git a/reverse-type b/reverse-type
new file mode 100644
--- /dev/null
+++ b/reverse-type
@@ -0,0 +1 @@
+after
diff --git a/same-type-text b/same-type-text
deleted file mode 100644
--- a/same-type-text
+++ /dev/null
@@ -1 +0,0 @@
-target
\\ No newline at end of file
diff --git a/same-type-text b/same-type-text
new file mode 120000
--- /dev/null
+++ b/same-type-text
@@ -0,0 +1 @@
+target
\\ No newline at end of file
diff --git a/binary-type b/binary-type
deleted file mode 100644
index ac46f4c6762c926aeadd5b94702c2041e45f63c9..0000000000000000000000000000000000000000
GIT binary patch
literal 0
HcmV?d00001

literal 9
Qcmd1LNnuFJ$xq?}01v?e=>Px#

diff --git a/binary-type b/binary-type
new file mode 120000
--- /dev/null
+++ b/binary-type
@@ -0,0 +1 @@
+binary-target
\\ No newline at end of file`;

test("a change card reads across elements and past astral text", async ({
  page,
  serve,
}) => {
  const first = leafPage(
    "Version passages",
    `<h1>Review</h1>
<aside id='note'>Careful<b>!</b> The old wording stood here.</aside>
<p id='between'>An unchanged line keeps these two changes apart.</p>
<p id='wording'>Weather 🌧: the old wording stood here.</p>
<p id='tail'>Weather 🌧: this line keeps a trailing phrase.</p>`,
  );
  const second = first
    .replaceAll("old wording stood", "new wording stands")
    .replaceAll(" keeps a trailing phrase", "");
  const served = await serve(first);
  await openPage(page, served.baseUrl);
  await served.publish(2, second, "revise the note and the forecast");
  await waitForRevision(page, 2);
  await compareWith(page, 1);
  const card = page.locator("#lf-change-card");

  await test.step("across element boundaries", async () => {
    const change = page.locator(
      '[data-lf-margin-for="note"] [data-lf-kinds~="change"]',
    );
    const before = await page.locator("#between").boundingBox();
    await change.click();
    await expect(change).toHaveAttribute("aria-expanded", "true");
    // The card stands over the page, which holds still beneath it.
    expect(await page.locator("#between").boundingBox()).toEqual(before);
    await expect(card.locator("del")).toHaveCount(2);
    expect(await card.locator("del").allInnerTexts()).toEqual(["old", "stood"]);
    expect(await card.locator("ins").allInnerTexts()).toEqual(["new", "stands"]);
  });

  await test.step("words dragged over in the card are the user's to copy", async () => {
    const old = await wordBox(card, "old");
    await select(page, [old.x, old.y], [old.right, old.y]);
    expect(await page.evaluate(() => String(getSelection()))).toBe("old");
    await expect(card).toBeVisible();
  });

  await test.step("past astral text", async () => {
    const wording = page.locator(
      '[data-lf-margin-for="wording"] [data-lf-kinds~="change"]',
    );
    await wording.click();
    await expect(wording).toHaveAttribute("aria-expanded", "true");
    // One card at a time.
    await expect(
      page.locator('[data-lf-margin-for="note"] [data-lf-kinds~="change"]'),
    ).toHaveAttribute("aria-expanded", "false");
    await expect(card).toHaveCount(1);
    await expect(card.locator("del")).toHaveCount(3);
    expect((await card.locator("del").allInnerTexts()).map((t) => t.trim())).toEqual([
      "old",
      "stood",
      "keeps a trailing phrase",
    ]);
    expect(await card.locator("ins").allInnerTexts()).toEqual(["new", "stands"]);
  });
});

test("a state-only version change does not offer an empty card", async ({
  page,
  serve,
}) => {
  const first = leafPage(
    "Moved card",
    `<h1>Board</h1>
<lf-board id='board'>
  <lf-column id='left' label='Left'>
    <lf-card id='card' label='Review'><strong>Review</strong> Keep these words.</lf-card>
  </lf-column>
  <lf-column id='right' label='Right'></lf-column>
</lf-board>`,
  );
  const second = first.replace(
    "<lf-card id='card' label='Review'><strong>Review</strong> Keep these words.</lf-card>\n" +
      "  </lf-column>\n" +
      "  <lf-column id='right' label='Right'></lf-column>",
    "</lf-column>\n" +
      "  <lf-column id='right' label='Right'>\n" +
      "    <lf-card id='card' label='Review'><strong>Review</strong> Keep these words.</lf-card>\n" +
      "  </lf-column>",
  );
  const served = await serve(first);
  await openPage(page, served.baseUrl);
  await served.publish(2, second, "move the card");
  await waitForRevision(page, 2);

  await compareWith(page, 1);
  await expect(changeBar(page, "card")).toHaveCount(1);
  const change = page.locator('[data-lf-margin-for="card"] [data-lf-kinds~="change"]');
  await expect(change).not.toHaveAttribute("aria-expanded", /.*/);
  await expect(change).not.toHaveAttribute("aria-controls", /.*/);
  await change.click();
  await expect(page.locator("#lf-change-card")).toHaveCount(0);
  await expectPanelSays(page, "1 card changed");
});

test("a phone's change card says what changed and stands whole above the bar", async ({
  page,
  serve,
}) => {
  const kept = "The path runs along the old tram line and past the school. ";
  const line = (words: string) => `<p>${kept.repeat(4)}${words}</p>`;
  const first = leafPage(
    "Path",
    `<h1>Path</h1><lf-chart id="walkers"><pre>{ariaLabel: "Walkers", marks: [Plot.barY([3, 2])]}</pre></lf-chart>
${line("It opens daily.").repeat(4)}<p>It floods at high tide.</p><p>${"Buses leave hourly. ".repeat(20)}</p>`,
  );
  const second = first
    .replace("3, 2", "3, 5")
    .replace("It opens daily.</p><p>It floods", "It shuts at noon.</p><p>It floods")
    .replaceAll("Buses leave hourly.", "Walkers go round.");
  const served = await serve(first);
  await openPage(page, served.baseUrl);
  await served.publish(2, second, "revise the path");
  await waitForRevision(page, 2);
  await compareWith(page, 1);
  await resized(page, 393, 664);
  const card = page.locator("#lf-change-card");
  const entries = page.locator('[data-lf-kinds~="change"]');
  await expect(entries).toHaveCount(3);
  const opened = async (n: number) => {
    await entries.nth(n).click();
    await expect(card).toBeVisible();
    await rendered(page);
    return {
      del: await card.locator("del").allInnerTexts(),
      ins: await card.locator("ins").allInnerTexts(),
    };
  };

  expect(await opened(0)).toEqual({ del: ["2"], ins: ["5"] });
  const edit = await opened(1);
  expect(edit.del.join(" ")).not.toContain("tram");
  expect(edit.ins.join(" ")).toContain("noon");
  await opened(2);
  const [box, bar] = await Promise.all(
    ["#lf-change-card", ".lf-fp-card"].map(
      async (part) => (await page.locator(part).first().boundingBox())!,
    ),
  );
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(bar!.y);
});

test("version comparison distinguishes authored graphics from button icons", async ({
  page,
  serve,
}) => {
  const first = leafPage(
    "Graphics in a revision",
    `<h1>Route review</h1>
<p id="route">The route crosses the park.</p>
<lf-suggestion id="departure">
  <lf-old>Leave at nine.</lf-old><lf-new>Leave at ten.</lf-new>
</lf-suggestion>
<svg id="old-map" viewBox="0 0 20 20" width="40" height="40">
  <path d="M2 2L18 18" />
</svg>
<lf-decoration id="decoration"></lf-decoration>`,
  );
  const second = first
    .replace("crosses the park", "follows the river")
    .replace(
      "</main>",
      `<svg id="new-map" viewBox="0 0 20 20" width="40" height="40"><circle cx="10" cy="10" r="6" /></svg></main>`,
    );
  const served = await serve(first, {
    files: pageWidgets(
      {
        "lf-decoration": {
          description: "Generated prose and a graphic with its own marker.",
          attributes: { properties: {}, required: ["id"] },
          content: "markup",
          example: '<lf-decoration id="decoration"></lf-decoration>',
        },
      },
      { "lf-decoration.js": widgetFixture("decoration") },
    ),
  });
  await served.publish(2, second, "New route and map");
  await openPage(page, served.versionUrl(2));
  await expect(page.locator("#decoration-icon[data-lf-gen]")).toHaveCount(1);

  await compareWith(page, 1);
  await expect(changeBar(page, "route")).toHaveCount(1);
  await expect.poll(() => barredIds(page)).toEqual(["new-map", "route"]);
});

test("a version published under an open menu reaches it", async ({ page, serve }) => {
  const served = await serve(INLINE_PAGE);
  await served.publish(2, INLINE_PAGE, "two");
  const pinnedUrl = `${served.url}${served.url.includes("?") ? "&" : "?"}pin`;
  await openPage(page, pinnedUrl);

  const versions = await panelVersions(page);
  const rows = versions.locator(".lf-fp-version");
  await expect(rows).toHaveCount(2);
  const focusedRow = rows.first().locator(".lf-fp-item");
  await focusedRow.focus();
  await focusedRow.evaluate((row) => {
    (window as Window & { __lfFocusedVersionRow?: Element }).__lfFocusedVersionRow =
      row;
  });
  await served.publish(3, INLINE_PAGE, "three");
  await told(page);
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("v3");
  expect(
    await page.evaluate(
      () =>
        document.activeElement ===
        (window as Window & { __lfFocusedVersionRow?: Element }).__lfFocusedVersionRow,
    ),
  ).toBe(true);
  expect(
    await rows.evaluateAll(
      (items) =>
        items
          .flatMap((row) => [...row.querySelectorAll("button")])
          .filter((press) => press.tabIndex >= 0).length,
    ),
  ).toBe(1);
});

test("pending comparison moves with a live revision", async ({ page, serve }) => {
  const v2 = INLINE_PAGE.replace("A neighboring block", "A neighboring passage");
  const v3 = v2.replace("The setup is in the runbook", "The setup is in the handbook");
  const served = await serve(INLINE_PAGE);
  await served.publish(2, v2, "reworded the neighbor");
  await openPage(page, served.baseUrl);
  await waitForRevision(page, 2);

  const held = await holdMatching(
    page,
    (req) => req.url().includes("/api/view?"),
    "**/api/view*",
  );
  try {
    await compareWith(page, 1);
    const first = await held.next();
    await served.publish(3, v3, "reworded the compound");
    await waitForRevision(page, 3);
    await first.continue();

    await expect(changeBar(page, "compound")).toHaveCount(1);
    await expect(changeBars(page)).toHaveCount(2);
  } finally {
    await held.release();
  }
});

test("the menu compares with any older version and retries after a failed comparison", async ({
  page,
  serve,
}) => {
  const v2 = INLINE_PAGE.replace("A neighboring block", "A neighboring passage");
  const v3 = v2.replace("The setup is in the runbook", "The setup is in the handbook");
  const served = await serve(INLINE_PAGE);
  await served.publish(2, v2, "reworded the neighbor");
  await served.publish(3, v3, "reworded the compound");
  await openPage(page, served.versionUrl(3));

  await test.step("menu compares with any older version, toggles off, and works by keyboard", async () => {
    await compareWith(page, 2);
    await expect(changeBars(page)).toHaveCount(1);
    await expect(changeBar(page, "compound")).toHaveCount(1);

    await compareWith(page, 1);
    await expect(changeBars(page)).toHaveCount(2);
    await expect(changeBar(page, "p2")).toHaveCount(1);

    const menu = await goToVersions(page);
    await expect(
      menu.getByRole("button", { name: "Hide changes since v1" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(menu.getByRole("button", { name: "Compare with v2" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await menu.getByRole("button", { name: "Hide changes since v1" }).click();
    await expect(changeBars(page)).toHaveCount(0);

    await menu
      .locator(".lf-fp-version")
      .filter({ hasText: "v1" })
      .locator(".lf-fp-item")
      .focus();
    await page.keyboard.press("ArrowRight");
    const compare = menu.getByRole("button", { name: "Compare with v1" });
    await expect(compare).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(changeBars(page)).toHaveCount(2);
    await closePanelMenu(page);
  });

  await test.step("a version pressed again before another has loaded is read afresh", async () => {
    const held = await holdMatching(
      page,
      (req) => req.url().includes("/api/view?"),
      "**/api/view*",
    );
    try {
      await compareWith(page, 2);
      await held.next();
      await expect(changeBars(page)).toHaveCount(0);
      await compareWith(page, 1);
      const again = await held.next();
      // The held read keeps the page from settling, so this waits for two frames alone.
      await page.evaluate(
        () =>
          new Promise((drawn) =>
            requestAnimationFrame(() => requestAnimationFrame(drawn)),
          ),
      );
      await expect(changeBars(page)).toHaveCount(0);
      await again.continue();
      await expect(changeBars(page)).toHaveCount(2);
    } finally {
      await held.release();
    }
  });

  await test.step("a failed comparison clears its pending choice and can retry", async () => {
    const held = await holdMatching(
      page,
      (req) => req.url().includes("/api/view?"),
      "**/api/view*",
    );
    try {
      await compareWith(page, 2);
      const route = await held.next();
      await expect(changeBars(page)).toHaveCount(0);
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "comparison unavailable" }),
      });
      await expectPanelSays(page, "v2 not loaded");
      await consumeBrowserErrors(page, httpErrorConsole(500));
    } finally {
      await held.release();
    }

    const menu = await panelVersions(page);
    const compare = menu.getByRole("button", { name: "Compare with v2" });
    await expect(compare).toHaveAttribute("aria-pressed", "false");
    await compare.click();
    await expect(changeBars(page)).toHaveCount(1);
    await expect(changeBar(page, "compound")).toHaveCount(1);
  });
});

test("a diff anchors to the side it was read on", async ({ page, serve }) => {
  const served = await serve(TWICE_PAGE);
  await openPage(page, served.url);
  await waitForDiffRendered(page);
  const chosen = await page.evaluateHandle(() => {
    const skip = ".lf-ui, script, style";
    const w = document.createTreeWalker(
      document.querySelector("#patch > [data-lf-gen]")!,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode: (n) =>
          (n as Text).parentElement?.closest(skip)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_ACCEPT,
      },
    );
    const nodes: Text[] = [];
    const starts: number[] = [];
    let flat = "";
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      starts.push(flat.length);
      nodes.push(n as Text);
      flat += (n as Text).data;
    }
    const phrase = "return request.path";
    const hits: number[] = [];
    for (let i = flat.indexOf(phrase); i !== -1; i = flat.indexOf(phrase, i + 1)) {
      hits.push(i);
    }
    if (hits.length < 2) throw new Error(`only ${hits.length} occurrence(s)`);
    const at = (offset: number): [Text, number] => {
      const i = starts.findLastIndex((s) => s <= offset);
      return [nodes[i]!, offset - starts[i]!];
    };
    const start = hits.at(-1)!;
    const want = document.createRange();
    want.setStart(...at(start));
    want.setEnd(...at(start + phrase.length));
    if (want.startContainer === want.endContainer) {
      throw new Error("phrase sat in one text node — color never split it");
    }
    const sel = getSelection()!;
    sel.removeAllRanges();
    sel.addRange(want);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    return want.cloneRange();
  });
  try {
    expect(await selectedCommentMarksChosenStart(page, chosen)).toBe(true);
  } finally {
    await chosen.dispose();
  }
});

test("a manifest diff can comment on one unloaded file", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "file comment",
      '<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch" collapsed></lf-diff>',
    ),
  );
  await served.setData("review-patch", {
    files: [
      {
        path: "app.py",
        patch: `diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1 +1 @@
-old = True
+new = True
`,
      },
    ],
  });
  await openPage(page, served.url);
  await waitForDiffRendered(page);

  const details = page.locator("lf-diff details").first();
  const fileHeader = details.locator("summary");
  await expect(details).not.toHaveAttribute("open", "");
  await expect(page.locator("lf-diff [data-line-type]")).toHaveCount(0);
  await expect(fileHeader).toHaveAttribute("data-lf-item", '["app.py","file"]');
  await expect(fileHeader).toHaveAttribute("data-lf-item-label", "app.py · file");

  await page.getByRole("button", { name: "Comment on app.py", exact: true }).click();
  await expect(details).not.toHaveAttribute("open", "");
  await expect(page.locator("lf-diff [data-line-type]")).toHaveCount(0);
  const outlet = page.locator("lf-diff .lf-diff-file-thread-outlet");
  await expect(outlet).toHaveCount(1);
  await expect(outlet.locator(".lf-response-control")).toBeFocused();
  await expect(page.locator("#lf-anchored-comment-box-quote")).toContainText(
    "§ app.py · file",
  );
  await writeField(
    page.locator(".lf-response-control"),
    "Review this file as a whole.",
  );
  await sending(page, "comment on unloaded file", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );

  const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
  expect(comments.map((c) => c["anchor"])).toMatchObject([
    { element: "patch", item: '["app.py","file"]', source: "review-patch" },
  ]);
  await expect(outlet.locator(".lf-page-thread")).toContainText(
    "Review this file as a whole.",
  );
  await expect(outlet.locator(".lf-page-thread")).toBeFocused();
  await expect(outlet.locator(".lf-page-thread leaf-text")).not.toBeFocused();
  await expect(details).not.toHaveAttribute("open", "");
  await expect(page.locator("lf-diff [data-line-type]")).toHaveCount(0);
  await expect(await threadHead(page, String(comments[0]!["id"]))).toHaveText(
    "§ app.py · file",
  );
  await expect(page.locator(PANEL_THREAD)).toContainText(
    "Review this file as a whole.",
  );

  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Check the new line.",
    anchor: {
      element: "patch",
      item: lineKey("app.py", "new", "new = True"),
      source: "review-patch",
    },
  });
  await told(page);
  await expectOpenThreads(page, 2);
  await expect(page.locator("lf-diff [data-line-type]")).toHaveCount(0);
  const quotes: string[] = [];
  for (const id of await commentIds(served)) {
    quotes.push(
      (await (await threadHead(page, id)).innerText()).replaceAll(/\s+/g, " ").trim(),
    );
  }
  expect(quotes.sort()).toEqual(["§ app.py · file", "§ app.py · new line 1"]);
});

test("a drag across a written diff line is the passage c comments on", async ({
  page,
  serve,
}) => {
  const patch =
    "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
    "@@ -1,2 +1,2 @@\n def route(request):\n" +
    '-    return f"legacy:{request.token.id}"\n' +
    '+    return f"tok:{request.token.id}"\n';
  const served = await serve(
    leafPage(
      "written diff",
      `<h1 id="title">Review</h1><lf-diff id="patch"><pre>${escapeHtml(patch)}</pre></lf-diff>`,
    ),
  );
  await openPage(page, served.url);
  await waitForDiffRendered(page);
  const line = page.locator('lf-diff [data-line][data-line-type="change-addition"]');
  const ends = await line.evaluate((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    const starts: number[] = [];
    let flat = "";
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      starts.push(flat.length);
      nodes.push(node as Text);
      flat += (node as Text).data;
    }
    const glyph = (offset: number) => {
      const index = starts.findLastIndex((v) => v <= offset);
      const range = document.createRange();
      range.setStart(nodes[index]!, offset - starts[index]!);
      range.setEnd(nodes[index]!, offset - starts[index]! + 1);
      return range.getBoundingClientRect();
    };
    const phrase = "request.token.id";
    const start = flat.indexOf(phrase);
    const first = glyph(start);
    const last = glyph(start + phrase.length - 1);
    return {
      x0: first.left + 1,
      x1: last.right - 1,
      y: (first.top + first.bottom) / 2,
    };
  });
  await page.mouse.move(ends.x0, ends.y);
  await page.mouse.down();
  await page.mouse.move(ends.x1, ends.y, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  await page.keyboard.press("c");
  await expect(page.locator(".lf-response-control")).toBeFocused();
  await expect(page.locator("#lf-anchored-comment-box-quote")).toContainText(
    "“request.token.id”",
  );
  await writeField(page.locator(".lf-response-control"), "Review this expression.");
  await sending(page, "comment on dragged expression", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const [comment] = (await served.readEvents()).filter((e) => e.kind === "comment");
  const anchor = comment!["anchor"] as Record<string, unknown>;
  expect(anchor["element"]).toBe("patch");
  expect(anchor["quote"]).toBe("request.token.id");
  expect(anchor["item"]).toBe(
    lineKey("app.py", "new", '    return f"tok:{request.token.id}"'),
  );
});

test(
  "a drag up over a line's thread is the passage c comments on",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const words = ["alpha one", "beta two", "beta three", "gamma four"];
    const patch =
      "diff --git a/a.py b/a.py\nnew file mode 100644\n--- /dev/null\n+++ b/a.py\n" +
      `@@ -0,0 +1,4 @@\n${words.map((line) => `+${line}\n`).join("")}`;
    const served = await serve(
      leafPage(
        "threaded diff",
        `<h1 id="title">Review</h1><lf-diff id="patch"><pre>${escapeHtml(patch)}</pre></lf-diff>`,
      ),
      {
        events: [
          userComment("Why three?", {
            element: "patch",
            item: lineKey("a.py", "new", "beta three"),
          }),
        ],
      },
    );
    await openPage(page, served.url);
    await waitForDiffRendered(page);
    await expect(page.locator("#patch [data-lf-thread]")).toBeVisible();
    const line = (text: string) =>
      wordBox(page.locator("lf-diff [data-line]", { hasText: text }), text);
    const [from, to] = [await line("gamma four"), await line("alpha one")];
    await select(
      page,
      [from.right - 1, from.y + from.height / 2],
      [to.x + 1, to.y + to.height / 2],
      24,
    );
    await page.keyboard.press("c");
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await writeField(page.locator(".lf-response-control"), "All of these.");
    await sending(page, "comment on the lines dragged over", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const said = (await served.readEvents()).findLast((e) => e.kind === "comment")!;
    expect((said["anchor"] as { quote?: string }).quote).toBe(words.join(" "));
  },
);

test("back returns from a thread a widget surface holds", async ({ page, serve }) => {
  const filler = Array.from(
    { length: 120 },
    (_, n) => `<p>Filler paragraph ${n}.</p>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Back from a diff thread",
      `<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch"></lf-diff><section id="far">${filler}</section>`,
    ),
    {
      events: [
        userComment("Keep this check beside the changed line.", {
          element: "patch",
          item: lineKey("app.py", "new", 'return "new"'),
          source: "review-patch",
          data_revision: 1,
        }),
      ],
    },
  );
  await served.setData(
    "review-patch",
    `diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1 +1 @@
-return "old"
+return "new"
`,
  );
  const [root] = await commentIds(served);

  for (const [label, arrived] of [
    ["plain", ""],
    ["fragment", "#title"],
  ] as const) {
    await test.step(label, async () => {
      await openPage(page, `${served.url}${arrived}`);
      await page.evaluate(() =>
        document.scrollingElement!.scrollTo({ top: 1e6, behavior: "instant" }),
      );
      const reading = await page.evaluate(() => document.scrollingElement!.scrollTop);
      expect(reading).toBeGreaterThan(2000);
      const entries = await page.evaluate(() => history.length);

      await page.keyboard.press("t");
      const thread = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
      await expect(thread).toBeFocused();
      await expect(thread).toBeInViewport();
      await scrollSettled(page);
      expect(
        await page.evaluate(() => document.scrollingElement!.scrollTop),
      ).toBeLessThan(reading - 1000);
      expect(await page.evaluate(() => history.length)).toBe(entries + 1);

      await page.goBack();
      await page.waitForFunction(
        (top: number) => Math.abs(document.scrollingElement!.scrollTop - top) <= 2,
        reading,
      );
    });
  }
});

test("a datum comment reveals its shadow host and outer tab", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "shadow datum reveal",
      `<h1 id="title">Review</h1>
<lf-tabs id="views">
  <lf-tab id="overview" label="Overview"><p>Start here.</p></lf-tab>
  <lf-tab id="patch-tab" label="Patch">
    <lf-diff id="patch" source="review-patch"></lf-diff>
  </lf-tab>
</lf-tabs>`,
    ),
    {
      events: [
        userComment("Review the new value.", {
          element: "patch",
          item: lineKey("app.py", "new", 'return "new"'),
        }),
      ],
    },
  );
  await served.setData(
    "review-patch",
    `diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1 +1 @@
-return "old"
+return "new"
`,
  );
  await openPage(page, served.url);
  const patchTab = page.locator("#patch-tab");
  await expect(patchTab).toHaveAttribute("hidden", /.*/);
  const [threadId] = await commentIds(served);
  const quote = await threadHead(page, threadId!);
  await expect(quote).not.toHaveAttribute("data-lf-detached", "");

  await showOnPage(page);
  await expect(patchTab).not.toHaveAttribute("hidden", /.*/);
  const added = page.locator(
    "lf-diff [data-line-type='change-addition'][data-lf-item-label='app.py · new line 1']",
  );
  await expect(added).toBeInViewport();
  await expect(added).toHaveAttribute("data-lf-mark", /\bhere\b/);
});

test("a comment stays on its line while the diff holds the line", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "one commented file",
      '<h1>Review</h1><lf-diff id="patch" source="review-patch"></lf-diff>',
    ),
  );
  const lines = [
    "def first(row):",
    "    if not row:",
    "        return None",
    "    return row.id",
    "def second(row):",
    "    return None",
    "def third(row):",
    "        return None",
    "    return row.total",
  ];
  const show = (nextLines: readonly string[]) =>
    served.setData(
      "review-patch",
      `diff --git a/rows.py b/rows.py\nnew file mode 100644\n--- /dev/null\n+++ b/rows.py\n@@ -0,0 +1,${nextLines.length} @@\n` +
        nextLines.map((l) => `+${l}\n`).join(""),
    );

  await show(lines);
  await openPage(page, served.baseUrl);
  for (const number of [4, 8]) {
    await page
      .getByRole("button", {
        name: `Comment on rows.py · new line ${number}`,
        exact: true,
      })
      .click();
    await writeField(page.locator(".lf-response-control"), `About line ${number}.`);
    await sending(page, `comment on line ${number}`, () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
  }
  const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
  expect(
    comments.map((c) => JSON.parse(String((c["anchor"] as { item: string }).item))),
  ).toEqual([
    ["rows.py", "new", "    return row.id"],
    [
      "rows.py",
      "new",
      "        return None",
      "def third(row):",
      "    return row.total",
    ],
  ]);
  const [unique, repeated] = comments.map((c) => String(c["id"])) as [string, string];

  const under = (thread: string) =>
    page
      .locator(`#patch [data-lf-thread="${thread}"]`)
      .evaluate(
        (el) =>
          el
            .closest(".lf-diff-thread-outlet")!
            .previousElementSibling!.querySelector<HTMLElement>("[data-lf-item]")!
            .dataset["lfItemLabel"],
      );

  expect(await under(unique)).toBe("rows.py · new line 4");
  await show([
    "import logging",
    "",
    ...lines.slice(0, 5),
    "    return row.name",
    ...lines.slice(6),
  ]);
  await told(page);
  await expect(page.locator("#patch")).toContainText("import logging");
  for (const reload of [false, true]) {
    if (reload) {
      await page.reload();
      await waitUntilReady(page);
    }
    expect([await under(unique), await under(repeated)]).toEqual([
      "rows.py · new line 6",
      "rows.py · new line 10",
    ]);
  }
  const status = (await openPanelThread(page, unique)).locator(".lf-anchor-status");
  await expect(status).toHaveCount(0);

  await show([...lines.slice(0, 3), "    return row.key", ...lines.slice(4)]);
  await told(page);
  await expect(page.locator(`#patch [data-lf-thread="${unique}"]`)).toHaveCount(0);
  await expect(status).toHaveText("Earlier data");
  await expect(await threadHead(page, unique)).toContainText(
    "rows.py · “return row.id”",
  );
  expect(await under(repeated)).toBe("rows.py · new line 8");

  await page.locator("#patch summary.lf-diff-head").click();
  await renderAnchors.call("openWithoutTravel", page, unique);
  await show([...lines, "# The end."]);
  await expect(status).toHaveCount(0);
  await show([...lines.slice(0, 3), "    return row.slug", ...lines.slice(4)]);
  await expect(status).toHaveText("Earlier data");
  await expect(page.locator("#patch [data-line]")).toHaveCount(0);
});

test("a comment on a closed file's line takes its new number as the line moves", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "one closed file",
      '<h1>Review</h1><lf-diff id="patch" source="review-patch" collapsed></lf-diff>',
    ),
  );
  const show = (lines: readonly string[]) =>
    served.setData(
      "review-patch",
      `diff --git a/rows.py b/rows.py\nnew file mode 100644\n--- /dev/null\n+++ b/rows.py\n@@ -0,0 +1,${lines.length} @@\n` +
        lines.map((line) => `+${line}\n`).join(""),
    );
  await show(["import csv", "import json", "import os"]);
  await openPage(page, served.url);
  await waitForDiffRendered(page);
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Is this used?",
    anchor: {
      element: "patch",
      item: lineKey("rows.py", "new", "import csv"),
      source: "review-patch",
    },
  });
  await told(page);
  const [id] = await commentIds(served);
  const head = await threadHead(page, id!);
  await expect(head).toHaveText("§ rows.py · new line 1");

  // The file keeps its counts, so nothing the diff draws changes.
  const drawn = () => page.locator("#patch").evaluate((diff) => diff.outerHTML);
  const before = await drawn();
  await show(["import json", "import os", "import csv"]);
  await told(page);
  await expect(head).toHaveText("§ rows.py · new line 3");
  expect(await drawn()).toBe(before);
  await expect(page.locator("#patch [data-line]")).toHaveCount(0);
});

test("a collapsed diff renders only opened files and hydrates comment travel", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "collapsed diff",
      '<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch" collapsed></lf-diff>',
    ),
    {
      events: [
        userComment("Review the second value.", {
          element: "patch",
          item: lineKey("second.py", "new", 'return "new second"'),
        }),
      ],
    },
  );
  await served.setData("review-patch", TWO_FILE_MANIFEST);
  const [thread] = await commentIds(served);

  const landed = (page: Page) =>
    page.waitForFunction(() => {
      const chain: Element[] = [];
      for (
        let at: Element | null = document.activeElement;
        at;
        at = at.shadowRoot?.activeElement ?? null
      ) {
        chain.push(at);
      }
      return chain.some((node) =>
        node.closest?.(".lf-diff-thread-outlet .lf-page-thread"),
      );
    });

  for (const [activation, superseded] of [
    ["mouse", false],
    ["keyboard", false],
    ["mouse", true],
  ] as const) {
    await test.step(`${activation} (superseded=${superseded})`, async () => {
      const page = await browser.newPage();
      await openPage(page, served.url);
      await expect(page.locator("lf-diff details")).toHaveCount(2);
      await expect(page.locator("lf-diff [data-line]")).toHaveCount(0);
      await expect(page.locator("lf-diff .lf-diff-thread-outlet")).toHaveCount(0);
      await expect(
        page.locator('.lf-margin-marker[data-lf-kinds~="comment"]'),
      ).toHaveCount(1);

      await page.locator("lf-diff summary").first().click();
      await expect(
        page.locator("lf-diff [data-lf-item-label='first.py · new line 1']"),
      ).toHaveCount(1);
      await expect(
        page.locator("lf-diff [data-lf-item-label='second.py · new line 1']"),
      ).toHaveCount(0);

      if (activation === "keyboard") await resized(page, 400, 900);
      const quote = await threadHead(page, thread!);
      await expect(quote).not.toHaveAttribute("data-lf-detached", "");
      await diffHoldsInPage.call("holdDiffs", page);
      await showOnPage(page, activation === "keyboard");
      await diffHoldsInPage.waitFor("holds", page, [1], { polling: PROBE_POLL_MS });
      const search = page.locator("lf-diff .lf-diff-search input");
      if (superseded) {
        await search.click();
        await expect(search).toBeFocused();
      }
      await diffHoldsInPage.call("releaseDiffs", page);
      const second = page.locator(
        "lf-diff [data-lf-item-label='second.py · new line 1']",
      );
      await expect(second).toBeInViewport();
      await expect(page.locator("lf-diff .lf-diff-thread-outlet")).toHaveCount(1);
      const reply = page.locator("lf-diff .lf-diff-thread-outlet leaf-text");
      if (superseded) {
        await expect(search).toBeFocused();
        await (await threadRow(page, thread!)).click();
      }
      await landed(page);
      await expect(second).toHaveAttribute("data-lf-mark", /\bhere\b/);
      await expect(
        page.locator('.lf-margin-marker[data-lf-kinds~="comment"]'),
      ).toHaveCount(0);

      const details = page.locator("lf-diff .lf-diff-file > details").nth(1);
      await details.evaluate((el) => {
        (el as HTMLDetailsElement).open = false;
      });
      await expect(reply).toHaveCount(0);
      await threadHead(page, thread!);
      await showOnPage(page, true);
      await landed(page);
    });
  }
});

test("reaching a line thread opens the closed file it is about", async ({
  page,
  serve,
}) => {
  const added = Array.from({ length: 300 }, (_, i) => `+line ${i + 1}\n`).join("");
  const longFile = {
    files: [
      {
        path: "long.py",
        patch: `diff --git a/long.py b/long.py\n--- a/long.py\n+++ b/long.py\n@@ -1 +1,300 @@\n-old\n${added}`,
      },
    ],
  };
  const line = lineKey("long.py", "new", "line 280");
  const served = await serve(
    leafPage(
      "closed files",
      '<h1 id="title">Review</h1>' +
        '<lf-diff id="walked" source="long-patch" collapsed></lf-diff>' +
        '<lf-diff id="earlier" source="earlier-patch" collapsed></lf-diff>' +
        '<lf-diff id="pressed" source="long-patch" collapsed></lf-diff>',
    ),
    {
      events: [
        userComment("About the walked line.", { element: "walked", item: line }),
        userComment("About the earlier line.", {
          element: "earlier",
          item: lineKey("second.py", "new", 'return "gone"'),
          source: "earlier-patch",
        }),
        userComment("About the pressed line.", { element: "pressed", item: line }),
      ],
    },
  );
  await served.setData("earlier-patch", TWO_FILE_MANIFEST);
  await served.setData("long-patch", longFile);
  await openPage(page, served.url);

  const markerFor = (section: string) =>
    page.locator(`[data-lf-margin-for^="item:${section}/"] .lf-margin-marker`);
  const waitInSeat = (section: string) =>
    page.waitForFunction((sec: string) => {
      const at = document.activeElement;
      return (
        at?.closest("lf-diff")?.id === sec &&
        Boolean(at.closest(".lf-diff-thread-outlet .lf-page-thread"))
      );
    }, section);
  const pressMarker = async (section: string, row: Locator) => {
    await row.scrollIntoViewIfNeeded();
    await rendered(page);
    await markerFor(section).click();
  };

  await test.step("walk", async () => {
    const entries = await page.evaluate(() => history.length);
    await page.keyboard.press("t");
    await expect(page.locator(`#walked [data-lf-item='${line}']`)).toBeInViewport();
    await waitInSeat("walked");
    expect(await page.evaluate(() => history.length)).toBe(entries + 1);
    await page.goBack();
    await expect(page.locator("#walked .lf-diff-file summary")).toBeInViewport();
  });

  await test.step("press", async () => {
    await pressMarker("pressed", page.locator("#pressed .lf-diff-file summary"));
    const drawn = page.locator(`#pressed [data-lf-item='${line}']`);
    await expect(drawn).toBeInViewport();
    await expect(drawn).toHaveAttribute("data-lf-mark", /\bhere\b/);
    await waitInSeat("pressed");
    await page.goBack();
    await expect(page.locator("#pressed .lf-diff-file summary")).toBeInViewport();
  });

  await test.step("earlier data", async () => {
    const file = page.locator("#earlier .lf-diff-file > details").nth(1);
    await pressMarker("earlier", file.locator("summary"));
    await expect(file).toHaveAttribute("open", "");
    await expect(page.locator(".lf-margin-preview .lf-anchor-status")).toHaveText(
      "Earlier data",
    );
    await markerFor("earlier").click();
    await expect(page.locator(".lf-margin-preview .lf-anchor-status")).toBeHidden();
  });
});

test("annotations inside closed boxes stay withheld until opened", async ({
  page,
  serve,
}) => {
  const anchors: Array<Record<string, unknown>> = [
    { element: "folded" },
    { element: "direct-fold", quote: "Direct folded text." },
    { element: "summary-fold", quote: "Notes summary" },
    { element: "tip" },
    { element: "rail" },
    { element: "laid-note" },
    { element: "unchosen" },
    { element: "patch", item: lineKey("first.py", "new", 'return "new first"') },
  ];
  const served = await serve(
    leafPage(
      "closed boxes",
      '<h1 id="title">Review</h1>' +
        '<details id="direct-fold"><summary>Notes</summary>Direct folded text.' +
        '<p id="folded">The retry waits grow without bound.</p></details>' +
        '<details id="summary-fold"><summary>Notes summary</summary>' +
        "<p>Body behind summary.</p></details>" +
        '<p id="tipped">Tipped <span id="tip" popover>Words a popover holds.</span></p>' +
        '<p id="railed">Railed <span id="rail" popover>Words drawn in flow.</span></p>' +
        '<details id="offers"><summary>Offers</summary><p>Plain words ' +
        '<lf-suggestion id="offer"><lf-old>two</lf-old><lf-new>three</lf-new>' +
        "</lf-suggestion> follow.</p></details>" +
        '<div id="laid" hidden="until-found"><p id="laid-note">Also ' +
        '<lf-suggestion id="laid-offer"><lf-old>red</lf-old><lf-new>blue</lf-new>' +
        "</lf-suggestion>.</p></div>" +
        '<lf-tabs id="tabs">' +
        '<lf-tab id="tab-one" label="One"><p id="shown">First tab.</p></lf-tab>' +
        '<lf-tab id="tab-two" label="Two"><p id="unchosen">Second tab.</p></lf-tab>' +
        "</lf-tabs>" +
        '<lf-diff id="patch" source="patch" collapsed></lf-diff>',
      {
        head:
          '<style>#laid[hidden="until-found"] { content-visibility: visible; visibility: hidden; }' +
          "#rail { display: inline; position: static; overflow: visible; }</style>",
      },
    ),
    {
      events: anchors.map((anchor) =>
        userComment(
          `About ${String(anchor["quote"] ?? anchor["element"])}.`,
          anchor,
          anchor["element"] === "unchosen" ? { id: "t-unchosen" } : undefined,
        ),
      ),
    },
  );
  await served.setData("patch", TWO_FILE_MANIFEST);
  await openPage(page, served.url);

  const file = page.locator("#patch .lf-diff-file > details").first();
  const line = page.locator("#patch [data-lf-item-label='first.py · new line 1']");
  await file.evaluate((d) => {
    (d as HTMLDetailsElement).open = true;
  });
  await expect(line).toBeAttached();
  await file.evaluate((d) => {
    (d as HTMLDetailsElement).open = false;
  });

  const row = (key: string) =>
    page.locator(`.lf-margin-cluster[data-lf-margin-for="${key}"]`);

  await test.step("suggestions and threads withheld while closed", async () => {
    for (const key of [
      "offer",
      "laid-offer",
      "laid-note",
      "folded",
      "direct-fold",
      "tip",
      "unchosen",
    ]) {
      await expect(row(key)).toBeAttached();
      await expect(row(key)).toBeHidden();
    }
    const diffRow = page.locator(
      '.lf-margin-cluster[data-lf-margin-for^="item:patch/"]',
    );
    await expect(diffRow).toBeAttached();
    await expect(diffRow).toBeHidden();
    await expect(
      page.locator('.lf-margin-cluster[data-lf-margin-for^="id:summary-fold/"]'),
    ).toBeVisible();
    await expect(row("rail")).toBeVisible();
  });

  await test.step("opening closed boxes reveals their annotations", async () => {
    await page.locator("#offers > summary").click();
    await expect(row("offer")).toBeVisible();
    await page.locator("#laid").evaluate((box) => box.removeAttribute("hidden"));
    await expect(row("laid-offer")).toBeVisible();
    await expect(row("laid-note")).toBeVisible();
    await page.locator("#direct-fold > summary").click();
    await expect(row("folded")).toBeVisible();
    await expect(row("direct-fold")).toBeVisible();
    await renderAnchors.call("showPopover", page.locator("#tip"));
    await rendered(page);
    await expect(row("tip")).toBeHidden();
    await page.locator("#tip").evaluate((tip) => (tip as HTMLElement).hidePopover());
    await page.getByRole("tab", { name: "Two" }).click();
    await expect(row("unchosen")).toBeVisible();
    await file.evaluate((d) => {
      (d as HTMLDetailsElement).open = true;
    });
    await expect(
      page.locator("#patch .lf-diff-thread-outlet .lf-page-thread"),
    ).toBeVisible();
  });

  await test.step("Threads panel reaches and opens a hidden tab", async () => {
    await page.getByRole("tab", { name: "One" }).click();
    await expect(row("unchosen")).toBeHidden();
    await (await threadRow(page, "t-unchosen")).click();
    await expect(page.locator("#unchosen")).toBeVisible();
    await expect(row("unchosen")).toBeVisible();
  });
});

test("hidden deck card annotations stay withheld", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Deck hidden annotations",
      '<header><h1 id="title">Decisions</h1></header>' +
        '<lf-deck id="deck">' +
        '<lf-group id="card-one" label="First decision">' +
        "<p>First card prose.</p>" +
        '<lf-options id="pick-one"><lf-option id="pick-one-a" label="Option A">Option A</lf-option></lf-options></lf-group>' +
        '<lf-group id="card-two" label="Second decision">' +
        "<p>Second card prose with enough words to reach across the card.</p>" +
        '<lf-options id="pick-two"><lf-option id="pick-two-a" label="Option B">Option B</lf-option></lf-options></lf-group>' +
        '<lf-group id="card-three" label="Third decision">' +
        "<p>Third card prose with enough words to reach across the card.</p>" +
        '<lf-options id="pick-three"><lf-option id="pick-three-a" label="Option C">Option C</lf-option></lf-options></lf-group>' +
        "</lf-deck>",
      {
        layout: "workspace",
        head: "<style>main > * { max-inline-size: var(--lf-col); margin-inline: auto; }</style>",
      },
    ),
    {
      events: [
        userComment("About card one.", { element: "card-one" }, { id: "c1" }),
        {
          kind: "reply",
          author: "agent",
          agent: "Codex",
          parent: "c1",
          responds: "c1",
          revision: 1,
          text: "Reply on card one.",
        },
        userComment("About card two.", { element: "card-two" }, { id: "c2" }),
      ],
    },
  );
  await openPage(page, served.url);
  await resized(page, 800, 800);

  const row = (key: string) =>
    page.locator(`.lf-margin-cluster[data-lf-margin-for="${key}"]`);

  await page.locator(".lf-deck-forward").click();
  await expect(page.locator("#card-two")).toBeVisible();
  await expect(row("card-one")).toBeHidden();
  await expect(row("card-three")).toBeHidden();
  const activeMarker = row("card-two").locator(".lf-margin-marker");
  await expect(activeMarker).toBeVisible();
  await page.waitForFunction(
    () =>
      ![
        ...document.querySelectorAll(
          "lf-deck > [data-lf-view], lf-deck > .lf-deck-end",
        ),
      ].some((el) =>
        el
          .getAnimations()
          .some((a) => a.playState === "running" || a.playState === "paused"),
      ),
  );
  await marginsLaidOut(page);
  const activeCard = (await page.locator("#card-two").boundingBox())!;
  expect((await activeMarker.boundingBox())!.y).toBeGreaterThanOrEqual(
    activeCard.y - 2,
  );
  expect(
    await activeMarker.evaluate((marker) => {
      const r = marker.getBoundingClientRect();
      const hit = (marker.getRootNode() as Document).elementFromPoint(
        r.left + r.width / 2,
        r.top + r.height / 2,
      );
      return marker.contains(hit);
    }),
  ).toBe(true);

  await page.locator(".lf-deck-forward").click();
  await expect(page.locator("#card-three")).toBeVisible();
  await expect(row("card-one")).toBeHidden();
  await expect(row("card-two")).toBeHidden();
  await expect(row("card-three")).toBeHidden();

  await (await threadRow(page, "c1")).click();
  await expect(page.locator("#card-one")).toBeVisible();
  await expect(row("card-one").locator(".lf-margin-entry:visible")).toHaveCount(2);
  await expect(row("card-two")).toBeHidden();
  await expect(row("card-three")).toBeHidden();

  await page.keyboard.press("Escape");
  await page.locator(".lf-deck-forward").click();
  await expect(page.locator("#card-two")).toBeVisible();
  await expect(row("card-one")).toBeHidden();
  await expect(row("card-three")).toBeHidden();
});

test("back while a thread's file loads leaves the user where back took them", async ({
  page,
  serve,
}) => {
  const added = Array.from({ length: 300 }, (_, i) => `+line ${i + 1}\n`).join("");
  const served = await serve(
    leafPage(
      "closed file",
      '<h1 id="title">Review</h1><lf-diff id="patch" source="long-patch" collapsed></lf-diff>',
    ),
    {
      events: [
        userComment("About line 280.", {
          element: "patch",
          item: lineKey("second.py", "new", "line 280"),
        }),
      ],
    },
  );
  await served.setData("long-patch", {
    files: [
      {
        path: "second.py",
        patch: `diff --git a/second.py b/second.py\n--- a/second.py\n+++ b/second.py\n@@ -1 +1,300 @@\n-old\n${added}`,
      },
    ],
  });
  await openPage(page, served.url);
  await page.evaluate(() => {
    location.hash = "title";
    scrollTo(0, 0);
  });
  await focusInPage.call("releaseFocus", page);
  const entries = await page.evaluate(() => history.length);
  await diffHoldsInPage.call("holdDiffs", page);
  await page.locator('[data-lf-margin-for^="item:patch/"] .lf-margin-marker').click();
  await diffHoldsInPage.waitFor("holds", page, [1], { polling: PROBE_POLL_MS });
  await page.goBack();
  await page.waitForFunction(() => location.hash === "");
  await diffHoldsInPage.call("releaseDiffs", page);
  const line = page.locator("lf-diff [data-lf-item-label='second.py · new line 280']");
  await expect(line).toHaveCount(1);
  await page.evaluate(
    () =>
      new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      ),
  );
  // Should the line stay in view (#13048), where focus and history stand then tell which
  // owner moved the user to it: the thread's own route, the margin's landing or another
  // scroll.
  await expect(line)
    .not.toBeInViewport()
    .catch(async (error: Error) => {
      const state = await page.evaluate(() => {
        let at = document.activeElement;
        while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
        const tag = (at?.cloneNode(false) as Element | undefined)?.outerHTML;
        return `focus ${tag}, history ${history.length}, scrollY ${scrollY}`;
      });
      throw new Error(`line in view after Back: ${state}\n${error.message}`);
    });
  expect(await page.evaluate(() => [history.length, location.hash])).toEqual([
    entries,
    "",
  ]);
  await page.goForward();
  await page.waitForFunction(() => location.hash === "#title");
});

test("a hunk step waiting on a file leaves a user who moved on", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "collapsed diff",
      '<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch" collapsed></lf-diff>',
    ),
  );
  await served.setData("review-patch", TWO_FILE_MANIFEST);
  await openPage(page, served.url);
  await page.locator("lf-diff summary").first().click();
  await expect(
    page.locator("lf-diff [data-lf-item-label='first.py · new line 1']"),
  ).toHaveCount(1);
  await page.locator("lf-diff").evaluate((node) => {
    (node as HTMLElement).tabIndex = -1;
    (node as HTMLElement).focus();
  });
  await page.keyboard.press("]");
  await expect(page.locator(".lf-live")).toContainText("Hunk 1 of 1");

  await diffHoldsInPage.call("holdDiffs", page);
  await page.keyboard.press("]");
  await diffHoldsInPage.waitFor("holds", page, [1], { polling: PROBE_POLL_MS });
  await page.locator("#title").click();
  await diffHoldsInPage.call("releaseDiffs", page);
  await expect(
    page.locator("lf-diff [data-lf-item-label='second.py · new line 1']"),
  ).toHaveCount(1);
  await page.evaluate(
    () =>
      new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      ),
  );
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
});

test("a diff tracks each write of its source", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "changing diff",
      '<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch" collapsed></lf-diff>',
    ),
  );
  const manifest = (filePath: string, oldVal: string, newVal: string) => ({
    files: [
      {
        path: filePath,
        patch: `diff --git a/${filePath} b/${filePath}\n--- a/${filePath}\n+++ b/${filePath}\n@@ -1 +1 @@\n-return '${oldVal}'\n+return '${newVal}'\n`,
      },
    ],
  });
  await served.setData("review-patch", manifest("first.py", "old", "first"));
  await openPage(page, served.url);
  await expect(page.locator("lf-diff summary")).toContainText("first.py");

  await served.setData("review-patch", manifest("second.py", "old", "second"));
  await told(page);
  const summary = page.locator("lf-diff summary");
  await expect(summary).toContainText("second.py");
  await expect(summary).not.toContainText("first.py");
  await summary.click();
  await expect(
    page.locator("lf-diff [data-lf-item-label='second.py · new line 1']"),
  ).toHaveCount(1);
});

for (const [manifest, mobile] of [
  [false, true],
  [true, false],
] as const) {
  test(`a diff shows native file metadata without empty disclosures (manifest=${manifest}, mobile=${mobile})`, async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Native Git changes",
        '<h1 id="changes">Changes</h1><lf-diff id="mixed-rename-diff"' +
          (manifest
            ? ' source="native-patch">'
            : `><pre>${escapeHtml(NATIVE_METADATA_DIFF)}</pre>`) +
          "</lf-diff>",
      ),
    );
    if (manifest) {
      await served.setData(
        "native-patch",
        await patchManifest(NATIVE_METADATA_DIFF, isolatedSession.env),
      );
    }
    const context = await browser.newContext({
      viewport: { width: mobile ? 390 : 1280, height: 900 },
      hasTouch: mobile,
    });
    const page = await context.newPage();
    await openPage(page, served.url);

    const rename = "old-name.js → new-name.js";
    const renameSaid = [
      (await pageWordsInPage.call("says", page.locator("body"))).includes(rename),
      (await pageWordsInPage.call("named", page.locator("body"))).includes(rename),
    ];
    const result = await page.evaluate(() => {
      const host = document.querySelector("#mixed-rename-diff")!;
      const drawing = host.querySelector(":scope > [data-lf-gen]")!;
      const renames = [...drawing.querySelectorAll<HTMLElement>(".lf-diff-metadata")];
      const [first, quoted, bom] = renames;
      return {
        rendered: host.hasAttribute("data-lf-rendered"),
        error: host.querySelector(".lf-error")?.firstChild?.textContent ?? null,
        details: drawing.querySelectorAll("details").length,
        diffs: drawing.querySelectorAll("pre").length,
        renameCount: renames.length,
        evidence: [...drawing.querySelectorAll(".lf-diff-evidence")].map(
          (n) => n.textContent,
        ),
        metadata: renames
          .slice(3)
          .map((n) => n.querySelector(".lf-diff-stat")!.textContent),
        copied: [...drawing.querySelectorAll("summary")]
          .find((n) => (n.textContent ?? "").includes("edited-copy.js"))
          ?.textContent?.includes("copied"),
        overflow: host.scrollWidth > host.clientWidth,
        pathsVisible: [...drawing.querySelectorAll("summary .lf-diff-base")].every(
          (n) => n.getBoundingClientRect().width > 1,
        ),
        metadataLines: renames.reduce(
          (total, n) => total + n.querySelectorAll("[data-line]").length,
          0,
        ),
        from: first?.querySelector(".lf-diff-source-path")?.textContent ?? null,
        to: first?.querySelector(".lf-diff-destination-path")?.textContent ?? null,
        stat: first?.querySelector(".lf-diff-stat")?.textContent ?? null,
        generated: first?.dataset["lfGen"] === "1",
        saidOverride: first?.hasAttribute("data-lf-said") ?? null,
        quotedFrom: quoted?.querySelector(".lf-diff-source-path")?.textContent ?? null,
        quotedTo:
          quoted?.querySelector(".lf-diff-destination-path")?.textContent ?? null,
        bomFrom: bom?.querySelector(".lf-diff-source-path")?.textContent ?? null,
        bomTo: bom?.querySelector(".lf-diff-destination-path")?.textContent ?? null,
        lines: [...drawing.querySelectorAll("[data-line]")].map((l) => l.textContent),
      };
    });
    expect(result).toEqual({
      rendered: true,
      error: null,
      details: 6,
      diffs: 6,
      renameCount: 8,
      evidence: [
        "mode 100644 → 100755",
        "mode 100644 → 120000",
        "mode 120000 → 100644",
        "mode 100644 → 120000",
        "binary content · mode 100644 → 120000",
      ],
      metadata: [
        "mode 100644 → 100755",
        "binary content",
        "copied",
        "added",
        "deleted",
      ],
      copied: true,
      overflow: false,
      pathsVisible: true,
      metadataLines: 0,
      from: "old-name.js",
      to: "new-name.js",
      stat: "renamed",
      generated: true,
      saidOverride: false,
      quotedFrom: "old\tname.js",
      quotedTo: "new\tname.js",
      bomFrom: "\ufeffold.js",
      bomTo: "\ufeffnew.js",
      lines: [
        "const value = 1;",
        "const value = 2;",
        "const original = 1;",
        "const copied = 2;",
        "before",
        "target",
        "target",
        "after",
        "target",
        "target",
        "binary-target",
      ],
    });
    expect(renameSaid).toEqual([true, false]);

    for (const [filePath, side, text] of [
      ["type-change", "old", "before"],
      ["type-change", "new", "target"],
      ["reverse-type", "old", "target"],
      ["reverse-type", "new", "after"],
      ["same-type-text", "old", "target"],
      ["same-type-text", "new", "target"],
    ] as const) {
      const line = page.locator(
        `lf-diff [data-lf-item-label='${filePath} · ${side} line 1']`,
      );
      await expect(line).toHaveText(text);
      const key = (await line.getAttribute("data-lf-item"))!;
      const comment = page.getByRole("button", {
        name: `Comment on ${filePath} · ${side} line 1`,
        exact: true,
      });
      if (mobile) {
        await comment.tap();
      } else {
        await line.hover();
        await comment.click();
      }
      const outlet = page.locator(
        `lf-diff .lf-diff-thread-outlet[data-lf-thread-item='${key}']`,
      );
      await expect(outlet.locator(".lf-response-control")).toBeFocused();
      await page.keyboard.press("Escape");
      const diffId = (await page.locator("lf-diff").getAttribute("id"))!;
      const item = JSON.stringify([filePath, "source", side, 1]);
      const at = await anchorsInPage.call("resolved", page, {
        element: diffId,
        item,
      });
      expect([at?.passage, at?.words]).toEqual([false, text]);
      await expect(
        page.locator(`lf-diff [data-lf-item='["${filePath}","file"]']`),
      ).toHaveCount(1);
    }
  });
}
