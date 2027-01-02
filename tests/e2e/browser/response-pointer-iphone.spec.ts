/** iPhone WebKit touch selection and held-release response picker tests. */
import { devices, type Page } from "playwright/test";
import type * as RenderFloatingPanel from "../../in_page/render_floating_panel.ts";
import {
  openPanelThread,
  PANEL_THREAD,
  panelField,
  selectionField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { openPage, rendered, scrollSettled, told } from "../harness/waits.ts";

test.use({ ...devices["iPhone 15"], browserName: "webkit" });
test.skip(
  () => test.info().project.name !== "browser",
  "iPhone WebKit tests run once under browser project",
);

const renderFloatingPanel = inPage<typeof RenderFloatingPanel>(
  "tests/in_page/render_floating_panel.js",
);

const HARBOUR = leafPage("Harbour", '<p id="passage">The ferry leaves at noon.</p>');

// What Safari on iOS 27 tells a page of a tap made after it held back an earlier finger's
// release: a pointer that isn't primary, no release of its own until the next finger lands,
// and a selection already let go when the click comes.
const HELD_RELEASE = `(() => {
  const touch = (event) => event.pointerType === "touch";
  let late = null;
  const hold = (event) => {
    if (!touch(event) || !event.isTrusted) return;
    event.stopImmediatePropagation();
    const [target] = event.composedPath();
    late = () => target.dispatchEvent(new PointerEvent(event.type, event));
  };
  for (const type of ["pointerup", "pointercancel"]) addEventListener(type, hold, true);
  addEventListener("touchend", (event) => event.stopImmediatePropagation(), true);
  addEventListener("pointerdown", (event) => {
    if (!touch(event) || !(window.__held || late)) return;
    Object.defineProperty(event, "isPrimary", { value: false });
    late?.();
    late = null;
  }, true);
  // A finger dragging a selection's handle sends the page no mouse event either.
  for (const type of ["mousedown", "mouseup", "click"])
    addEventListener(type, (event) => {
      if (window.__dragging) event.stopImmediatePropagation();
    }, true);
  addEventListener("mouseup", () => getSelection().removeAllRanges(), true);
})()`;

interface HeldTouchWindow extends Window {
  __dragging?: boolean;
  __held?: boolean;
}

async function selectFerry(page: Page): Promise<void> {
  await page.evaluate(() => {
    const words = document.querySelector("#passage")!.firstChild!;
    getSelection()!.setBaseAndExtent(words, 4, words, 16);
  });
}

async function pendingText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const highlight = CSS.highlights.get("lf-pending");
    if (!highlight) return "";
    return [...highlight]
      .map((entry) => {
        if (entry instanceof Range) return entry.toString();
        const live = document.createRange();
        live.setStart(entry.startContainer, entry.startOffset);
        live.setEnd(entry.endContainer, entry.endOffset);
        return live.toString();
      })
      .join("")
      .trim()
      .replace(/\s+/g, " ");
  });
}

test("words a finger selects are offered before it lifts", async ({ page, serve }) => {
  const served = await serve(HARBOUR);
  await page.addInitScript(HELD_RELEASE);
  await openPage(page, served.url);
  await page.evaluate(() => {
    (window as HeldTouchWindow).__dragging = true;
  });
  await page.locator("#passage").tap();
  await selectFerry(page);
  await expect(selectionField(page)).toHaveAttribute(
    "placeholder",
    /^Comment on “ferry leaves”/,
  );
});

// Playwright's WebKit holds no finger. Safari's long press selects a word unless its used
// `user-select` is `none`, and WebKit leaves such words out of a selection's text.
test("a page's button gives its words to a selection and still takes a tap", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Flats",
      `<h1 id="t">Flats</h1><p><button id="flat">Hampshire St, two rooms</button></p>`,
    ),
  );
  await openPage(page, served.url);
  const flat = page.locator("#flat");
  await flat.evaluate((button) => {
    button.addEventListener("click", () => button.toggleAttribute("data-pressed"));
  });
  await flat.tap();
  await expect(flat).toHaveAttribute("data-pressed", "");
  const words = await flat.evaluate((button) => {
    getSelection()!.setBaseAndExtent(button.firstChild!, 0, button.firstChild!, 9);
    return String(getSelection());
  });
  expect(words).toBe("Hampshire");
  await expect(selectionField(page)).toHaveAttribute(
    "placeholder",
    /^Comment on “Hampshire”/,
  );
  await flat.tap({ position: { x: 40, y: 10 } });
  await expect(flat).not.toHaveAttribute("data-pressed");
});

