/** Shadow-tree staging, focus publication and GC across shadow roots, live DOM
 *  script mutations on comment and draft marks, cross-shadow preview/drag, and
 *  Chrome <137 selection fallback. */
import crypto from "node:crypto";
import { openDevtools } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  availableCommands,
  openPage,
  rendered,
  select,
  told,
} from "../../harness/waits.ts";
import {
  anchorsInPage,
  currentLocationInPage,
  DIFF_PAGE,
  LATE_STAGE,
  lateStageFiles,
  markedRanges,
  renderAnchors,
  restOn,
  solidPng,
  userComment,
  wordAt,
} from "./helpers.ts";

test.use({ watchShifts: false });

const CHANGED_INNER =
  "<em>Lead words</em> Prefix words before the marked phrase and after it.";
const CHANGED_PAGE = leafPage(
  "Changed",
  `<p id="changed">${CHANGED_INNER}</p>${"<p>More.</p>".repeat(4)}`,
);

test("restaged shadow trees keep state, read as host, and foreign iframe hosts keep declared roots", async ({
  page,
  serve,
}) => {
  const framedStage = {
    ...LATE_STAGE,
    example: '<lf-framed-stage id="example"></lf-framed-stage>',
  };
  const served = await serve(
    leafPage(
      "Restaged",
      '<h1 id="t">Restaged</h1><lf-late-stage id="late"></lf-late-stage>',
    ),
    {
      files: lateStageFiles({
        extraRegistry: { "lf-framed-stage": framedStage },
        extraWidgets: { "lf-framed-stage.js": "export {};" },
      }),
    },
  );
  await openPage(page, served.url);

  await test.step("restaging retains container/editor and reads staged passage on host", async () => {
    const host = page.locator("#late");
    expect(await renderAnchors.call("restage", host)).toEqual({
      text: ["new reading"],
      comments: 0,
      rendered: "After restaging",
      focused: true,
      value: "draft reply",
      selection: [2, 5],
    });
    const passage = await renderAnchors.call("stagedPassage", host);
    expect(passage.element).toBe("late");
    expect(passage.quote).toBe("first last");
  });

  await test.step("a host made in another window holds its declared root", async () => {
    expect(await renderAnchors.call("foreignHostQuery", page)).toEqual({
      foreign: true,
      itself: true,
      body: true,
    });
  });
});

