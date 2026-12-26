/** A browser without the key can copy the command that prints a working link. */
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { allowClipboard } from "../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../harness/watches.ts";

test("the key notice's Copy copies its command", async ({
  page,
  serve,
  isolatedSession: { env },
}) => {
  const { pageDir } = await serve(leafPage("Kept", "<h1>Kept</h1>"), { packages: [] });
  // Only a server that the page's record names shows a command.
  const started = JSON.parse(
    await runLeaf(["server", "start", "--lifetime", "persistent", pageDir], env),
  ) as { url: string };
  try {
    await allowClipboard(page.context());
    await page.goto(new URL("/", started.url).href);
    await consumeBrowserErrors(page, httpErrorConsole(401));

    const copy = page.getByRole("button", { name: "Copy code" });
    await expect(copy).toHaveCSS("opacity", "0");
    const command = page.locator("pre code");
    await command.hover();
    await expect(copy).toHaveCSS("opacity", "1");
    await copy.click();
    await expect(page.getByRole("button", { name: "Code copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      await command.textContent(),
    );
  } finally {
    await runLeaf(["server", "stop", pageDir], env);
  }
});
