/** Where keyboard focus goes and returns: modal Tab loops, panel row order,
 *  scroll boxes, hand-back as layers close, retained DOM moves, and live revisions. */
import type * as ControlsFocus from "../../../in_page/controls_focus.ts";
import type * as Focus from "../../../in_page/focus.ts";
import {
  openDevtools,
  openPanelThread,
  openQuestions,
  panelField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { currentLocationRing, ringsDrawn } from "../../harness/rings.ts";
import { leafPage, LONG_PAGE, runLeaf } from "../../harness/serve.ts";
import {
  heldFrames,
  holdRoutes,
  openPage,
  panelMenu,
  panelSettled,
  panelView,
  putPreviewAway,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  tabOnto,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { expectPanelSays } from "../drafts/helpers.ts";
import { latestPress } from "../projection/helpers.ts";

test.use({ watchShifts: false });

const controlsFocus = inPage<typeof ControlsFocus>("tests/in_page/controls_focus.js");
const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");

const PANEL_DIFF_MARKUP = `<lf-diff id="rp-diff">
<pre>
diff --git a/client/offline/merge.ts b/client/offline/merge.ts
--- a/client/offline/merge.ts
+++ a/client/offline/merge.ts
@@ -18 +18 @@ export function merge(base: Doc, mine: Edit[], theirs: Edit[]): Doc {
-  return apply(base, [...theirs, ...mine]);
+  const clash = theirs.find((t) =&gt; t.field === edit.field &amp;&amp; t.at &gt; edit.at);
</pre></lf-diff>`;

test("the keyboard reference is a modal Tab loop and returns to its door", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const door = page.locator(".lf-fp-icon");
  await door.focus();
  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  await expect(reference).toBeVisible();
  expect(await reference.evaluate((el) => el.matches(":modal"))).toBe(true);

  const stops = reference.locator("input, button, [tabindex]:not([tabindex='-1'])");
  const stopCount = await stops.count();
  expect(stopCount).toBeGreaterThanOrEqual(2);
  const close = reference.locator(".lf-command-reference-close");

  let returned = false;
  for (let i = 0; i < 2 * (stopCount + 2); i += 1) {
    await page.keyboard.press("Tab");
    const inside = await reference.evaluate(
      (el) =>
        el.contains(document.activeElement) || document.activeElement === document.body,
    );
    expect(inside, "Tab escaped the command reference onto the suspended page").toBe(
      true,
    );
    returned = await page.evaluate(() => {
      const win = window as Window & { lfTabStops?: Set<Element | null> };
      const seen = (win.lfTabStops ??= new Set());
      if (document.activeElement === document.body) return false;
      if (seen.has(document.activeElement)) return true;
      seen.add(document.activeElement);
      return false;
    });
    if (returned) break;
  }
  expect(returned, "Tab never came back round to a stop it had reached").toBe(true);

  for (let i = 0; i < stopCount + 2; i += 1) {
    await page.keyboard.press("Shift+Tab");
    if (await close.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(close).toBeFocused();
  await putPreviewAway(page);
  await page.keyboard.press("Escape");
  await expect(reference).toBeHidden();
  await expect(door).toBeFocused();
});

test(
  "Tab from the page's last control walks the panel's row directly",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage("Tab order", '<p>Words <button id="last">Last</button></p>'),
    );
    await openPage(page, served.url);
    await focusInPage.call("releaseFocus", page);
    await page.keyboard.press("Tab");
    await expect(page.locator("#last")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(panelField(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator(".lf-fp-field button:focus")).toHaveCount(1);
    await page.keyboard.press("Tab");
    await expect(page.locator(".lf-fp-icon")).toBeFocused();
  },
);

test("a Tab before the landing frame goes on from a control under the panel row", async ({
  page,
  serve,
}) => {
  const calls = Array.from(
    { length: 3 },
    (_, i) =>
      `<p style="margin-block:8rem"><button id="call-${i}" style="width:100%">Call ${i}</button></p>`,
  ).join("");
  const spacer = '<div style="height:100vh"></div>';
  const served = await serve(
    leafPage("Calls", `<h1 id="t">Calls</h1>${spacer}${calls}${spacer}`),
  );
  await openPage(page, served.url);

  const isCovered = (id: string) =>
    page.evaluate((targetId: string) => {
      const box = document.getElementById(targetId)!.getBoundingClientRect();
      const at = document.elementFromPoint(
        (box.left + box.right) / 2,
        (box.top + box.bottom) / 2,
      );
      return Boolean(at?.closest(".lf-fp-row"));
    }, id);

  await page.evaluate(() => {
    const row = document.querySelector(".lf-fp-row")!.getBoundingClientRect();
    const call = document.getElementById("call-1")!.getBoundingClientRect();
    scrollBy({
      top: (call.top + call.bottom - row.top - row.bottom) / 2,
      behavior: "instant",
    });
  });
  await scrollSettled(page);
  await focusInPage.call("releaseFocus", page);
  await page.keyboard.press("Tab");
  await expect(page.locator("#call-0")).toBeFocused();
  await rendered(page);
  expect(await isCovered("call-0")).toBe(false);
  expect(await isCovered("call-1")).toBe(true);

  await heldFrames(page, async () => {
    await page.keyboard.press("Tab");
    await expect(page.locator("#call-1")).toBeFocused();
    expect(await isCovered("call-1")).toBe(true);
    await page.keyboard.press("Tab");
    await expect(page.locator("#call-2")).toBeFocused();
  });
});

test("keys into and out of Threads ring empty stage and row, but not thread view", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);

  // Empty Threads opened by key stands on the view and wears its ring on the stage.
  await focusInPage.call("releaseFocus", page);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+T");
  await expect(page.locator(panelView("threads"))).toBeFocused();
  await rendered(page);
  await panelSettled(page, true, "threads");
  const emptyDrawn = await ringsDrawn(page);
  expect(
    emptyDrawn.filter((seen) => seen.here).map((seen) => seen.who.split(" ")[0]),
  ).toEqual(["div.lf-fp-stage"]);

  // Close, add a whole-page thread, and verify row ring -> reply -> Escape to unringed view.
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Where should this explanation go?",
  });
  await told(page);

  await focusInPage.call("releaseFocus", page);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+T");
  const row = page.locator(`${panelView("threads")} .lf-fp-thread`).first();
  await expect(row).toBeFocused();
  expect(await currentLocationRing(page)).not.toBeNull();

  await page.keyboard.press("Enter");
  const reply = page.locator('.lf-fp-field leaf-text[name="reply"]');
  await expect(reply).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(panelView("thread"))).toBeFocused();
  await rendered(page);
  await panelSettled(page, true, "thread");
  const threadDrawn = await ringsDrawn(page);
  expect(threadDrawn.filter((seen) => seen.here)).toEqual([]);
});

