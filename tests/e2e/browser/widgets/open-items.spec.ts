/** Interactive Open items summary: unifies Decisions, Recommended one-click picks,
 *  In progress, reversible Calls, optional Proposals, and Done, with persistent quiet
 *  dismiss/restore, `task: true` Take up / Reverse correlated to live tasks without
 *  duplication, filter persistence, and safe exhibit mode. */
import type { Locator } from "playwright/test";
import { reviseSource } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, rendered, told } from "../../harness/waits.ts";
import { drainBrowserErrors } from "../../harness/watches.ts";
import { claimPage } from "../margin/helpers.ts";

const sectionCount = (oi: Locator, kind: string) =>
  oi.locator(`.lf-oi-section[data-lf-oi-kind="${kind}"] .lf-oi-section-count`);

async function expectCounts(
  oi: Locator,
  expected: Readonly<Record<string, number>>,
): Promise<void> {
  for (const [kind, count] of Object.entries(expected)) {
    const badge = sectionCount(oi, kind);
    if (count === 0) await expect(badge).toHaveCount(0);
    else await expect(badge).toHaveText(String(count));
  }
}

test("unifies all categories, takes recommendations, acts without duplication, dismisses, and restores", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve.authored("open-items");
  await claimPage(served, { ...isolatedSession.env, LEAF_AGENT: "Codex" });
  await openPage(page, served.url);

  const oi = page.locator("lf-open-items");
  await expectCounts(oi, {
    decision: 2,
    recommended: 2,
    doing: 2,
    call: 2,
    proposal: 2,
    done: 3,
  });

  await test.step("filter bar narrows sections and survives reload", async () => {
    await oi.getByRole("radio", { name: /^Calls\s+2$/ }).click();
    await expect(oi.locator(".lf-oi-section")).toHaveCount(1);
    await expect(oi.locator('.lf-oi-section[data-lf-oi-kind="call"]')).toBeVisible();
    await page.reload();
    await expect(oi).toBeVisible();
    await expect(oi.locator(".lf-oi-section")).toHaveCount(1);
    await oi.getByRole("radio", { name: /^All\s+13$/ }).click();
    await expect(oi.locator(".lf-oi-section")).toHaveCount(6);
  });

  await test.step("Dismiss all on Calls records one dismiss event and undoes in one Cmd+Z", async () => {
    const before = (await served.readEvents()).length;
    await oi
      .locator('.lf-oi-section[data-lf-oi-kind="call"]')
      .getByRole("button", { name: "Dismiss all" })
      .click();
    await expectCounts(oi, { call: 0 });
    await expect
      .poll(async () => {
        const added = (await served.readEvents()).slice(before);
        const dismisses = added.filter((e) => e["verb"] === "dismiss");
        return dismisses.length === 1 ? dismisses[0]?.["detail"] : null;
      })
      .toEqual({ value: ["oi-two-pass", "oi-retry-order"] });

    // One undo chord restores both calls together.
    await page.keyboard.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
    await expectCounts(oi, { call: 2 });
    await told(page);
  });

  await test.step("a filter ends with its category's last item, so an item that returns hides nothing", async () => {
    await oi.getByRole("radio", { name: /^Calls\s+2$/ }).click();
    await oi.getByRole("button", { name: "Dismiss all" }).click();
    await expect(oi.locator(".lf-oi-section")).toHaveCount(5);
    await page.keyboard.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
    await expectCounts(oi, { call: 2 });
    await expect(oi.locator(".lf-oi-section")).toHaveCount(6);
    await told(page);
  });

  await test.step("Decision row opens its question on click", async () => {
    const decisionSection = oi.locator('.lf-oi-section[data-lf-oi-kind="decision"]');
    await decisionSection
      .getByRole("button", { name: /When should we roll back\?/ })
      .click();
    await expect(page.locator("#oi-rollback-group")).toBeInViewport();
  });

  await test.step("Take selects the recommended option and shows it once in In progress until finished", async () => {
    await oi.locator(".lf-oi-take", { hasText: "Staff only" }).press("Enter");
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 3,
      call: 2,
      proposal: 2,
      done: 3,
    });
    await expect(page.locator("#oi-staff")).toHaveAttribute("selected", "");
    // The next Enter opens the next question, and doesn't take its answer.
    await expect(
      oi.getByRole("button", { name: "Enable noisy-shard paging for the pilot?" }),
    ).toBeFocused();
    const doingRow = oi
      .locator('.lf-oi-section[data-lf-oi-kind="doing"]')
      .getByRole("button", { name: /Who gets the new search index first\?/ });
    await expect(doingRow).toContainText("Staff only");

    // Once the agent completes the update task, it moves cleanly into Done.
    // Wait for the server's update task row (which arrives after the local answer
    // and moves the row from Done to In progress) before draining that push shift.
    await told(page);
    drainBrowserErrors(page, { code: "moved-without-input" });
    const state = await served.run(["page", "state", served.pageDir]);
    const task = JSON.parse(state).tasks.find(
      (t: { source: { subject?: { id?: string } } }) =>
        t.source.subject?.id === "oi-pilot",
    );
    expect(task?.id).toBeTruthy();
    await served.run([
      "task",
      "status",
      served.pageDir,
      task.id,
      "done",
      "--text",
      "Rolled out to staff.",
    ]);
    await told(page);
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 2,
      proposal: 2,
      done: 4,
    });
    await expect(
      oi.locator('.lf-oi-section[data-lf-oi-kind="done"] .lf-oi-row', {
        hasText: "Who gets the new search index first?",
      }),
    ).toContainText("Staff only");
  });

  await test.step("Take up moves a proposal into In progress without duplication, and Undo returns it", async () => {
    await oi
      .locator("lf-open-item#oi-stop-btn")
      .getByRole("button", { name: "Take up" })
      .press("Enter");
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 3,
      call: 2,
      proposal: 1,
      done: 4,
    });
    await rendered(page);
    await expect(oi.locator("lf-open-item#oi-stop-btn .lf-oi-act-tag")).toHaveText(
      "Taken up",
    );
    await expect(
      oi.locator('.lf-oi-section[data-lf-oi-kind="doing"] .lf-oi-list > *', {
        hasText: "Take up: Add a Stop button on active runs",
      }),
    ).toHaveCount(0);
    // Focus must not land on a Dismiss button after Take up.
    await expect(oi.locator("button:focus")).not.toHaveAccessibleName(/^Dismiss/);
    await oi
      .locator("lf-open-item#oi-stop-btn")
      .getByRole("button", { name: "Undo" })
      .press("Enter");
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 2,
      proposal: 2,
      done: 4,
    });
    await expect(oi.locator("button:focus")).not.toHaveAccessibleName(/^Dismiss/);
  });

  await test.step("Reverse moves a call into In progress and completes into Done", async () => {
    await oi
      .locator("lf-open-item#oi-retry-order")
      .getByRole("button", { name: "Reverse" })
      .click();
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 3,
      call: 1,
      proposal: 2,
      done: 4,
    });
    await told(page);
    await expect(oi.locator("lf-open-item#oi-retry-order .lf-oi-act-tag")).toHaveText(
      "Reversing",
    );
    await expect(
      oi.locator('.lf-oi-section[data-lf-oi-kind="doing"] .lf-oi-list > *', {
        hasText: "Reverse: Kept existing retry backoff order",
      }),
    ).toHaveCount(0);
    const state = await served.run(["page", "state", served.pageDir]);
    const task = JSON.parse(state).tasks.find(
      (t: { prompt: { text: string | null } }) =>
        t.prompt.text?.includes("Kept existing retry backoff order"),
    );
    expect(task?.id).toBeTruthy();
    await served.run([
      "task",
      "status",
      served.pageDir,
      task.id,
      "done",
      "--text",
      "Switched to jittered backoff.",
    ]);
    await told(page);
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 1,
      proposal: 2,
      done: 5,
    });
    // Server-pushed task completion moves the row from In progress to Done.
    drainBrowserErrors(page, { code: "moved-without-input" });
    await expect(
      oi.locator('.lf-oi-section[data-lf-oi-kind="done"] lf-open-item#oi-retry-order'),
    ).toContainText("Done");
    await expect(
      oi.locator(
        '.lf-oi-section[data-lf-oi-kind="done"] lf-open-item#oi-retry-order lf-age',
      ),
    ).toBeVisible();
    await expect(
      oi.locator('.lf-oi-section[data-lf-oi-kind="done"] .lf-oi-row', {
        hasText: "Reverse: Kept existing retry backoff order",
      }),
    ).toHaveCount(0);
  });

  await test.step("Dismiss and Dismiss all persist across reload and restore cleanly", async () => {
    await oi
      .locator("lf-open-item#oi-two-pass")
      .getByRole("button", { name: "Dismiss" })
      .press("Enter");
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 0,
      proposal: 2,
      done: 5,
    });
    expect(
      await page.evaluate(() =>
        Boolean(document.activeElement?.closest("lf-open-items")),
      ),
    ).toBe(true);

    const beforeDone = (await served.readEvents()).length;
    await oi
      .locator('.lf-oi-section[data-lf-oi-kind="done"]')
      .getByRole("button", { name: "Dismiss all" })
      .click();
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 0,
      proposal: 2,
      done: 0,
    });
    // Mixed authored (3) + logged (2) Done records 2 set events (dismiss + clear), not 5.
    await expect
      .poll(async () => {
        const added = (await served.readEvents())
          .slice(beforeDone)
          .filter((e) => e["verb"] === "dismiss" || e["verb"] === "clear");
        return added.map((e) => e["verb"]).sort();
      })
      .toEqual(["clear", "dismiss"]);

    await page.reload();
    await expect(oi).toBeVisible();
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 0,
      proposal: 2,
      done: 0,
    });

    const fold = oi.locator(".lf-oi-dismissed");
    const foldSummary = fold.locator("> summary");
    await expect(foldSummary).toContainText("6");
    await foldSummary.click();
    await expect(fold.getByRole("button", { name: "Restore all" })).toBeVisible();
    await fold
      .locator("lf-open-item#oi-two-pass")
      .getByRole("button", { name: "Restore" })
      .click();
    await expectCounts(oi, {
      decision: 2,
      recommended: 1,
      doing: 2,
      call: 1,
      proposal: 2,
      done: 0,
    });
    await told(page);
  });

  await test.step("invalidated brings back only the invalidated member of a dismissed set", async () => {
    await oi
      .locator("lf-open-item#oi-two-pass")
      .getByRole("button", { name: "Dismiss" })
      .click();
    await expectCounts(oi, { call: 0 });
    await expect
      .poll(async () => {
        const last = (await served.readEvents()).findLast(
          (e) => e["verb"] === "dismiss",
        );
        const value = (last?.["detail"] as { value?: string[] } | undefined)?.value;
        return Boolean(
          value?.includes("oi-two-pass") && value?.includes("oi-merged-412"),
        );
      })
      .toBe(true);
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const file = path.join(served.pageDir, "index.html");
    const html = await fs.readFile(file, "utf8");
    const nextRev = await reviseSource(
      served,
      html.replace('id="oi-two-pass"', 'id="oi-two-pass" invalidated'),
    );
    expect(nextRev).toBe(2);
    await page.getByRole("button", { name: /Open latest/ }).click();
    await expect(oi).toBeVisible();
    // oi-two-pass returns to Calls while the other dismissed authored items stay dismissed.
    await expectCounts(oi, { call: 1, done: 0 });
  });
});

