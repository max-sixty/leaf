/** The page's keys: control keys activating once, global shortcuts leaving browser
 *  keys alone, keys typed into Leaf's fields staying out of the page's listeners,
 *  the reading keys' steps, and the comparison's one door. */
import type { Page } from "playwright/test";
import type * as Landing from "../../../in_page/landing.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import { changeBar, changeBars } from "../../harness/change-bars.ts";
import {
  availableCommands,
  closePanelMenu,
  compareWith,
  compose,
  draftControl,
  holdMatching,
  openPage,
  panelView,
  rendered,
  roundTrip,
  scrollSettled,
  sending,
} from "../../harness/waits.ts";

// Shift layout is not surveyed here; these tests cover key routing, focus, and scroll steps.
test.use({ watchShifts: false });

const landing = inPage<typeof Landing>("tests/in_page/landing.js");

const KEYS_PAGE = leafPage(
  "keys",
  `
<h1 id="h">Session store</h1>
<lf-group id="opts-decision" label="How should sessions work?"><h2 id="opts-decision-h">How should sessions work?</h2>
<lf-options id="opts">
  <lf-option id="opt-keep" label="Keep the store"><strong>Keep the store</strong> Sessions stay where they are.</lf-option>
  <lf-option id="opt-token" label="Signed tokens"><strong>Signed tokens</strong> No store at all.</lf-option>
</lf-options></lf-group>
<lf-draft id="draft-ops"><pre>Run the migration before deploying.</pre></lf-draft>
`,
);

const SMOOTH_LONG_PAGE = LONG_PAGE.replace(
  "</head>",
  "<style>html { scroll-behavior: smooth; }</style>\n</head>",
);

interface ObservedWindow extends Window {
  lfObservedKeys?: Record<string, boolean>;
  pageHeard?: string[];
}

test(
  "registered control keys activate once",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(KEYS_PAGE);
    await openPage(page, served.url);

    const pencil = draftControl(page, "edit", "draft-ops");
    expect(await pencil.evaluate((el) => el.localName)).toBe("button");
    await expect(pencil).toHaveAttribute("type", "button");
    await pencil.focus();
    await page.keyboard.press("Enter");

    const editor = page.locator("#draft-ops leaf-text");
    await expect(editor).toBeFocused();

    const focusPaint = await page.locator("#draft-ops").evaluate((host) => {
      const field = host.querySelector("leaf-text");
      if (!field) throw new Error("missing leaf-text inside #draft-ops");
      const hs = getComputedStyle(host);
      const es = getComputedStyle(field);
      return {
        host: {
          outline: hs.outlineStyle,
          width: Number.parseFloat(hs.outlineWidth),
          offset: hs.outlineOffset,
        },
        editor: { outline: es.outlineStyle, shadow: es.boxShadow },
      };
    });
    expect(focusPaint.host.outline).not.toBe("none");
    expect(focusPaint.host.width).toBeGreaterThanOrEqual(2);
    expect(
      focusPaint.editor,
      "the draft's one editing surface acquired a second focus box",
    ).toEqual({ outline: "none", shadow: "none" });

    await page.emulateMedia({ forcedColors: "active" });
    const forced = await page.locator("#draft-ops").evaluate((host) => {
      const field = host.querySelector("leaf-text");
      if (!field) throw new Error("missing leaf-text inside #draft-ops");
      const hs = getComputedStyle(host);
      const highlight = document.createElement("i");
      highlight.style.color = "Highlight";
      host.append(highlight);
      const ink = getComputedStyle(highlight).color;
      highlight.remove();
      return {
        host: [hs.outlineStyle, Number.parseFloat(hs.outlineWidth), hs.outlineOffset],
        ink: hs.outlineColor === ink,
        editor: getComputedStyle(field).outlineStyle,
      };
    });
    expect(
      forced,
      "forced colors keep the draft's ring where it stands, in Highlight",
    ).toEqual({
      host: ["solid", focusPaint.host.width, focusPaint.host.offset],
      ink: true,
      editor: "none",
    });
    await page.emulateMedia({ forcedColors: "none" });
    await page.keyboard.press("Escape");

    const mark = page.locator("#opts .lf-pick").first();
    await mark.focus();
    await page.keyboard.press(" ");
    await expect(page.locator("#opts lf-option[selected]")).toHaveCount(1);
    const chosen = await page.locator("#opts lf-option[selected]").getAttribute("id");
    expect(chosen).toBeTruthy();

    await mark.evaluate((el) => {
      for (let i = 0; i < 5; i += 1) {
        el.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: " ",
            repeat: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    });
    await expect(page.locator(`#${chosen}[selected]`)).toHaveCount(1);

    await roundTrip(page);
    const chooses = (await served.readEvents()).filter(
      (event) => event["verb"] === "choose",
    );
    expect(
      chooses.length,
      "the first press sent nothing, so the repeats below had nothing to duplicate",
    ).toBeGreaterThan(0);
    expect(chooses.length, "a held key sent one decision per repeat").toBe(1);
  },
);