test("Show from Questions lands focus inside the opened margin card", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await runLeaf(
    [
      "thread",
      "create",
      served.pageDir,
      "--element",
      "how-store",
      "--title",
      "Blocking on the vendor's fix",
      "--text",
      "Should the vendor's fix stay marked blocked?",
      "--question",
    ],
    isolatedSession.env,
  );
  await openPage(page, served.url);
  await openQuestions(page);
  const card = page
    .locator(`${panelView("work-list")} .lf-fp-work-item`)
    .filter({ hasText: "Blocking on the vendor's fix" });
  await card.locator(".lf-fp-show").click();
  const preview = page.locator(".lf-margin-preview");
  await expect(preview).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(
          document
            .querySelector(".lf-margin-preview")
            ?.contains(document.activeElement),
        ),
      ),
    )
    .toBe(true);
});

test("a press on plain page words supersedes a waiting focus hold", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "hold",
      '<h1 id="t">Hold</h1><details id="d"><summary>More</summary>' +
        '<p>Inside.</p></details><p id="words">Words to press.</p>',
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("Tab");
  await page.locator("#d > summary").focus();
  await controlsFocus.call("holdIn", page.locator("main"));
  await page.locator("#words").click();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
  expect(await controlsFocus.call("handHeldBack", page)).toBe(false);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
  expect(await controlsFocus.call("holdsWhenRemoved", page.locator("#d"))).toBe(false);
});

test("untouched pages scroll by keyboard and Escape from the panel hands scrolling back", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 1 });
  await openPage(page, served.url);

  const onBody = () => page.evaluate(() => document.activeElement === document.body);
  const bodyOutline = () =>
    page.evaluate(() => getComputedStyle(document.body).outlineStyle);
  const iconRinged = () =>
    page.evaluate(
      () =>
        getComputedStyle(document.querySelector(".lf-fp-icon")!).outlineStyle !==
        "none",
    );
  const scrollTop = () =>
    page.evaluate(() => document.scrollingElement?.scrollTop ?? 0);

  expect(await onBody()).toBe(true);
  expect(await bodyOutline()).toBe("none");

  for (const key of ["Space", "PageDown", "ArrowDown"] as const) {
    await page.evaluate(() => {
      document.scrollingElement!.scrollTop = 0;
    });
    await page.keyboard.press(key);
    await expect.poll(scrollTop).toBeGreaterThan(0);
    await scrollSettled(page);
  }

  const toggle = page.locator(".lf-fp-icon");
  const panel = page.locator(panelView("threads"));
  const was = await scrollTop();

  // Pointer open -> Escape returns to unringed body so Space scrolls the page.
  await toggle.click();
  await expect(panel).toBeVisible();
  await expect(panel).toBeFocused();
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  expect(await onBody()).toBe(true);
  expect(await iconRinged()).toBe(false);
  expect(await bodyOutline()).toBe("none");

  await page.keyboard.press("Space");
  await expect(panel).toBeHidden();
  await expect.poll(scrollTop).toBeGreaterThan(was);
  await scrollSettled(page);

  // Keyboard open -> Escape returns to unringed body, and a second Escape leaves it quiet.
  await tabOnto(toggle);
  expect(await iconRinged()).toBe(true);
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        (view) =>
          Boolean(document.querySelector(view)?.contains(document.activeElement)),
        panelView("threads"),
      ),
    )
    .toBe(true);
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  expect(await onBody()).toBe(true);
  await page.keyboard.press("Escape");
  expect(await onBody()).toBe(true);
  expect(await iconRinged()).toBe(false);
});

test("overflowing scroll boxes lend and release temporary Tab stops cleanly", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Box",
      '<h1>Box</h1><div id="box" style="height:6em;overflow:auto">' +
        '<p id="words">Words to press.</p>' +
        "<p>More words below.</p>".repeat(30) +
        '</div><p><button id="after">After</button></p>',
    ),
  );
  await openPage(page, served.url);
  const box = page.locator("#box");

  // Repeating click -> Tab -> Shift+Tab keeps returning to the scroll box without a stale tabindex.
  for (let i = 0; i < 2; i += 1) {
    await page.locator("#words").click();
    await expect(box).toBeFocused();
    await page.evaluate(
      () => new Promise<void>((r) => setTimeout(() => setTimeout(r))),
    );
    await page.keyboard.press("Tab");
    await expect(page.locator("#after")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(box).toBeFocused();
    await expect(box).not.toHaveAttribute("tabindex", /.*/);
  }
});