test("staged widget controls name the presses their owners make", async ({
  page,
  serve,
}) => {
  const before = solidPng(600, 300, [210, 220, 235]);
  const after = solidPng(600, 300, [235, 215, 205]);
  const beforePath = `media/${crypto.createHash("sha256").update(before).digest("hex").slice(0, 16)}.png`;
  const afterPath = `media/${crypto.createHash("sha256").update(after).digest("hex").slice(0, 16)}.png`;
  const nativeControlPage = DIFF_PAGE.replace(
    "</main>",
    `<lf-shot id="shot-keys" view="slider" alt="the navigation rail" before="/${beforePath}" after="/${afterPath}"></lf-shot>\n</main>`,
  );
  const served = await serve(nativeControlPage, {
    files: { [beforePath]: before, [afterPath]: after },
  });
  await openPage(page, served.url);

  await page.locator("lf-shot").getByRole("radio", { name: "Slider", exact: true }).click();
  const comparison = page.locator("lf-shot .lf-shotcomparison");
  const handle = comparison.getByRole("slider");
  await handle.scrollIntoViewIfNeeded();
  await handle.focus();
  await page.keyboard.press("ArrowRight");
  await expect(comparison).toHaveAttribute("data-lf-position", "51");
  await page.keyboard.press("End");
  await expect(comparison).toHaveAttribute("data-lf-position", "100");

  const summary = page.locator("lf-diff summary").first();
  const details = page.locator("lf-diff details").first();
  await summary.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await summary.focus();
  expect(await details.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(true);
  await page.keyboard.press("Enter");
  expect(await details.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false);
  let offered = (await availableCommands(page))["disclosure.toggle"] ?? [];
  expect(offered).toContain("ArrowRight");
  expect(offered).not.toContain("ArrowLeft");

  await page.keyboard.press("ArrowRight");
  expect(await details.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(true);
  offered = (await availableCommands(page))["disclosure.toggle"] ?? [];
  expect(offered).toContain("ArrowLeft");
  expect(offered).not.toContain("ArrowRight");
});

test("shadow-tree Tab reaches current location and first entry can forward focus", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Focus entry", "<h1>Focus entry</h1>"));
  await openPage(page, served.url);

  await test.step("Tab inside an unwatched shadow root publishes step to current location", async () => {
    await currentLocationInPage.call("listen", page);
    await page.evaluate(() => {
      const host = document.createElement("span");
      host.id = "own-root";
      host.attachShadow({ mode: "open" }).innerHTML =
        "<button id=one>one</button><button id=two>two</button>";
      document.querySelector("main")!.append(host);
      host.shadowRoot!.getElementById("one")!.focus();
    });
    await currentLocationInPage.waitFor("heardOn", page, ["one"]);
    await page.keyboard.press("Tab");
    await page.waitForFunction(
      () =>
        document.getElementById("own-root")!.shadowRoot!.activeElement?.id === "two",
    );
    await currentLocationInPage.waitFor("lastHeardOn", page, ["two"]);
    expect((await currentLocationInPage.call("heard", page)).at(-1)).toEqual([
      "two",
      "step",
    ]);
  });

  for (const arrival of ["native", "return"] as const) {
    await test.step(`first entry forwarding (${arrival})`, async () => {
      await currentLocationInPage.call("listen", page);
      await renderAnchors.call("enterForwarding", page, arrival);
      expect(await currentLocationInPage.call("heard", page)).toEqual([
        ["two", arrival === "return" ? "return" : "move"],
      ]);
    });
  }
});

test("internal focus moves publish before old markup is collected", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Focus lifetime", "<h1>Focus lifetime</h1>"));
  await openPage(page, served.url);
  const cdp = await openDevtools(page);

  try {
    for (const removed of [
      "layer",
      "reparent",
      "former-popover",
      "retained-root",
      "retained-immediate",
    ] as const) {
      await test.step(removed, async () => {
        await page.evaluate(() => {
          document.getElementById("own-root")?.remove();
          for (const host of document.querySelectorAll("main > div")) host.remove();
        });
        await currentLocationInPage.call("listen", page);
        await page.evaluate((mode: string) => {
          const host = document.createElement("div");
          host.id = "own-root";
          host.attachShadow({ mode: "open" }).innerHTML =
            '<dialog open><button id="one">First</button></dialog>' +
            '<button id="two">Next</button>';
          document.querySelector("main")!.append(host);
          if (mode === "former-popover") {
            const dialog = host.shadowRoot!.querySelector("dialog")!;
            const layer = document.createElement("div");
            layer.popover = "manual";
            layer.append(...dialog.children);
            dialog.replaceWith(layer);
            layer.showPopover();
          }
          host.shadowRoot!.getElementById("one")!.focus();
        }, removed);
        await currentLocationInPage.waitFor("lastHeardOn", page, ["one"]);

        if (removed === "retained-root" || removed === "retained-immediate") {
          expect(
            await renderAnchors.call(
              "moveRetained",
              page.locator("#own-root"),
              removed === "retained-immediate",
            ),
          ).toBe(true);
          await rendered(page);
        }

        await page.evaluate((mode: string) => {
          const win = window as Window & {
            oldFocus?: WeakRef<Element>;
            detachedLayer?: Element | null;
          };
          const root = document.getElementById("own-root")!.shadowRoot!;
          win.oldFocus = new WeakRef(root.getElementById("one")!);
          root.getElementById("two")!.focus();
          const layer = root.querySelector("dialog, [popover]") as
            | HTMLDialogElement
            | HTMLElement;
          if (mode === "former-popover") win.detachedLayer = layer;
          else (layer as HTMLDialogElement).open = false;
          layer.remove();
        }, removed);
        await rendered(page);

        if (removed === "reparent") {
          await page.evaluate(() => {
            const win = window as Window & { oldFocus?: WeakRef<Element> };
            const layer = document.createElement("dialog");
            layer.open = true;
            layer.append(win.oldFocus!.deref()!);
          });
          await rendered(page);
        } else if (removed === "former-popover") {
          await page.evaluate(() => {
            const win = window as Window & { detachedLayer?: Element | null };
            win.detachedLayer!.removeAttribute("popover");
            win.detachedLayer = null;
          });
          await rendered(page);
        }

        const heard = await currentLocationInPage.call("heard", page);
        expect(heard.at(-1)).toEqual(["two", "move"]);
        await cdp.send("HeapProfiler.collectGarbage");
        expect(
          await page.evaluate(
            () =>
              (window as Window & { oldFocus?: WeakRef<Element> }).oldFocus!.deref() ===
              undefined,
          ),
        ).toBe(true);
        await page.keyboard.press("Shift");
        await currentLocationInPage.waitFor("lastHeardOn", page, ["two"]);
        expect(await currentLocationInPage.call("heard", page)).toEqual(heard);
      });
    }
  } finally {
    await cdp.detach();
  }
});

