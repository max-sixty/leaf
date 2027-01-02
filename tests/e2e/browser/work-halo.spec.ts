/** The halo, which marks an agent's work under way, runs only where the user can see it:
 *  while it runs, its page is redrawn at every refresh. */
import type { Frame } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, type ServedPage } from "../harness/serve.ts";
import { contentFrameOf, openPage, waitUntilReady } from "../harness/waits.ts";
import { claimPage } from "./margin/helpers.ts";

/** Show the agent at work on `subject`. */
async function work(
  served: ServedPage,
  env: NodeJS.ProcessEnv,
  subject: string,
): Promise<void> {
  await claimPage(served, env);
  const says = ["--title", "Move the budget", "--text", "Moving the budget"];
  await served.run(
    ["task", "create", served.pageDir, subject, "--status", "running", ...says],
    { env },
  );
}

const halos = (page: Frame) =>
  page.evaluate(
    () =>
      document
        .getAnimations()
        .filter(
          (a) =>
            a instanceof CSSAnimation &&
            a.animationName.endsWith("-halo") &&
            a.playState === "running",
        ).length,
  );

test(
  "a page Fleet keeps out of sight rests until it is shown again",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    const asked = {
      id: "c0000001",
      kind: "comment" as const,
      author: "user" as const,
      revision: 1,
      text: "Can it wait?",
      anchor: { element: "plan" },
    };
    for (const title of ["At work", "At rest"]) {
      const served = await serve(leafPage(title, `<h1 id="plan">${title}</h1>`), {
        lifetime: "persistent",
        events: [asked],
      });
      if (title === "At work") await work(served, isolatedSession.env, asked.id);
    }
    const fleet = await serve(
      leafPage("Fleet", '<lf-fleet id="fleet"></lf-fleet>', { layout: "workspace" }),
      { packages: ["ui", "fleet"], reading: false, lifetime: "persistent" },
    );
    await openPage(page, fleet.url);
    const show = async (title: string) => {
      await page.locator("lf-fleet .lf-fleet-row", { hasText: title }).click();
      const child = await contentFrameOf(
        page.locator(`lf-fleet iframe:not([inert])[title="${title}"]`),
      );
      await waitUntilReady(child);
      return child;
    };
    await page.locator("lf-fleet").getByText("Open · no agent").click();

    const working = await show("At work");
    await expect.poll(() => halos(working)).toBe(1);
    await show("At rest");
    await expect.poll(() => halos(working)).toBe(0);
    await show("At work");
    await expect.poll(() => halos(working)).toBe(1);
  },
);