test("a page's rules for its headings and buttons reach its own, ones it recommends included, and stop at a section's title", async ({
  page,
  serve,
}) => {
  const faces = async (rules: string) => {
    const served = await serve(
      leafPage(
        "Items",
        `<h1>Items</h1><h3 id="mine">Mine</h3><h3 id="advised" class="lf-recommended">Advised</h3><button id="pick" class="lf-recommended">Pick</button><lf-open-items id="items"><lf-open-item id="kept" kind="call" label="Kept two passes"><p>Slower, and exact.</p></lf-open-item></lf-open-items>`,
        { head: `<style>${rules}</style>` },
      ),
      { packages: ["work"] },
    );
    await openPage(page, served.url);
    return page.locator(".lf-oi-section-title").evaluate((title) => {
      const { margin, color, fontSize } = getComputedStyle(title);
      return { margin, color, fontSize };
    });
  };
  const plain = await faces("");
  expect(
    await faces("h3, button { margin-block: 40px 4px; color: red; font-size: 30px; }"),
  ).toEqual(plain);
  for (const own of ["#mine", "#advised", "#pick"]) {
    await expect(page.locator(own)).toHaveCSS("margin-top", "40px");
    await expect(page.locator(own)).toHaveCSS("font-size", "30px");
  }
});

