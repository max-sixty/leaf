/** A comment being typed stays in view as a version moves the paragraph it is about. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { compose, openPage, rendered, scrollSettled } from "../../harness/waits.ts";

// The page scrolls with the paragraph, so what else the window shows moves.
test.use({ watchShifts: false });

const WORDS = "What the light does";
const PARTS = Array.from(
  { length: 40 },
  (_, part) =>
    `<p id="part-${part}">Part ${part} of the plan, in words of its own.</p>`,
);
const planOf = (parts: readonly string[]) =>
  leafPage("Plan", `<h1>Plan</h1>${parts.join("\n")}`);

test(
  "a version that moves a comment's paragraph past the window keeps its box in view",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(planOf(PARTS));
    await openPage(page, served.baseUrl);
    await compose(page, "#part-3");
    await page.keyboard.type(WORDS);
    await rendered(page);

    const moved = PARTS.toSpliced(3, 1).toSpliced(29, 0, PARTS[3]!);
    await served.publish(2, planOf(moved), "Moved a part");
    await expect(page.locator("#part-29 + #part-3")).toBeAttached();
    await rendered(page);

    const box = page.locator(".lf-anchored-comment-box .lf-compose-field");
    await expect(box).toBeInViewport({ ratio: 1 });
    await expect(page.locator("leaf-text:focus")).toHaveJSProperty("value", WORDS);
  },
);

const LONG = Array.from({ length: 20 }, () => "<p>Words the version adds.</p>");
for (const [name, from, to] of [
  ["after a nudge of the page", 300, 260],
  ["whose words stand just past the window's edge", 780, 905],
] as const)
  test(
    `a version keeps a comment's box in view ${name}`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      await page.setViewportSize({ width: 700, height: 900 });
      const served = await serve(planOf(PARTS));
      await openPage(page, served.baseUrl);
      const part = page.locator("#part-22");
      const top = () => part.evaluate((node) => node.getBoundingClientRect().top);
      const wheelTo = async (y: number) => {
        await page.mouse.move(4, 300);
        await page.mouse.wheel(0, (await top()) - y);
        await expect.poll(async () => Math.abs((await top()) - y)).toBeLessThan(2);
        await scrollSettled(page);
        await rendered(page);
      };
      await wheelTo(from);
      await compose(page, "#part-22");
      await page.keyboard.type(WORDS);
      await rendered(page);
      await wheelTo(to);
      if (to > from) await page.keyboard.type(".");
      const box = page.locator(".lf-anchored-comment-box .lf-compose-field");
      await expect(box).toBeInViewport({ ratio: 1 });

      await served.publish(
        2,
        planOf(PARTS.toSpliced(22, 0, ...LONG)),
        "Added a passage",
      );
      await expect(page.locator("#part-21 + #part-22")).toHaveCount(0);
      await rendered(page);

      await expect(box).toBeInViewport({ ratio: 1 });
    },
  );