test("an id staged into a shadow tree is still the page's id", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Staged id",
      '<h1 id="t">Staged id</h1><lf-late-stage id="late">' +
        '<p id="row">The line the widget stages.</p></lf-late-stage>',
    ),
    { files: lateStageFiles() },
  );
  await openPage(page, served.url);
  await page.evaluate(() =>
    (document.getElementById("late") as HTMLElement & { stage(): void }).stage(),
  );
  const row = page.locator("#row");
  served.appendEvent(
    userComment("About the staged line.", { element: "row" }, { id: "c-staged" }),
  );
  await told(page);
  const waitNotes = (count: number) =>
    page.waitForFunction((n: number) => {
      const el = document
        .getElementById("late")!
        .shadowRoot!.getElementById("row") as Element & {
        ariaDetailsElements?: Element[] | null;
      };
      return (el.ariaDetailsElements ?? []).length === n;
    }, count);
  await waitNotes(1);
  expect(
    await row.evaluate(
      (el) =>
        (el as Element & { ariaDetailsElements?: Element[] | null })
          .ariaDetailsElements?.[0]?.textContent,
    ),
  ).toBe("1 comment");

  served.appendEvent({ kind: "resolve", author: "user", thread: "c-staged" });
  await told(page);
  await waitNotes(0);
});

test(
  "a passage staged into a new shadow tree keeps its mark",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Late stage",
        '<lf-late-stage id="late"><p id="inside">The words that hold a marked ' +
          "passage inside the widget.</p></lf-late-stage><p>After.</p>",
      ),
      {
        files: lateStageFiles(),
        events: [
          userComment("Which passage?", { element: "inside", quote: "a marked passage" }),
        ],
      },
    );
    await openPage(page, served.url);
    const waitMarked = () =>
      page.waitForFunction(() =>
        [...(CSS.highlights.get("lf-mark") ?? [])]
          .map(String)
          .includes("a marked passage"),
      );
    await waitMarked();
    await page.evaluate(() =>
      (document.getElementById("late") as HTMLElement & { stage(): void }).stage(),
    );
    await waitMarked();
    const box = await page.evaluate(() => {
      const text = document
        .getElementById("late")!
        .shadowRoot!.getElementById("inside")!.firstChild as Text;
      const at = text.data.indexOf("a marked passage");
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + 3);
      return range.getBoundingClientRect().toJSON() as {
        left: number;
        top: number;
        height: number;
      };
    });
    await page.mouse.move(box.left - 20, box.top - 20);
    await page.mouse.move(box.left + 4, box.top + box.height / 2, { steps: 3 });
    await expect(page.locator("[data-lf-over-mark]")).toHaveCount(1);
  },
);

test("a press on selected words a table's staged widget holds is theirs", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Staged in a table",
      '<div role="button" tabindex="0" id="press"><table id="grid"><tbody><tr>' +
        "<td>A cell.</td></tr></tbody></table></div>" +
        '<lf-late-stage id="late"><p id="inside">Words the widget in the table ' +
        "holds.</p></lf-late-stage>",
    ),
    { files: lateStageFiles() },
  );
  await openPage(page, served.url);
  const box = await page.evaluate(() => {
    const late = document.getElementById("late") as HTMLElement & { stage(): void };
    document.getElementById("grid")!.prepend(late);
    late.stage();
    const win = window as Window & { presses?: number };
    win.presses = 0;
    document.getElementById("press")!.addEventListener("click", () => {
      win.presses = (win.presses ?? 0) + 1;
    });
    const text = late.shadowRoot!.getElementById("inside")!.firstChild as Text;
    getSelection()!.setBaseAndExtent(text, 0, text, text.length);
    const at = text.data.indexOf("widget");
    const range = document.createRange();
    range.setStart(text, at);
    range.setEnd(text, at + 6);
    return range.getBoundingClientRect().toJSON() as {
      left: number;
      top: number;
      width: number;
      height: number;
    };
  });
  await page.mouse.click(box.left + box.width / 2, box.top + box.height / 2);
  expect(
    await page.evaluate(() => (window as Window & { presses?: number }).presses),
  ).toBe(0);
});

test("a no-op presentation builds no marks and a revision moves where a mark is found", async ({
  page,
  serve,
}) => {
  const pageWith = (prefix: string) =>
    leafPage(
      "Moved",
      `<p id="moved">${prefix}Words before the marked phrase and after it.</p>${"<p>More.</p>".repeat(4)}`,
    );
  const served = await serve(pageWith(""), {
    events: [
      userComment("About the phrase?", { element: "moved", quote: "marked phrase" }),
    ],
  });
  await openPage(page, served.baseUrl);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) === 1);

  await test.step("ten presentations that change no mark build none", async () => {
    expect(await renderAnchors.call("marksBuiltOver", page, 10)).toBe(0);
  });

  await test.step("a revision inserting words ahead moves where the mark is found", async () => {
    const wordsAt = (at: number) =>
      page.evaluate((offset: number) => {
        const text = document.getElementById("moved")!.firstChild as Text;
        const range = document.createRange();
        range.setStart(text, offset);
        range.setEnd(text, offset + 3);
        return range.getBoundingClientRect().toJSON() as {
          left: number;
          top: number;
          height: number;
        };
      }, at);
    const stood = await page.evaluate(() =>
      document.getElementById("moved")!.textContent!.indexOf("marked"),
    );
    await served.publish(
      2,
      pageWith("An entirely new prefix has been inserted. "),
      "two",
    );
    await told(page);
    await expect(page.locator("#moved")).toContainText("An entirely new prefix");
    const stands = await page.evaluate(() =>
      document.getElementById("moved")!.textContent!.indexOf("marked"),
    );
    expect(stands).toBeGreaterThan(stood);

    const old = await wordsAt(stood);
    await page.mouse.move(old.left - 30, old.top - 30);
    await page.mouse.move(old.left + 4, old.top + old.height / 2, { steps: 2 });
    await rendered(page);
    await expect(page.locator("[data-lf-over-mark]")).toHaveCount(0);

    const now = await wordsAt(stands);
    await page.mouse.move(now.left + 4, now.top + now.height / 2, { steps: 2 });
    await expect(page.locator("[data-lf-over-mark]")).toHaveCount(1);
    await expect(page.locator(".lf-preview .lf-preview-word")).toHaveText(
      "About the phrase?",
    );
    await page.mouse.click(now.left + 4, now.top + now.height / 2);
    await expect(page.locator(".lf-margin-preview:not([hidden])")).toBeVisible();
  });
});

