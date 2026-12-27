/** A control a version draws anew is the one it was by its name (readings/control-name.ts):
 *  it stays where the user aims, keeps their focus, and takes the press or key they had
 *  begun. A control with another name takes none of them. */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  openPage,
  scrollSettled,
  sending,
  tabOnto,
  told,
  waitForRevision,
} from "../../harness/waits.ts";

test.use({ watchShifts: false });

const DAYS = { fri: "Friday", sat: "Saturday", sun: "Sunday" };
const ask = (days: Record<string, string> = DAYS) =>
  '<lf-group id="ask" label="When?"><h2>When do we leave?</h2><lf-options id="when" multiple>' +
  Object.entries(days)
    .map(([id, words]) => `<lf-option id="${id}">${words}</lf-option>`)
    .join("") +
  "</lf-options></lf-group>";
const section = (id: string, content: string) =>
  `<section id="${id}"><h2>Part ${id}</h2>${content}</section>`;
const REPLACED = { fri: "Friday", mon: "Monday", sun: "Sunday" };

// The words read at the window's top stay put while the version grows what stands between
// them and the question, so only a place on the control keeps it still.
const plan = (question: string, grown = 0) =>
  leafPage(
    "Leaving",
    `<h1>Leaving</h1><div style="height: 900px"></div><p id="lead">The plan so far.</p>
<div style="height: ${grown}px"></div>${question}<div style="height: 1600px"></div>`,
  );

async function open(page: Page, served: ServedPage) {
  await openPage(page, served.baseUrl);
  await page.evaluate(() => scrollTo({ top: 750, behavior: "instant" }));
  await scrollSettled(page);
}

const recorded = async (served: ServedPage) =>
  (await served.readEvents())
    .filter(({ kind }) => kind === "action")
    .map(({ verb, detail }) => [verb, (detail as { value: unknown }).value]);

const press = async (page: Page) => {
  await page.mouse.down();
  await page.mouse.up();
};

for (const [change, was, now] of [
  [
    "wraps the question in a suggestion",
    ask(),
    `<lf-suggestion id="s"><lf-old>${ask()}</lf-old><lf-new><p>We stay.</p></lf-new></lf-suggestion>`,
  ],
  [
    "moves the question to another section",
    section("a", ask()) + section("b", "<p>Later.</p>"),
    section("a", "<p>Later.</p>") + section("b", ask()),
  ],
  [
    "puts the question in a group",
    ask(),
    `<lf-group id="trip" label="The trip"><h2>The trip</h2>${ask()}</lf-group>`,
  ],
  [
    "adds an option before it in a new section",
    ask(),
    section("a", ask({ thu: "Thursday", ...DAYS })),
  ],
  [
    "rewords it in a new section",
    ask(),
    section("a", ask({ ...DAYS, sat: "Saturday, early" })),
  ],
] as const)
  test(
    `a press and a key reach the control they were for as a version ${change}`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(plan(was));
      await open(page, served);
      const saturday = page.locator("#sat");
      const done = page.locator("#when .lf-done");

      await saturday.hover();
      const stood = (await saturday.boundingBox())!.y;
      await served.publish(2, plan(now, 150), "draw it anew");
      await waitForRevision(page, 2);
      const stands = (await saturday.boundingBox())!.y;
      await sending(page, "the pick", () => press(page));
      expect(Math.abs(stands - stood)).toBeLessThanOrEqual(1);

      await tabOnto(page.locator("#sun .lf-pick"));
      await served.publish(3, plan(was), "draw it back");
      await waitForRevision(page, 3);
      await sending(page, "the pick by key", () => page.keyboard.press("Space"));

      // A suggestion's indent moves the mark from under the pointer, onto its option.
      await page.locator("#fri .lf-pick").hover({ position: { x: 4, y: 10 } });
      await served.publish(4, plan(now, 150), "draw it anew again");
      await waitForRevision(page, 4);
      await sending(page, "the pick on its mark", () => press(page));

      await done.hover();
      await served.publish(5, plan(was), "draw it back again");
      await waitForRevision(page, 5);
      await sending(page, "the answer", () => press(page));

      expect(await recorded(served)).toEqual([
        ["choose", ["sat"]],
        ["choose", ["sat", "sun"]],
        ["choose", ["sat", "sun", "fri"]],
        ["answer", ["fri", "sat", "sun"]],
      ]);
    },
  );

for (const [where, question] of [
  ["where it stood", ask(REPLACED)],
  ["in a new section", section("a", ask(REPLACED))],
] as const)
  test(
    `a press and a key for an option pick nothing as a version puts another in its place ${where}`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(plan(ask()));
      await open(page, served);
      await page.locator("#sat").hover();
      await served.publish(2, plan(question), "another day");
      await waitForRevision(page, 2);
      await press(page);
      await told(page);

      await served.publish(3, plan(ask()), "and back");
      await waitForRevision(page, 3);
      await tabOnto(page.locator("#sat .lf-pick"));
      await served.publish(4, plan(question), "another day again");
      await waitForRevision(page, 4);
      await expect(page.locator("#ask")).toBeFocused();
      await page.keyboard.press("Space");
      await told(page);
      expect(await recorded(served)).toEqual([]);
    },
  );