test("scroll boxes in live panel replies and late DOM additions get reach marks and focus", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Reply and late scrollers",
      '<h1 id="h">Session store</h1><p id="intro">Redis, with a signed-cookie fallback.</p>' +
        '<button id="before">Before</button>',
    ),
  );
  const root = await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "What does the change look like?",
  });
  await openPage(page, served.url);
  await openPanelThread(page, root.id);

  await runLeaf(
    [
      "thread",
      "reply",
      served.pageDir,
      root.id,
      "--text",
      `The one line that decides it:\n\n${PANEL_DIFF_MARKUP}`,
    ],
    isolatedSession.env,
  );
  await told(page);
  const viewport = page.locator("#rp-diff code[data-code]");
  await expect(viewport).toHaveAttribute("data-lf-more-after", "");
  expect(
    await viewport.evaluate((vp) => Math.round(vp.scrollWidth - vp.clientWidth)),
  ).toBeGreaterThan(0);
  await viewport.focus();
  await expect(viewport).toBeFocused();

  // Close panel and check dynamically appended scroll containers get marks and native Tab reach.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await resized(page, 420, 900);
  await page.evaluate(() => {
    const authored = document.createElement("div");
    authored.id = "late-authored";
    authored.className = "lf-scroll";
    authored.style.cssText = "width:220px;overflow-x:auto;white-space:nowrap";
    authored.textContent = "a".repeat(500);
    const native = document.createElement("pre");
    native.id = "late-native";
    native.style.cssText = "width:220px;white-space:pre";
    native.textContent = "b".repeat(500);
    document.querySelector("main")!.append(authored, native);
  });
  for (const selector of ["#late-authored", "#late-native"]) {
    const surface = page.locator(selector);
    await expect(surface).toHaveAttribute("data-lf-more-after", "");
    expect(await surface.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  }
  await page.locator("#before").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator("#late-authored")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#late-native")).toBeFocused();
});

test("a closing layer hands the user back to the first place that takes them", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);

  const steps = [
    "first that lands",
    "shown by the next frame",
    "user moved on",
    "user landed and let go",
    "disabled first",
  ] as const;
  const landed: Record<string, string> = {};
  for (const step of steps) {
    landed[step] = await controlsFocus.call("handBackAfter", page, step);
  }
  expect(landed).toEqual({
    "first that lands": "open",
    "shown by the next frame": "shut",
    "user moved on": "open",
    "user landed and let go": "body",
    "disabled first": "open",
  });

  for (const step of ["nothing to land on", "body"] as const) {
    expect(await controlsFocus.call("handBackAfter", page, step)).toBe("body");
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(() => !document.activeElement?.matches("#open, #shut")),
      `${step}: next Tab did not carry on from the block being read`,
    ).toBe(true);
  }
});

test("withdrawing a reaction does not reclaim focus or draft words from a newer place", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "A later response",
      '<h1>Review</h1><section id="first"><h2>First passage</h2>' +
        '<button id="first-control">First control</button></section>' +
        '<div style="height:1500px"></div>' +
        '<section id="later"><h2>Later passage</h2>' +
        '<button id="later-control">Later control</button></section>' +
        '<div style="height:1200px"></div>',
    ),
  );
  await openPage(page, served.url);

  for (const openDraft of [false, true]) {
    const reaction = await served.postEvent({
      kind: "comment",
      revision: 1,
      emoji: "👍",
      anchor: { element: "first-control" },
    });
    await told(page);
    await page.locator("#first-control").click();
    await page.keyboard.press("e");
    let before = 0;
    let current = page.locator("#later-control");
    await holdRoutes(page, "**/api/event", async (held) => {
      await page.keyboard.press("1");
      await held;
      await page.locator("#later-control").click();
      if (openDraft) {
        await page.keyboard.press("c");
        current = page.locator(".lf-response-control");
        await writeField(current, "Keep this newer draft");
      }
      await expect(current).toBeFocused();
      before = await page.evaluate(() => scrollY);
    });
    await roundTrip(page);
    await expect(current).toBeVisible();
    await expect(current).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(before);
    if (openDraft) {
      await expect(current).toHaveJSProperty("value", "Keep this newer draft");
    }
    const events = await served.readEvents();
    const withdrawn = events.at(-1);
    expect([withdrawn?.kind, withdrawn?.["undoes"]]).toEqual(["undo", reaction.id]);
  }
});

test("a reaction taken back before it is logged leaves no error behind", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Too soon", '<h1>Review</h1><button id="aim">A control</button>'),
  );
  await openPage(page, served.url);
  await page.locator("#aim").click();
  await holdRoutes(page, "**/api/event", async (held) => {
    await page.keyboard.press("e");
    await page.keyboard.press("1");
    await held;
    await page.keyboard.press("e");
    await page.keyboard.press("1");
    await expectPanelSays(page, "Undone: ");
  });
  await expect
    .poll(async () => (await served.readEvents()).at(-1)?.kind, {
      message: "the log never held the undo",
    })
    .toBe("undo");
  await expect((await panelMenu(page)).locator('[data-lf-row="errors"]')).toHaveCount(
    0,
  );
});

