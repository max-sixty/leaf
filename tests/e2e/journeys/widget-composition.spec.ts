/** Cross-package widget composition across static export without a server. */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { openPage, roundTrip, sending } from "../harness/waits.ts";

const SHORTLIST = "./tests/fixtures/packages/shortlist";
const FINALISTS = "./tests/fixtures/packages/finalists";
const ADA = ["ada", "Ada Lovelace"] as const;
const GRACE = ["grace", "Grace Hopper"] as const;

function pair(...candidates: readonly (readonly [string, string])[]): string {
  const rows = candidates
    .map(
      ([key, name]) =>
        `<li><button type="button" commandfor="hires" command="--toggle" value="${key}">${name}</button></li>`,
    )
    .join("");
  return (
    `<lf-shortlist id="hires"><ul>${rows}</ul></lf-shortlist>` +
    '<lf-finalists id="finalists" for="hires"></lf-finalists>'
  );
}

test("an exported page keeps the pair reading the recorded pick", async ({
  browser,
  isolatedSession: session,
  serve,
}) => {
  const served = await serve(leafPage("Final round", pair(ADA, GRACE)), {
    packages: [SHORTLIST, FINALISTS],
  });
  const live = await openPage(await browser.newPage(), served.baseUrl);
  await sending(live, "the pick", () =>
    live.locator("#hires").getByRole("button", { name: "Ada Lovelace" }).click(),
  );
  await roundTrip(live);
  await live.close();

  const exported = path.join(session.dir, "final-round.html");
  await runLeaf(["page", "export", served.pageDir, "--out", exported], session.env);

  const page = await browser.newPage();
  await page.goto(pathToFileURL(exported).href, { waitUntil: "load" });
  await expect(page.locator("body")).toHaveAttribute("data-lf-presented", "1");
  const hires = page.locator("#hires");
  const finalists = page.locator("#finalists");
  await expect(hires.getByRole("button", { name: "Ada Lovelace" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    finalists.getByRole("button", { name: "Drop Ada Lovelace" }),
  ).toBeVisible();
  await expect(finalists).not.toContainText("Grace Hopper");
});