test("script DOM mutations move, split, break, restore, and disambiguate a passage's mark", async ({
  page,
  serve,
}) => {
  const served = await serve(CHANGED_PAGE, {
    events: [
      userComment("About the phrase?", { element: "changed", quote: "marked phrase" }),
    ],
  });
  await openPage(page, served.url);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) === 1);

  const phraseAt = (words: string) =>
    page.evaluate((target: string) => {
      const p = document.getElementById("changed")!;
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const at = (text as Text).data.indexOf(target);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + 3);
        return range.getBoundingClientRect().toJSON() as {
          left: number;
          top: number;
          height: number;
        };
      }
      return null;
    }, words);

  const reset = async () => {
    const card = page.locator(".lf-margin-preview:not([hidden])");
    if ((await card.count()) > 0) {
      await page.keyboard.press("Escape");
      await expect(card).toHaveCount(0);
    }
    await page.mouse.move(2, 2);
    await page.evaluate((html: string) => {
      document.getElementById("changed")!.innerHTML = html;
    }, CHANGED_INNER);
    await page.waitForFunction(
      () =>
        [...(CSS.highlights.get("lf-mark") ?? [])].map(String).join("|") ===
        "marked phrase",
    );
    await rendered(page);
  };

  await test.step("words a script writes ahead of a mark move where it is found", async () => {
    const stood = await page.evaluate(() =>
      (document.getElementById("changed")!.childNodes[1] as Text).data.indexOf("marked"),
    );
    const offsetBox = (offset: number) =>
      page.evaluate((at: number) => {
        const text = document.getElementById("changed")!.childNodes[1] as Text;
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + 3);
        return range.getBoundingClientRect().toJSON() as {
          left: number;
          top: number;
          height: number;
        };
      }, offset);

    expect(await restOn(page, await offsetBox(stood))).toBe(true);
    await page.mouse.move(2, 2);
    await page.evaluate(() => {
      (document.getElementById("changed")!.childNodes[1] as Text).insertData(
        0,
        "A script wrote these words first. ",
      );
    });
    const stands = await page.evaluate(() =>
      (document.getElementById("changed")!.childNodes[1] as Text).data.indexOf("marked"),
    );
    expect(stands).toBeGreaterThan(stood);

    const old = await offsetBox(stood);
    expect(await restOn(page, old)).toBe(false);
    await page.mouse.click(old.left + 4, old.top + old.height / 2);
    await rendered(page);
    await expect(page.locator(".lf-margin-preview:not([hidden])")).toHaveCount(0);

    const now = await offsetBox(stands);
    expect(await restOn(page, now)).toBe(true);
    await expect(page.locator(".lf-preview .lf-preview-word")).toHaveText(
      "About the phrase?",
    );
    await page.mouse.click(now.left + 4, now.top + now.height / 2);
    const card = page.locator(".lf-margin-preview:not([hidden])");
    await expect(card).toBeVisible();
    await rendered(page);
    expect(
      await page.evaluate(() =>
        document
          .querySelector(".lf-margin-preview")
          ?.hasAttribute("data-lf-thread-placement"),
      ),
    ).toBe(true);
    await expect(card.locator(".lf-page-thread")).toContainText("About the phrase?");
    await reset();
  });

  await test.step("words a split carries into a new text node keep their mark on both halves", async () => {
    await page.evaluate(() => {
      const text = document.getElementById("changed")!.childNodes[1] as Text;
      text.splitText(text.data.indexOf("phrase"));
    });
    for (const word of ["marked", "phrase"]) {
      const box = (await phraseAt(word))!;
      expect(await restOn(page, box)).toBe(true);
      await expect(page.locator(".lf-preview .lf-preview-word")).toHaveText(
        "About the phrase?",
      );
    }
    await reset();
  });

  await test.step("mark whose text node lost words before it is still found", async () => {
    await page.evaluate(() => {
      const text = document.getElementById("changed")!.childNodes[1] as Text;
      text.splitText(text.data.indexOf("marked"));
      text.remove();
    });
    const box = (await phraseAt("marked"))!;
    expect(await restOn(page, box)).toBe(true);
    await expect(page.locator(".lf-preview .lf-preview-word")).toHaveText(
      "About the phrase?",
    );
    await page.mouse.click(box.left + 4, box.top + box.height / 2);
    await expect(page.locator(".lf-margin-preview:not([hidden])")).toBeVisible();
    await reset();
  });

  await test.step("mark whose text node a script replaced is found in the new node", async () => {
    await page.evaluate(() => {
      const p = document.getElementById("changed")!;
      const text = p.childNodes[1] as Text;
      p.replaceChild(document.createTextNode(`${text.data} Then more.`), text);
    });
    await page.waitForFunction(
      () =>
        [...(CSS.highlights.get("lf-mark") ?? [])].map(String).join() === "marked phrase",
    );
    const box = (await phraseAt("marked"))!;
    expect(await restOn(page, box)).toBe(true);
    await expect(page.locator(".lf-preview .lf-preview-word")).toHaveText(
      "About the phrase?",
    );
    await page.mouse.click(box.left + 4, box.top + box.height / 2);
    await expect(page.locator(".lf-margin-preview:not([hidden])")).toBeVisible();
    await reset();
  });

  await test.step("breaking a phrase unmarks it and restoring it marks it again", async () => {
    await page.evaluate(() => {
      const text = document.getElementById("changed")!.childNodes[1] as Text;
      text.insertData(text.data.indexOf("phrase"), "unrelated ");
    });
    await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) === 0);
    const box = (await phraseAt("marked"))!;
    expect(await restOn(page, box)).toBe(false);
    await page.mouse.click(box.left + 4, box.top + box.height / 2);
    await rendered(page);
    await expect(page.locator(".lf-margin-preview:not([hidden])")).toHaveCount(0);

    await page.evaluate(() => {
      const text = document.getElementById("changed")!.childNodes[1] as Text;
      text.deleteData(text.data.indexOf("unrelated "), "unrelated ".length);
    });
    await restOn(page, box);
    await page.waitForFunction(
      () =>
        [...(CSS.highlights.get("lf-mark") ?? [])].map(String).join("|") ===
        "marked phrase",
    );
    expect(await restOn(page, box)).toBe(true);
    await expect(page.locator(".lf-preview .lf-preview-word")).toHaveText(
      "About the phrase?",
    );
    await reset();
  });

  await test.step("repeating a marked phrase unmarks it and refuses press until copy leaves", async () => {
    const press = () =>
      page.evaluate(() => {
        const changed = document.getElementById("changed")!;
        const text = [...changed.childNodes].find(
          (n) => n.nodeType === Node.TEXT_NODE && (n as Text).data.includes("marked"),
        ) as Text;
        const range = document.createRange();
        range.setStart(text, text.data.indexOf("marked"));
        range.setEnd(text, text.data.indexOf("marked") + 3);
        const r = range.getBoundingClientRect();
        const x = r.left + 4;
        const y = r.top + r.height / 2;
        document
          .elementFromPoint(x, y)!
          .dispatchEvent(
            new MouseEvent("click", { bubbles: true, clientX: x, clientY: y, detail: 1 }),
          );
      });
    const card = page.locator(".lf-margin-preview:not([hidden])");
    const box = (await phraseAt("marked"))!;
    expect(await restOn(page, box)).toBe(true);
    await page.evaluate(() => {
      document.getElementById("changed")!.append(
        Object.assign(document.createElement("em"), {
          textContent: "The marked phrase again.",
        }),
      );
    });
    await press();
    await rendered(page);
    await expect(card).toHaveCount(0);
    expect(await restOn(page, box)).toBe(false);
    await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) === 0);

    await page.evaluate(() =>
      document.querySelector("#changed em:last-child")!.remove(),
    );
    await restOn(page, box);
    await page.waitForFunction(
      () =>
        [...(CSS.highlights.get("lf-mark") ?? [])].map(String).join("|") ===
        "marked phrase",
    );
    expect(await restOn(page, box)).toBe(true);
    await press();
    await expect(card).toBeVisible();
  });
});