test("a command reference pick completes in one gesture and yields to a newer click", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Reference arrival",
      '<h1>Review</h1><div style="height:1200px"></div>' +
        '<button id="later">Later control</button>' +
        '<div style="height:180px"></div>' +
        '<button id="origin">Original control</button>' +
        '<div style="height:1000px"></div>',
    ),
  );
  await openPage(page, served.url);

  for (const newerControl of [false, true]) {
    await page.locator("#origin").click();
    await page.keyboard.press("?");
    const search = page.getByRole("combobox", { name: "Search commands" });
    await search.fill("comment on the control");
    const command = page.getByRole("option", { name: /^Comment on the control\b/ });
    await expect(command).toBeVisible();

    let before = 0;
    await heldFrames(page, async () => {
      const box = await command.boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await expect(page.locator(".lf-command-reference")).toBeHidden();
      if (newerControl) {
        const laterBox = await page.locator("#later").boundingBox();
        expect(laterBox).not.toBeNull();
        await page.mouse.click(
          laterBox!.x + laterBox!.width / 2,
          laterBox!.y + laterBox!.height / 2,
        );
        await expect(page.locator("#later")).toBeFocused();
      }
      before = await page.evaluate(() => scrollY);
    });
    await rendered(page);
    if (newerControl) {
      await expect(page.locator("#later")).toBeFocused();
    } else {
      await expect(page.locator(".lf-response-control")).toBeFocused();
      await expect(page.locator("#origin")).toHaveAttribute(
        "data-lf-projected-mark",
        "",
      );
      await page.keyboard.press("Escape");
    }
    expect(await page.evaluate(() => scrollY)).toBe(before);
  }
});

test("retained DOM moves keep editor selection and frame state and leave unfocused editors alone", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Retained rows",
      '<h1>Retained rows</h1><div id="rows-0"></div><div id="other-0"></div>' +
        '<div id="rows-1"></div><div id="other-1"></div>' +
        '<div id="first"></div><div id="second"></div>',
    ),
  );
  await openPage(page, served.url);

  // Unfocused `leaf-text` moved via `moveBefore` must not clobber a later selection.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const field = document.createElement("leaf-text") as HTMLElement & {
          value: string;
          setSelectionRange(start: number, end: number): void;
        };
        field.value = "Intentional selection";
        document.querySelector("#first")!.append(field);
        document.addEventListener("selectionchange", () => queueMicrotask(resolve), {
          once: true,
        });
        field.focus();
        field.setSelectionRange(4, 4);
      }),
  );
  const held = await page.evaluate(() => {
    const field = document.querySelector("#first leaf-text") as HTMLElement & {
      selectionStart: number;
    };
    field.blur();
    const unfocused = !field.matches(":focus");
    const second = document.querySelector("#second") as Element & {
      moveBefore(node: Node, child: Node | null): void;
    };
    second.moveBefore(field, null);
    return [field.selectionStart, unfocused] as const;
  });
  expect(held).toEqual([4, true]);
  const movedEditor = page.locator("#second leaf-text");
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        document.addEventListener("selectionchange", () => queueMicrotask(resolve), {
          once: true,
        });
        const field = document.querySelector("#second leaf-text") as HTMLElement & {
          setSelectionRange(start: number, end: number): void;
        };
        field.focus();
        field.setSelectionRange(9, 9);
      }),
  );
  await expect(movedEditor).toBeFocused();
  expect(
    await movedEditor.evaluate(
      (node: HTMLElement & { selectionStart: number; selectionEnd: number }) => [
        node.selectionStart,
        node.selectionEnd,
      ],
    ),
  ).toEqual([9, 9]);

  // Reordering and reparenting with and without native `moveBefore` (fallback last, as it deletes moveBefore).
  for (const [index, nativeMove] of [
    [0, true],
    [1, false],
  ] as const) {
    await controlsFocus.call("paintRetainedRows", page, index, nativeMove);
    const editor = page.getByRole("textbox", { name: `c-${index}`, exact: true });
    await editor.fill("unfinished words");
    await editor.evaluate((node: HTMLInputElement) =>
      node.setSelectionRange(3, 9, "backward"),
    );
    const frame = page.locator(`iframe[title="c-${index}"]`);
    await expect(
      page.frameLocator(`iframe[title="c-${index}"]`).locator("p"),
    ).toHaveText("Retained frame");
    await controlsFocus.call("countFrom", frame);

    for (const [key, parent] of [
      ["Alt+ArrowUp", `#rows-${index}`],
      ["Alt+ArrowDown", `#other-${index}`],
    ] as const) {
      await page.keyboard.press(key);
      await expect(page.locator(`${parent} > [data-row=c]`)).toHaveCount(1);
      if (key === "Alt+ArrowUp") {
        await expect(
          page.locator(`#rows-${index} > [data-row]`).first(),
        ).toHaveAttribute("data-row", "c");
      }
      await expect(editor).toBeFocused();
      await expect(editor).toHaveValue("unfinished words");
      expect(
        await editor.evaluate((node: HTMLInputElement) => [
          node.selectionStart,
          node.selectionEnd,
          node.selectionDirection,
        ]),
      ).toEqual([3, 9, "backward"]);
      const kept = await controlsFocus.call("retained", frame);
      if (nativeMove) {
        expect(kept).toEqual({ blurs: 0, sameDocument: true });
      } else {
        expect(kept.sameDocument).toBe(false);
      }
    }
  }
});

