/** Widgets composed with one another: a pair from two packages read from a static export,
 *  and a live sample kept as the board card holding it moves. */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { centre, undo, writeField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { BOARD_PAGE } from "../harness/pages.ts";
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

test("a card keeps its live sample through a cancelled, a moved and an undone drag", async ({
  page,
  serve,
}) => {
  const served = await serve(
    BOARD_PAGE.replace(
      "<strong>Heated perch</strong>",
      `<strong>Heated perch</strong>
<lf-sample id="card-sample" label="Current sample"><template data-sample id="card-sample-page">
  <h2>Painted sample</h2>
  <lf-group id="choice-ask" label="Choose a sample"><h3 id="choice-ask-h">Choose a sample</h3>
    <lf-options id="choice"><lf-option id="alpha">Alpha</lf-option><lf-option id="beta">Beta</lf-option></lf-options>
  </lf-group>
  <lf-draft id="sample-draft"><pre>Original sample draft.</pre></lf-draft>
</template></lf-sample>`,
    ),
  );
  await openPage(page, served.url);
  const live = page.frameLocator("#card-sample iframe");
  await live.locator("#beta").click();
  await live.locator('#sample-draft [data-lf-draft-action="edit"]').click();
  const editor = live.locator("#sample-draft leaf-text");
  await writeField(editor, "Edited sample draft");

  // The sample's document is the same one, holding the user's pick and unsent words.
  const frame = page.locator("#card-sample iframe");
  const first = await frame.evaluateHandle(
    (el) => (el as HTMLIFrameElement).contentDocument,
  );
  const keepsSample = async () => {
    expect(
      await frame.evaluate(
        (el, was) => (el as HTMLIFrameElement).contentDocument === was,
        first,
      ),
    ).toBe(true);
    await expect(editor).toHaveJSProperty("value", "Edited sample draft");
    await expect(live.locator("#beta")).toHaveAttribute("selected", "");
  };
  const grip = page.locator("#card-heater .lf-grip");
  const keyMove = async (...keys: readonly string[]) => {
    await grip.focus();
    for (const key of keys) await page.keyboard.press(key);
  };
  const heater = (column: string) => page.locator(`#${column} > #card-heater`);

  await keyMove("Space", "ArrowRight", "Escape");
  await expect(heater("col-todo")).toHaveCount(1);
  await keepsSample();

  await sending(page, "the keyboard move", () =>
    keyMove("Space", "ArrowRight", "Space"),
  );
  await expect(heater("col-done")).toHaveCount(1);
  await keepsSample();

  await grip.scrollIntoViewIfNeeded();
  const [x, y] = await centre(grip);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y + 35, { steps: 8 });
  await expect(page.locator("#card-heater.lf-inhand")).toHaveCount(1);
  const todo = (await page.locator("#col-todo").boundingBox())!;
  await page.mouse.move(todo.x + todo.width / 2, todo.y + 40, { steps: 15 });
  await sending(page, "the drop", () => page.mouse.up());
  await expect(heater("col-todo")).toHaveCount(1);
  await keepsSample();
  await undo(page);
  await expect(heater("col-done")).toHaveCount(1);
  await keepsSample();
});