test("words a finger selects are offered over a standing error", async ({
  page,
  serve,
}) => {
  const served = await serve(HARBOUR);
  await openPage(page, served.url);

  const offerFerry = async () => {
    await selectFerry(page);
    await expect(selectionField(page)).toHaveAttribute(
      "placeholder",
      /^Comment on “ferry leaves”/,
    );
  };

  const dot = page.locator(".lf-fp-icon .lf-fp-error-dot");
  await renderFloatingPanel.call("raiseError", page, "Draft not copied", false);
  await expect(panelField(page)).toHaveAttribute("placeholder", "Draft not copied");

  await offerFerry();
  await expect(dot).toBeVisible();
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await expect(panelField(page)).toHaveAttribute("placeholder", "Draft not copied");
  await expect(dot).toBeHidden();

  await offerFerry();
  await selectionField(page).tap();
  await expect(
    page.locator(".lf-anchored-comment-box .lf-response-control"),
  ).toBeFocused();
  expect(await pendingText(page)).toBe("ferry leaves");
});

test("a tap comments on the offered words without the fingers release", async ({
  page,
  serve,
}) => {
  const served = await serve(HARBOUR);
  await page.addInitScript(HELD_RELEASE);
  await openPage(page, served.url);
  await selectFerry(page);
  await expect(selectionField(page)).toBeVisible();
  await page.evaluate(() => {
    (window as HeldTouchWindow).__held = true;
  });
  await selectionField(page).tap();
  await expect(
    page.locator(".lf-anchored-comment-box .lf-response-control"),
  ).toBeFocused();
  expect(await pendingText(page)).toBe("ferry leaves");
});

// The bar at the foot of a phone is then the only place to write in sight.
test("a comment begun on chosen words is still on them once its box has scrolled away", async ({
  page,
  serve,
}) => {
  const served = await serve(
    HARBOUR.replace("</p>", '</p><div style="block-size: 300vh"></div>'),
  );
  await openPage(page, served.url);
  await selectFerry(page);
  await selectionField(page).tap();
  const box = page.locator(".lf-anchored-comment-box .lf-response-control");
  await expect(box).toBeFocused();
  await page.evaluate(() => scrollBy(0, innerHeight));
  await expect(box).not.toBeInViewport();

  await expect(panelField(page)).toHaveAttribute(
    "placeholder",
    "Comment on “ferry leaves”",
  );
  await panelField(page).tap();
  await expect(box).toBeInViewport();
  await expect(box).toBeFocused();
  await page.keyboard.type("Which pier?");
  await page
    .locator(".lf-anchored-comment-box")
    .getByRole("button", { name: "Comment" })
    .tap();
  await expect
    .poll(async () => (await served.readEvents()).at(-1))
    .toMatchObject({
      kind: "comment",
      text: "Which pier?",
      anchor: { quote: "ferry leaves" },
    });
});

// Chrome on Android sends the page a finger's landing and its lift as the finger stops a
// scroll, and every phone a cancelled press as one starts it, with no mouse event or
// click for either. No engine a test drives does.
test("a scroll by finger leaves the comment box open, and a tap puts it away", async ({
  page,
  serve,
}) => {
  const served = await serve(
    HARBOUR.replace("</p>", '</p><p id="tall" style="block-size: 300vh">Notes.</p>'),
  );
  await openPage(page, served.url);
  await selectFerry(page);
  await selectionField(page).tap();
  const box = page.locator(".lf-anchored-comment-box .lf-response-control");
  await expect(box).toBeFocused();
  const press = async (ending: "pointerup" | "pointercancel") => {
    await page.evaluate((end) => {
      for (const type of ["pointerdown", end])
        document.querySelector("#tall")!.dispatchEvent(
          new PointerEvent(type, {
            pointerType: "touch",
            isPrimary: true,
            bubbles: true,
            composed: true,
          }),
        );
    }, ending);
    await rendered(page);
  };
  await page.evaluate(async () => {
    const moved = new Promise((heard) =>
      document.addEventListener("scroll", heard, { once: true }),
    );
    scrollBy({ top: innerHeight, behavior: "smooth" });
    await moved;
  });
  await press("pointerup");
  await expect(box).toHaveCount(1);
  await scrollSettled(page);

  await box.evaluate((field: HTMLElement) => field.blur());
  await press("pointercancel");
  await expect(box).toHaveCount(1);

  await press("pointerup");
  await expect(box).toHaveCount(0);
});

