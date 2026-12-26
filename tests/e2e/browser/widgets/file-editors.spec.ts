/** What an `lf-file-editor` does with a reader's words when a save doesn't land. */
import fs from "node:fs";
import path from "node:path";
import type { Route } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { openPage } from "../../harness/waits.ts";

const NO_ANSWER = {
  chromiumOnly: true,
  text: "Failed to load resource: net::ERR_FAILED",
} as const;
const failPost = (route: Route) =>
  route.request().method() === "POST" ? route.abort() : route.continue();

for (const back of ["as they type on", "without another key", "in a file they left"])
  test(`words a lost signal kept from the file are saved once it is back, ${back}`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Notes",
        `<h1>Notes</h1><p><a id="go" href="#notes:b">The other file</a></p>` +
          `<lf-file-editor id="notes" source="a b"></lf-file-editor>`,
      ),
      { packages: ["file-editor"] },
    );
    const [file, other] = ["a", "b"].map((name) =>
      path.join(isolatedSession.dir, `${name}.md`),
    ) as [string, string];
    for (const [name, at] of [
      ["a", file],
      ["b", other],
    ] as const) {
      fs.writeFileSync(at, "Notes.\n", "utf8");
      await runLeaf(["file", "bind", served.pageDir, name, at], isolatedSession.env);
    }
    await openPage(page, served.baseUrl);
    const status = page.locator("#notes .lf-file-editor-status");
    await page.locator("#notes .cm-line", { hasText: "Notes." }).click();
    await page.keyboard.press("End");

    await page.route("**/api/files/*", failPost);
    await page.keyboard.type(" Lost");
    await expect(status).toContainText("Not saved");
    if (back === "in a file they left") {
      await page.locator("#go").click();
      await expect(status).toContainText("Auto-saves");
    }
    await page.unroute("**/api/files/*", failPost);

    if (back === "as they type on") await page.keyboard.type(" and found");
    else await page.evaluate(() => window.dispatchEvent(new Event("online")));
    const words = back === "as they type on" ? "Lost and found" : "Lost";
    await expect.poll(() => fs.readFileSync(file, "utf8")).toBe(`Notes. ${words}\n`);
    await expect(status).toContainText("Auto-saves");
    await consumeBrowserErrors(
      page,
      NO_ANSWER,
      ...(back === "in a file they left"
        ? [{ code: "words-left-screen", words: "Notes. Lost" } as const]
        : []),
    );
  });