test("an empty lazy field keeps the same accessibility tree before and after Tab upgrades it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Empty field",
      "<h1>Empty field</h1><p id='hint'>Markdown works</p>" +
        "<button id='before'>Before</button><div id='holder'></div>",
    ),
  );
  await openPage(page, served.url);
  await page.evaluate(() => {
    const field = document.createElement("leaf-text");
    field.setAttribute("aria-label", "Reply");
    field.setAttribute("placeholder", "Write a reply");
    field.setAttribute("aria-describedby", "hint");
    document.querySelector("#holder")!.append(field);
  });

  const cdp = await openDevtools(page);
  try {
    type AxNode = {
      ignored: boolean;
      name?: { value?: unknown };
      role?: { value?: unknown };
      description?: { value?: unknown };
      value?: { value?: unknown };
      properties?: readonly { name: string; value?: { value?: unknown } }[];
    };
    const fieldNodes = async () => {
      const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
        nodes: readonly AxNode[];
      };
      const matched = nodes.filter(
        (node) => !node.ignored && node.name?.value === "Reply",
      );
      const values = matched
        .filter((node) => node.properties?.some((p) => p.name === "editable"))
        .map((node) => node.value?.value ?? null);
      const shape = matched
        .map((node) => ({
          role: node.role?.value,
          description: node.description?.value || "",
          properties: (node.properties ?? [])
            .filter(
              (p) =>
                p.name !== "focused" &&
                !(p.name === "invalid" && p.value?.value === "false"),
            )
            .map((p) => [p.name, p.value?.value] as const)
            .sort((a, b) => a[0].localeCompare(b[0])),
        }))
        .sort((a, b) => String(a.role).localeCompare(String(b.role)));
      return { values, shape };
    };

    const before = await fieldNodes();
    expect(before.values).toEqual([null]);

    const field = page.locator("#holder leaf-text");
    await page.locator("#before").focus();
    await page.keyboard.press("Tab");
    await page.keyboard.type("x");
    await expect(field).toBeFocused();
    await field.evaluate(
      (node: HTMLElement & { value: string }) =>
        new Promise<void>((resolve) =>
          node.value
            ? resolve()
            : node.addEventListener("input", () => resolve(), { once: true }),
        ),
    );
    expect(
      await field.evaluate((node: HTMLElement & { value: string }) => node.value),
    ).toBe("x");
    await page.keyboard.press("Backspace");
    await focusInPage.call("releaseFocus", page);

    const after = await fieldNodes();
    expect(after.values).toEqual(["\n"]);
    expect(after.shape).toEqual(before.shape);
  } finally {
    await cdp.detach();
  }
});

test("a page's own empty field keeps its user until they leave it, then takes the new version", async ({
  page,
  serve,
}) => {
  const source = (box: string) =>
    leafPage(
      "Field across a revision",
      `<p id="intro">Name the release.</p><${box}><input id="release-name" type="text"></${box}>`,
    );
  const served = await serve(source("p"));
  await openPage(page, served.baseUrl);
  const field = page.locator("#release-name");
  await field.click();

  await served.publish(2, source("div"), "Hold the field in a box");
  await expect(latestPress(page)).toBeVisible();
  await expect(field).toBeFocused();
  await page.keyboard.type("1.4");

  await page.locator("#intro").click();
  await waitForRevision(page, 2);
  await expect(page.locator("div > #release-name")).toHaveValue("1.4");
});

for (const away of [false, true])
  test(
    `typing goes on in a field that a new version moves${away ? " while the user is in another window" : ""}`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const field = '<form><label>Why <textarea name="why"></textarea></label></form>';
      const words = '<p id="intro">Name the release.</p>';
      const served = await serve(leafPage("Moved field", words + field));
      await openPage(page, served.baseUrl);
      const why = page.getByRole("textbox", { name: "Why" });
      await why.click();
      await page.keyboard.type("It is shot");
      await page.keyboard.press("ArrowLeft");
      // What a window going to the back tells its page, which keeps its focused element.
      if (away)
        await why.evaluate((node) => {
          node.dispatchEvent(new FocusEvent("blur", { composed: true }));
          dispatchEvent(new FocusEvent("blur"));
        });

      await served.publish(2, leafPage("Moved field", field + words), "Field first");
      await expect(page.locator("form + #intro")).toHaveCount(1);
      await rendered(page);
      await page.keyboard.type("r");
      await expect(why).toHaveValue("It is short");
      await expect(why).toBeFocused();
    },
  );

test(
  "typing goes on in a field that a redraw moves, unless a script let go of it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Moved field",
        '<p id="one">One.</p><div id="held"><textarea aria-label="Why"></textarea></div><p id="two">Two.</p>',
      ),
    );
    await openPage(page, served.url);
    const why = page.getByRole("textbox", { name: "Why" });
    const redraw = (blurs: boolean) =>
      page.evaluate((lets) => {
        if (lets) (document.activeElement as HTMLElement).blur();
        const held = document.getElementById("held")!;
        const parent = held.parentElement as HTMLElement & {
          moveBefore?: (node: Node, child: Node | null) => void;
        };
        const before = held.previousElementSibling?.id === "two" ? "one" : null;
        const child = before ? document.getElementById(before) : null;
        if (parent.moveBefore) parent.moveBefore(held, child);
      }, blurs);
    await why.click();
    await page.keyboard.type("It is shot");
    await page.keyboard.press("ArrowLeft");
    await redraw(false);
    await page.keyboard.type("r");
    await expect(why).toHaveValue("It is short");
    await expect(why).toBeFocused();
    await redraw(true);
    await rendered(page);
    await expect(why).not.toBeFocused();
  },
);

