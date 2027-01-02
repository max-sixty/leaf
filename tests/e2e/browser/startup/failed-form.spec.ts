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
  const failure = page.locator("#size .lf-error");
  await expect(failure.locator(".lf-error-head")).toHaveText(
    "This part of the page stopped working",
  );
  await expect(failure.locator(".lf-error-reason")).toContainText(
    "<lf-playground> failed: ",
  );
  await expect(page.getByLabel("Paint")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Use this size" })).toBeDisabled();
  await consumeBrowserErrors(page, "lf-playground");
});
