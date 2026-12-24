/** The browser fixture fails what the "Shared containers determine control dimensions"
 *  rule forbids (`swap_watch.js`): a place that changes size as one occupant gives way
 *  to another. */
import fs from "node:fs";
import path from "node:path";
import { buildSync } from "esbuild";
import type { Browser, Page, Route } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { REPO_ROOT, SERVED_TIMEOUT_MS } from "../harness/session.ts";
import { oneFrame, openPage } from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

const ROW = `<!doctype html><body style="margin:0">
<div id="row" style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;width:300px">
  <button id="first" style="height:24px">First</button>
  <button id="second" style="height:24px" hidden>Second</button>
</div><button id="swap">Swap</button><div id="shelf"></div><script>
  const row = document.getElementById("row"), first = document.getElementById("first"), second = document.getElementById("second");
  document.getElementById("swap").addEventListener("click", () => {
    const { swap, tall } = document.body.dataset;
    if (tall) second.style.height = "40px";
    if (swap === "replace" || swap === "move") { second.hidden = false; first.replaceWith(second); }
    if (swap === "show") { first.hidden = true; second.hidden = false; }
    if (swap === "frame") { first.remove(); requestAnimationFrame(() => { second.hidden = false; }); }
  });
</script>`;

const DEEP =
  '<!doctype html><body style="margin:0"><div id="holder"></div>' +
  '<div><div><div><div><div><div id="deep" style="width:10px;height:10px"></div></div></div></div></div></div>';

const FIRST_ROW = (h: number) =>
  `<div id="row" style="display:flex;width:300px"><button id="first" style="height:${h}px">First</button></div>`;
const REPLACE_TALL_JS =
  "const s = Object.assign(document.createElement('button'), {id: 'second', textContent: 'Second'}); s.style.height = '40px'; first.replaceWith(s);";
const SWAP_IN_SECOND = `() => new Promise((done) => { ${REPLACE_TALL_JS} requestAnimationFrame(() => requestAnimationFrame(done)); })`;

const GREW = {
  code: "place-resized",
  place: ["div#row"],
  left: [["button#first"]],
  arrived: [["button#second"]],
  before: { width: 300, height: 24 },
  after: { width: 300, height: 40 },
};

const dataHtml = (html: string) => `data:text/html,${encodeURIComponent(html)}`;
const stillRow = (first: string) =>
  `<!doctype html><body style="margin:0"><div id="row" style="display:flex;width:300px">${first}</div>`;

interface WatchWindow extends Window {
  lfShiftsJudged?: () => Promise<void>;
  lfWordsJudged?: () => Promise<void>;
  lfSwapsJudged?: () => Promise<void>;
}

async function openDoc(page: Page, html: string): Promise<void> {
  await page.goto(dataHtml(html));
  await oneFrame(page);
}

async function judgeWatches(page: Page): Promise<void> {
  for (const frame of page.frames()) {
    if (frame.isDetached()) continue;
    await frame.evaluate(async () => {
      const w = window as WatchWindow;
      await w.lfShiftsJudged?.();
      await w.lfWordsJudged?.();
      await w.lfSwapsJudged?.();
    });
  }
}

async function consumeExactCount(
  page: Page,
  count: number,
  ...expected: Parameters<typeof consumeBrowserErrors> extends [Page, ...infer Rest]
    ? Rest
    : never
): Promise<void> {
  const collected: unknown[] = [];
  await expect
    .poll(
      async () => {
        for (const err of await consumeBrowserErrors(page, ...expected))
          collected.push(err);
        return collected.length;
      },
      { timeout: SERVED_TIMEOUT_MS },
    )
    .toBe(count);
}

async function rowPage(browser: Browser, swap: string, tall: boolean): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(dataHtml(ROW));
  await page.evaluate(
    ([s, t]: readonly [string, boolean]) => {
      document.body.dataset["swap"] = s;
      if (t) document.body.dataset["tall"] = "true";
    },
    [swap, tall] as const,
  );
  if (swap === "move") {
    await page.evaluate(() => {
      const s = document.getElementById("second")!;
      s.style.height = "40px";
      s.hidden = false;
      document.getElementById("shelf")!.append(s);
    });
    await oneFrame(page);
  }
  return page;
}

test("an occupant that grows its place fails across swap shapes", async ({
  browser,
}) => {
  for (const swap of ["replace", "move", "show", "frame"] as const) {
    await test.step(swap, async () => {
      const page = await rowPage(browser, swap, true);
      await page.locator("#swap").click();
      await judgeWatches(page);
      await consumeBrowserErrors(page, { ...GREW, input: "click" });
    });
  }
});