test("contenteditable fences, swapped section ids, and split inline spans update marks", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Mark edges",
      '<p id="edit">The passage <span id="inner">runs through</span> this span.</p>' +
        '<p id="a">First shared phrase.</p><p id="b">Second shared phrase.</p>' +
        '<p id="pair">Before one two after.</p>' +
        "<p>More.</p>".repeat(4),
    ),
    {
      events: [
        userComment("Through it?", { element: "edit", quote: "passage runs through this" }),
        userComment("Which phrase?", { element: "a", quote: "shared phrase" }),
        userComment("About these?", { element: "pair", quote: "one two" }),
      ],
    },
  );
  await openPage(page, served.url);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) >= 5);

  await test.step("making an element inside a passage editable unmarks it", async () => {
    await page.evaluate(() => {
      (document.getElementById("inner") as HTMLElement).contentEditable = "true";
    });
    const word = await page.evaluate(() => {
      const range = document.createRange();
      const first = document.getElementById("edit")!.firstChild as Text;
      range.setStart(first, 4);
      range.setEnd(first, 7);
      return range.getBoundingClientRect().toJSON() as {
        left: number;
        top: number;
        height: number;
      };
    });
    expect(await restOn(page, word)).toBe(false);
    await page.waitForFunction(
      () =>
        ![...(CSS.highlights.get("lf-mark") ?? [])].some((r) =>
          document.getElementById("edit")!.contains(r.startContainer),
        ),
    );
  });

  await test.step("a quote follows its section's id to another element", async () => {
    await page.evaluate(() => {
      const first = document.getElementById("a")!;
      const second = document.getElementById("b")!;
      first.id = "b";
      second.id = "a";
    });
    const phrase = (id: string) =>
      page.evaluate((elId: string) => {
        const text = document.getElementById(elId)!.firstChild as Text;
        const range = document.createRange();
        range.setStart(text, text.data.indexOf("shared"));
        range.setEnd(text, text.data.indexOf("shared") + 3);
        return range.getBoundingClientRect().toJSON() as {
          left: number;
          top: number;
          height: number;
        };
      }, id);
    expect(await restOn(page, await phrase("a"))).toBe(true);
    expect(await restOn(page, await phrase("b"))).toBe(false);
    await page.waitForFunction(
      () =>
        [...(CSS.highlights.get("lf-mark") ?? [])]
          .filter((r) => String(r) === "shared phrase")
          .map((r) => r.startContainer.parentElement!.id)
          .join() === "a",
    );
  });

  await test.step("words set in inline elements of their own keep their thread", async () => {
    await page.evaluate(() => {
      document.getElementById("pair")!.innerHTML =
        "Before <span>one</span><span>two</span> after.";
    });
    const box = (await page.locator("#pair span").first().boundingBox())!;
    expect(await restOn(page, { left: box.x, top: box.y, height: box.height })).toBe(
      true,
    );
    await page.waitForFunction(
      () =>
        [...(CSS.highlights.get("lf-mark") ?? [])]
          .filter((r) => document.getElementById("pair")!.contains(r.startContainer))
          .map(String)
          .join("")
          .replaceAll(/\s+/g, "") === "onetwo",
    );
  });
});