test("words a finger selects beside an open thread take a comment of their own", async ({
  page,
  serve,
}) => {
  const served = await serve(
    HARBOUR.replace("</p>", '</p><p id="price">The fare is four pounds.</p>'),
    {
      events: [
        {
          kind: "comment",
          id: "opening",
          author: "user" as const,
          revision: 1,
          text: "Is it still four?",
          anchor: { element: "price", quote: "four pounds" },
        },
      ],
    },
  );
  await openPage(page, served.url);
  const thread = await openPanelThread(page, "opening");
  const field = panelField(page);
  await expect(field).toHaveAttribute("placeholder", "Reply…");
  await selectFerry(page);
  await expect(field).toHaveAttribute("placeholder", /^Comment on “ferry leaves”/);
  await page.evaluate(() => getSelection()!.removeAllRanges());
  await expect(field).toHaveAttribute("placeholder", "Reply…");

  await selectFerry(page);
  await expect(field).toHaveAttribute("placeholder", /^Comment on “ferry leaves”/);
  await field.tap();
  const box = page.locator(".lf-anchored-comment-box .lf-response-control");
  await expect(box).toBeFocused();
  await page.keyboard.type("Which pier?");
  await page
    .locator(".lf-anchored-comment-box")
    .getByRole("button", { name: "Comment" })
    .tap();
  await expect(box).toBeHidden();
  await expect
    .poll(async () => (await served.readEvents()).at(-1))
    .toMatchObject({
      kind: "comment",
      text: "Which pier?",
      anchor: { quote: "ferry leaves" },
    });

  await openPanelThread(page, "opening");
  await field.tap();
  await page.keyboard.type("And for");
  await field.evaluate((box) => (box as HTMLElement).blur());
  await selectFerry(page);
  await field.tap();
  await page.keyboard.type(" two?");
  await expect(thread).toBeVisible();
  await expect(field).toHaveJSProperty("value", "And for two?");
});

const HELD_QUESTION = leafPage(
  "Harbour",
  `<p id="passage">The ferry leaves at noon.</p>
   <lf-group id="pick" label="Which pier?"><h2>Which pier?</h2>
     <lf-options id="pier"><lf-option id="north">North harbour</lf-option>
       <lf-option id="south">South quay</lf-option></lf-options></lf-group>`,
);
const nextTapIsHeld = (page: Page) =>
  page.evaluate(() => {
    (window as HeldTouchWindow).__held = true;
  });

for (const [where, word, id] of [
  ["plain words", "ferry", "passage"],
  ["an option", "quay", "south"],
] as const)
  test(`a held release leaves a tap on the marked match in ${where} its own`, async ({
    page,
    serve,
  }) => {
    const served = await serve(HELD_QUESTION);
    await page.addInitScript(HELD_RELEASE);
    await openPage(page, served.url);
    await page.keyboard.press("/");
    await page.getByRole("searchbox", { name: "Search page text" }).fill(word);
    await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
    const match = await page.evaluate(() => {
      const [range] = CSS.highlights.get("lf-search-active")!;
      const live = document.createRange();
      live.setStart(range!.startContainer, range!.startOffset);
      live.setEnd(range!.endContainer, range!.endOffset);
      const { x, y, width, height } = live.getBoundingClientRect();
      return [x + width / 2, y + height / 2] as const;
    });
    await nextTapIsHeld(page);
    await page.touchscreen.tap(...match);
    await expect(selectionField(page)).toHaveAttribute(
      "placeholder",
      new RegExp(`^Comment on “${word}”`),
    );
    await expect(page.locator(`#${id}`)).toContainText(word);
    expect((await served.readEvents()).filter((e) => e.kind === "action")).toEqual([]);
    await expect(page.locator("#pick [aria-checked=true]")).toHaveCount(0);
  });

test("a held release leaves a tap in Select mode its own", async ({ page, serve }) => {
  const served = await serve(HARBOUR);
  await page.addInitScript(HELD_RELEASE);
  await openPage(page, served.url);
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint")).not.toHaveCount(0);
  await nextTapIsHeld(page);
  await page.locator("#passage").tap();
  await expect(page.locator(".lf-response-control")).toBeFocused();
  await expect(page.locator(".lf-select-mode-hint")).toHaveCount(0);
});