test("a frame watches its initial row and subsequent writes", async ({
  page,
  serve,
}) => {
  const escaped = ROW.replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const served = await serve(
    leafPage("Frame", `<iframe title="Row" srcdoc="${escaped}"></iframe>`),
  );
  await openPage(page, served.url);
  const frame = page.frameLocator("iframe");
  await frame
    .locator("body")
    .evaluate((b: HTMLElement) =>
      Object.assign(b.dataset, { swap: "replace", tall: "true" }),
    );
  await frame.locator("#swap").click();
  await judgeWatches(page);
  await consumeBrowserErrors(page, { code: "place-resized", place: ["div#row"] });

  await frame.locator("#row").evaluate((el) => {
    el.id = el.id;
  });
  await judgeWatches(page);
  await consumeBrowserErrors(page, { code: "unchanged-write", node: ["div#row"] });
});

test("a row drawn in one frame that its next occupant grows fails", async ({
  page,
}) => {
  await page.goto(
    dataHtml('<!doctype html><body style="margin:0"><div id="holder"></div>'),
  );
  await page.evaluate(
    `(() => new Promise((done) => requestAnimationFrame(() => { holder.innerHTML = '${FIRST_ROW(24)}'; requestAnimationFrame(() => { ${REPLACE_TALL_JS} requestAnimationFrame(() => requestAnimationFrame(done)); }); })))()`,
  );
  await judgeWatches(page);
  await consumeBrowserErrors(page, {
    code: "place-resized",
    place: ["div#row"],
    left: [["button#first"]],
    arrived: [["button#second"]],
  });
});

test(
  "a row is judged by the arrangement it was painted in",
  { tag: "@firefox" },
  async ({ browser }) => {
    const scripts = {
      resized: `() => new Promise((done) => {
      let drawn = false, grown = false;
      new ResizeObserver(() => { if (drawn) return; drawn = true; holder.innerHTML = '${FIRST_ROW(24)}'; }).observe(deep);
      new ResizeObserver(() => {
        if (grown) return; grown = true; first.style.height = '40px';
        requestAnimationFrame(() => { ${REPLACE_TALL_JS} requestAnimationFrame(() => requestAnimationFrame(done)); });
      }).observe(deep);
    })`,
      unpainted: `() => new Promise((done) => {
      requestAnimationFrame(() => {
        setTimeout(() => {
          holder.innerHTML = '${FIRST_ROW(24)}';
          requestAnimationFrame(() => { ${REPLACE_TALL_JS} requestAnimationFrame(() => requestAnimationFrame(done)); });
        });
        new ResizeObserver(() => {}).observe(deep);
      });
    })`,
    };
    for (const [name, script] of Object.entries(scripts)) {
      await test.step(name, async () => {
        const page = await browser.newPage();
        await openDoc(page, DEEP);
        await page.evaluate(`(${script})()`);
        await judgeWatches(page);
      });
    }
  },
);

test(
  "a scaled row whose occupant keeps its size passes",
  { tag: "@firefox" },
  async ({ page }) => {
    await openDoc(page, DEEP);
    await page.evaluate(
      `(() => new Promise((done) => { holder.style.transform = 'scale(.96)'; holder.style.transformOrigin = '0 0'; requestAnimationFrame(() => { holder.innerHTML = '${FIRST_ROW(40)}'; requestAnimationFrame(() => { ${REPLACE_TALL_JS} requestAnimationFrame(() => requestAnimationFrame(done)); }); }); }))()`,
    );
    await judgeWatches(page);
  },
);

test(
  "a standing row a page observer swaps is judged without disturbing it",
  { tag: "@firefox" },
  async ({ page }) => {
    await openDoc(page, DEEP);
    await page.evaluate(
      `(() => new Promise((done) => { holder.innerHTML = '${FIRST_ROW(24)}'; const f = (n, t) => n ? requestAnimationFrame(() => f(n - 1, t)) : t(); f(4, () => { let swapped = false; new ResizeObserver(() => { if (swapped) return; swapped = true; ${REPLACE_TALL_JS} }).observe(deep); f(4, done); }); }))()`,
    );
    await judgeWatches(page);
    await consumeBrowserErrors(page, GREW);
  },
);

