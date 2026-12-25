/** Independent packages compose behavior, typed data, invoker commands, and nested
 *  presentation. */
import fs from "node:fs";
import path from "node:path";
import { undo } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { openPage, roundTrip, sending, told } from "../harness/waits.ts";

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

const SHORTLIST_PAIR = (candidates: readonly (readonly [string, string])[]) => {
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
};

const ADA = ["ada", "Ada Lovelace"] as const;
const GRACE = ["grace", "Grace Hopper"] as const;
const KATHERINE = ["katherine", "Katherine Johnson"] as const;

test("a second package edits the owner's answer across undo and a live revision", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Final round", SHORTLIST_PAIR([ADA, GRACE])), {
    packages: [
      "./tests/fixtures/packages/shortlist",
      "./tests/fixtures/packages/finalists",
    ],
  });
  await openPage(page, served.baseUrl);

  const hires = page.locator("#hires");
  const finalists = page.locator("#finalists");
  const pick = (name: string) => hires.getByRole("button", { name });
  const drop = (name: string) =>
    finalists.getByRole("button", { name: `Drop ${name}` });

  await expect(finalists).toContainText("Nobody is picked");
  await pick("Ada Lovelace").click();
  await pick("Grace Hopper").click();
  await expect(drop("Ada Lovelace")).toBeVisible();
  await expect(drop("Grace Hopper")).toBeVisible();

  await sending(page, "the drop", () => drop("Ada Lovelace").click());
  await expect(pick("Ada Lovelace")).toHaveAttribute("aria-pressed", "false");
  await expect(finalists).not.toContainText("Ada Lovelace");

  const actions = (await served.readEvents())
    .filter((event) => event.kind === "action")
    .map((event) => [event["widget"], event["verb"], event["detail"]]);
  expect(actions).toEqual([
    ["hires", "pick", { candidate: "ada", picked: true }],
    ["hires", "pick", { candidate: "grace", picked: true }],
    ["hires", "pick", { candidate: "ada", picked: false }],
  ]);

  await undo(page);
  await expect(pick("Ada Lovelace")).toHaveAttribute("aria-pressed", "true");
  await expect(drop("Ada Lovelace")).toBeVisible();

  const before = await finalists.elementHandle();
  try {
    fs.writeFileSync(
      path.join(served.pageDir, "index.html"),
      leafPage("Final round", SHORTLIST_PAIR([ADA, GRACE, KATHERINE])),
      "utf8",
    );
    await told(page);
    await expect(pick("Katherine Johnson")).toBeVisible();
    expect(
      await before.evaluate((node) => node === document.getElementById("finalists")),
    ).toBe(true);
  } finally {
    await before.dispose();
  }

  await expect(drop("Ada Lovelace")).toBeVisible();
  await expect(drop("Grace Hopper")).toBeVisible();
  await pick("Katherine Johnson").click();
  await expect(drop("Katherine Johnson")).toBeVisible();
  await drop("Grace Hopper").click();
  await expect(pick("Grace Hopper")).toHaveAttribute("aria-pressed", "false");
});
