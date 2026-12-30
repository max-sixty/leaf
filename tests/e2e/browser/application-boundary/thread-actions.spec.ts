/** End-to-end smoke for a package's headless thread inbox across edits, hover stillness,
 *  focus, and jumps. Shared thread readings, frozen collections, and `makeThreadActs`
 *  guards live in `tests/runtime/threads.test.mjs`. */
import type * as LeafCommands from "../../../in_page/leaf_commands.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import { boxOf, PANEL_THREAD } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, roundTrip, sending } from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { galleryWidget, holdingNextEvent, PACKAGE_THEME_HEAD } from "./helpers.ts";

const commands = inPage<typeof LeafCommands>("tests/in_page/leaf_commands.js");
const threads = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");

// The widget registers no reader or seat of its own, so it draws every turn from the
// page's reading of its threads.
test("the gallery's headless inbox edits, replies, reacts, resolves, starts and jumps", async ({
  page,
  serve,
}) => {
  const opening =
    "Should we ship the **cache** [change](https://example.com)?\n\nBenchmarks attached.";
  const served = await serve(
    leafPage(
      "Headless inbox",
      '<h1>Headless inbox</h1><lf-thread-inbox id="inbox"></lf-thread-inbox>',
      { head: PACKAGE_THEME_HEAD },
    ),
    {
      files: galleryWidget("lf-thread-inbox"),
      events: [
        {
          id: "inbox-root",
          attempt: "inbox-root-key",
          kind: "comment",
          author: "user",
          revision: 1,
          text: opening,
        },
        {
          id: "inbox-agent",
          attempt: "inbox-agent-key",
          kind: "reply",
          author: "agent",
          revision: 1,
          parent: "inbox-root",
          text: "Benchmarks are flat.",
        },
      ],
    },
  );
  await openPage(page, served.url);
  const inbox = page.locator("#inbox");
  const turns = inbox.locator(".turn");
  const rootTurn = inbox.locator('.turn[data-turn="inbox-root-key"]');
  const agentTurn = inbox.locator('.turn[data-turn="inbox-agent-key"]');
  const words = rootTurn.locator(".turn-body");
  const field = rootTurn.getByRole("textbox", { name: "Edit message" });
  const edit = rootTurn.getByRole("button", { name: "Edit" });
  const save = rootTurn.getByRole("button", { name: "Save" });
  const jump = agentTurn.getByRole("button", { name: "Jump" });
  const showUpdates = inbox.getByRole("button", { name: "Show updates" });
  /** Rewrite the opening message as another tab does. */
  const editElsewhere = async (text: string) => {
    const base = await threads.call("rootVersion", page, "inbox-root");
    expect(
      await sending(page, `the edit to "${text}"`, () =>
        commands.call("editMessage", page, "inbox-root", "inbox-root-key", text, base),
      ),
    ).toBe("admitted");
    await roundTrip(page);
  };
  await expect(turns).toHaveCount(2);

  await test.step("Edit opens on the Markdown, and an unchanged Save sends nothing", async () => {
    await edit.focus();
    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(opening);
    await save.click();
    await expect(edit).toBeFocused();
    await expect(rootTurn.getByRole("alert")).toHaveCount(0);
  });

  await test.step("an edit draws before the server answers", async () => {
    await edit.click();
    await field.fill("Ship the cache change today?");
    await holdingNextEvent(
      page,
      () => save.click(),
      () => expect(words).toHaveText("Ship the cache change today?"),
    );
    await expect(words).toHaveText("Ship the cache change today?");
  });

  await test.step("a stale edit is refused and the newer words stand", async () => {
    await edit.click();
    await editElsewhere("Newer words from another tab.");
    await field.fill("Stale overwrite");
    await save.click();
    await expect(rootTurn.getByRole("alert")).toContainText("message changed");
    await consumeBrowserErrors(page, httpErrorConsole(400));
    await expect(words).toHaveText("Newer words from another tab.");
  });

  await test.step("news waits while the user points at a turn below it", async () => {
    await jump.hover();
    const before = await boxOf(jump);
    await editElsewhere("Line 1\n\nLine 2\n\nLine 3\n\nLine 4");
    expect(Math.abs((await boxOf(jump)).y - before.y)).toBeLessThan(1);
    await expect(showUpdates).toBeVisible();
    await showUpdates.click();
    await expect(words).toContainText("Line 4");
  });

  await test.step("the user's reply draws at once, with the news it held", async () => {
    await jump.hover();
    await editElsewhere("Held edit before user reply");
    await expect(showUpdates).toBeVisible();
    await inbox
      .getByRole("textbox", { name: "Reply to thread" })
      .fill("Sounds good, shipping.");
    await holdingNextEvent(
      page,
      () => inbox.getByRole("button", { name: "Reply" }).click(),
      async () => {
        await expect(turns).toHaveCount(3);
        await expect(words).toHaveText("Held edit before user reply");
      },
    );
    await expect(turns).toHaveCount(3);
  });

  await test.step("react, resolve, reopen and start", async () => {
    const react = agentTurn.getByRole("button", { name: "React 👍" });
    await sending(page, "a headless reaction", () => react.click());
    await expect(react).toHaveAttribute("aria-pressed", "true");
    const resolve = inbox.getByRole("button", { name: "Resolve" });
    const reopen = inbox.getByRole("button", { name: "Reopen" });
    await sending(page, "a headless resolve", () => resolve.click());
    await expect(reopen).toBeVisible();
    await sending(page, "a headless reopen", () => reopen.click());
    await expect(resolve).toBeVisible();
    await inbox.getByRole("textbox", { name: "New inbox thread" }).fill("Second topic");
    await sending(page, "a headless start", () =>
      inbox.getByRole("button", { name: "Start" }).click(),
    );
    await expect(inbox.locator(".list li")).toHaveCount(2);
  });

  await test.step("an edit in progress survives picking another thread and back", async () => {
    const list = inbox.getByRole("list", { name: "Inbox threads" });
    await edit.click();
    await field.fill("Half-typed edit");
    await list.getByRole("button", { name: /Second topic/ }).click();
    await expect(field).toHaveCount(0);
    await list.getByRole("button", { name: /Held edit before user reply/ }).click();
    await expect(field).toHaveValue("Half-typed edit");
    await rootTurn.getByRole("button", { name: "Cancel" }).click();
    await expect(field).toHaveCount(0);
  });

  await test.step("Jump lands on the message itself, not the thread's reply", async () => {
    await jump.click();
    await expect(
      page.locator(
        `${PANEL_THREAD}[data-lf-thread="inbox-root"] .lf-msg[data-lf-event="inbox-agent"]`,
      ),
    ).toBeFocused();
  });
});
