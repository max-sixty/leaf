/** Comment-panel thread updates, keyboard walks, live agent titles, and inline user
 *  message rewrites. */
import type * as Focus from "../../../in_page/focus.ts";
import {
  openPanelThread,
  PANEL_THREAD,
  panelField,
  postUserEvent,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import {
  openPage,
  panelSettled,
  rendered,
  resized,
  roundTrip,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");

const THREAD_DIFF_PAGE = leafPage(
  "thread-diff",
  `
<h1 id="cd-h">Bracket order</h1>
<p id="cd-lede">The south pair is up and drawing traffic.</p>
<lf-test-plan id="cd-command" label="Bracket extras">
  <lf-test-task id="cd-q" status="active" talk>
    <strong>Which extras go in?</strong>
    <p>Choose between a seed tray and a second pole.</p>
  </lf-test-task>
</lf-test-plan>
`,
);

const LANDING_WORDS =
  "This message has enough words in it to wrap over several lines in the panel, " +
  "so that a thread of a dozen of them is taller than the list's scrollport. ";

for (const replySize of ["short", "tall"] as const) {
  test(`an idle open panel thread shows appended replies without moving reading (${replySize})`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 1,
      text: "Keep the discussion here.",
    });
    await openPage(page, served.url);
    const thread = await openPanelThread(page, root.id);
    await focusInPage.call("releaseFocus", page);

    const message = thread.locator(".lf-msg").first();
    await rendered(page);
    const readPlace = () =>
      message.evaluate((node) => {
        const view = node.closest(".lf-fp-view");
        if (!view) throw new Error("missing .lf-fp-view");
        const top = node.getBoundingClientRect().top;
        const viewTop = view.getBoundingClientRect().top;
        return { offset: top - viewTop, scroll: view.scrollTop, viewTop, top };
      });
    const before = await readPlace();

    const sentence = "The answer arrived without another click.";
    const words =
      replySize === "tall" ? Array(30).fill(sentence).join("\n\n") : sentence;
    const reply = JSON.parse(
      await runLeaf(
        ["thread", "reply", served.pageDir, root.id, "--text", words],
        isolatedSession.env,
      ),
    ) as { id: string };

    await told(page);
    await expect(thread.locator(`.lf-msg[data-lf-event="${reply.id}"]`)).toBeVisible();
    await expect(
      page.locator(".lf-fp-head .lf-thread-news").locator("visible=true"),
    ).toHaveCount(0);
    await rendered(page);
    await panelSettled(page, true, "thread");

    const after = await readPlace();
    expect(
      Math.abs(after.offset - before.offset),
      JSON.stringify({ before, after }),
    ).toBeLessThanOrEqual(0.5);
    expect(after.scroll, JSON.stringify({ before, after })).toBe(before.scroll);
  });
}