test("a loop error the page raises reaches the test", async ({ page }) => {
  await page.goto(
    dataHtml(
      `<!doctype html><body style="margin:0"><div id="holder">${FIRST_ROW(24)}</div>` +
        '<div><div><div id="mid" style="height:10px"><div><div><div id="deep" style="width:10px;height:10px"></div></div></div></div></div></div>',
    ),
  );
  await page.evaluate(
    `(() => new Promise((done) => { const f = (n, t) => n ? requestAnimationFrame(() => f(n - 1, t)) : t(); let go = false; new ResizeObserver(() => { if (go) mid.style.height = '20px'; }).observe(deep); new ResizeObserver(() => {}).observe(mid); f(4, () => requestAnimationFrame(() => { go = true; deep.style.height = '20px'; ${REPLACE_TALL_JS} f(4, done); })); }))()`,
  );
  await judgeWatches(page);
  await consumeExactCount(page, 2, "ResizeObserver loop completed", GREW);
});

test("a swap a selector makes as the pointer arrives fails", async ({ page }) => {
  await page.goto(
    dataHtml(
      "<!doctype html><style>#second{display:none}#row:hover #first{display:none}#row:hover #second{display:block}</style>" +
        '<body style="margin:0"><div id="row" style="display:flex;width:300px"><button id="first" style="height:24px">First</button><button id="second" style="height:40px">Second</button></div>',
    ),
  );
  await page.mouse.move(600, 600);
  await oneFrame(page);
  await page.mouse.move(10, 10);
  await judgeWatches(page);
  await consumeBrowserErrors(page, GREW);
});

test("rows grown by an image, transition, or text write keep their size through a swap", async ({
  browser,
}) => {
  await test.step("arriving image", async () => {
    const page = await browser.newPage();
    const held: Route[] = [];
    await page.route("**/picture.svg", (r) => {
      held.push(r);
    });
    await page.goto(
      dataHtml(
        stillRow(
          '<div id="first" style="min-height:24px"><img id="picture" style="display:block;width:40px" src="http://swap.test/picture.svg"></div>',
        ),
      ),
      { waitUntil: "domcontentloaded" },
    );
    await oneFrame(page);
    expect(held.length, "the image's request is held").toBeGreaterThan(0);
    await held[0]!.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"></svg>',
    });
    await page.waitForFunction(() => {
      const p = document.getElementById("picture") as HTMLImageElement;
      return p.complete && p.naturalHeight === 40;
    });
    await oneFrame(page);
    await page.evaluate(`(${SWAP_IN_SECOND})()`);
    await judgeWatches(page);
  });

  await test.step("transition", async () => {
    const page = await browser.newPage();
    await openDoc(
      page,
      stillRow('<div id="first">First</div>').replace(
        "<body",
        "<style>#first{height:24px;transition:height .2s linear}#first.tall{height:40px}</style><body",
      ),
    );
    await page.evaluate(() => document.getElementById("first")!.classList.add("tall"));
    await page.waitForFunction(
      () => document.getElementById("first")!.getAnimations().length === 0,
    );
    await oneFrame(page);
    await page.evaluate(`(${SWAP_IN_SECOND})()`);
    await judgeWatches(page);
  });

  await test.step("text write", async () => {
    const page = await browser.newPage();
    await openDoc(
      page,
      stillRow(
        '<div id="first" style="width:40px;font:13px/16px monospace;padding:4px 0">a</div>',
      ),
    );
    await page.evaluate(() => {
      (document.getElementById("first")!.firstChild as Text).data = "aaaa aaaa";
    });
    expect(
      await page.evaluate(() => document.getElementById("first")!.offsetHeight),
    ).toBe(40);
    await oneFrame(page);
    await page.evaluate(`(${SWAP_IN_SECOND})()`);
    await judgeWatches(page);
  });
});

test("an occupant moved on before a frame takes no seat", async ({ page }) => {
  await openDoc(
    page,
    '<!doctype html><body style="margin:0"><div id="row" style="display:flex;align-items:flex-start;width:300px">' +
      '<div id="keep" style="width:40px;height:20px"></div><button id="first" style="height:24px">First</button></div><div id="elsewhere"></div>',
  );
  await page.evaluate(async () => {
    const big = document.createElement("button");
    big.style.height = "40px";
    document.getElementById("row")!.append(big);
    document.getElementById("first")!.remove();
    document.getElementById("keep")!.style.height = "30px";
    await null;
    document.getElementById("elsewhere")!.append(big);
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
  });
  await judgeWatches(page);
});

test("a row grown under a transform is judged in layout pixels", async ({ page }) => {
  await openDoc(
    page,
    '<!doctype html><body style="margin:0"><div style="transform:scale(2);transform-origin:top left">' +
      '<div id="row" style="display:flex;align-items:center;padding:10px 0;width:300px"><button id="first" style="height:24px">First</button></div></div>',
  );
  await page.evaluate(`(${SWAP_IN_SECOND})()`);
  await judgeWatches(page);
  await consumeBrowserErrors(page, {
    ...GREW,
    before: { width: 300, height: 44 },
    after: { width: 300, height: 60 },
  });
});

