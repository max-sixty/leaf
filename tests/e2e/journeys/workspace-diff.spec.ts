import { expect, test } from "../harness/fixtures.ts";
import { leafPage, patchManifest } from "../harness/serve.ts";
import { openPage, resized, scrollSettled } from "../harness/waits.ts";

/** The two scrollports a file tree and its diff can share: a workspace's pane, and the
 *  page itself, where the file's pinned name stands below the page's own head room. */
const TREE = '<lf-file-tree id="files" for="patch"></lf-file-tree>';
const EVIDENCE =
  '<div id="evidence"><p>Inspect each file.</p><lf-diff id="patch" source="change" view="file"></lf-diff></div>';
const REGIONS = {
  pane: `<lf-pane id="files-pane" label="Files"><header>Files</header>${TREE}</lf-pane><lf-pane id="patch-pane" label="Patch"><header>Patch</header>${EVIDENCE}</lf-pane>`,
  page: `<aside id="files-pane">${TREE}</aside>${EVIDENCE}`,
};

for (const scroller of ["pane", "page"] as const)
  test(`a file picked in a tree starts at its first line, however far down the last was read (${scroller} scrolls)`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const longPatch = (path: string, lines: number) =>
      `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,${lines} +1,${lines} @@\n` +
      Array.from({ length: lines }, (_, i) => `-old line ${i}\n+new line ${i}\n`).join(
        "",
      );
    const inPane = scroller === "pane";
    const served = await serve(
      leafPage(
        "Navigate a long patch",
        `<header><h1>Review files</h1></header><div id="regions">${REGIONS[scroller]}</div>` +
          (inPane ? "" : '<p style="min-height: 1200px">Review context</p>'),
        {
          head: `<style>
          #regions { display: grid; grid-template-columns: 240px minmax(0, 1fr); }
          #files { --lf-top-start: 0px; margin: 0; padding: 0; }
          #patch { margin: 0; }
          aside#files-pane { position: sticky; top: var(--lf-top); align-self: start; }
          aside #files { --lf-file-tree-height: 250px; }
        </style>`,
          layout: inPane ? "workspace" : "column",
        },
      ),
    );
    await served.setData(
      "change",
      await patchManifest(
        longPatch("first.md", 100) +
          longPatch("second.md", 100) +
          longPatch("third.md", 3) +
          "diff --git a/z-mode.sh b/z-mode.sh\nold mode 100644\nnew mode 100755\n",
        isolatedSession.env,
      ),
    );
    await openPage(page, served.url);
    await resized(page, 810, 990);
    const item = (name: string) =>
      page.locator("#files").getByRole("treeitem", { name: new RegExp(`^${name},`) });
    const evidence = page.locator("#evidence");
    const visible = page.locator("#patch .lf-diff-fold:visible");
    await expect(visible).toContainText("first.md");

    if (inPane) {
      // The tree fills its pane with no height of its own written.
      const spare = await page.locator("#files").evaluate((tree) => {
        const pane = tree.closest("lf-pane")!;
        return (
          pane.getBoundingClientRect().bottom -
          parseFloat(getComputedStyle(pane).borderBottomWidth) -
          tree.getBoundingClientRect().bottom
        );
      });
      expect(Math.abs(spare)).toBeLessThanOrEqual(0.5);
    }

    const readDown = async () => {
      await evidence.hover();
      await page.mouse.wheel(0, 900);
      await expect
        .poll(() =>
          evidence.evaluate((el, pane) => (pane ? el.scrollTop : scrollY), inPane),
        )
        .toBeGreaterThan(400);
      await scrollSettled(page, inPane ? "#evidence" : undefined);
    };
    // The first line stands under the file's pinned name, inside the scrollport.
    const startsAtTop = async (name: string) => {
      await expect(visible).toContainText(name);
      await expect
        .poll(() =>
          visible.evaluate((fold) => {
            const port = fold.closest("lf-pane #evidence")?.getBoundingClientRect() ?? {
              top: 0,
              bottom: innerHeight,
            };
            const head = fold.querySelector("summary")!.getBoundingClientRect();
            const line = fold.querySelector(".lf-diff-line > [data-line]");
            if (!line?.textContent?.includes("old line 0")) return false;
            const { top, bottom } = line.getBoundingClientRect();
            return (
              head.top >= port.top - 1 &&
              top >= head.bottom - 1 &&
              bottom <= port.bottom
            );
          }),
        )
        .toBe(true);
      await expect(item(name)).toBeFocused();
    };

    // Again on the file already open, then by key onto one much shorter.
    for (let press = 0; press < 2; press += 1) {
      await readDown();
      await item("second.md").click();
      await startsAtTop("second.md");
    }
    await readDown();
    await item("second.md").press("ArrowDown");
    await page.keyboard.press("Enter");
    await startsAtTop("third.md");

    // A file that changed only its mode has no lines, and shows its metadata whole.
    await item("third.md").press("ArrowDown");
    await page.keyboard.press("Enter");
    const metadata = page.locator("#patch .lf-diff-metadata:visible");
    await expect(metadata).toContainText("z-mode.sh");
    await expect(metadata).toBeInViewport({ ratio: 1 });
    await expect(visible).toHaveCount(0);
    await expect(item("z-mode.sh")).toBeFocused();
  });
