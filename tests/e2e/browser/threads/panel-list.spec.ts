/** The panel's Threads list: what each row says about owed action, unread answers,
 *  untitled replies, pending titles, and stalled pickup. */
import {
  appendAgentReply,
  appendComment,
  openPanelThread,
  openQuestions,
  pressKeys,
  threadRow,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import {
  openPage,
  panelSettled,
  rendered,
  resized,
  told,
} from "../../harness/waits.ts";
import { markerFor, optionsGroup } from "./support.ts";
import { claimPage } from "../margin/helpers.ts";

test.use({ watchShifts: false });

test("thread rows name action owed, unread answers, and untitled replies", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const answered = await appendComment(served, "Why forty?", {
    anchor: { element: "how-cap" },
  });
  const asked = await appendComment(served, "What remains?", {
    anchor: { element: "how-store" },
  });
  const titled = await appendComment(
    served,
    "I moved the practice exercise before lunch.",
    {
      author: "agent",
      anchor: { element: "h-how" },
    },
  );
  const opening = "Which room is the workshop in?";
  const untitled = await appendComment(served, opening, {
    anchor: { element: "merge-both" },
  });

  await served.appendEvent({
    kind: "thread_title",
    author: "agent",
    agent: "Codex",
    thread: titled,
    title: "Workshop room photo",
  });
  const q = await appendAgentReply(served, titled, "Does the room photo show enough?", {
    responds: titled,
    question: true,
  });
  await appendAgentReply(
    served,
    titled,
    "Added the room number; the photo question stays open.",
    { responds: q.id },
  );
  await appendAgentReply(served, answered, "Forty is what the slowest device holds.", {
    responds: answered,
  });
  await appendAgentReply(served, asked, "Which store should own the result?", {
    responds: asked,
    question: true,
  });

  await openPage(page, served.url);
  await resized(page, 1440, 900);

  await test.step("titled question row places Your turn beside and after the title", async () => {
    const row = await threadRow(page, titled);
    await expect(row.locator(".lf-fp-label")).toHaveText("Workshop room photo");
    await expect(row.locator(".lf-row-end")).toHaveText("Your turn");
    expect(
      await row.evaluate((el) => {
        const l = el.querySelector(".lf-fp-label")!.getBoundingClientRect();
        const v = el.querySelector(".lf-row-end")!.getBoundingClientRect();
        return {
          beside: Math.abs(l.top + l.height / 2 - (v.top + v.height / 2)) < 2,
          after: l.right <= v.left,
        };
      }),
    ).toEqual({ beside: true, after: true });
  });

  await test.step("Page Map marks and previews an unread thread as Threads does", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+P");
    const map = page.getByRole("dialog", { name: "Page outline", exact: true });
    const row = map.getByRole("button", { name: "Open thread: Why forty?, New" });
    await page.keyboard.type("unread");
    await expect(map.locator(".lf-page-map-action:visible")).toHaveCount(1);
    await expect(row.locator(".lf-unread-dot")).toBeVisible();
    await expect(row.locator(".lf-row-end")).toHaveCount(0);
    await row.hover();
    await expect(map.locator(".lf-preview-face")).toContainText(
      "Forty is what the slowest device holds.",
    );
    // The preview goes, then the words, then the dialog.
    await pressKeys(page, "Escape", "Escape", "Escape");
    await expect(map).toBeHidden();
  });

  await test.step("complete answers stay unread without Your turn until a widget asks", async () => {
    await expect((await threadRow(page, asked)).locator(".lf-row-end")).toHaveText(
      "Your turn",
    );
    const row = await threadRow(page, answered);
    await expect(row.locator(".lf-row-end")).not.toContainText("Your turn");
    await expect(row).toHaveAttribute("data-lf-unread", "");
    await expect(row).toHaveAccessibleName(/^New\s+Why/);

    const widget = optionsGroup("backend-decision", "Which backend?", "backend", [
      ["backend-sqlite", "<strong>SQLite</strong>", "SQLite"],
      ["backend-postgres", "<strong>Postgres</strong>", "Postgres"],
    ]);
    await served.run([
      "thread",
      "reply",
      served.pageDir,
      answered,
      "--text",
      `Choose.\n\n${widget}`,
    ]);
    await told(page);
    await expect(
      (await threadRow(page, answered)).locator(".lf-row-end"),
    ).toContainText("Your turn");
  });

  await test.step("an answer without a title leaves the opening words", async () => {
    const label = (await threadRow(page, untitled)).locator(".lf-fp-label");
    await appendAgentReply(served, untitled, "The terrace room.", {
      responds: untitled,
    });
    await told(page);
    await rendered(page);
    await expect(label).toHaveText(opening);
  });
});