test("the thread walk reads threads where a script left them", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Reading order",
      '<div id="all"><h1>Reading order</h1><p id="beta">Beta marked words.</p>' +
        '<p id="alpha">Alpha marked words.</p></div>',
    ),
    {
      events: ["Alpha", "Beta"].map((name) =>
        userComment(`${name} discussion`, {
          element: "all",
          quote: `${name} marked words`,
        }),
      ),
    },
  );
  await openPage(page, served.url);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) === 2);
  await page.mouse.move(1, 1);
  await page.evaluate(() => {
    (document.querySelector("#alpha")!.firstChild as Text).data = "Other words.";
  });
  await rendered(page);
  expect(await markedRanges(page)).toBe("Beta marked words");
  await page.evaluate(() => {
    (document.querySelector("#alpha")!.firstChild as Text).data = "Alpha marked words.";
  });
  await rendered(page);
  await page.keyboard.press("t");
  await expect(page.locator(".lf-margin-preview:not([hidden])")).toContainText(
    "Beta discussion",
  );
});

test("a draft's passage keeps its mark when a script rewrites around it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Draft placement",
      `<p id="words">A marked phrase belongs here.</p>${"<p>More.</p>".repeat(3)}`,
    ),
  );
  await openPage(page, served.url);
  const box = (await page.locator("#words").boundingBox())!;
  await page.mouse.click(box.x + 25, box.y + box.height / 2, { clickCount: 3 });
  await page.keyboard.press("c");
  await page.waitForFunction(() =>
    [...(CSS.highlights.get("lf-pending") ?? [])]
      .map(String)
      .join("|")
      .includes("A marked phrase"),
  );
  const before = await markedRanges(page, "lf-pending");
  await page.evaluate(() => {
    document.getElementById("words")!.textContent =
      "Prefix A marked phrase belongs here.";
  });
  await rendered(page);
  expect(await markedRanges(page, "lf-pending")).toBe(before);
});

