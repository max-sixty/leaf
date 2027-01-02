/** The npm package `libraries/markdown-editor/` builds runs in an app with no Leaf in
 *  it, on CodeMirror as published. Leaf's own fields run a CodeMirror that Leaf adapts
 *  (`build/vendor.ts`), so their specs don't show this. */
import fs from "node:fs";
import path from "node:path";
import { buildPackage } from "../../../build/npm.ts";
import { build } from "../../../build/esbuild.ts";
import { expect, test } from "../harness/fixtures.ts";
import { REPO_ROOT } from "../harness/session.ts";

const APP = `
  import { EditorView, keymap } from "@codemirror/view";
  import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
  import { markdownEditor, renderMarkdown } from "codemirror-markdown-editor";
  import "codemirror-markdown-editor/style.css";
  window.renderMarkdown = renderMarkdown;
  new EditorView({
    parent: document.body,
    doc: "**Notes**",
    extensions: [history(), keymap.of([...defaultKeymap, ...historyKeymap]), markdownEditor()],
  });
`;

test("the Markdown editor's npm package draws and continues a list in an app's own CodeMirror", async ({
  watchedBrowser,
}, testInfo) => {
  const packages = testInfo.outputPath("packages");
  await buildPackage("markdown-editor", packages);
  const out = testInfo.outputPath("app");
  await build({
    stdin: { contents: APP, resolveDir: REPO_ROOT },
    nodePaths: [packages, path.join(REPO_ROOT, "node_modules")],
    bundle: true,
    format: "iife",
    outfile: path.join(out, "app.js"),
  });
  const context = await watchedBrowser.unwatched.newContext();
  try {
    const page = await context.newPage();
    const errors: Error[] = [];
    page.on("pageerror", (error) => errors.push(error));
    await page.setContent("<!doctype html><body></body>");
    await page.addStyleTag({ path: path.join(out, "app.css") });
    await page.addScriptTag({
      content: fs.readFileSync(path.join(out, "app.js"), "utf8"),
    });

    const editor = page.locator(".cm-content");
    // The caret starts at the text's start, and brings back no syntax until the user comes.
    await expect(editor.locator(".cm-line")).toHaveText("Notes");
    await editor.focus();
    await expect(editor.locator(".cm-line")).toHaveText("**Notes**");

    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("- **one**");
    await page.keyboard.press("Enter");
    await page.keyboard.type("two");
    // Return writes the next item's marker, and both items stand under drawn bullets.
    await expect(editor.locator(".cm-line")).toHaveText(["- one", "- two"]);
    await expect(editor.locator(".lf-md-listed")).toHaveCount(2);
    await expect(editor.locator("strong")).toHaveText("one");
    // CodeMirror's own sheet pads each line, which would stand the words off their boxes.
    await expect(editor.locator(".cm-line").first()).toHaveCSS("padding-left", "0px");
    // The caret brings back the syntax it reaches.
    await page.keyboard.press("ArrowUp");
    await expect(editor.locator(".cm-line").first()).toHaveText("- **one**");

    // A row of a table shows its source as it is pressed, and the row below stays put.
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("| a | b |\n| - | - |\n| one | two |\n| three | four |\n");
    const below = editor.locator(".lf-md-cell", { hasText: "three" });
    const before = await below.boundingBox();
    await editor.locator(".lf-md-cell", { hasText: "one" }).click();
    await expect(editor.locator(".lf-md-shows-source .lf-md-row-source")).toHaveText(
      "| one | two |",
    );
    expect(await below.boundingBox()).toEqual(before);

    // The package holds no maths font, and the app's server would answer 404 for Leaf's.
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Area $`x^2`$ and more");
    await expect(editor.locator("math")).toBeVisible();
    const styles = await page.evaluate(() =>
      document.adoptedStyleSheets
        .flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))
        .join(),
    );
    expect(styles).toContain("LeafMath");
    expect(styles).not.toContain("/vendor/");

    expect(
      await page.evaluate(() => {
        const { renderMarkdown } = window as unknown as {
          renderMarkdown(text: string, options?: { breaks: boolean }): string;
        };
        return [renderMarkdown("a\nb"), renderMarkdown("a\nb", { breaks: false })];
      }),
    ).toEqual([expect.stringContaining("a<br>b"), expect.stringContaining("a\nb")]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
