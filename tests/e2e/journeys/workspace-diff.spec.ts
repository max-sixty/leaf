import { expect, test } from "../harness/fixtures.ts";
import { leafPage, patchManifest } from "../harness/serve.ts";
import { openPage, rendered, resized } from "../harness/waits.ts";

test("a file picked in a pane's tree starts at its first line, however far down the last was read", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const longPatch = (path: string, lines: number) =>
    `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,${lines} +1,${lines} @@\n` +
    Array.from({ length: lines }, (_, i) => `-old line ${i}\n+new line ${i}\n`).join(
      "",
    );
  const served = await serve(
    leafPage(
      "Navigate a long patch",
      `<header><h1>Review files</h1></header><div id="regions">
<lf-pane id="files-pane" label="Files"><header>Files</header><lf-file-tree id="files" for="patch"></lf-file-tree></lf-pane>
<lf-pane id="patch-pane" label="Patch"><header>Patch</header><div id="evidence"><p>Inspect each file.</p><lf-diff id="patch" source="change" view="file"></lf-diff></div></lf-pane></div>`,
      {
        head: "<style>#regions { display: grid; grid-template-columns: 240px minmax(0, 1fr); }</style>",
        layout: "workspace",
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

  const readDown = async () => {
    await evidence.evaluate((el) => {
      el.scrollTop = 900;
    });
    await rendered(page);
    expect(await evidence.evaluate((el) => el.scrollTop)).toBeGreaterThan(400);
  };
  // The first line stands under the file's pinned name, inside the pane.
  const startsAtTop = async (name: string) => {
    await expect(visible).toContainText(name);
    await expect
      .poll(() =>
        visible.evaluate((fold) => {
          const port = fold.closest("#evidence")!.getBoundingClientRect();
          const head = fold.querySelector("summary")!.getBoundingClientRect();
          const line = fold.querySelector(".lf-diff-line > [data-line]");
          if (!line?.textContent?.includes("old line 0")) return false;
          const { top, bottom } = line.getBoundingClientRect();
          return (
            head.top >= port.top - 1 && top >= head.bottom - 1 && bottom <= port.bottom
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