test("words a script puts inside a passage's shadow stage unmark it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Across a root",
      '<div id="both"><p>The first line of the passage ends here.</p>' +
        '<lf-late-stage id="late"><p>Its second line stands inside the widget.</p>' +
        `</lf-late-stage></div>${"<p>After.</p>".repeat(4)}`,
    ),
    {
      files: lateStageFiles({ onConnect: true, verbatim: true }),
      events: [
        userComment("Across the root?", {
          element: "both",
          quote: "passage ends here. Its second line",
        }),
      ],
    },
  );
  await openPage(page, served.url);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) === 2);
  await page.evaluate(() => {
    document
      .getElementById("late")!
      .shadowRoot!.querySelector("p")!
      .prepend("Inserted ");
  });
  const line = await page.evaluate(() => {
    const text = document.querySelector("#both > p")!.firstChild as Text;
    const at = text.data.indexOf("passage ends");
    const range = document.createRange();
    range.setStart(text, at);
    range.setEnd(text, at + 3);
    return range.getBoundingClientRect().toJSON() as {
      left: number;
      top: number;
      height: number;
    };
  });
  expect(await restOn(page, line)).toBe(false);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) === 0);
});

test("a widget staged again moves its thread mark, section mark, and draft mark", async ({
  page,
  serve,
}) => {
  const stagedMarkup = '<p id="inside">Words inside the stage hold the passage.</p>';
  const innerMarkup = '<p id="inner">The staged section.</p>';
  const served = await serve(
    leafPage(
      "Staged again",
      `<div id="around"><p>Before the widget.</p><lf-late-stage id="late-around">${stagedMarkup}</lf-late-stage></div>` +
        `<lf-late-stage id="late-inner">${innerMarkup}</lf-late-stage>` +
        "<p>After.</p>".repeat(4),
    ),
    {
      files: lateStageFiles({ verbatim: true }),
      events: [
        userComment("Inside?", { element: "around", quote: "inside the stage hold" }),
        userComment("About the section?", {
          element: "inner",
          quote: "The staged section.",
        }),
      ],
    },
  );
  await openPage(page, served.url);
  await page.mouse.move(1, 1);
  await page.evaluate(() => {
    (document.getElementById("late-around") as HTMLElement & { stage(): void }).stage();
    (document.getElementById("late-inner") as HTMLElement & { stage(): void }).stage();
  });

  const paintedPairs = (name: string) =>
    page.evaluate((highlightName: string) =>
      [...(CSS.highlights.get(highlightName) ?? [])].map((r) => [
        String(r),
        r.startContainer.isConnected,
      ]),
    name);

  await test.step("thread mark scoped to outer element moves immediately to new stage", async () => {
    await page.waitForFunction(() =>
      [...(CSS.highlights.get("lf-mark") ?? [])]
        .map(String)
        .includes("inside the stage hold"),
    );
    await renderAnchors.call("stageAgain", page.locator("#late-around"), stagedMarkup);
    await rendered(page);
    expect(await paintedPairs("lf-mark")).toContainEqual(["inside the stage hold", true]);
  });

  await test.step("thread mark scoped to staged section moves and pointer finds it", async () => {
    await page.waitForFunction(() =>
      [...(CSS.highlights.get("lf-mark") ?? [])].some(
        (r) =>
          r.startContainer.parentElement ===
          document.getElementById("late-inner")!.shadowRoot!.getElementById("inner"),
      ),
    );
    await renderAnchors.call("stageAgain", page.locator("#late-inner"), innerMarkup);
    const box = await page.evaluate(
      () =>
        document
          .getElementById("late-inner")!
          .shadowRoot!.getElementById("inner")!
          .getBoundingClientRect()
          .toJSON() as { left: number; top: number; height: number },
    );
    expect(await restOn(page, box)).toBe(true);
  });

  await test.step("draft mark in a widget staged again moves to the new stage", async () => {
    await page.evaluate(() => {
      const text = document
        .getElementById("late-around")!
        .shadowRoot!.getElementById("inside")!.firstChild as Text;
      const at = text.data.indexOf("inside the stage hold");
      getSelection()!.setBaseAndExtent(text, at, text, at + "inside the stage hold".length);
    });
    await page.keyboard.press("c");
    await page.waitForFunction(() => (CSS.highlights.get("lf-pending")?.size ?? 0) > 0);
    await page.mouse.move(1, 1);
    const words = await paintedPairs("lf-pending");
    await renderAnchors.call("stageAgain", page.locator("#late-around"), stagedMarkup);
    await rendered(page);
    expect(await paintedPairs("lf-pending")).toEqual(words);
  });
});