test("an occupant shown for one frame is judged in that frame", async ({ page }) => {
  await openDoc(
    page,
    stillRow('<button id="first" style="height:24px">First</button>'),
  );
  await page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => {
          const second = Object.assign(document.createElement("button"), {
            id: "second",
            textContent: "Second",
          });
          second.style.height = "40px";
          document.getElementById("first")!.replaceWith(second);
          new IntersectionObserver((_entries, observer) => {
            observer.disconnect();
            const third = Object.assign(document.createElement("button"), {
              id: "third",
              textContent: "Third",
            });
            third.style.height = "24px";
            second.replaceWith(third);
            requestAnimationFrame(() => requestAnimationFrame(() => done()));
          }).observe(second);
        }),
      ),
  );
  await judgeWatches(page);
  await consumeExactCount(page, 2, GREW, {
    ...GREW,
    left: [["button#second"]],
    arrived: [["button#third"]],
    before: { width: 300, height: 40 },
    after: { width: 300, height: 24 },
  });
});

test("an occupant that grows a declarative shadow row fails", async ({ page }) => {
  await page.goto(
    dataHtml(
      '<!doctype html><body style="margin:0"><div id="row" style="display:flex;width:300px"><template shadowrootmode="open">' +
        '<button id="first" style="height:24px">First</button><button id="second" style="height:40px" hidden>Second</button></template></div>' +
        "<button id=swap>Swap</button><script>swap.addEventListener('click', () => { const seat = id => row.shadowRoot.getElementById(id); seat('first').hidden = true; seat('second').hidden = false; });</script>",
    ),
  );
  await page.locator("#swap").click();
  await judgeWatches(page);
  await consumeBrowserErrors(page, { code: "place-resized", place: ["div#row"] });
});

test("non-offending row changes pass swap watch", async ({ browser }) => {
  await test.step("same-height occupant", async () => {
    const page = await rowPage(browser, "replace", false);
    await page.locator("#swap").click();
    await judgeWatches(page);
  });

  await test.step("occupant grown by its own words", async () => {
    const page = await browser.newPage();
    await page.goto(
      dataHtml(
        '<!doctype html><div id="row" style="display:flex;width:300px"><textarea id="draft" rows="1" style="height:24px"></textarea>' +
          '<button id="next" style="height:24px" hidden>Next</button></div><script>' +
          "draft.addEventListener('input', () => { draft.style.height = '60px'; });" +
          "draft.addEventListener('keydown', (e) => { if (e.key !== 'Enter') return; draft.value = ''; draft.hidden = true; next.hidden = false; });</script>",
      ),
    );
    await page.locator("#draft").pressSequentially("Two lines");
    await oneFrame(page);
    await page.keyboard.press("Enter");
    await judgeWatches(page);
  });

  await test.step("swap undone before frame by same press", async () => {
    const page = await rowPage(browser, "none", false);
    await page.evaluate(() => {
      const [first, second] = ["first", "second"].map((id) =>
        document.getElementById(id)!,
      );
      second!.style.height = "40px";
      addEventListener("pointerdown", () => {
        first!.hidden = true;
        second!.hidden = false;
      });
      addEventListener("mousedown", () => {
        first!.hidden = false;
        second!.hidden = true;
      });
    });
    await page.locator("#swap").click();
    await judgeWatches(page);
  });

  for (const tree of ["light", "shadow"] as const) {
    await test.step(`neighbour grows in ${tree} tree`, async () => {
      const seats =
        '<textarea id="field" style="height:24px"></textarea><button id="short" style="height:24px">Short</button><button id="tall" style="height:40px" hidden>Tall</button>';
      const page = await browser.newPage();
      await page.goto(
        dataHtml(
          `<!doctype html><div id="row" style="display:flex;width:300px"></div><button id=swap>Swap</button><script>` +
            `const tree = ${tree === "shadow" ? "row.attachShadow({mode:'open'})" : "row"}; tree.innerHTML = ${JSON.stringify(seats)};` +
            "const seat = id => tree.querySelector('#' + id);" +
            "swap.addEventListener('click', () => { seat('field').style.height = '60px'; seat('short').hidden = true; seat('tall').hidden = false; });</script>",
        ),
      );
      await page.locator("#swap").click();
      await judgeWatches(page);
    });
  }

  await test.step("reordered while losing tallest", async () => {
    const page = await browser.newPage();
    await page.goto(
      dataHtml(
        '<!doctype html><div id="row" style="display:flex;width:300px"><button id="tall" style="height:40px">Tall</button>' +
          "<button id=moved>Moved</button><button>Stays</button></div><button id=swap>Swap</button>" +
          "<script>swap.addEventListener('click', () => { tall.remove(); row.append(moved); });</script>",
      ),
    );
    await page.locator("#swap").click();
    await judgeWatches(page);
  });

  await test.step("wrapping list grows for multiple lines of controls", async () => {
    const page = await browser.newPage();
    await page.goto(
      dataHtml(
        '<!doctype html><div id="row" style="display:flex;flex-wrap:wrap;align-items:center;width:300px;gap:6px;padding-top:9px">' +
          '<span style="height:28px">Answered</span></div><button id="swap">Change answer</button><script>' +
          "const result = row.innerHTML;" +
          'swap.addEventListener("click", () => { row.innerHTML = row.children.length === 1 ? \'<button style="height:40px;flex:1 0 100%">First choice</button><button style="height:40px;flex:1 0 100%">Second choice</button>\' : result; });</script>',
      ),
    );
    for (const height of [95, 37]) {
      await page.locator("#swap").click();
      expect((await page.locator("#row").boundingBox())!.height).toBe(height);
      await judgeWatches(page);
    }
  });
});