test("a title on its way reads as Naming thread across every surface until titled or stalled", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const opening = "Is the workshop room accessible?";
  const pending = "Naming thread…";
  const root = await appendComment(served, opening, { anchor: { element: "h-how" } });
  await openPage(page, served.url);

  const marker = markerFor(page, "h-how");
  const card = page.locator(".lf-margin-preview");
  const heading = card.locator(".lf-margin-thread-title");
  const closeCard = card.getByRole("button", {
    name: "Close thread card",
    exact: true,
  });
  await marker.click();
  await expect(
    card.getByRole("button", { name: "Resolve thread", exact: true }),
  ).toBeVisible();
  await expect(heading).toHaveText("Untitled");
  await expect(heading.locator(".lf-thread-name-untitled")).toBeVisible();
  await closeCard.click();
  await expect(card).toBeHidden();
  const label = (await threadRow(page, root)).locator(".lf-fp-label");
  await expect(label).toHaveText(opening);

  await claimPage(served, isolatedSession.env);
  await told(page);

  const spoken = `${pending} ${opening}`;
  await expect(label.locator(".lf-thread-name-pending")).toHaveText(pending);
  await expect(await threadRow(page, root)).toHaveAccessibleName(
    `${spoken} Queued for Claude`,
  );

  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+p");
  await expect(
    page.locator(
      ".lf-page-map-dialog .lf-page-map-action-label-word .lf-thread-name-pending",
    ),
  ).toHaveText(pending);
  await page.keyboard.press("Escape");

  await openQuestions(page);
  await panelSettled(page, true, "work-list");
  await page.locator(".lf-fp-filters button").filter({ hasText: "Tasks" }).click();
  await expect(
    page.locator('.lf-fp-work-item[data-lf-list="agent"] .lf-thread-name-pending'),
  ).toHaveText(pending);

  await marker.click();
  await expect(heading.locator(".lf-thread-name-pending")).toBeVisible();
  await expect(heading).toHaveText(spoken);
  await closeCard.click();
  await expect(card).toBeHidden();

  await openPanelThread(page, root);
  const title = page.locator(".lf-fp-head .lf-fp-title");
  const pendingTitle = title.locator(".lf-thread-name-pending");
  await expect(pendingTitle).toHaveText(pending);
  await expect(pendingTitle).toBeVisible();
  await expect(title).not.toHaveClass(/\blf-quiet\b/);
  await expect(title).toHaveText(spoken);

  await served.run([
    "thread",
    "edit",
    served.pageDir,
    root,
    "--title",
    "Workshop access",
  ]);
  await told(page);
  await expect(title).toHaveText("Workshop access");

  const stalledOpening = "Does the elevator reach the terrace?";
  const stalled = await appendComment(served, stalledOpening, {
    ts: "2026-01-01T09:00:00-08:00",
  });
  await told(page);
  const row = await threadRow(page, stalled);
  await expect(row.locator(".lf-row-end")).toHaveText(/^Still queued for /);
  await expect(row.locator(".lf-fp-label")).toHaveText(stalledOpening);
});