test(
  "a passage running into a shadow tree previews by the line pointed at",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Across a root",
        '<div id="both"><p>The first line of the passage ends here.</p>' +
          '<lf-late-stage id="late"><p>Its second line stands inside the widget.</p>' +
          `</lf-late-stage></div>${"<p>After.</p>".repeat(12)}`,
      ),
      {
        files: lateStageFiles({ onConnect: true, verbatim: true }),
        events: [
          userComment("Across the root?", {
            element: "both",
            quote: "passage ends here. Its second line",
          }),
        ],
      },
    );
    await openPage(page, served.url);
    await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) === 2);
    const line = await page.evaluate(() => {
      const text = document.querySelector("#both > p")!.firstChild as Text;
      const at = text.data.indexOf("passage ends");
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + "passage ends".length);
      return range.getBoundingClientRect().toJSON() as {
        left: number;
        top: number;
        bottom: number;
        width: number;
        height: number;
      };
    });
    await page.mouse.move(line.left - 30, line.top - 30);
    await page.mouse.move(line.left + 6, line.top + line.height / 2, { steps: 3 });
    const tip = page.locator(".lf-preview");
    await expect(tip.locator(".lf-preview-word")).toHaveText("Across the root?");
    const box = (await tip.boundingBox())!;
    const snap = 0.5 / (await page.evaluate(() => devicePixelRatio));
    const below = box.y - line.bottom >= -snap && box.y - line.bottom <= 12;
    const above =
      line.top - (box.y + box.height) >= -snap && line.top - (box.y + box.height) <= 12;
    expect(below || above).toBe(true);
    expect(box.x).toBeLessThanOrEqual(line.left + line.width);
    expect(box.x + box.width).toBeGreaterThanOrEqual(line.left);
  },
);

test(
  "a drag across a shadow stage's edge quotes the words on both sides",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Across the edge",
        '<div id="both"><p>The first line of the passage ends here.</p>' +
          '<lf-late-stage id="late"><p>Its second line stands inside the widget.</p>' +
          '</lf-late-stage><p id="after">The third line follows it.</p></div>' +
          '<p id="files">The files this change touches are listed here.</p>' +
          '<lf-file-tree id="tree" source="project"></lf-file-tree>',
      ),
      {
        packages: ["file-tree"],
        files: lateStageFiles({ onConnect: true }),
      },
    );
    await served.setData("project", { files: [{ path: "README.md" }] });
    await openPage(page, served.url);
    await expect(page.getByRole("treeitem", { name: "README.md" })).toBeVisible();
    await page.waitForFunction(() => Boolean(document.getElementById("late")?.shadowRoot));
    const whole = "passage ends here. Its second line stands inside the widget.";

    const listed = await wordAt(page, "files", "listed");
    const tree = (await page.locator("#tree").boundingBox())!;
    await select(
      page,
      [tree.x + tree.width / 2, tree.y + tree.height - 40],
      [listed.x + 1, listed.y],
    );
    const up = await anchorsInPage.call("selectedPassage", page);
    expect(up?.quote).toBe("listed here.");

    const passage = await wordAt(page, "both", "passage");
    for (const [end, quote] of [
      [await wordAt(page, "after", "third"), `${whole} The third`],
      [await wordAt(page, "late", "second"), whole],
    ] as const) {
      await page.evaluate(() => getSelection()!.removeAllRanges());
      await select(page, [passage.x + 1, passage.y], [end.right - 1, end.y]);
      const anchor = await anchorsInPage.call("selectedPassage", page);
      expect(anchor?.quote).toBe(quote);
      expect(anchor?.detached).toBe(true);
    }
  },
);

test("Chrome before 137 quotes selected words", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "exercises Chromium fallback without Selection.prototype.getComposedRanges",
  );
  const served = await serve(
    leafPage(
      "Before composed ranges",
      '<p id="first">The first line stands on the page.</p>' +
        '<lf-late-stage id="late"><p>The second stands inside the widget.</p></lf-late-stage>',
    ),
    { files: lateStageFiles({ onConnect: true }) },
  );
  await page.addInitScript(() => {
    delete (Selection.prototype as { getComposedRanges?: unknown }).getComposedRanges;
    delete (Selection.prototype as { direction?: unknown }).direction;
  });
  await openPage(page, served.url);
  await page.waitForFunction(() => Boolean(document.getElementById("late")?.shadowRoot));

  for (const [where, first, last] of [
    ["first", "line", "stands"],
    ["late", "second", "stands"],
  ] as const) {
    const start = await wordAt(page, where, first);
    const end = await wordAt(page, where, last);
    const forward = [
      [start.x + 1, start.y] as const,
      [end.right - 1, end.y] as const,
    ] as const;
    for (const drag of [forward, [forward[1], forward[0]] as const]) {
      await page.evaluate(() => getSelection()!.removeAllRanges());
      await select(page, drag[0], drag[1]);
      await rendered(page);
      expect((await anchorsInPage.call("selectedPassage", page))?.quote).toBe(
        `${first} ${last}`,
      );
    }
  }

  const start = await wordAt(page, "first", "line");
  const end = await wordAt(page, "first", "stands");
  await page.evaluate(() => getSelection()!.removeAllRanges());
  await select(page, [end.right - 10, end.y], [start.x + 10, start.y]);
  await rendered(page);
  expect((await anchorsInPage.call("selectedPassage", page))?.quote).toBe("line stands");
  expect(
    await page.evaluate(() => getSelection()!.focusOffset < getSelection()!.anchorOffset),
  ).toBe(true);
});