test("a departure reads no style before the page closes its arrival", async ({
  page,
}) => {
  await page.goto(
    dataHtml(
      "<!doctype html><style>details { interpolate-size: allow-keywords }" +
        "details::details-content { block-size: auto; overflow: clip; transition: block-size 1000s step-end, content-visibility 1000s allow-discrete }" +
        "details:not([open])::details-content { block-size: 0 }</style>" +
        '<script data-lf-entry></script><div id="list"><p id="old">Old</p></div><button id="swap">Swap</button><script>' +
        "new MutationObserver(() => { for (const f of list.querySelectorAll('details')) f.open = false; }).observe(list, {childList: true});" +
        "swap.addEventListener('click', () => { const f = document.createElement('details'); f.open = true; f.innerHTML = '<summary>Fold</summary><p>Body</p>'; old.replaceWith(f); });</script>",
    ),
  );
  await page.locator("#swap").click();
  await oneFrame(page);
  expect(
    await page.evaluate(
      () =>
        document.querySelector<HTMLElement>("details")!.offsetHeight ===
        document.querySelector<HTMLElement>("summary")!.offsetHeight,
    ),
  ).toBe(true);
});

test("a row emptied out of a departed holder is let go", async ({
  browserName,
  watchedBrowser,
}) => {
  test.skip(browserName !== "chromium", "reads Chromium's DevTools protocol");
  const bundle = buildSync({
    entryPoints: [path.join(REPO_ROOT, "tests", "in_page", "watch_runtime.js")],
    bundle: true,
    write: false,
    tsconfig: path.join(REPO_ROOT, "browser", "types", "tsconfig.paths.json"),
    define: { SURVEY_SHIFTS: "false" },
  });
  const initScript = [
    fs.readFileSync(path.join(REPO_ROOT, "tests", "watch_platform.js"), "utf8"),
    fs.readFileSync(path.join(REPO_ROOT, "tests", "input_work_watch.js"), "utf8"),
    bundle.outputFiles[0]!.text,
  ].join("\n");

  const context = await watchedBrowser.unwatched.newContext();
  try {
    const page = await context.newPage();
    await page.exposeBinding("__leafWatchFinding", () => {});
    await page.addInitScript(initScript);
    await openDoc(
      page,
      '<!doctype html><body style="margin:0"><div id="holder"><div id="row" style="display:flex;width:300px">' +
        '<button id="pick" style="height:24px">Pick</button></div></div><button id="go">Go</button><script>' +
        "document.getElementById('go').addEventListener('click', () => { const h = document.getElementById('holder'), r = document.getElementById('row');" +
        " window.left = [r, r.firstElementChild].map((each) => new WeakRef(each)); h.remove(); queueMicrotask(() => r.remove()); });</script>",
    );
    await page.locator("#go").click();
    await oneFrame(page);
    await page.evaluate(() => (window as WatchWindow).lfSwapsJudged?.());
    const cdp = await context.newCDPSession(page);
    try {
      await cdp.send("HeapProfiler.collectGarbage");
      expect(
        await page.evaluate(() =>
          (window as unknown as { left: Array<WeakRef<Element>> }).left.map(
            (e) => e.deref() === undefined,
          ),
        ),
      ).toEqual([true, true]);
    } finally {
      await cdp.detach();
    }
  } finally {
    await context.close();
  }
});