test("global shortcuts leave other browser navigation keys alone", async ({
  page,
  serve,
}) => {
  const served = await serve(KEYS_PAGE);
  await openPage(page, served.url);

  const keys = [
    "Space",
    "Shift+Space",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Home",
    "End",
    "PageUp",
    "PageDown",
    "?",
  ] as const;

  await page.evaluate((watchedKeys: readonly string[]) => {
    const pageContent = document.querySelector("main");
    if (!pageContent) throw new Error("missing <main>");
    pageContent.tabIndex = -1;
    pageContent.focus();
    const win = window as ObservedWindow;
    win.lfObservedKeys = {};
    window.addEventListener("keydown", (event) => {
      const key =
        event.key === " " ? (event.shiftKey ? "Shift+Space" : "Space") : event.key;
      if (watchedKeys.includes(key)) {
        win.lfObservedKeys![key] = event.defaultPrevented;
      }
    });
  }, keys);

  for (const key of keys) {
    await page.keyboard.press(key);
  }

  await expect(page.locator(".lf-command-reference")).toBeVisible();
  const observed = await page.evaluate(() => (window as ObservedWindow).lfObservedKeys);
  const expected = Object.fromEntries(keys.slice(0, -1).map((k) => [k, false]));
  expect(observed).toEqual(expected);
});

test("keys typed into Leaf fields never bubble to the page", async ({
  page,
  serve,
}) => {
  const served = await serve(KEYS_PAGE);
  await openPage(page, served.url);

  await page.evaluate(() => {
    const win = window as ObservedWindow;
    win.pageHeard = [];
    const main = document.querySelector("main");
    if (!main) throw new Error("missing <main>");
    const targets: readonly [string, EventTarget][] = [
      ["main", main],
      ["document", document],
      ["window", window],
    ];
    for (const [where, target] of targets) {
      for (const type of ["keydown", "keypress", "keyup"] as const) {
        target.addEventListener(type, (event) => {
          win.pageHeard!.push(`${where} ${event.type} ${(event as KeyboardEvent).key}`);
        });
      }
    }
    main.tabIndex = -1;
    main.focus();
  });

  const heard = () =>
    page.evaluate(() => (window as ObservedWindow).pageHeard!.splice(0));

  await page.keyboard.press("ArrowRight");
  expect(
    await heard(),
    "a key pressed on the page itself no longer reached the page's listeners",
  ).toEqual(
    ["keydown", "keyup"].flatMap((type) =>
      ["main", "document", "window"].map((where) => `${where} ${type} ArrowRight`),
    ),
  );

  await compose(page, "#h");
  const field = page.locator(".lf-response-control");
  await heard();
  await page.keyboard.type("b ");
  await page.keyboard.press("ArrowLeft");
  await expect(field).toHaveJSProperty("value", "b ");
  expect(await heard(), "the page heard keys typed into a comment").toEqual([]);

  await sending(page, "the comment", () => page.keyboard.press("Enter"));
  const commentTexts = (await served.readEvents())
    .filter((event) => event.kind === "comment")
    .map((event) => event["text"]);
  expect(commentTexts, "Enter typed into the comment no longer sent it").toEqual([
    "b ",
  ]);
  expect(
    (await heard()).filter((key) => !key.includes("keyup")),
    "the page heard the Enter that sent the comment",
  ).toEqual([]);

  await draftControl(page, "edit", "draft-ops").focus();
  await page.keyboard.press("Enter");
  const editor = page.locator("#draft-ops leaf-text");
  await expect(editor).toBeFocused();
  await heard();
  await page.keyboard.press("End");
  await page.keyboard.press("b");
  await expect(editor).toHaveJSProperty(
    "value",
    "Run the migration before deploying.b",
  );
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  expect(
    (await heard()).filter((key) => !key.includes("keyup Escape")),
    "the page heard keys typed into the draft's editor",
  ).toEqual([]);

  await page.keyboard.press("/");
  const search = page.getByRole("searchbox", { name: "Search page text" });
  await expect(search).toBeFocused();
  await heard();
  await page.keyboard.type("b ");
  await page.keyboard.press("ArrowLeft");
  await expect(search).toHaveValue("b ");
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
  expect(
    (await heard()).filter((key) => !key.includes("keyup Escape")),
    "the page heard keys typed into the page search",
  ).toEqual([]);

  // A search field of the page's own is the page's.
  await page.locator("main").evaluate((main) => {
    const own = document.createElement("input");
    own.type = "search";
    main.append(own);
    own.focus();
  });
  await heard();
  await page.keyboard.press("b");
  expect(await heard()).toContain("main keydown b");
});

