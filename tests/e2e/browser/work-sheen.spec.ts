/** The sheen that marks an agent's work under way runs only where the user can see it:
 *  each one running redraws its page at every refresh. */
import type { Frame, Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, runLeaf, type ServedPage } from "../harness/serve.ts";
import { contentFrameOf, openPage, waitUntilReady } from "../harness/waits.ts";
import { claimPage } from "./margin/helpers.ts";

const WORDS = "The retry budget is three attempts before a person reviews it. ";

/** Show the agent at work on `subject`. */
async function work(
  served: ServedPage,
  env: NodeJS.ProcessEnv,
  subject: string,
): Promise<void> {
  await claimPage(served.pageDir, env);
  const says = ["--title", "Move the budget", "--text", "Moving the budget"];
  await runLeaf(
    ["task", "create", served.pageDir, subject, "--status", "running", ...says],
    env,
  );
}

const sheens = (page: Page | Frame, on = "") =>
  page.evaluate(
    (selector) =>
      document
        .getAnimations()
        .filter(
          (a) =>
            a instanceof CSSAnimation &&
            a.animationName === "lf-sheen" &&
            a.playState === "running" &&
            (a.effect as KeyframeEffect).target!.matches(selector || "*"),
        ).length,
    on,
  );

test(
  "a page Fleet keeps out of sight rests until it is shown again",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    for (const title of ["At work", "At rest"]) {
      const served = await serve(leafPage(title, `<h1>${title}</h1>`), {
        lifetime: "persistent",
      });
      if (title === "At work") await work(served, isolatedSession.env, "page");
    }
    const fleet = await serve(
      leafPage("Fleet", '<lf-fleet id="fleet"></lf-fleet>', { layout: "workspace" }),
      { packages: ["ui", "fleet"], reading: false },
    );
    await openPage(page, fleet.url);
    const show = async (title: string) => {
      await page.locator("lf-fleet .lf-fleet-row", { hasText: title }).click();
      const child = await contentFrameOf(
        page.locator(`lf-fleet iframe[data-lf-active="1"][title="${title}"]`),
      );
      await waitUntilReady(child);
      return child;
    };
    await page.locator("lf-fleet").getByText("Open · no agent").click();

    const working = await show("At work");
    await expect.poll(() => sheens(working)).toBe(1);
    await show("At rest");
    await expect.poll(() => sheens(working)).toBe(0);
    await show("At work");
    await expect.poll(() => sheens(working)).toBe(1);
  },
);

test("words typed over the agent's status stop its sheen", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(leafPage("Plan", "<h1>Plan</h1>"));
  await work(served, isolatedSession.env, "page");
  await openPage(page, served.url);
  await expect.poll(() => sheens(page)).toBe(1);

  await page.keyboard.press("c");
  await page.keyboard.type("Hello");
  await page.keyboard.press("Escape");
  await expect(page.locator('leaf-text[data-lf-says="status"]')).toBeAttached();
  await expect.poll(() => sheens(page)).toBe(0);

  await page.keyboard.press("c");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect.poll(() => sheens(page)).toBe(1);
});