test(
  "typing goes on in a question's own field as a new version settles the question",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const question = (settled = "") =>
      leafPage(
        "Settled under a field",
        `<lf-group id="q" label="Which one?"><h2>Which one?</h2>
<lf-options id="picks"${settled}><lf-option id="flag" label="Flag">Behind a flag.</lf-option>
<lf-option id="fill" label="Fill" selected>Fill it first.</lf-option></lf-options>
<label>By when? <input id="when" type="text"></label></lf-group>`,
      );
    const served = await serve(question());
    await openPage(page, served.baseUrl);
    const field = page.locator("#when");
    await field.click();
    await page.keyboard.type("Give me");

    await served.publish(2, question(" settled"), "Filled it first");
    await waitForRevision(page, 2);
    await rendered(page);
    await page.keyboard.type(" 2 days");
    await expect(field).toHaveValue("Give me 2 days");
    expect((await served.readEvents()).filter((e) => e.kind === "action")).toEqual([]);
  },
);

test("a question that a new version settles lets go of the option picked", async ({
  page,
  serve,
  browserName,
}) => {
  test.skip(browserName === "firefox", "Firefox keeps focus on a folded option");
  const question = (settled = "") =>
    leafPage(
      "Settled pick",
      `<lf-group id="q" label="Which one?"><h2>Which one?</h2>
<lf-options id="picks"${settled}><lf-option id="flag" label="Flag">Behind a flag.</lf-option>
<lf-option id="fill" label="Fill">Fill it first.</lf-option></lf-options></lf-group>`,
    );
  const served = await serve(question());
  await openPage(page, served.baseUrl);
  const option = page.locator("#fill");
  await sending(page, "the pick", () => option.click());
  await expect(option).toBeFocused();

  await served.publish(2, question(" settled"), "Filled it first");
  await expect(page.locator("#picks .lf-settled")).toContainText("Settled: Fill");
  await rendered(page);
  await expect(option).not.toBeFocused();
});

const WIDE_DIFF_PAGE = leafPage(
  "wide diff",
  `<h1 id="t">A diff wider than the column</h1>
<lf-diff id="wide-diff"><pre>
diff --git a/client/offline/merge.ts b/client/offline/merge.ts
--- a/client/offline/merge.ts
+++ a/client/offline/merge.ts
@@ -18 +18 @@ export function merge(base: Doc, mine: Edit[], theirs: Edit[]): Doc {
-  return apply(base, [...theirs, ...mine]);
+  const clash = theirs.find((t) =&gt; t.field === edit.field &amp;&amp; t.at &gt; edit.at);
</pre></lf-diff>`,
);

const FITTING_DIFF_PAGE = leafPage(
  "diff",
  `<h1 id="t">Diff</h1>
<lf-diff id="patch"><pre>
diff --git a/gateway/limits.py b/gateway/limits.py
--- a/gateway/limits.py
+++ a/gateway/limits.py
@@ -38,2 +38,3 @@ class Limiter:
     def bucket_key(self, request):
-        return request.remote_addr
\\ No newline at end of file
+        if request.token:
+            return f"tok:{request.token.id}"
diff --git a/gateway/config.yaml b/gateway/config.yaml
--- a/gateway/config.yaml
+++ a/gateway/config.yaml
@@ -4,2 +4,2 @@ ratelimit:
-  burst: 20
+  burst: 40
   window: 60
</pre></lf-diff>`,
);

test("a scroll box a diff draws takes the keyboard", async ({ page, serve }) => {
  const tabStopsOnDiffCode = async (diffId: string): Promise<boolean> => {
    await focusInPage.call("releaseFocus", page);
    let landed = false;
    let stepped = false;
    for (let i = 0; i < 200; i += 1) {
      await page.keyboard.press("Tab");
      const stop = await page.evaluate((id: string) => {
        const at = document.activeElement;
        if (!at || at === document.body) return null;
        return at.matches(`#${id} code[data-code]`);
      }, diffId);
      if (stop === null && stepped) return landed;
      stepped = stepped || stop !== null;
      landed = landed || Boolean(stop);
    }
    throw new Error("Tab never left the page's last stop");
  };

  const wideServed = await serve(WIDE_DIFF_PAGE);
  await openPage(page, wideServed.url);
  await resized(page, 420, 900);
  const scrolls = await page
    .locator("#wide-diff code[data-code]")
    .evaluate((viewport) => Math.round(viewport.scrollWidth - viewport.clientWidth));
  expect(scrolls, "this diff fits, so it proves nothing").toBeGreaterThan(0);
  expect(
    await tabStopsOnDiffCode("wide-diff"),
    "a diff that scrolls is unreachable from the keyboard",
  ).toBe(true);

  const fittingServed = await serve(FITTING_DIFF_PAGE);
  await openPage(page, fittingServed.url);
  await resized(page, 1200, 900);
  const fitted = await page
    .locator("#patch")
    .evaluate((d) =>
      [...d.querySelectorAll("code[data-code]")].map((viewport) =>
        Math.round(viewport.scrollWidth - viewport.clientWidth),
      ),
    );
  expect(fitted.length).toBeGreaterThan(0);
  expect(fitted.every((item) => item === 0)).toBe(true);
  expect(
    await tabStopsOnDiffCode("patch"),
    "a diff that fits added a keyboard stop with nowhere to scroll",
  ).toBe(false);
});