/** A deck's shortcuts as authors write them, heard in capture: the page's check for a
 *  text field can't see into Leaf's, whose host is all it is told of. */
const DECK_PAGE = leafPage(
  "Deck",
  `<h1 id="h">Deck</h1><p id="slide">Slide 1</p>
  <input id="own" aria-label="Own">
  <lf-draft id="draft-ops"><pre>Run it.</pre></lf-draft>`,
  {
    head: `<script>
  window.taken = [];
  const typing = () => document.activeElement.matches("input, textarea, [contenteditable]");
  for (const [where, target] of [["window", window], ["document", document], ["body", document.body]])
    for (const type of ["keydown", "keypress", "keyup"])
      target.addEventListener(type, (event) => {
        if (typing() && document.activeElement.id === "own") return;
        if (!" fFe".includes(event.key) && event.key !== "Backspace") return;
        window.taken.push(where + " " + type + " " + event.key);
        event.preventDefault();
        event.stopImmediatePropagation();
      }, true);
</script>`,
  },
);

test(
  "words typed in Leaf's fields arrive whole on a page whose shortcuts listen in capture",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(DECK_PAGE);
    await openPage(page, served.url);
    const taken = () =>
      page.evaluate(() => (window as unknown as { taken: string[] }).taken.splice(0));

    await page.locator("#own").focus();
    await page.keyboard.type("a b");
    await expect(page.locator("#own")).toHaveValue("a b");
    await page.locator("#own").blur();
    await page.keyboard.press("f");
    expect(await taken(), "the page's own shortcut").toContain("window keydown f");

    await compose(page, "#h");
    await taken();
    await page.keyboard.type("Cut this PDF slidee");
    await page.keyboard.press("Backspace");
    await expect(page.locator(".lf-response-control")).toHaveJSProperty(
      "value",
      "Cut this PDF slide",
    );
    expect(await taken()).toEqual([]);
    await sending(page, "the comment", () => page.keyboard.press("Enter"));

    await draftControl(page, "edit", "draft-ops").click();
    const editor = page.locator("#draft-ops leaf-text");
    await expect(editor).toBeFocused();
    await taken();
    await page.keyboard.press("End");
    await page.keyboard.type(" Then f");
    await expect(editor).toHaveJSProperty("value", "Run it. Then f");
    expect(await taken()).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);

    await page.keyboard.press("/");
    const search = page.getByRole("searchbox", { name: "Search page text" });
    await expect(search).toBeFocused();
    await taken();
    await page.keyboard.type("the f");
    await expect(search).toHaveValue("the f");
    expect(await taken()).toEqual([]);
  },
);

async function pageStep(page: Page): Promise<number> {
  const band = await landing.call("band", page);
  return (band.bottom - band.top) * 0.6;
}

async function readingKeysWalk(page: Page, down: string, up: string): Promise<void> {
  const step = down === "j" ? 60 : await pageStep(page);

  const check = async (expected: number) => {
    await page.waitForFunction(
      (target: number) => Math.abs(window.scrollY - target) <= 1,
      expected,
    );
    await scrollSettled(page);
    const actual = await page.evaluate(() => window.scrollY);
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1);
  };

  await page.keyboard.press(down);
  const one = Math.floor(step + 0.5);
  await check(one);

  await page.keyboard.down(down);
  await page.keyboard.down(down);
  await page.keyboard.up(down);
  await check(3 * one);

  await page.keyboard.press(up);
  await check(2 * one);

  await page.evaluate(() => window.scrollTo({ top: 400, behavior: "instant" }));
  await page.keyboard.press(down);
  await check(400 + one);

  const foot = await page.evaluate(() => {
    const scroller = document.scrollingElement;
    if (!scroller) throw new Error("missing scrollingElement");
    return scroller.scrollHeight - scroller.clientHeight;
  });
  await page.evaluate(() => window.scrollTo({ top: 1e9, behavior: "instant" }));
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press(down);
  }
  await page.keyboard.press(up);
  await check(foot - one);
}

