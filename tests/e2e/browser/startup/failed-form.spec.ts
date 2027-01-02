import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { refuse } from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";

test("a form whose module never loads can't be sent as plain HTML", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Shed",
      '<h1>Shed</h1><lf-playground id="size" label="What size?"><form>' +
        '<label>Paint <input name="paint"></label>' +
        "<button>Use this size</button></form></lf-playground>",
    ),
    { packages: ["default", "playground"] },
  );
  await page.route("**/widgets/lf-playground.js", refuse);
  await page.goto(served.baseUrl, { waitUntil: "commit" });
  await expect(page.locator("#size .lf-error")).toBeVisible();
  await expect(page.getByLabel("Paint")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Use this size" })).toBeDisabled();
  await consumeBrowserErrors(page, "lf-playground");
});

test("a widget that fails under a Leaf newer than the page says so in place of its error", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Shed",
      '<h1>Shed</h1><lf-playground id="size" label="What size?"><form>' +
        '<label>Paint <input name="paint"></label></form></lf-playground>',
    ),
    { packages: ["default", "playground"] },
  );
  const log = path.join(served.pageDir, "events.jsonl");
  const aged = fs
    .readFileSync(log, "utf8")
    .replaceAll(/"ts":"[^"]+"/g, '"ts":"2020-01-01T00:00:00.000+00:00"');
  fs.writeFileSync(log, aged);
  await page.route("**/widgets/lf-playground.js", refuse);
  await page.goto(served.baseUrl, { waitUntil: "commit" });
  const failure = page.locator("#size .lf-error");
  await expect(failure).toContainText("doesn't work with the updated Leaf");
  await expect(failure).not.toContainText("lf-playground");
  await consumeBrowserErrors(page, "lf-playground");
});