test("a held release leaves the next tap the control it lands on", async ({
  page,
  serve,
}) => {
  const buttons = HARBOUR.replace("</p>", '</p><button id="plain">Count</button>');
  await page.addInitScript(HELD_RELEASE);
  await openPage(page, (await serve(buttons)).url);
  await page.locator("#plain").evaluate((button) => {
    button.addEventListener("click", () => {
      button.textContent = "Counted";
    });
  });
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint")).not.toHaveCount(0);
  // Safari sends no click for a tap that stops a scroll.
  await page.evaluate(() => {
    (window as HeldTouchWindow).__dragging = true;
  });
  await page.locator("#passage").tap();
  await page.evaluate(() => {
    (window as HeldTouchWindow).__dragging = false;
  });
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-select-mode-hint")).toHaveCount(0);
  await page.locator("#plain").tap();
  await expect(page.locator("#plain")).toHaveText("Counted");
  await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();
});

test("a tap whose release comes late keeps the box it opened", async ({
  page,
  serve,
}) => {
  const served = await serve(HARBOUR);
  await page.addInitScript(HELD_RELEASE);
  await openPage(page, served.url);
  await selectFerry(page);
  await selectionField(page).tap();
  const field = page.locator(".lf-anchored-comment-box .lf-response-control");
  await expect(field).toBeFocused();
  await page.keyboard.type("Which pier?");
  await field.tap();
  await rendered(page);
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "Which pier?");
});

test("an answer to a reply sent over the keyboard comes into sight", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const said = (id: string, author: "user" | "agent", text: string) => ({
    kind: (id === "opening" ? "comment" : "reply") as "comment" | "reply",
    id,
    author,
    ...(id === "opening" ? {} : { parent: "opening" }),
    revision: 1,
    text,
  });
  const long = "The new route has to carry a full week of traffic first. ".repeat(4);
  const served = await serve(HARBOUR, {
    events: [
      said("opening", "user", "When does the old route close?"),
      said("first", "agent", long),
      said("again", "user", "Who decides that?"),
      said("second", "agent", long),
    ],
  });
  await openPage(page, served.url);
  await page.evaluate(() => {
    const whole = visualViewport!.height;
    const keyboard = (up: boolean) => {
      Object.defineProperty(visualViewport!, "height", {
        configurable: true,
        get: () => (up ? whole - 330 : whole),
      });
      visualViewport!.dispatchEvent(new Event("resize"));
    };
    Object.assign(window, { keyboard });
  });
  const keyboard = async (up: boolean) => {
    await page.evaluate(
      (shown) =>
        (window as unknown as { keyboard: (up: boolean) => void }).keyboard(shown),
      up,
    );
    await rendered(page);
  };
  const thread = await openPanelThread(page, "opening");
  await page.locator('.lf-fp-field leaf-text[name="reply"]').tap();
  await keyboard(true);
  await page.keyboard.type("And after that week?");
  await page.locator(".lf-floating-panel").getByRole("button", { name: "Send" }).tap();
  await expect(thread.getByText("And after that week?")).toBeVisible();
  await keyboard(false);

  const answers = async (...how: string[]) => {
    await runLeaf(
      ["thread", "reply", served.pageDir, "opening", ...how],
      isolatedSession.env,
    );
    await told(page);
    await rendered(page);
  };
  await answers("--progress", "--text", "Reading the plan");
  await answers("--text", `It closes on Sunday. ${long}`);
  await expect(
    page.locator(PANEL_THREAD).getByText("It closes on Sunday."),
  ).toBeInViewport();
  await expect(page.locator(".lf-awaited")).toBeHidden();
});

test("a comment box keeps its place by its words as the keyboard pans the window", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Harbour",
      `<div style="block-size: 9rem"></div><p id="passage">The ferry leaves at noon.</p>
       <div style="block-size: 200vh"></div>`,
    ),
  );
  await openPage(page, served.url);
  await selectFerry(page);
  await selectionField(page).tap();
  const field = page.locator(".lf-anchored-comment-box .lf-response-control");
  await expect(field).toBeFocused();
  const gap = async () => {
    const words = await page.locator("#passage").boundingBox();
    const box = await field.boundingBox();
    return box!.y - (words!.y + words!.height);
  };
  const stood = await gap();

  // Safari before iOS 27.3 draws the keyboard over the window's foot and pans the page up
  // behind it, so every box reads higher by the pan.
  await page.evaluate(() => {
    const pan = 99;
    scrollTo(0, pan);
    const shown = innerHeight - 330;
    Object.defineProperty(visualViewport!, "height", { get: () => shown });
    Object.defineProperty(visualViewport!, "offsetTop", { get: () => pan });
    visualViewport!.dispatchEvent(new Event("resize"));
  });
  await rendered(page);
  expect(await gap()).toBeCloseTo(stood, 0);
});