for (const motion of ["reduce", "no-preference"] as const) {
  test(`the reading keys accumulate and reverse (motion=${motion})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(SMOOTH_LONG_PAGE);
    await openPage(page, served.url);
    await page.emulateMedia({ reducedMotion: motion });
    for (const [down, up] of [
      ["d", "u"],
      ["j", "k"],
    ] as const) {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await readingKeysWalk(page, down, up);
    }
  });
}

test("the page has one door to a comparison", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await served.publish(
    2,
    LONG_PAGE.replace("Paragraph 3.", "Paragraph three."),
    "reworded a paragraph",
  );
  await openPage(page, served.versionUrl(2));
  const versions = page.locator(panelView("versions"));

  const commands = await availableCommands(page);
  expect(commands["command.reference.open"]).toContain("?");
  const equalsBound = Object.entries(commands).filter(([, keys]) => keys.includes("="));
  expect(equalsBound).toEqual([]);

  await page.keyboard.press("=");
  await expect(versions).toBeHidden();
  await expect(changeBars(page)).toHaveCount(0);

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+v");
  await expect(versions).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(versions).toBeHidden();
  await closePanelMenu(page);

  await compareWith(page);
  await expect(changeBar(page, "p3")).toHaveCount(1);
});

// The browser's own undo reaches the last field typed in from anywhere on the page.
test(
  "Undo pressed again while the last is being sent takes the setting before, then nothing typed",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Policy",
        '<h1>Policy</h1><lf-playground id="retry" label="Which policy?"><form>' +
          '<label id="f-name">Name<input name="name"></label>' +
          '<label id="f-tries">Tries<input type="range" name="tries" min="1" max="9" value="5"></label>' +
          '<label id="f-waits">Waits<input type="range" name="waits" min="1" max="9" value="5"></label>' +
          "<footer><button>Send</button></footer></form></lf-playground>" +
          '<input id="aside" aria-label="Aside">',
      ),
    );
    await openPage(page, served.url);
    const field = (name: string) => page.locator(`[name=${name}]`);
    const undo = () => page.keyboard.press("ControlOrMeta+z");
    const send = page.getByRole("button", { name: "Send", exact: true });
    await field("name").focus();
    await page.keyboard.type("night");
    for (const name of ["tries", "waits"])
      await sending(page, name, async () => {
        await field(name).focus();
        await page.keyboard.press("ArrowRight");
      });
    await page.locator("#aside").focus();
    await page.keyboard.type("typed");
    await send.focus();
    const undos = await holdMatching(page, (request) =>
      Boolean(request.postData()?.includes('"undo"')),
    );
    for (const [name, was] of [
      ["waits", "5"],
      ["tries", "5"],
      ["name", ""],
    ] as const) {
      await undo();
      await expect(field(name)).toHaveValue(was);
    }
    await undo();
    await rendered(page);
    await expect(send).toBeFocused();
    await expect(page.locator("#aside")).toHaveValue("typed");
    await undos.release();
    await roundTrip(page);
    for (const name of ["waits", "tries"]) await expect(field(name)).toHaveValue("5");
    await expect(field("name")).toHaveValue("");
  },
);

test(
  "undo and redo pressed outside a field leave typed words alone",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Lunch",
        '<h1>Lunch</h1><lf-group id="q"><h2 id="h">Which lunch?</h2>' +
          '<lf-options id="lunch"><lf-option id="soup">Soup</lf-option>' +
          '<lf-option id="rice">Rice</lf-option></lf-options></lf-group>' +
          '<textarea id="plain" aria-label="Plain"></textarea>' +
          '<button id="own">Draw</button>',
      ),
    );
    await openPage(page, served.url);
    const press = (keys: string) => page.keyboard.press(`ControlOrMeta+${keys}`);
    const answer = page.locator("#lunch leaf-text");
    const plain = page.locator("#plain");
    await answer.click();
    await page.keyboard.type("Noodles");
    await page.keyboard.press("Escape");
    await expect(answer).not.toBeFocused();
    for (const keys of ["z", "Shift+z", "y"]) await press(keys);
    await rendered(page);
    await expect(answer).toHaveJSProperty("value", "Noodles");

    // A field of the author's, from no field and from a control that takes no words.
    await plain.click();
    await page.keyboard.type("Bread");
    await page.keyboard.press("Escape");
    await expect(plain).not.toBeFocused();
    await press("z");
    await page.locator("#own").focus();
    await press("z");
    await expect(page.locator("#own")).toBeFocused();
    await expect(plain).toHaveValue("Bread");

    // Inside a field its own undo and redo answer, outside one a redo doesn't.
    await plain.click();
    await press("z");
    await expect(plain).toHaveValue("");
    await page.locator("#own").focus();
    await press("Shift+z");
    await expect(page.locator("#own")).toBeFocused();
    await expect(plain).toHaveValue("");
    await plain.click();
    await press("Shift+z");
    await expect(plain).toHaveValue("Bread");

    // A page's own listener still has the key, unprevented, wherever it stands.
    await page.evaluate(() =>
      window.addEventListener("keydown", (event) => {
        if (event.key === "z" && !event.defaultPrevented)
          document.querySelector("#own")!.textContent += " undone";
      }),
    );
    await page.locator("#own").focus();
    await press("z");
    await expect(page.locator("#own")).toHaveText("Draw undone");
    await expect(plain).toHaveValue("Bread");
  },
);