test("exhibit mode disables controls and phone width stays within viewport", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Open items exhibit",
    '<lf-sample id="ex"><lf-open-items id="oi">' +
      '<lf-open-item id="c1" kind="call" label="Kept default timeout"><p>Reason.</p></lf-open-item>' +
      '<lf-open-item id="p1" kind="proposal" label="Add dry-run flag"><p>Details.</p></lf-open-item>' +
      "</lf-open-items></lf-sample>",
  );
  const served = await serve(html, { packages: ["reading", "work"] });
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(page, served.baseUrl);
  const buttons = page.locator("lf-open-items button");
  expect(await buttons.count()).toBeGreaterThan(0);
  for (const btn of await buttons.all()) {
    await expect(btn).toBeDisabled();
  }
  const row = page.locator("lf-open-item#c1");
  await row.hover();
  expect(await row.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    "rgba(0, 0, 0, 0)",
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
});

test("paper names every open item and leaves out what acts on one", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve.authored("open-items")).url);
  const oi = page.locator("lf-open-items");
  const names = oi.locator(".lf-oi-head");
  await expect(names.filter({ visible: true })).toHaveCount(13);
  const take = oi.getByRole("button", { name: /^Take:/ });
  await expect(take.first()).toBeVisible();

  await page.emulateMedia({ media: "print" });
  // A name is a press of its own where the item has other presses beside it.
  for (const name of await names.all()) await expect(name).toBeVisible();
  await expect(take.filter({ visible: true })).toHaveCount(0);
});