test.describe("panel thread navigation, titles, and rewrites", () => {
  test.use({ watchShifts: false });

  test("walking the threads lands each on its latest message", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const roots: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const root = await postUserEvent(served.baseUrl, {
        kind: "comment",
        revision: 1,
        text: `Thread ${i} opening. ${LANDING_WORDS}`,
      });
      roots.push(root.id);
      const turns = i === 3 ? 12 : 2;
      for (let turn = 1; turn < turns; turn += 1) {
        const text = `Turn ${turn} of thread ${i}. ${LANDING_WORDS}`;
        if (turn % 2 === 1) {
          await runLeaf(
            ["thread", "reply", served.pageDir, root.id, "--text", text],
            isolatedSession.env,
          );
        } else {
          await postUserEvent(served.baseUrl, {
            kind: "reply",
            parent: root.id,
            revision: 1,
            text,
          });
        }
      }
    }

    await openPage(page, served.url);
    await resized(page, 800, 520);
    await focusInPage.call("releaseFocus", page);

    const walk = async (key: string, rootId: string) => {
      await page.keyboard.press(key);
      const view = page.locator(`${PANEL_THREAD}[data-lf-thread="${rootId}"]`);
      await expect(view).toBeFocused();
      await panelSettled(page, true, "thread");
      await rendered(page);
      return view
        .locator(".lf-msg")
        .last()
        .evaluate((node) => {
          const list = document.querySelector(".lf-fp-view");
          if (!list) throw new Error("missing .lf-fp-view");
          const shown = list.getBoundingClientRect();
          const style = getComputedStyle(list);
          const band = [
            shown.top + (Number.parseFloat(style.scrollPaddingTop) || 0),
            shown.bottom - (Number.parseFloat(style.scrollPaddingBottom) || 0),
          ] as const;
          const box = node.getBoundingClientRect();
          return {
            inside: box.top >= band[0] - 1 && box.bottom <= band[1] + 1,
            box: [Math.round(box.top), Math.round(box.bottom)],
            band: [Math.round(band[0]), Math.round(band[1])],
          };
        });
    };

    for (const rootId of roots.slice(0, 7)) {
      const landed = await walk("t", rootId);
      expect(landed.inside, JSON.stringify({ rootId, landed })).toBe(true);
    }
    let backLanded: { inside: boolean } | undefined;
    for (const rootId of [roots[5]!, roots[4]!, roots[3]!]) {
      backLanded = await walk("Shift+t", rootId);
    }
    expect(backLanded?.inside, JSON.stringify(backLanded)).toBe(true);
    expect(
      await page
        .locator(`${PANEL_THREAD}[data-lf-thread="${roots[3]}"]`)
        .evaluate((view) => view.scrollHeight > view.clientHeight),
      "the long thread fits its view, so landing its latest message proves nothing",
    ).toBe(true);
  });

  test("agent titles update live without losing the user's draft", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const opening = "I was wondering which space would be easier for everyone to find.";
    const root = await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 1,
      text: opening,
      anchor: { element: "h-how" },
    });
    const other = await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 1,
      text: "Keep the filter rows compact.",
    });

    await openPage(page, served.url);
    const thread = await openPanelThread(page, root.id);
    const title = page.locator(".lf-fp-head .lf-fp-title");
    await expect(title).toHaveText("Untitled");

    const editor = panelField(page);
    await writeField(editor, "Keep this unfinished reply");
    for (const name of ["Workshop venue", "Terrace accessibility"]) {
      await runLeaf(
        ["thread", "edit", served.pageDir, root.id, "--title", name],
        isolatedSession.env,
      );
      await told(page);
      await expect(title).toHaveText(name);
      await expect(editor).toHaveJSProperty("value", "Keep this unfinished reply");
      await expect(thread.getByText(opening, { exact: true })).toBeVisible();
    }

    await page.locator(".lf-fp-back").click();
    await panelSettled(page, true, "threads");
    await page.getByRole("button", { name: "Find a thread or message" }).click();
    await page.locator("input.lf-fp-search").fill("Terrace accessibility");
    await expect(page.locator(`.lf-fp-thread[data-lf-key="${other.id}"]`)).toHaveCount(
      0,
    );
    await expect(page.locator(`.lf-fp-thread[data-lf-key="${root.id}"]`)).toBeVisible();
    await page.locator("input.lf-fp-search").fill("");
    await expect(
      page.locator(`.lf-fp-thread[data-lf-key="${other.id}"]`),
    ).toBeVisible();

    await page.reload();
    await waitUntilReady(page);
    await openPanelThread(page, root.id);
    await expect(page.locator(".lf-fp-head .lf-fp-title")).toHaveText(
      "Terrace accessibility",
    );
  });

  test("the user rewrites their own message where it stands", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(THREAD_DIFF_PAGE);
    const mine = await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 1,
      text: "Fit the north bracket.",
      anchor: { element: "cd-q" },
    });
    await runLeaf(
      ["thread", "reply", served.pageDir, mine.id, "--text", "Fitted."],
      isolatedSession.env,
    );

    await openPage(page, served.url);
    await resized(page, 1200, 900);
    const thread = await openPanelThread(page, mine.id);
    const message = thread.locator(`.lf-msg[data-lf-message="${mine.id}"]`);
    await expect(message.locator(".lf-msg-text")).toHaveText("Fit the north bracket.");
    await expect(
      thread.locator(".lf-msg[data-lf-author=agent] .lf-msg-edit"),
    ).toHaveCount(0);

    await message.locator(".lf-msg-text").dblclick();
    const editor = message.locator(".lf-msg-editor leaf-text");
    await expect(editor).toBeFocused();
    const seat = page.locator(`#cd-q .lf-msg[data-lf-event="${mine.id}"]`);
    await expect(seat.locator(".lf-msg-text")).toHaveText("Fit the north bracket.");
    await expect(seat.locator(".lf-msg-editor")).toHaveCount(0);

    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Fit the south bracket.");
    await page.keyboard.press("Enter");
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(message.locator(".lf-msg-text")).toHaveText("Fit the south bracket.");
    await expect(message.locator(".lf-edited")).toHaveText("edited");
    await roundTrip(page);

    const edits = (await served.readEvents()).filter((e) => e.kind === "edit");
    expect(edits.map((e) => [e["author"], e["message"], e["text"]])).toEqual([
      ["user", mine.id, "Fit the south bracket."],
    ]);

    const reply = panelField(page);
    await reply.focus();
    await page.keyboard.press("ArrowUp");
    await expect(editor).toBeFocused();
    await page.keyboard.type(" Or not.");
    await message.getByRole("button", { name: "Discard" }).click();
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(message.locator(".lf-msg-text")).toHaveText("Fit the south bracket.");
    await expect(message.locator(".lf-msg-kept")).toHaveCount(0);
    await expect(reply).toBeFocused();

    await message.locator(".lf-msg-text").dblclick();
    await expect(editor).toHaveJSProperty("value", "Fit the south bracket.");
    await page.keyboard.type(" Or the east.");
    await page.goto(page.url());
    await waitUntilReady(page);
    await openPanelThread(page, mine.id);
    await expect(message.locator(".lf-msg-kept")).toHaveText("unsaved edit");

    await panelField(page).focus();
    await page.keyboard.press("Escape");
    await expect(thread).toBeFocused();
    await page.keyboard.press("g");
    await page.keyboard.press("i");
    await expect(editor).toBeFocused();
    await expect(editor).toHaveJSProperty(
      "value",
      "Fit the south bracket. Or the east.",
    );
    await message.getByRole("button", { name: "Discard" }).click();
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(message.locator(".lf-msg-kept")).toHaveCount(0);
    await roundTrip(page);
    expect((await served.readEvents()).filter((e) => e.kind === "edit")).toHaveLength(
      1,
    );
  });
});