const EDGE_CONTROLS = {
  radio: '<p><label><input id="at" type="radio" name="r" checked> Pick</label></p>',
  playground:
    '<lf-group id="pg-ask" label="Which tone?">' +
    '<lf-playground id="pg" controls="top"><form><fieldset id="tone"><legend>Tone</legend>' +
    '<label id="tone-quiet"><input type="radio" name="tone" value="quiet" checked> Quiet</label>' +
    '<label id="tone-bold"><input type="radio" name="tone" value="bold"> Bold</label>' +
    "</fieldset><button>Use these settings</button></form>" +
    "<p>Preview</p><output name='summary'>Use <output for=\"tone\"></output></output>" +
    "</lf-playground></lf-group>",
  options:
    '<lf-group id="op-ask" label="Which one?">' +
    '<lf-options id="op"><lf-option id="op-a">Alpha</lf-option>' +
    '<lf-option id="op-b">Beta, the second choice</lf-option></lf-options>' +
    "</lf-group>",
  filter:
    '<lf-diff id="patch"><pre>' +
    ["one.py", "two.py"]
      .map(
        (name) =>
          `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1,1 +1,1 @@\n-old\n+new\n`,
      )
      .join("") +
    "</pre></lf-diff>",
} as const;

const EDGE_TARGETS = {
  radio: "#at",
  playground: "#pg input:checked",
  options: "#op-b .lf-pick",
  filter: "#patch .lf-diff-search input",
  table: "#wide td:nth-child(11) a",
} as const;

function edgesPage(controls: readonly (keyof typeof EDGE_CONTROLS)[]): string {
  const entries = (prefix: string, count: number) =>
    Array.from(
      { length: count },
      (_, i) => `<p><a href="#${prefix}-${i}">Entry ${prefix} ${i}</a></p>`,
    ).join("");
  const logBody = [
    entries("top", 25),
    ...controls.flatMap((c, idx) => [EDGE_CONTROLS[c], entries(`gap-${idx}`, 25)]),
  ].join("");
  return leafPage(
    "controls at scrollers' edges",
    `<h1 id="t">Edges</h1>\n<div id="log" data-bound="start">${logBody}</div>\n` +
      '<table id="wide"><tbody><tr>' +
      Array.from(
        { length: 30 },
        (_, i) => `<td><a href="#cell-${i}">Cell&nbsp;link&nbsp;${i}</a></td>`,
      ).join("") +
      "</tr></tbody></table>",
  );
}

test(
  "a key onto a control at a scroller's edge shows its ring",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const checkEdge = async (
      control: keyof typeof EDGE_TARGETS,
      past: number,
      key: "Tab" | "End",
    ) => {
      const side = control === "table" ? "right" : "bottom";
      const target = page.locator(EDGE_TARGETS[control]);
      await target.focus();
      await rendered(page);
      const ringed = await target.evaluateHandle((el) => {
        const w = getComputedStyle(el).getPropertyValue("--lf-focus-ring-w").trim();
        for (
          let n: Element | null = el;
          n;
          n =
            n.parentElement ??
            (n.getRootNode() instanceof ShadowRoot
              ? (n.getRootNode() as ShadowRoot).host
              : null)
        ) {
          const cs = getComputedStyle(n);
          if (cs.outlineStyle === "solid" && cs.outlineWidth === w) return n;
        }
        throw new Error("no ancestor wearing the focus ring");
      });
      try {
        if (key === "Tab") {
          await page.keyboard.press("Shift+Tab");
        } else {
          await page.locator("#op-a .lf-pick").focus();
        }
        await page.evaluate(
          ([el, s, p]: readonly [Element, "bottom" | "right", number]) => {
            const box = document.querySelector(s === "bottom" ? "#log" : "#wide")!;
            const port = box.getBoundingClientRect();
            const at = el.getBoundingClientRect();
            if (s === "bottom") {
              box.scrollTop +=
                at.bottom - (port.top + box.clientTop + box.clientHeight) - p;
            } else {
              box.scrollLeft +=
                at.right - (port.left + box.clientLeft + box.clientWidth) - p;
            }
          },
          [ringed, side, past] as const,
        );
        await scrollSettled(
          page,
          side === "bottom" ? "#log" : "#wide",
          side === "bottom" ? "y" : "x",
        );
        await page.keyboard.press(key);
        await expect(target).toBeFocused();
        await rendered(page);
        const read = await page.evaluate(
          ([el, s]: readonly [Element, "bottom" | "right"]) => {
            const box = document.querySelector(s === "bottom" ? "#log" : "#wide")!;
            const port = box.getBoundingClientRect();
            const at = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            return {
              room:
                s === "bottom"
                  ? port.top + box.clientTop + box.clientHeight - at.bottom
                  : port.left + box.clientLeft + box.clientWidth - at.right,
              ring:
                Number.parseFloat(style.outlineWidth) +
                Number.parseFloat(style.outlineOffset),
              fade: getComputedStyle(box).maskImage,
            };
          },
          [ringed, side] as const,
        );
        expect(
          read.room,
          `${control} (${past}, ${key}): ${JSON.stringify(read)}`,
        ).toBeGreaterThanOrEqual(read.ring);
        expect(read.fade, `${control} (${past}, ${key})`).toBe("none");
      } finally {
        await ringed.dispose();
      }
    };

    const served = await serve(edgesPage(["radio", "options", "filter", "playground"]));
    await openPage(page, served.url);
    await resized(page, 1280, 720);

    for (const [label, control, past, key] of [
      ["radio past foot", "radio", 6, "Tab"],
      ["radio 2px inside foot", "radio", -2, "Tab"],
      ["options Tab past foot", "options", 6, "Tab"],
      ["options End past foot", "options", 6, "End"],
      ["shadow diff filter past foot", "filter", 3, "Tab"],
      ["wide table link past right edge", "table", 6, "Tab"],
      ["playground face past foot", "playground", 6, "Tab"],
    ] as const) {
      await test.step(label, () => checkEdge(control, past, key));
    }
  },
);

