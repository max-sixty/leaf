/** Health-watch contracts for "Typed words survive" (`words_watch.js`): typed words
 *  leaving the screen without an owning user key or press fail the test. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as RenderWordsWatch from "../../in_page/render_words_watch.ts";
import { openDevtools, writeField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { exampleMediaDir, SERVED_TIMEOUT_MS } from "../harness/session.ts";
import { allowClipboard, openPage } from "../harness/waits.ts";
import { consumeBrowserErrors, takeBrowserErrors } from "../harness/watches.ts";

const renderWordsWatch = inPage<typeof RenderWordsWatch>(
  "tests/in_page/render_words_watch.js",
);

interface NativeEditContext extends EventTarget {
  attachedElements(): readonly Element[];
}
declare const TextUpdateEvent: new (
  type: string,
  init: {
    updateRangeStart: number;
    updateRangeEnd: number;
    text: string;
    selectionStart: number;
    selectionEnd: number;
  },
) => Event;
declare global {
  interface Window {
    lfWatchJudgement?: { complete: boolean; error: unknown };
    lfShiftsJudged?: () => Promise<void>;
    lfWordsJudged?: () => Promise<void>;
    lfSwapsJudged?: () => Promise<void>;
    clipboardBackup?: ClipboardItems;
    pastedPicture?: number | undefined;
    nativeCommandEvents?: { type: string; trusted: boolean }[];
    commandWordsBeforeClobber?: string;
    nativeTextUpdates?: { trusted: boolean; bubbles: boolean; attached: boolean }[];
    wordsBeforeNativeClobber?: string;
    editContextRoots: WeakMap<Element, ShadowRoot>;
    editContextHolder: ShadowRoot;
    nativeEditingContext: NativeEditContext;
  }
}

const plainUrl = (markup: string) =>
  `data:text/html,${encodeURIComponent(`<!doctype html>${markup}`)}`;
const loadHtml = (page: Page, markup: string) => page.goto(plainUrl(markup));
const escapeAttr = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );

async function judgeWatches(page: Page) {
  for (const frame of page.frames()) {
    try {
      await frame.waitForFunction(
        () => {
          let j = window.lfWatchJudgement;
          if (!j) {
            j = window.lfWatchJudgement = { complete: false, error: null };
            (async () => {
              await window.lfShiftsJudged?.();
              await window.lfWordsJudged?.();
              await window.lfSwapsJudged?.();
            })().then(
              () => (j!.complete = true),
              (err) => (j!.error = err),
            );
          }
          if (j.error) {
            delete window.lfWatchJudgement;
            throw j.error;
          }
          if (!j.complete) return false;
          delete window.lfWatchJudgement;
          return true;
        },
        undefined,
        { polling: 10, timeout: SERVED_TIMEOUT_MS },
      );
    } catch (err) {
      if (!frame.isDetached() && !page.isClosed()) throw err;
    }
  }
}

async function expectClean(page: Page) {
  await judgeWatches(page);
  expect(takeBrowserErrors(page)).toEqual([]);
}

async function expectWordsLeft(
  page: Page,
  expected: Readonly<Record<string, unknown>> = {},
) {
  await judgeWatches(page);
  expect(
    await consumeBrowserErrors(page, { code: "words-left-screen", ...expected }),
  ).toHaveLength(1);
}

const clearField = (locator: Locator, dispatchInput = true) =>
  locator.evaluate((el, emit) => {
    (el as HTMLInputElement).value = "";
    if (emit) el.dispatchEvent(new Event("input", { bubbles: true }));
  }, dispatchInput);
const expectDetailsOpen = async (page: Page, open: boolean) =>
  expect(
    await page.locator("details").evaluate((el: HTMLDetailsElement) => el.open),
  ).toBe(open);

const BOX = `<body style="margin:0">
<div id="box"><textarea id="field"></textarea></div>
<button id="elsewhere" style="position:fixed;right:0;top:0">Elsewhere</button>
<div style="height: 300vh"></div>
<script>
  const box = document.getElementById("box");
  const on = (what, act) => document.body.dataset.on === what && act();
  addEventListener("scroll", () => {
    on("scroll-hides", () => { box.style.display = "none"; });
    on("scroll-veils", () => { box.style.visibility = "hidden"; });
    on("scroll-clears", () => { document.getElementById("field").value = ""; });
    on("scroll-replaces", () => {
      const heir = document.createElement("textarea");
      heir.value = document.getElementById("field").value;
      box.replaceChildren(heir);
    });
  });
  addEventListener("keydown", (event) => event.key === "Escape" && on("escape-hides", () => { box.hidden = true; }));
  document.getElementById("elsewhere").addEventListener("click", () => on("press-hides", () => { box.remove(); }));
  document.getElementById("field").addEventListener("blur", () => on("blur-hides", () => { box.remove(); }));
</script>`;

async function loadBoxPage(page: Page, on: string) {
  await loadHtml(page, BOX);
  await page.evaluate((mode) => {
    document.body.dataset["on"] = mode;
  }, on);
  await page.locator("#field").fill("Half a thought");
}

async function scrolled(page: Page) {
  await page.mouse.move(200, 200);
  await page.mouse.wheel(0, 600);
  await page.waitForFunction(() => scrollY > 0);
}

const CLOSE_BOX = `<!doctype html><body><div id="box"><textarea id="field"></textarea></div><script>
  const field = document.getElementById("field");
  field.addEventListener("input", () => localStorage.setItem("draft", JSON.stringify({ text: field.value })));
  new CloseWatcher().addEventListener("close", () => {
    if (document.body.dataset.on === "close-discards") localStorage.removeItem("draft");
    document.getElementById("box").remove();
  });
</script>`;

const POPOVER = `<button id=open popovertarget=pop>Open</button>
<div id=pop popover><textarea id=field></textarea></div>
<button id=elsewhere style="position:fixed;right:0;bottom:0">Elsewhere</button>`;

async function loadPopoverPage(page: Page) {
  await loadHtml(page, POPOVER);
  await page.locator("#open").click();
  await page.locator("#field").fill("Keep my words");
}

async function withPreservedClipboard(page: Page, body: () => Promise<void>) {
  await allowClipboard(page.context());
  await page.evaluate(async () => {
    window.clipboardBackup = await navigator.clipboard.read();
  });
  try {
    await body();
  } finally {
    await page.evaluate(async () => {
      if (window.clipboardBackup?.length)
        await navigator.clipboard.write(window.clipboardBackup);
      else await navigator.clipboard.writeText("");
    });
  }
}

test("words hidden or cleared by scroll fail, even after caret navigation", async ({
  page,
}) => {
  await loadBoxPage(page, "scroll-hides");
  await page.locator("#field").click();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Shift");
  await scrolled(page);
  await expectWordsLeft(page, { words: "Half a thought", place: ["textarea#field"] });

  await loadBoxPage(page, "scroll-clears");
  await scrolled(page);
  await expectWordsLeft(page);
});

test("words a handler clears in their own turn fail, announced or silent", async ({
  page,
}) => {
  for (const announced of [false, true]) {
    const announce = announced ? "field.dispatchEvent(new Event('input'));" : "";
    await loadHtml(
      page,
      `<textarea id=field></textarea><script>field.addEventListener('input', (e) => { if (e.isTrusted) { field.value = ''; ${announce} } });</script>`,
    );
    await page.locator("#field").pressSequentially("x");
    await expectWordsLeft(page, { words: "x" });
  }
});

test("native submit inherits its press, but passive submit does not", async ({
  page,
}) => {
  await loadHtml(
    page,
    `<form id="compose"><input id="field" name="comment"><button id="send">Send</button></form><script>
      compose.addEventListener('submit', (e) => { e.preventDefault(); queueMicrotask(() => { field.value = ''; }); });
    </script>`,
  );
  const field = page.locator("#field");
  await field.fill("Sent by pointer");
  await page.locator("#send").click();
  await expect(field).toHaveValue("");
  await expectClean(page);

  await field.fill("Sent by keyboard");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await expectClean(page);

  await field.fill("Still the user's words");
  await page.evaluate(() => {
    const form = document.getElementById("compose") as HTMLFormElement;
    const send = document.getElementById("send") as HTMLButtonElement;
    send.addEventListener(
      "click",
      async (e) => {
        await 0;
        form.requestSubmit(send);
        e.preventDefault();
      },
      { once: true },
    );
  });
  await page.locator("#send").click();
  await expect(field).toHaveValue("");
  await expectWordsLeft(page, { words: "Still the user's words" });
});

test("native paste observes only its actual editor edit", async ({ page, serve }) => {
  await openPage(page, (await serve(leafPage("Paste", "<h1>Paste a reply</h1>"))).url);
  const pixels = fs
    .readFileSync(path.join(exampleMediaDir(), "051bee487bfb5d13.png"))
    .toString("base64");
  await withPreservedClipboard(page, async () => {
    for (const op of ["text", "cancelled", "image", "no-edit", "untrusted"] as const) {
      await page.evaluate((name) => {
        const field = document.createElement("leaf-text");
        field.id = `field-${name}`;
        document.querySelector("main")!.append(field);
      }, op);
      const field = page.locator(`#field-${op}`);
      await writeField(field, "Keep these words");
      await field.evaluate(
        async (el, { name, encoded }) => {
          if (name === "image") {
            const bytes = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
            await navigator.clipboard.write([
              new ClipboardItem({
                "image/png": new Blob([bytes], { type: "image/png" }),
              }),
            ]);
          } else {
            await navigator.clipboard.writeText("Pasted words");
          }
          if (name === "cancelled" || name === "image" || name === "no-edit") {
            el.addEventListener(
              "paste",
              (event) => {
                event.preventDefault();
                event.stopImmediatePropagation();
                if (name === "image")
                  window.pastedPicture = (
                    event as ClipboardEvent
                  ).clipboardData?.files.length;
                if (name === "no-edit")
                  el.dispatchEvent(new Event("input", { bubbles: true }));
              },
              true,
            );
          }
        },
        { name: op, encoded: pixels },
      );
      await field.focus();
      await page.keyboard.press("ControlOrMeta+a");
      if (op === "untrusted")
        await field.evaluate((el) =>
          el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true })),
        );
      else await page.keyboard.press("ControlOrMeta+v");
      const words = op === "text" ? "Pasted words" : "Keep these words";
      await expect(field).toHaveJSProperty("value", words);
      if (op === "image") expect(await page.evaluate("window.pastedPicture")).toBe(1);
      await expectClean(page);
      await clearField(field);
      await expectWordsLeft(page, { words, place: [`leaf-text#field-${op}`] });
    }
  });
});

test("native editor commands (cut and drop) commit only their actual edit", async ({
  page,
  serve,
}) => {
  const cdp = await openDevtools(page);
  await openPage(
    page,
    (await serve(leafPage("Native edits", "<h1>Edit a reply</h1>"))).url,
  );
  await page.evaluate(() => {
    for (const cmd of ["cut", "drop"]) {
      const field = document.createElement("leaf-text");
      field.id = `field-${cmd}`;
      document.querySelector("main")!.append(field);
      field.addEventListener(
        cmd,
        (e) => window.nativeCommandEvents?.push({ type: cmd, trusted: e.isTrusted }),
        true,
      );
    }
    const source = document.createElement("div");
    source.id = "drag-source";
    source.draggable = true;
    source.textContent = "Drag words";
    source.style.cssText = "position:fixed;top:40px;left:40px;width:120px;height:30px";
    source.addEventListener("dragstart", (e) =>
      e.dataTransfer?.setData("text/plain", "Dropped words"),
    );
    document.body.append(source);
  });

  const exerciseCommand = async (field: Locator, command: "cut" | "drop") => {
    const name = `leaf-text#field-${command}`;
    const perform = async () => {
      if (command === "cut") {
        await field.evaluate((el) =>
          (el as HTMLInputElement).setSelectionRange(
            5,
            (el as HTMLInputElement).value.length,
          ),
        );
        await cdp.send("Input.dispatchKeyEvent", {
          type: "char",
          key: "Unidentified",
          commands: ["Cut"],
        });
      } else {
        await page.locator("#drag-source").dragTo(field);
      }
    };
    const clobber = async (words: string) => {
      await clearField(field);
      await expectWordsLeft(page, { words, place: [name] });
    };

    await writeField(field, "Keep these words");
    await perform();
    if (command === "cut") await expect(field).toHaveJSProperty("value", "Keep ");
    else {
      await expect(field).not.toHaveJSProperty("value", "Keep these words");
      expect(await field.evaluate((el) => (el as HTMLInputElement).value)).toContain(
        "Dropped words",
      );
    }
    expect(await page.evaluate("window.nativeCommandEvents")).toEqual([
      { type: command, trusted: true },
    ]);
    await expectClean(page);
    await clobber(await field.evaluate((el) => (el as HTMLInputElement).value));

    await writeField(field, "Keep these words");
    await field.evaluate((el, cmd) => {
      el.addEventListener(
        cmd,
        (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          el.dispatchEvent(new Event("input", { bubbles: true }));
        },
        { capture: true, once: true },
      );
    }, command);
    await perform();
    await expect(field).toHaveJSProperty("value", "Keep these words");
    await expectClean(page);
    await clobber("Keep these words");

    await writeField(field, "Keep these words");
    await field.evaluate(
      (el, cmd) =>
        el.dispatchEvent(new Event(cmd, { bubbles: true, cancelable: true })),
      command,
    );
    await expectClean(page);
    await clobber("Keep these words");

    await writeField(field, "Keep these words");
    await field.evaluate((el) => {
      el.addEventListener(
        "input",
        () => {
          const input = el as HTMLInputElement;
          window.commandWordsBeforeClobber = input.value;
          input.value = "";
          el.dispatchEvent(new Event("input", { bubbles: true }));
        },
        { once: true },
      );
    });
    await perform();
    await expect(field).toHaveJSProperty("value", "");
    const words = (await page.evaluate("window.commandWordsBeforeClobber")) as
      | string
      | undefined;
    expect(words && words !== "Keep these words" && words.trim().length > 0).toBe(true);
    await expectWordsLeft(page, { words: words!, place: [name] });
  };

  await withPreservedClipboard(page, async () => {
    for (const command of ["cut", "drop"] as const) {
      await page.evaluate("window.nativeCommandEvents = []");
      await exerciseCommand(page.locator(`#field-${command}`), command);
    }
  });
});

test("an input method begun over lines replaces them", async ({ page, serve }) => {
  const cdp = await openDevtools(page);
  await openPage(
    page,
    (await serve(leafPage("Input method", "<h1>Edit a reply</h1>"))).url,
  );
  await page.evaluate(() => {
    const field = document.createElement("leaf-text");
    field.id = "field";
    document.querySelector("main")!.append(field);
  });
  const field = page.locator("#field");
  await writeField(field, "First line.\nSecond line.");
  await field.evaluate((el) => (el as HTMLInputElement).select());
  await cdp.send("Input.imeSetComposition", {
    text: "にほ",
    selectionStart: 2,
    selectionEnd: 2,
  });
  await expect(field).toHaveJSProperty("value", "にほ");
  await expectClean(page);
});

test(
  "words composed over a selection are one edit, and still fail when they go",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await openPage(
      page,
      (await serve(leafPage("Composed", "<h1>Edit a reply</h1>"))).url,
    );
    for (const taken of ["handler", "timer"] as const) {
      await page.evaluate(() => {
        document.getElementById("field")?.remove();
        const field = document.createElement("leaf-text");
        field.id = "field";
        document.querySelector("main")!.append(field);
      });
      const field = page.locator("#field");
      await writeField(field, "Fit the bracket.");
      await field.evaluate((el) => (el as HTMLInputElement).setSelectionRange(8, 15));
      // Firefox takes this as a composition, whose first step takes the selection away.
      if (taken === "timer") {
        await page.keyboard.insertText("shelf");
        await expect(field).toHaveJSProperty("value", "Fit the shelf.");
        await expectClean(page);
        await field.evaluate(async (el) => {
          setTimeout(() => ((el as HTMLInputElement).value = ""));
          await new Promise((resolve) => setTimeout(resolve));
        });
      } else {
        await field.evaluate((el) => {
          const input = el as HTMLInputElement;
          input.addEventListener("input", () => {
            if (input.value.includes("shelf")) input.value = "";
          });
        });
        await page.keyboard.insertText("shelf");
      }
      await expect(field).toHaveJSProperty("value", "");
      await expectWordsLeft(page, { words: "Fit the shelf." });
    }
  },
);

test("EditContext tracks the exact native field and committed words", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "Chromium alone has EditContext");
  const served = await serve(leafPage("Native EditContext", "<h1>Edit a reply</h1>"));
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 " +
      "(KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36",
  });
  const page = await context.newPage();
  await page.addInitScript(`(() => {
    const attach = Element.prototype.attachShadow;
    window.editContextRoots = new WeakMap();
    Element.prototype.attachShadow = function(options) {
      const root = attach.call(this, options);
      window.editContextRoots.set(this, root);
      return root;
    };
  })()`);
  await openPage(page, served.url);

  await page.evaluate(() => {
    const holder = document.createElement("div");
    document.querySelector("main")!.append(holder);
    window.editContextHolder = holder.attachShadow({ mode: "open" });
    const field = document.createElement("leaf-text");
    field.id = "field";
    window.editContextHolder.append(field);
  });
  const field = page.locator("#field");
  await field.focus();
  expect(
    await field.evaluate((el) => {
      const content = window.editContextRoots
        .get(el)!
        .querySelector(".cm-content") as HTMLElement & {
        editContext: NativeEditContext;
      };
      window.nativeEditingContext = content.editContext;
      window.nativeTextUpdates = [];
      window.nativeEditingContext.addEventListener("textupdate", (e: Event) =>
        window.nativeTextUpdates!.push({
          trusted: e.isTrusted,
          bubbles: e.bubbles,
          attached: (e.target as NativeEditContext).attachedElements()[0] === content,
        }),
      );
      return window.nativeEditingContext.attachedElements()[0] === content;
    }),
  ).toBe(true);
  await page.keyboard.insertText("Keep these words");
  await expect(field).toHaveJSProperty("value", "Keep these words");
  expect(await page.evaluate("window.nativeTextUpdates")).toEqual([
    { trusted: true, bubbles: false, attached: true },
  ]);
  await expectClean(page);
  await field.evaluate((el) => {
    el.remove();
    el.dispatchEvent(new Event("input"));
  });
  await expectWordsLeft(page, { words: "Keep these words" });

  const freshField = async () => {
    await page.evaluate(() => {
      const fresh = document.createElement("leaf-text");
      fresh.id = "field";
      window.editContextHolder.append(fresh);
    });
    await field.focus();
    await field.evaluate((el) => {
      const c = window.editContextRoots
        .get(el)!
        .querySelector(".cm-content") as HTMLElement & {
        editContext: NativeEditContext;
      };
      window.nativeEditingContext = c.editContext;
    });
    await page.keyboard.insertText("Keep these words");
  };

  await freshField();
  await field.evaluate((el) =>
    el.addEventListener(
      "input",
      () => {
        window.wordsBeforeNativeClobber = (el as HTMLInputElement).value;
        el.remove();
        el.dispatchEvent(new Event("input"));
      },
      { once: true },
    ),
  );
  await page.keyboard.insertText(" continued");
  await expect(field).toHaveCount(0);
  expect(await page.evaluate("window.wordsBeforeNativeClobber")).toBe(
    "Keep these words continued",
  );
  await expectWordsLeft(page, { words: "Keep these words continued" });

  await freshField();
  await page.evaluate(() =>
    window.nativeEditingContext.dispatchEvent(
      new TextUpdateEvent("textupdate", {
        updateRangeStart: 0,
        updateRangeEnd: 16,
        text: "Forged words",
        selectionStart: 12,
        selectionEnd: 12,
      }),
    ),
  );
  await expect(field).toHaveJSProperty("value", "Forged words");
  await expectWordsLeft(page, { words: "Keep these words" });
});

test("words stay across scroll, veil, replacement, Escape, and outside press", async ({
  page,
}) => {
  for (const on of ["", "scroll-veils", "scroll-replaces"]) {
    await loadBoxPage(page, on);
    await scrolled(page);
    await expectClean(page);
  }
  await loadBoxPage(page, "escape-hides");
  await page.keyboard.press("Escape");
  await expectClean(page);

  await loadBoxPage(page, "press-hides");
  await page.locator("#elsewhere").click();
  await expectClean(page);
});

test("a close request puts away only words it keeps", async ({ page }) => {
  await page.route("http://words.test/", (route) =>
    route.fulfill({ body: CLOSE_BOX, contentType: "text/html" }),
  );
  for (const on of ["close-keeps", "close-discards"] as const) {
    await page.goto("http://words.test/");
    await page.evaluate((mode) => {
      localStorage.clear();
      document.body.dataset["on"] = mode;
    }, on);
    await page.locator("#field").fill("Half a thought");
    await page.keyboard.press("Escape");
    await expect(page.locator("#box")).toHaveCount(0);
    if (on === "close-discards")
      await expectWordsLeft(page, {
        words: "Half a thought",
        place: ["textarea#field"],
      });
    else await expectClean(page);
  }
});

test("a committed value editor close retires only its exact edit", async ({ page }) => {
  const editorMarkup = plainUrl(`<native-value-editor id=editor></native-value-editor>
    <textarea id=other style="position:fixed;right:0;bottom:0"></textarea><script>
      editor.attachShadow({mode: 'open'}).innerHTML =
        '<div id=box><textarea id=field></textarea></div>' +
        '<button id=destination style="position:fixed;right:0;top:0">Return destination</button>';
      const {field, box, destination} = Object.fromEntries(
        ['field', 'box', 'destination'].map(id => [id, editor.shadowRoot.getElementById(id)]));
      window.destination = destination; window.box = box;
      editor.input = field; editor.open = true; editor.value = '';
      new Promise(resolve => { window.returnFocus = resolve; }).then(() => destination.focus());
      field.addEventListener('input', () => { editor.value = field.value; });
      const close = async () => {
        if (!['retained-editor', 'ignored'].includes(window.exitKind)) editor.open = false;
        if (window.exitKind === 'changed-chain') editor.input = other;
        if (!['ignored', 'passive-focus', 'outside-press', 'passive-focus-in-dispatch'].includes(window.exitKind))
          destination.focus();
        if (window.exitKind === 'passive-focus-in-dispatch') window.returnFocus();
        const motion = box.animate([{opacity: 1}, {opacity: 0}], {duration: 1000});
        motion.pause(); window.closeMotion = motion;
        await motion.finished;
        box.hidden = true; window.closePainted = true;
      };
      field.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (window.exitKind === 'delayed-owned-close') setTimeout(close, 0); else close();
      });
      field.addEventListener('keydown', event => {
        if (event.key === 'Escape' && window.exitKind === 'replaced-in-dispatch') {
          const heir = document.createElement('textarea');
          heir.id = 'heir'; heir.value = field.value;
          field.replaceWith(heir); editor.input = heir;
        }
        if (event.key === 'Escape' && window.exitKind === 'reopened-in-dispatch') editor.open = true;
        if (event.key === 'Escape' && window.exitKind === 'different-value-in-dispatch') editor.value = '';
      });
      destination.addEventListener('mousedown', () => { if (window.exitKind === 'outside-press') close(); });
    </script>`);

  const allowed = new Set(
    "acknowledged other-field edit-after-keyup outside-press delayed-owned-close passive-focus passive-focus-in-dispatch".split(
      " ",
    ),
  );
  const exitKinds = (
    "acknowledged ignored passive-focus tab other-field edit-after-keyup new-edit " +
    "same-value-new-edit retained-editor passive-close different-value reopened-in-dispatch " +
    "replaced-in-dispatch outside-press delayed-owned-close passive-focus-in-dispatch " +
    "changed-chain different-value-in-dispatch"
  ).split(" ");

  const [field, other] = [page.locator("#field"), page.locator("#other")];
  for (const exitKind of exitKinds) {
    await test.step(exitKind, async () => {
      await page.goto(editorMarkup);
      await page.evaluate(`window.exitKind = ${JSON.stringify(exitKind)}`);
      if (exitKind === "other-field") await other.fill("Another edit stays mine");
      await field.fill("Keep these words");
      if (exitKind === "passive-close") {
        await page.evaluate("document.getElementById('editor').open = false");
        await expectClean(page);
      }
      if (exitKind === "different-value") {
        await page.evaluate(
          "document.getElementById('editor').value = 'A different committed value'",
        );
      }
      if (exitKind === "tab") {
        await field.press("Tab");
        await expect(page.locator("#destination")).toBeFocused();
        await page.evaluate("window.box.hidden = true");
      } else {
        if (exitKind === "outside-press") await page.locator("#destination").click();
        else await field.press("Escape");
        await page.waitForFunction("window.closeMotion?.playState === 'paused'");
        const shown =
          exitKind === "replaced-in-dispatch" ? page.locator("#heir") : field;
        await expect(shown).toBeVisible();
        await expect(shown).toHaveValue("Keep these words");
        if (exitKind === "edit-after-keyup")
          await other.fill("Another edit stays mine");
        await expectClean(page);
        expect(await page.evaluate("window.closePainted === true")).toBe(false);
        if (exitKind === "passive-focus")
          await page.evaluate("window.destination.focus()");
        if (exitKind === "other-field" || exitKind === "edit-after-keyup") {
          await other.evaluate((el) => el.remove());
          await expectWordsLeft(page, {
            words: "Another edit stays mine",
            place: ["textarea#other"],
          });
        }
        if (exitKind === "new-edit" || exitKind === "same-value-new-edit") {
          await field.fill(
            exitKind === "same-value-new-edit"
              ? "Keep these words"
              : "A new editing lifetime",
          );
        }
        await page.evaluate("window.closeMotion.finish()");
        await page.waitForFunction("window.closePainted === true");
      }
      if (allowed.has(exitKind)) await expectClean(page);
      else {
        await expectWordsLeft(page, {
          words:
            exitKind === "new-edit" ? "A new editing lifetime" : "Keep these words",
          place: [
            `textarea#${exitKind === "replaced-in-dispatch" ? "heir" : "field"}`,
            "#shadow-root",
            "native-value-editor#editor",
          ],
        });
      }
    });
  }
});

test("a box closing on blur is put away only by a press", async ({ page }) => {
  for (const route of ["press", "tab", "passive"] as const) {
    await loadBoxPage(page, "blur-hides");
    if (route === "press") await page.locator("#elsewhere").click();
    else if (route === "tab") await page.keyboard.press("Tab");
    else await page.evaluate(() => document.getElementById("field")!.blur());
    await expect(page.locator("#field")).toHaveCount(0);
    if (route === "press") await expectClean(page);
    else await expectWordsLeft(page);
  }
});

test("a passive selection change cannot close a draft", async ({ page }) => {
  await loadHtml(
    page,
    `<textarea id=field></textarea><p id=passage>A partial word remains selected.</p><script>
      window.selectPassage = () => getSelection().setBaseAndExtent(passage.firstChild, 3, passage.firstChild, 14);
      document.addEventListener('selectionchange', () => {
        if (getSelection().isCollapsed) return;
        window.selectedWords = getSelection().toString();
        field.value = '';
      });
    </script>`,
  );
  await page.locator("#field").fill("Half a thought");
  await page.evaluate("selectPassage()");
  await expect(page.locator("#field")).toHaveValue("");
  expect(await page.evaluate("window.selectedWords")).toBe("artial word");
  await expectWordsLeft(page, { words: "Half a thought", place: ["textarea#field"] });
});

test("a native disclosure puts away its fields across press, shadow, and keyboard", async ({
  page,
}) => {
  for (const [route, shadow] of [
    ["press", false],
    ["press", true],
    ["keyboard", false],
  ] as const) {
    const fieldMarkup = shadow
      ? '<div id="host"></div><script>host.attachShadow({mode:"open"}).innerHTML="<textarea id=field></textarea>";</script>'
      : '<textarea id="field"></textarea>';
    await loadHtml(
      page,
      `<details open><summary><strong>Fold</strong></summary>${fieldMarkup}</details>`,
    );
    await page.locator("#field").fill("Keep my words");
    const summary = page.locator("summary");
    if (route === "press") await summary.click();
    else {
      await summary.focus();
      await page.keyboard.press("Enter");
    }
    await expectDetailsOpen(page, false);
    await expectClean(page);
  }
});

test("prevented, outside, summary-control, and cancelled disclosures cannot own passive loss", async ({
  page,
}) => {
  for (const duringPress of [false, true]) {
    const closeDuring = duringPress ? "await Promise.resolve(); closeDetails();" : "";
    await loadHtml(
      page,
      `<details open><summary>Fold</summary><textarea id=field></textarea></details><script>
        document.querySelector('summary').onclick = async e => { e.preventDefault(); ${closeDuring} };
        window.closeDetails = () => { document.querySelector('details').open = false; };
      </script>`,
    );
    await page.locator("#field").fill("Keep my words");
    await page.locator("summary").click();
    if (!duringPress) {
      await expectDetailsOpen(page, true);
      await page.evaluate("closeDetails()");
    }
    await expectWordsLeft(page);
  }

  for (const [markup, target, checkClosed] of [
    [
      `<textarea id=field></textarea><details open><summary>Fold</summary>Earlier</details>` +
        `<script>document.querySelector('summary').onclick = async () => { await Promise.resolve(); field.value = ''; };</script>`,
      "summary",
      true,
    ],
    [
      `<details open><summary>Fold <button id=other>Other</button></summary><textarea id=field></textarea></details>` +
        `<script>other.onclick = async () => { await Promise.resolve(); document.querySelector('details').open = false; };</script>`,
      "#other",
      true,
    ],
    [
      `<details open><summary>Fold</summary><textarea id=field></textarea></details><script>` +
        `const s = document.querySelector('summary');` +
        `s.addEventListener('click', async () => { await Promise.resolve(); document.querySelector('details').open = false; });` +
        `s.addEventListener('click', e => e.preventDefault());</script>`,
      "summary",
      false,
    ],
  ] as const) {
    await loadHtml(page, markup);
    await page.locator("#field").fill("Keep my words");
    await page.locator(target).click();
    if (checkClosed) await expectDetailsOpen(page, false);
    await expectWordsLeft(page);
  }
});

test("a modal the browser dismisses puts away its fields, while timer closes fail", async ({
  page,
}) => {
  const modalUrl = plainUrl(
    `<dialog closedby=any><textarea id=field></textarea></dialog><script>const dialog = document.querySelector('dialog'); dialog.showModal();</script>`,
  );
  for (const route of ["backdrop", "escape", "cancel-handler"] as const) {
    await page.goto(modalUrl);
    await page.locator("#field").fill("Keep until dismissed");
    if (route === "cancel-handler") {
      await page.evaluate(() => {
        const d = document.querySelector("dialog")!;
        d.addEventListener("cancel", (e) => {
          e.preventDefault();
          d.close();
        });
      });
    }
    if (route === "escape") await page.keyboard.press("Escape");
    else await page.mouse.click(1, 1);
    await expect(page.locator("dialog")).not.toHaveAttribute("open", "");
    await expectClean(page);
  }

  for (const press of ["none", "inside", "outside-blocked"] as const) {
    await page.goto(modalUrl);
    await page.locator("#field").fill("Keep my words");
    if (press === "outside-blocked") {
      await page
        .locator("dialog")
        .evaluate((d: HTMLDialogElement & { closedBy?: string }) => {
          d.closedBy = "closerequest";
        });
      await page.mouse.move(1, 1);
    }
    if (press === "inside") {
      const box = await page.locator("dialog").boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.move(box!.x + 2, box!.y + 2);
    }
    if (press !== "none") await page.mouse.down();
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          setTimeout(() => {
            document.querySelector("dialog")!.close();
            done();
          }),
        ),
    );
    if (press !== "none") await page.mouse.up();
    await expectWordsLeft(page);
  }
});

test("a popover the browser closes puts away its fields, while timer closes fail", async ({
  page,
}) => {
  for (const route of ["press-elsewhere", "invoker", "escape"] as const) {
    await loadPopoverPage(page);
    if (route === "press-elsewhere") await page.locator("#elsewhere").click();
    else if (route === "invoker") await page.locator("#open").click();
    else await page.keyboard.press("Escape");
    expect(
      await page.locator("#pop").evaluate((pop) => pop.matches(":popover-open")),
    ).toBe(false);
    await expectClean(page);
  }

  for (const pressedInside of [false, true]) {
    await loadPopoverPage(page);
    if (pressedInside) {
      const box = await page.locator("#pop").boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.move(box!.x + 2, box!.y + 2);
      await page.mouse.down();
    }
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          setTimeout(() => {
            (document.getElementById("pop") as HTMLElement).hidePopover();
            done();
          }),
        ),
    );
    if (pressedInside) await page.mouse.up();
    await expectWordsLeft(page);
  }
});

test("a press in the page holding their frame puts words away", async ({ page }) => {
  await loadHtml(
    page,
    "<iframe srcdoc='<textarea id=field></textarea>'></iframe>" +
      '<button id="clear" onclick="frames[0].document.getElementById(\'field\').remove()">Clear</button>',
  );
  await page.frameLocator("iframe").locator("#field").fill("Half a thought");
  await page.locator("#clear").click();
  await expectClean(page);
});

test(
  "words in an opaque frame its page hides fail when judged",
  { tag: "@firefox" },
  async ({ page }) => {
    await page.route("https://frames.test/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><iframe sandbox="allow-scripts" srcdoc="<!doctype html><textarea id=field></textarea>"></iframe>',
      }),
    );
    await page.goto("https://frames.test/");
    await page.frameLocator("iframe").locator("#field").fill("Half a thought");
    await page.locator("iframe").evaluate((frame: HTMLIFrameElement) => {
      frame.hidden = true;
    });
    await expectWordsLeft(page, { words: "Half a thought" });
  },
);

test("message ports keep their scheduling source", async ({ page }) => {
  const child = `<textarea id=field></textarea><script>
    const script = document.currentScript;
    addEventListener('message', event => {
      const port = event.ports[0]; script.lfDocumentPort = port;
      const receive = event => {
        const {command, buffer} = event.data;
        if (command !== 'clear') return;
        Promise.resolve().then(() => setTimeout(() => {
          field.value = ''; port.postMessage({bytes: [...new Uint8Array(buffer)]});
        }, 0));
      };
      const unused = () => { throw new Error('removed listener ran'); };
      port.addEventListener('message', unused); port.removeEventListener('message', unused);
      port.onmessage = receive;
      if (port.onmessage !== receive) throw new Error('listener identity changed');
      port.postMessage({ready: true});
    });
  </script>`;

  for (const cause of ["press", "passive", "unrelated", "older-press"] as const) {
    const parent = `<button id=clear>Clear</button><script>
      const channel = new MessageChannel(); const port = channel.port1;
      document.currentScript.lfDocumentPort = port;
      const send = command => {
        const buffer = new Uint8Array([3, 1, 4]).buffer;
        port.postMessage({command, buffer}, {transfer: [buffer]});
        if (buffer.byteLength !== 0) throw new Error('buffer was not transferred');
      };
      window.passive = lfInputWork.capture(() => send('clear'));
      port.addEventListener('message', e => { if (e.data.ready) window.connected = true; else window.answer = e.data.bytes; });
      port.start();
      frame.onload = () => frame.contentWindow.postMessage(null, '*', [channel.port2]);
      clear.onclick = () => Promise.resolve().then(() => {
        if (${JSON.stringify(cause)} === 'older-press') window.deliver = lfInputWork.capture(() => send('clear'));
        else if (${JSON.stringify(cause)} === 'unrelated') { send('idle'); passive(); }
        else send('clear');
      });
    </script>`;
    await loadHtml(
      page,
      `<iframe id=frame sandbox="allow-scripts" srcdoc="${escapeAttr(child)}"></iframe>${parent}`,
    );
    await page.waitForFunction("window.connected === true");
    const field = page.frameLocator("iframe").locator("#field");
    await field.fill("Keep my words");
    if (cause === "passive") await page.evaluate("passive()");
    else await page.locator("#clear").click();
    if (cause === "older-press") {
      await page.waitForFunction("typeof window.deliver === 'function'");
      await field.fill("My newer words");
      await expectClean(page);
      await page.evaluate("deliver()");
    }
    await expect(field).toHaveValue("");
    await page.waitForFunction("window.answer !== undefined");
    expect(await page.evaluate("window.answer")).toEqual([3, 1, 4]);
    if (cause === "press") await expectClean(page);
    else await expectWordsLeft(page);
  }
});

test("unclassified worker ports keep native message values", async ({ page }) => {
  const worker = `onmessage = event => {
    const port = event.ports[0];
    port.onmessage = ({data}) => {
      if (typeof data === 'string') port.postMessage(data);
      else {
        if (Object.keys(data).join(',') !== 'command,buffer') throw new Error('application payload changed');
        port.postMessage(data, [data.buffer]);
        if (data.buffer.byteLength !== 0) throw new Error('worker transfer failed');
      }
    };
    port.postMessage('ready');
  };`;
  await loadHtml(
    page,
    `<button id=send>Send</button><script>
      const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], {type: 'text/javascript'})));
      worker.onerror = e => { window.workerFailed = e.message; };
      const channel = new MessageChannel(); const port = channel.port1;
      window.answers = [];
      port.onmessage = ({data}) => {
        if (data === 'ready') window.connected = true;
        else answers.push(typeof data === 'string' ? data : {command: data.command, bytes: [...new Uint8Array(data.buffer)]});
      };
      worker.postMessage(null, [channel.port2]);
      send.onclick = () => {
        port.postMessage('native message');
        const buffer = new Uint8Array([2, 7]).buffer;
        port.postMessage({command: 'native object', buffer}, [buffer]);
        if (buffer.byteLength !== 0) throw new Error('document transfer failed');
      };
    </script>`,
  );
  await page.waitForFunction("window.connected === true");
  await page.locator("#send").click();
  await page.waitForFunction(
    "Boolean(window.workerFailed) || window.answers?.length === 2",
  );
  expect(await page.evaluate("window.workerFailed")).toBeUndefined();
  expect(await page.evaluate("window.answers")).toEqual([
    "native message",
    { command: "native object", bytes: [2, 7] },
  ]);
});

test("child frame work reads its executing parent owner and middle frames can seal it", async ({
  page,
}) => {
  const child = `<textarea id=field></textarea><script>
    const passive = lfInputWork.capture(() => { field.value = ''; });
    window.clearLater = () => setTimeout(() => { field.value = ''; }, 0);
    window.clearPassive = () => Promise.resolve().then(passive);
  </script>`;
  for (const continuation of ["captured", "native-await", "passive"] as const) {
    const call = `frames[0].${continuation === "passive" ? "clearPassive" : "clearLater"}()`;
    const action =
      continuation === "native-await"
        ? `async () => { await Promise.resolve(); ${call}; }`
        : `() => Promise.resolve().then(() => ${call})`;
    await loadHtml(
      page,
      `<iframe srcdoc="${escapeAttr(child)}"></iframe><button id=clear>Clear</button><script>clear.onclick = ${action};</script>`,
    );
    const field = page.frameLocator("iframe").locator("#field");
    await field.fill("Keep my words");
    await page.locator("#clear").click();
    await expect(field).toHaveValue("");
    if (continuation === "captured") await expectClean(page);
    else await expectWordsLeft(page);
  }
  for (const passiveMiddle of [false, true]) {
    const clearExpr = passiveMiddle
      ? "lfInputWork.capture(() => frames[0].clearLater())"
      : "() => frames[0].clearLater()";
    const middle = `<iframe srcdoc="${escapeAttr(child)}"></iframe><script>window.clearChild = ${clearExpr};</script>`;
    await loadHtml(
      page,
      `<iframe srcdoc="${escapeAttr(middle)}"></iframe><button id=clear>Clear</button>` +
        `<script>clear.onclick = () => Promise.resolve().then(() => frames[0].clearChild());</script>`,
    );
    const field = page.frameLocator("iframe").frameLocator("iframe").locator("#field");
    await field.fill("Keep my words");
    await page.locator("#clear").click();
    await expect(field).toHaveValue("");
    if (passiveMiddle) await expectWordsLeft(page);
    else await expectClean(page);
  }
});

test("a component value edge needs its own matching paint", async ({ page }) => {
  const scenes = [
    "owned",
    "passive-host",
    "passive-native",
    "passive-before-press",
    "newer-edit",
    "different-paint",
    "select-filter",
  ] as const;
  for (const scene of scenes) {
    await test.step(scene, async () => {
      const nativeField = scene === "select-filter" ? "selected" : "field";
      await loadHtml(
        page,
        `<div id=control></div><button id=clear>Clear</button><button id=other>Other</button><script>
          const shadow = control.attachShadow({mode:'open'});
          shadow.innerHTML = '<input id=field><input id=selected type=hidden>';
          const field = shadow.querySelector('#field');
          control.input = shadow.querySelector('#${nativeField}');
          let value = '';
          Object.defineProperty(control, 'value', { get: () => value, set: next => { value = next; } });
          field.addEventListener('input', () => { value = field.value; });
          clear.onclick = () => { control.value = ''; };
          window.paint = () => { field.value = control.value; };
        </script>`,
      );
      const field = page.locator("#field");
      await field.fill("Keep my words");
      if (["owned", "newer-edit", "different-paint", "select-filter"].includes(scene)) {
        await page.locator("#clear").click();
        await expect(field).toHaveValue("Keep my words");
        expect(await page.evaluate("control.value")).toBe("");
        await expectClean(page);
      }
      if (scene === "newer-edit") await field.fill("My newer words");
      if (["passive-host", "passive-before-press", "newer-edit"].includes(scene)) {
        await page.evaluate("control.value = ''");
        await expectClean(page);
      }
      if (scene === "passive-before-press") await page.locator("#other").click();
      if (scene === "passive-native") await clearField(field, false);
      else if (scene === "different-paint")
        await field.evaluate((el) => {
          (el as HTMLInputElement).value = "Different words";
        });
      else await page.evaluate("paint()");
      if (scene === "owned") await expectClean(page);
      else await expectWordsLeft(page);
    });
  }
});

test("an input attempt needs an actual edit to replace its words", async ({ page }) => {
  const attempts = [
    "single-line",
    "cancelled",
    "actual-edit",
    "passive",
    "new-edit",
    "same-value-new-edit",
    "cancelled-typing",
    "cancelled-commit",
  ] as const;
  for (const attempt of attempts) {
    await test.step(attempt, async () => {
      const tag = attempt === "actual-edit" ? "textarea" : "input";
      await loadHtml(
        page,
        `<div id=control></div><script>
          const shadow = control.attachShadow({mode:'open'});
          shadow.innerHTML = '<${tag} id=field></${tag}>';
          const field = shadow.querySelector('#field');
          control.input = field; control.value = '';
          field.addEventListener('input', () => {
            if (!['new-edit', 'same-value-new-edit'].includes('${attempt}') || control.value !== 'CANONICAL') control.value = field.value;
          });
          field.addEventListener('keydown', event => {
            if (event.key === ('${attempt}' === 'cancelled-commit' ? 'x' : 'Enter') && '${attempt}' !== 'passive') control.value = 'CANONICAL';
            if (event.key === 'x' && '${attempt}' === 'cancelled-commit') setTimeout(() => {field.value = control.value;window.painted = true;}, 0);
            if (event.key === 'x' && '${attempt}' === 'cancelled-typing') setTimeout(() => {field.value = '';window.cleared = true;}, 0);
          });
          field.addEventListener('beforeinput', event => {
            if (('${attempt}' === 'cancelled' && event.inputType === 'insertLineBreak') || (['cancelled-typing', 'cancelled-commit'].includes('${attempt}') && event.data === 'x')) event.preventDefault();
          });
          window.paint = () => {field.value = 'CANONICAL';};
        </script>`,
      );
      const field = page.locator("#field");
      await field.fill("Typed words");
      if (attempt === "cancelled-typing" || attempt === "cancelled-commit") {
        await field.press("x");
        await page.waitForFunction(
          `window.${attempt === "cancelled-typing" ? "cleared" : "painted"} === true`,
        );
      } else {
        await field.press("Enter");
        await expectClean(page);
        if (attempt === "new-edit" || attempt === "same-value-new-edit") {
          await field.fill(
            attempt === "same-value-new-edit" ? "Typed words" : "New words",
          );
          expect(await page.evaluate("control.value")).toBe("CANONICAL");
        }
        await page.evaluate("paint()");
      }
      if (attempt === "single-line") await expectClean(page);
      else await expectWordsLeft(page);
    });
  }
});

test("redirected native typing does not put away another edit", async ({ page }) => {
  await loadHtml(
    page,
    `<textarea id=field></textarea><textarea id=other></textarea><script>
      field.addEventListener('keydown', e => { if (e.key !== 'x') return; other.focus(); setTimeout(() => { field.value = ''; window.cleared = true; }, 0); });
    </script>`,
  );
  await page.locator("#field").fill("Keep old field");
  await page.locator("#field").press("x");
  await page.waitForFunction("window.cleared === true");
  expect(await page.locator("#other").inputValue()).toBe("x");
  await expectWordsLeft(page);
});

test("a new gesture supersedes a held key without revoking its owned close", async ({
  page,
}) => {
  await loadHtml(
    page,
    `<native-value-editor id=editor></native-value-editor><textarea id=other style="position:fixed;right:0;bottom:0"></textarea><script>
      editor.attachShadow({mode:'open'}).innerHTML = '<textarea id=field></textarea>';
      const field = editor.shadowRoot.querySelector('#field');
      editor.input = field; editor.open = true; editor.value = '';
      field.addEventListener('input', () => editor.value = field.value);
      field.addEventListener('keydown', async e => {
        if (e.key !== 'Escape') return;
        const commit = lfInputWork.capture(() => {editor.open = false; window.reviewCloseCommitted = true;});
        await new Promise(resolve => window.beginClose = resolve);
        commit();
        await new Promise(resolve => window.finishClose = resolve);
        field.hidden = true; window.painted = true;
      });
    </script>`,
  );
  await page.locator("#field").fill("Original committed words");
  await page.locator("#field").focus();
  await page.keyboard.down("Escape");
  await page.locator("#other").click();
  await page.locator("#other").fill("Other new edit stays watched");
  await page.keyboard.up("Escape");
  await page.evaluate("beginClose()");
  await page.waitForFunction("window.reviewCloseCommitted === true");
  await expectClean(page);
  await page.evaluate("finishClose()");
  await page.waitForFunction("window.painted === true");
  await expectClean(page);
  await clearField(page.locator("#other"), false);
  await expectWordsLeft(page, {
    words: "Other new edit stays watched",
    place: ["textarea#other"],
  });
});

const SEND_FIELD =
  '<textarea id=field></textarea><button id=send style="position:fixed;right:0;top:0">Send</button>';
const loadSend = async (page: Page, script: string) => {
  await loadHtml(page, `${SEND_FIELD}<script>${script}</script>`);
  await page.locator("#field").fill("Preserve this draft");
  await page.locator("#send").click();
};

test("a slow send retains its input", async ({ page }) => {
  await loadSend(
    page,
    "send.onclick=()=>setTimeout(()=>{field.remove();window.done=true},3000);",
  );
  await page.waitForFunction("window.done === true");
  await expectClean(page);
});

for (const [scheduler, order] of [
  ["nextRender", "passive-first"],
  ["afterScript", "input-first"],
] as const) {
  test(`coalesced rendering jobs keep their own input source (${scheduler}, ${order})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Rendering job input ownership",
        '<textarea id="native"></textarea><textarea id="passive"></textarea><button id="send">Put my words away</button>',
      ),
    );
    await openPage(page, served.url);
    await renderWordsWatch.call(
      "coalesceOnSend",
      page.locator("#send"),
      scheduler,
      order,
    );
    await page.locator("#native").fill("Words deliberately put away");
    await page.locator("#passive").fill("Words lost without permission");
    await page.locator("#send").click();
    await expect(page.locator("#native, #passive")).toHaveCount(0);
    await expectWordsLeft(page, { words: "Words lost without permission" });
  });
}

test("a rendering job's returned async tail stays passive", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Native rendering tail",
      '<textarea id="field" style="position:absolute;left:40px;top:100px"></textarea>' +
        '<button id="send" style="position:fixed;right:0;top:100px">Send</button>',
    ),
  );
  await openPage(page, served.url);
  await renderWordsWatch.call("tailOnSend", page.locator("#send"), "nextRender");
  await page.locator("#field").fill("This awaited work has no input owner");
  await page.locator("#send").click();
  await renderWordsWatch.waitFor("tailWaits", page);
  await expectClean(page);
  await renderWordsWatch.call("finish", page);
  await expect(page.locator("#field")).toHaveCount(0);
  await expectWordsLeft(page, { words: "This awaited work has no input owner" });
});

test("held interval send retains input while unrelated work during a send still fails", async ({
  page,
}) => {
  await loadSend(
    page,
    `send.onclick = () => {
      const interval = setInterval(() => {
        window.waiting = true;
        if (!window.releaseSend) return;
        clearInterval(interval); field.remove(); window.done = true;
      }, 0);
    };`,
  );
  await page.waitForFunction("window.waiting === true");
  await expectClean(page);
  await page.evaluate("window.releaseSend = true");
  await page.waitForFunction("window.done === true");
  await expectClean(page);

  await loadSend(
    page,
    `new Promise(r => window.loseWords = r).then(() => { field.remove(); window.lost = true; });
    send.onclick = async () => { window.sending = true; await new Promise(r => window.completeSend = r); window.done = true; };`,
  );
  await page.waitForFunction("window.sending === true");
  await page.evaluate("loseWords()");
  await page.waitForFunction("window.lost === true");
  await expectWordsLeft(page);
  await page.evaluate("completeSend()");
  await page.waitForFunction("window.done === true");
});

test("pointerdown before release, post-press loss, replacement gaps, same-turn refills, and edits", async ({
  page,
}) => {
  await loadHtml(
    page,
    `<div id=box><textarea id=field></textarea><button id=close>Close</button></div><script>
      document.getElementById('close').addEventListener('pointerdown', () => { box.remove(); window.closedByPress = true; });
    </script>`,
  );
  await page.locator("#field").fill("Preserve this draft");
  const bounds = await page.locator("#close").boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
  await page.mouse.down();
  await page.waitForFunction("window.closedByPress === true");
  await expectClean(page);
  await page.mouse.up();

  await loadBoxPage(page, "");
  await page.locator("#elsewhere").click();
  await expectClean(page);
  await page.evaluate("document.getElementById('box').remove()");
  await expectWordsLeft(page);

  await loadHtml(
    page,
    `<textarea id=field></textarea><button id=replace style="position:fixed;right:0;top:0">Replace</button><script>
      replace.onclick = () => {
        const words = field.value; field.remove();
        queueMicrotask(() => {
          const heir = document.createElement('textarea');
          heir.id = 'field'; heir.value = words;
          document.body.prepend(heir); window.restored = true;
        });
      };
    </script>`,
  );
  await page.locator("#field").fill("Preserve this draft");
  await page.locator("#replace").click();
  await page.waitForFunction("window.restored === true");
  await expectClean(page);
  await page.evaluate("document.getElementById('field').remove()");
  await expectWordsLeft(page);

  await loadHtml(
    page,
    "<textarea id=field></textarea><script>" +
      "field.addEventListener('clear', () => { field.value = ''; });" +
      "field.addEventListener('keydown', (e) => { if (e.key !== '!') return;" +
      " const words = field.value; field.dispatchEvent(new Event('clear')); field.value = words; });</script>",
  );
  await page.locator("#field").pressSequentially("Two trays!");
  await expect(page.locator("#field")).toHaveValue("Two trays!");
  await expectClean(page);
  await page.evaluate("document.getElementById('field').remove()");
  await expectWordsLeft(page, { words: "Two trays!" });

  await loadBoxPage(page, "");
  await page.locator("#field").pressSequentially(" continued");
  await page.locator("#field").press("Backspace");
  await expectClean(page);
  await page.evaluate("document.getElementById('box').remove()");
  await expectWordsLeft(page, { words: "Half a thought continue" });
});

test("captured async sends own their commits across listener, property, attribute, and staged awaits", async ({
  page,
}) => {
  const handler =
    "async function () { const commit = lfInputWork.capture(() => { field.remove(); window.done = true; }); await new Promise(resolve => window.completeSend = resolve); commit(); }";
  for (const registration of ["listener", "property", "attribute"] as const) {
    const bind =
      registration === "listener"
        ? `send.addEventListener('click', ${handler});`
        : registration === "property"
          ? `window.sendHandler = ${handler}; send.onclick = window.sendHandler;`
          : "";
    const attribute =
      registration === "attribute"
        ? ' onclick="return (async () => {const commit = lfInputWork.capture(() => {field.remove(); window.done = true;}); await new Promise(resolve => window.completeSend = resolve); commit();})()"'
        : "";
    await loadHtml(
      page,
      `<textarea id=field></textarea><button id=send style="position:fixed;right:0;top:0"${attribute}>Send</button><script>${bind}</script>`,
    );
    const checkHandler = () =>
      page.evaluate("document.getElementById('send').onclick === window.sendHandler");
    if (registration === "property") expect(await checkHandler()).toBe(true);
    await page.locator("#field").fill("Preserve this draft");
    await page.locator("#send").click();
    if (registration === "property") expect(await checkHandler()).toBe(true);
    await page.waitForFunction("typeof window.completeSend === 'function'");
    await expectClean(page);
    await page.evaluate("completeSend()");
    await page.waitForFunction("window.done === true");
    await expectClean(page);
  }

  await loadSend(
    page,
    `send.onclick = async () => {
      const commit = lfInputWork.capture(() => { field.remove(); window.removed = true; });
      await new Promise(r => window.releaseFirst = r);
      commit();
      await new Promise(r => window.releaseLast = r);
      window.done = true;
    };`,
  );
  await expectClean(page);
  await page.evaluate("releaseFirst()");
  await page.waitForFunction("window.removed === true");
  await expectClean(page);
  await page.evaluate("releaseLast()");
  await page.waitForFunction("window.done === true");
  await expectClean(page);
});

test("passive async commits and native passive awaits cannot borrow a waiting send", async ({
  page,
}) => {
  await loadSend(
    page,
    `const passiveCommit = lfInputWork.capture(() => { field.remove(); window.lost = true; });
    (async () => {
      await new Promise(r => window.releasePassive = r);
      passiveCommit();
      await new Promise(r => window.finishPassive = r);
      window.passiveDone = true;
    })();
    send.onclick = async () => {
      const commit = lfInputWork.capture(() => { window.done = true; });
      await new Promise(r => window.completeSend = r);
      commit();
    };`,
  );
  await expectClean(page);
  await page.evaluate("releasePassive()");
  await page.waitForFunction("window.lost === true");
  await expectWordsLeft(page);
  await page.evaluate("completeSend()");
  await page.waitForFunction("window.done === true");
  expect(await page.evaluate("window.passiveDone === true")).toBe(false);
  await page.evaluate("finishPassive()");
  await page.waitForFunction("window.passiveDone === true");
  await expectClean(page);

  for (const deferred of [false, true]) {
    const effect = deferred
      ? "setTimeout(() => { field.remove(); window.lost = true; }, 0)"
      : "field.remove(); window.lost = true;";
    await loadSend(
      page,
      `(async () => { await new Promise(r => window.releasePassive = r); ${effect} })(); ` +
        `send.onclick = async () => { releasePassive(); await new Promise(r => window.completeSend = r); window.done = true; };`,
    );
    await page.waitForFunction("window.lost === true");
    await expectWordsLeft(page);
    await page.evaluate("completeSend()");
    await page.waitForFunction("window.done === true");
    await expectClean(page);
  }
});
