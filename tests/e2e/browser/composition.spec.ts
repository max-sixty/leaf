/** Independent packages compose behavior, typed data, and nested presentation. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../harness/fixtures.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { openPage, roundTrip } from "../harness/waits.ts";

const COMPOSITION_HTML = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "fixtures", "composition.html"),
  "utf8",
);

test("independent packages keep their actions, data, and nested styles", async ({
  page,
  serve,
}) => {
  const served = await serve(COMPOSITION_HTML, {
    packages: [
      "diff",
      "file-tree",
      "./tests/fixtures/packages/composition",
      "./tests/fixtures/packages/composition-theme",
    ],
  });
  await openPage(page, served.url);

  await expect(page.getByRole("treeitem", { name: /^session\.py,/ })).toBeVisible();
  await expect(
    page.getByRole("treeitem", { name: /^test_session\.py,/ }),
  ).toBeVisible();

  const styles = await page.evaluate(() =>
    Object.fromEntries(
      ["composition-owned-note", "composition-nested-note"].map((id) => {
        const el = document.getElementById(id);
        if (!el) throw new Error(`missing #${id}`);
        return [id, getComputedStyle(el).borderInlineStartWidth];
      }),
    ),
  );

  await page.locator("#composition-details summary").click();
  await page.getByRole("button", { name: "Pass review", exact: true }).click();
  await roundTrip(page);

  await expect(page.locator("#composition-review .review-result")).toHaveText(
    "Passed review",
  );
  const events = await served.readEvents();
  const action = events.find((event) => event["verb"] === "review");
  expect(action).toBeDefined();
  expect(action!["detail"]).toEqual({ outcome: "pass" });
  const meaning = action!["meaning"] as { state?: Record<string, unknown> } | undefined;
  expect(meaning).toBeDefined();
  expect(meaning!.state).toBeDefined();
  expect(meaning!.state!["decides"]).toBeFalsy();

  await expect(page.locator("#composition-details")).toHaveAttribute("open", "");
  expect(styles["composition-owned-note"]).not.toBe("0px");
  expect(styles["composition-nested-note"]).toBe("0px");

  // The code viewport keeps room for the overlay scrollbar, or the last line's comment
  // control sits beneath the track.
  await page.setViewportSize({ width: 400, height: 844 });
  const viewport = page.locator("#composition-patch code[data-code]").first();
  await expect
    .poll(() =>
      viewport.evaluate((el) => {
        const bottoms = [...el.querySelectorAll("button")].map(
          (button) => button.getBoundingClientRect().bottom,
        );
        return (
          el.scrollHeight - (Math.max(...bottoms) - el.getBoundingClientRect().top)
        );
      }),
    )
    .toBeGreaterThanOrEqual(15);
});