const GROUPED_SIDE_LIST = leafPage(
  "a grouped queue",
  '<header><h1>Queue</h1></header><lf-tabs id="queue" list="side">' +
    Array.from(
      { length: 30 },
      (_, n) =>
        `<lf-tab id="t-${n}" label="Ticket ${n}" group="Group ${Math.floor(n / 10)}"><p>Ticket ${n}.</p></lf-tab>`,
    ).join("") +
    "</lf-tabs>",
  { layout: "workspace" },
);

test(
  "a walk in a box no reading region moves shows the ring",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const placeAndVerify = async (
      start: ReturnType<typeof page.locator>,
      target: ReturnType<typeof page.locator>,
      port: string,
      edge: "head" | "foot",
      key: "ArrowUp" | "ArrowDown",
    ) => {
      await start.evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }));
      await rendered(page);
      await scrollSettled(page, port);
      await target.evaluate(
        (el, [p, e, past]: readonly [string, "head" | "foot", number]) => {
          const box = el.closest(p)!;
          const top = box.getBoundingClientRect().top + box.clientTop;
          const at = el.getBoundingClientRect();
          box.scrollTop +=
            e === "foot"
              ? at.bottom - (top + box.clientHeight) - past
              : at.top - top + past;
        },
        [port, edge, 6] as const,
      );
      await scrollSettled(page, port);
      await page.keyboard.press(key);
      await expect(target).toBeFocused();
      await rendered(page);
      const read = await target.evaluate(
        (el, [p, e]: readonly [string, "head" | "foot"]) => {
          const box = el.closest(p)!;
          const top = box.getBoundingClientRect().top + box.clientTop;
          const at = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return {
            room: e === "foot" ? top + box.clientHeight - at.bottom : at.top - top,
            ring:
              Number.parseFloat(style.outlineWidth) +
              Number.parseFloat(style.outlineOffset),
          };
        },
        [port, edge] as const,
      );
      expect(read.room, JSON.stringify(read)).toBeGreaterThanOrEqual(read.ring);
    };

    await test.step("command reference results", async () => {
      const served = await serve(LONG_PAGE);
      await openPage(page, served.url);
      await resized(page, 1280, 560);
      await page.keyboard.press("?");
      const items = page.locator(".lf-command-reference-command:visible");
      await placeAndVerify(
        items.nth(9),
        items.nth(8),
        ".lf-command-reference-results",
        "head",
        "ArrowUp",
      );
    });

    const sideServed = await serve(GROUPED_SIDE_LIST);
    await openPage(page, sideServed.url);
    await resized(page, 1280, 560);
    const tabs = page.getByRole("tab");

    await test.step("side list brings group label in with tab", async () => {
      const target = tabs.nth(15);
      await placeAndVerify(tabs.nth(14), target, "[role=tablist]", "foot", "ArrowDown");
      expect(
        await target.evaluate(
          (el) =>
            el
              .parentElement!.querySelector(":scope > .lf-tab-group")!
              .getBoundingClientRect().top >=
            el.closest("[role=tablist]")!.getBoundingClientRect().top,
        ),
      ).toBe(true);
    });

    await test.step("side list long group keeps tab ring when run exceeds list", async () => {
      const target = tabs.nth(19);
      const shortfall = await target.evaluate((el) => {
        const strip = el.closest("[role=tablist]")!;
        const run = document.createRange();
        run.setStartBefore(el.parentElement!.querySelector(":scope > .lf-tab-group")!);
        run.setEndAfter(el);
        const style = getComputedStyle(strip);
        const band =
          strip.clientHeight -
          (Number.parseFloat(style.scrollPaddingTop) || 0) -
          (Number.parseFloat(style.scrollPaddingBottom) || 0);
        return band - run.getBoundingClientRect().height - 7;
      });
      await resized(page, 1280, 560 - Math.round(shortfall));
      await placeAndVerify(tabs.nth(18), target, "[role=tablist]", "foot", "ArrowDown");
    });
  },
);

test(
  "a press away from the command reference lands on its opener once",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage("Opener", '<p>Words.</p><button id="door">Door</button>'),
    );
    await openPage(page, served.url);
    const door = page.locator("#door");
    await door.focus();
    await page.keyboard.press("?");
    const reference = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(reference).toBeVisible();
    await rendered(page);

    await controlsFocus.call("listenToLocation", page);
    await page.mouse.click(2, 2);
    await expect(reference).toBeHidden();
    await expect(door).toBeFocused();
    await rendered(page);
    expect(await controlsFocus.call("locationsHeard", page)).toEqual([
      ["reference", "press"],
      ["door", "return"],
    ]);
  },
);
