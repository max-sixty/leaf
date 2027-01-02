/** Code-block copy controls, block-control placement across resize and scroll,
 *  syntax highlighting across plain blocks, widgets, and diffs, and shift-free
 *  code coloring. */
import type { Page } from "playwright/test";
import type * as RenderedWords from "../../../in_page/rendered_words.ts";
import { expectOpenThreads, reviseSource } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  allowClipboard,
  openPage,
  rendered,
  resized,
  select,
  told,
} from "../../harness/waits.ts";
import {
  CODE_PAGE,
  DIFF_PAGE,
  focusInPage,
  pageWordsInPage,
  readSyntaxHighlights,
  renderAnchors,
  strandedQuotes,
  waitForDiffRendered,
} from "./helpers.ts";
import { escapeHtml } from "../../harness/pages.ts";

test.use({ watchShifts: false });

const renderedWords = inPage<typeof RenderedWords>("tests/in_page/rendered_words.js");

const BLOCK_CONTROLS_PAGE = leafPage(
  "Block controls",
  '<section id="intro"><h2 id="intro-h">Introduction to the long section</h2>' +
    Array.from(
      { length: 6 },
      (_, n) =>
        `<p>Words of paragraph ${n}, long enough to wrap on a narrow window.</p>`,
    ).join("") +
    '<pre id="code"><code>echo one\necho two\necho three</code></pre>' +
    Array.from({ length: 40 }, (_, n) => `<p>More words ${n}.</p>`).join("") +
    "</section>",
);

async function checkControlPlaced(
  page: Page,
  target: "copy" | "link",
  resizeWidth?: number,
): Promise<boolean> {
  const immediate = await page.evaluate(
    ([kind, waitForResize]: readonly ["copy" | "link", boolean]) => {
      const placed = () => {
        if (kind === "copy") {
          const button = document.querySelector(".lf-chrome .lf-code-copy");
          const pre = document.getElementById("code");
          if (!button || !pre) return false;
          const c = button.getBoundingClientRect();
          const p = pre.getBoundingClientRect();
          return (
            c.width > 0 &&
            c.right <= p.right &&
            c.right >= p.right - 2 * c.width &&
            c.top >= p.top &&
            c.top <= p.top + c.height
          );
        }
        const link = [...document.querySelectorAll(".lf-chrome .lf-heading-link")].find(
          (node) => getComputedStyle(node).opacity === "1",
        );
        const heading = document.getElementById("intro-h");
        if (!link || !heading) return false;
        const l = link.getBoundingClientRect();
        const h = heading.getBoundingClientRect();
        return (
          l.bottom > h.top - 1 &&
          l.top < h.bottom + 1 &&
          l.left < h.right &&
          l.right > h.left - 2 * l.width
        );
      };
      if (!waitForResize) return placed();
      const win = window as Window & { lfPlaced?: boolean | undefined };
      win.lfPlaced = undefined;
      addEventListener(
        "resize",
        () =>
          requestAnimationFrame(() => {
            win.lfPlaced = placed();
          }),
        { once: true },
      );
      return false;
    },
    [target, resizeWidth !== undefined] as const,
  );
  if (resizeWidth === undefined) return immediate;
  await page.setViewportSize({ width: resizeWidth, height: 800 });
  await page.waitForFunction(
    () => (window as Window & { lfPlaced?: boolean }).lfPlaced !== undefined,
  );
  return page.evaluate(() =>
    Boolean((window as Window & { lfPlaced?: boolean }).lfPlaced),
  );
}

test("code copy visibility, Tab return, gloss beside code, and mark sizing", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Code controls",
      '<h1 id="destination">Destination</h1>' +
        '<section id="part"><h2 id="part-h">Part</h2>' +
        '<pre id="source"><code>See <a id="code-link" href="#destination">details</a></code></pre>' +
        '<pre id="tab-source"><code>echo hello</code></pre>' +
        '<a id="after" href="#part">After</a></section>' +
        '<pre id="other"><code>Another block.</code></pre>' +
        '<pre id="glossed"><code>run()</code> ' +
        "<lf-gloss>term<span popover>a word</span></lf-gloss></pre>" +
        '<pre id="compact" style="font-size:12.5px;line-height:19px;padding:7px 10px"><code>echo hello</code></pre>' +
        '<pre id="tall" style="line-height:40px"><code>echo tall</code></pre>',
    ),
  );
  await openPage(page, served.baseUrl);
  await allowClipboard(page.context());
  const controls = page.locator(".lf-chrome .lf-code-copy");

  await test.step("copy shows only while hovered or focused and nested link keeps Enter", async () => {
    await rendered(page);
    await expect(controls).toHaveCount(0);
    await page.locator("#source").hover();
    await expect(controls).toHaveCount(1);
    await controls.first().hover();
    await expect(controls).toHaveCount(1);
    await expect(controls.first()).toHaveCSS("opacity", "1");
    await page.mouse.move(2, 300);
    await expect(controls).toHaveCount(0);
    await page.locator("#source").focus();
    await expect(controls).toHaveCount(1);
    await page.keyboard.press("Tab");
    await expect(page.locator("#code-link")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#destination$/);
    await focusInPage.call("releaseFocus", page);
    await page.mouse.move(2, 2);
    await expect(controls).toHaveCount(0);
  });

  await test.step("code copy is a mark sized identically across compact and tall blocks", async () => {
    const [mark, floor] = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return [
        Number.parseFloat(root.getPropertyValue("--lf-mark-size")),
        Number.parseFloat(root.getPropertyValue("--lf-target-min")),
      ] as const;
    });
    for (const block of ["#compact", "#tall"]) {
      await page.locator(block).hover();
      await expect(controls).toBeVisible();
      const box = await controls.evaluate((el) => el.getBoundingClientRect().toJSON());
      expect([box.width, box.height]).toEqual([mark + 4, mark + 4]);
      const reach = await controls.evaluate((el) =>
        Number.parseFloat(getComputedStyle(el, "::after").height),
      );
      expect(reach).toBeGreaterThanOrEqual(floor);
    }
    await page.mouse.move(2, 2);
    await expect(controls).toHaveCount(0);
  });

  await test.step("Tab from pressed code copy or heading link returns to its block", async () => {
    await page.locator("#tab-source").hover();
    await controls.click();
    await expect(controls).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator("#tab-source")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator("#after")).toBeFocused();

    await page.locator("#part-h").hover({ position: { x: 30, y: 5 } });
    const headingLink = page.locator(".lf-chrome .lf-heading-link");
    await headingLink.click();
    await expect(headingLink).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.locator("#part-h")).toBeFocused();
    await focusInPage.call("releaseFocus", page);
    await page.mouse.move(2, 2);
    await expect(controls).toHaveCount(0);
  });

  await test.step("a code block holding a widget beside its code copies its code", async () => {
    await page.locator("#glossed").hover();
    await expect(controls).toBeVisible();
    await controls.click();
    await expect(controls).toHaveAccessibleName("Code copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("run()");
  });
});

test("revisions removing or restoring code update copy and Tab stop while keeping !important anchor-name", async ({
  page,
  serve,
}) => {
  const important =
    '<pre id="important" style="color: inherit; anchor-name: --mine !important">' +
    "<code>important()</code></pre>";
  const wide = "wide-source-".repeat(30);
  const renderBody = (stopCoded: boolean, wideCoded: boolean, words: string) =>
    leafPage(
      "Code revisions",
      `<pre id="stop" tabindex="0">${stopCoded ? "<code>restored()</code>" : "restored()"}</pre>` +
        `${important}<p id="note">${words}</p>` +
        `<button id="before">Before</button>` +
        `<pre id="overflow" style="white-space: pre">${wideCoded ? `<code>${wide}</code>` : wide}</pre>`,
    );

  const served = await serve(renderBody(true, true, "One."));
  await openPage(page, served.baseUrl);
  await allowClipboard(page.context());
  const copy = page.locator(".lf-chrome .lf-code-copy");

  await test.step("copy comes back when a revision restores a focused block's code", async () => {
    const stop = page.locator("#stop");
    await stop.focus();
    await expect(copy).toBeVisible();
    await reviseSource(served, renderBody(false, true, "Two."));
    await expect(stop.locator("code")).toHaveCount(0);
    await reviseSource(served, renderBody(true, true, "Three."));
    await expect(stop.locator("code")).toHaveCount(1);
    await expect(stop).toBeFocused();
    await stop.hover();
    await expect(copy).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(copy).toHaveAccessibleName("Code copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "restored()",
    );
    await focusInPage.call("releaseFocus", page);
    await page.mouse.move(2, 2);
    await expect(copy).toHaveCount(0);
  });

  await test.step("copy stands by a block whose own style names it !important across revisions", async () => {
    const pre = page.locator("#important");
    expect(
      await pre.evaluate(({ style }) =>
        Array.from(style, (name) => [
          name,
          style.getPropertyValue(name),
          style.getPropertyPriority(name),
        ]),
      ),
    ).toEqual([
      ["color", "inherit", ""],
      ["anchor-name", "--mine", "important"],
    ]);
    expect(await pre.evaluate((e) => getComputedStyle(e).anchorName)).toBe("--mine");
    await pre.hover();
    await expect(copy).toBeVisible();
    const box = (await pre.boundingBox())!;
    const face = (await copy.boundingBox())!;
    expect(face.y).toBeGreaterThanOrEqual(box.y);
    expect(face.y).toBeLessThan(box.y + box.height);
  });

  await test.step("a revision taking code out of a block releases its stop while keeping overflow reachable", async () => {
    const pre = page.locator("#overflow");
    await pre.hover();
    await expect(copy).toHaveCount(1);
    await expect(pre).toHaveAttribute("tabindex", "0");
    expect(await pre.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await reviseSource(served, renderBody(true, false, "Four."));
    await expect(pre).not.toHaveAttribute("tabindex", "0");
    await expect(pre).not.toHaveAttribute("data-lf-lent-reach-stop", "");
    await page.mouse.move(2, 2);
    await pre.hover();
    await expect(copy).toHaveCount(0);
    expect(await pre.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await page.locator("#before").focus();
    await page.keyboard.press("Tab");
    await expect(pre).toBeFocused();
  });
});

test("a pointer reaches a block control whatever the page names the block", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Own names",
      '<section id="part"><h2 id="scoped">Scoped</h2><p>Words.</p>' +
        '<pre id="unnamed"><code>unnamed()</code></pre></section>',
      {
        head:
          "<style>section { anchor-scope: --h; } h2 { anchor-name: --h; }" +
          " pre { anchor-name: none; }</style>",
      },
    ),
  );
  await openPage(page, served.baseUrl);
  await allowClipboard(page.context());
  for (const [block, control] of [
    ["#unnamed", ".lf-chrome .lf-code-copy"],
    ["#scoped", ".lf-chrome .lf-heading-link"],
  ] as const) {
    const element = page.locator(block);
    await element.hover({ position: { x: 30, y: 5 } });
    const face = page.locator(control);
    await expect(face).toBeVisible();
    const box = (await element.boundingBox())!;
    const at = (await face.boundingBox())!;
    expect(at.y).toBeGreaterThanOrEqual(box.y - at.height);
    expect(at.y).toBeLessThanOrEqual(box.y + box.height);
    await face.click();
    await expect(face).toHaveAccessibleName(/copied/);
  }
  expect(
    await page.locator("#scoped").evaluate((e) => getComputedStyle(e).anchorName),
  ).toContain("--h");
});

test("a page of many code blocks draws copy only for the block pointed at", async ({
  page,
  serve,
}) => {
  const blocks = Array.from(
    { length: 60 },
    (_, i) => `<p>Example ${i}</p><pre id="b${i}"><code>code ${i}</code></pre>`,
  ).join("");
  const served = await serve(leafPage("Many code blocks", blocks));
  await openPage(page, served.baseUrl);
  const controls = page.locator(".lf-chrome .lf-code-copy");
  await rendered(page);
  await expect(controls).toHaveCount(0);
  const block = page.locator("#b30");
  await block.scrollIntoViewIfNeeded();
  await block.hover();
  await expect(controls).toHaveCount(1);
  await expect(controls).toBeVisible();
  const box = (await block.boundingBox())!;
  const face = (await controls.boundingBox())!;
  expect(face.x).toBeGreaterThan(box.x);
  expect(face.x + face.width).toBeLessThanOrEqual(box.x + box.width);
  expect(face.y).toBeGreaterThanOrEqual(box.y);
  expect(face.y).toBeLessThan(box.y + box.height);
});

test("hidden code blocks are not read until they show and copy follows hide, resize, and reveal", async ({
  page,
  serve,
}) => {
  const extra = Array.from(
    { length: 99 },
    (_, i) => `<pre><code>example ${i}</code></pre>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Hidden blocks",
      '<h1>Arrivals</h1><div id="slots">' +
        '<section hidden="until-found"><pre data-hidden-probe><code>tab</code></pre></section>' +
        '<details id="probe-details"><summary>Probe</summary>' +
        "<pre data-hidden-probe><code>details</code></pre></details></div>" +
        '<details id="fold-holder"><summary>Code disclosure</summary>' +
        `<pre id="source-disclosure"><code>copy this source</code></pre>${extra}</details>` +
        '<lf-tabs id="views">' +
        '<lf-tab id="overview" label="Overview"><p id="intro">Overview</p></lf-tab>' +
        `<lf-tab id="code" label="Code"><pre id="source-tab"><code>copy this source</code></pre>${extra}</lf-tab>` +
        "</lf-tabs>",
    ),
  );
  await openPage(page, served.baseUrl);
  await allowClipboard(page.context());
  const controls = page.locator(".lf-chrome .lf-code-copy");

  await test.step("hidden blocks are not measured on resize until revealed", async () => {
    await rendered(page);
    await page.evaluate(() => {
      const win = window as Window & { hiddenCodeReads?: string[] };
      win.hiddenCodeReads = [];
      const rect = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = function (...args) {
        if (this.matches("pre[data-hidden-probe]")) win.hiddenCodeReads!.push("rect");
        return rect.apply(this, args);
      };
      const computed = window.getComputedStyle;
      window.getComputedStyle = function (node, ...args) {
        if (node instanceof Element && node.matches("pre[data-hidden-probe]")) {
          win.hiddenCodeReads!.push("style");
        }
        return computed.call(this, node, ...args);
      };
    });
    await resized(page, 1100, 800);
    await rendered(page);
    expect(
      await page.evaluate(
        () => (window as Window & { hiddenCodeReads?: string[] }).hiddenCodeReads,
      ),
    ).toEqual([]);
    await page
      .locator("#slots section")
      .evaluate((node) => node.removeAttribute("hidden"));
    await page.locator("#probe-details summary").click();
    await page.keyboard.press("Tab");
    const pre = page.locator("#probe-details pre");
    await expect(pre).toBeFocused();
    await expect(pre).toHaveAttribute("aria-keyshortcuts", /\bEnter\b/);
    await page.keyboard.press("Enter");
    await expect(controls).toHaveAccessibleName("Code copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("details");
    await page.locator("#probe-details summary").click();
    await page.mouse.move(2, 2);
  });

  for (const holder of ["disclosure", "tab"] as const) {
    await test.step(`copy leaves the window with its hidden source (${holder})`, async () => {
      await resized(page, 1200, 900);
      const source = page.locator(`#source-${holder}`);
      await expect(source).toBeHidden();
      await rendered(page);
      await expect(controls).toHaveCount(0);

      const opener =
        holder === "disclosure"
          ? page.locator("#fold-holder > summary")
          : page.getByRole("tab", { name: "Code", exact: true });
      const closer =
        holder === "disclosure"
          ? opener
          : page.getByRole("tab", { name: "Overview", exact: true });

      await opener.click();
      await rendered(page);
      await expect(source).toBeVisible();
      await source.hover();
      await expect(controls).toHaveCount(1);
      const button = controls.first();
      await expect(button).toBeInViewport();
      await button.click();
      await expect(button).toHaveAccessibleName("Code copied");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        "copy this source",
      );

      await closer.click();
      await rendered(page);
      await expect(source).toBeHidden();
      await expect(controls).toHaveCount(0);

      await resized(page, 1440, 900);
      await opener.click();
      await rendered(page);
      await page.evaluate(() => navigator.clipboard.writeText("cleared"));
      await source.hover();
      await expect(button).toBeInViewport();
      await expect(button).toHaveAccessibleName("Copy code");
      await button.click();
      await expect(button).toHaveAccessibleName("Code copied");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        "copy this source",
      );
      await closer.click();
      await rendered(page);
    });
  }
});

test("block controls place in the resize frame and follow smooth scroll each frame", async ({
  page,
  serve,
}) => {
  const served = await serve(BLOCK_CONTROLS_PAGE);
  await openPage(page, served.url);

  await test.step("window resize places block controls in the first drawn frame", async () => {
    await resized(page, 1280, 800);
    const code = (await page.locator("#code").boundingBox())!;
    await page.mouse.move(code.x + 40, code.y + code.height / 2);
    await expect(page.locator(".lf-chrome .lf-code-copy")).toBeVisible();
    await rendered(page);
    expect(await checkControlPlaced(page, "copy")).toBe(true);
    expect(await checkControlPlaced(page, "copy", 1000)).toBe(true);

    const heading = (await page.locator("#intro-h").boundingBox())!;
    await page.mouse.move(heading.x + 30, heading.y + heading.height / 2);
    await expect.poll(() => checkControlPlaced(page, "link")).toBe(true);
    await rendered(page);
    expect(await checkControlPlaced(page, "link", 900)).toBe(true);
  });

  await test.step("copy follows its block each frame of a smooth scroll", async () => {
    await resized(page, 1280, 600);
    await page.locator("#code").scrollIntoViewIfNeeded();
    await page.locator("#code").focus();
    await expect(page.locator(".lf-chrome .lf-code-copy")).toBeVisible();
    await rendered(page);
    const offsets = await page.evaluate(async () => {
      const block = document.getElementById("code")!;
      const gap = () => {
        const c = document
          .querySelector(".lf-chrome .lf-code-copy")!
          .getBoundingClientRect();
        const p = block.getBoundingClientRect();
        return [Math.round(p.right - c.right), Math.round(c.top - p.top)] as const;
      };
      const before = gap();
      const top = block.getBoundingClientRect().top;
      let scrolling = true;
      addEventListener(
        "scrollend",
        () => {
          scrolling = false;
        },
        { once: true },
      );
      document.scrollingElement!.scrollBy({ top: 200, behavior: "smooth" });
      const seen: Array<readonly [number, number]> = [];
      while (scrolling) {
        await new Promise<void>((painted) =>
          requestAnimationFrame(() => setTimeout(painted, 0)),
        );
        seen.push(gap());
      }
      await new Promise<void>((painted) => requestAnimationFrame(() => painted()));
      seen.push(gap());
      return { before, seen, moved: top - block.getBoundingClientRect().top };
    });
    expect(offsets.moved).toBeGreaterThan(100);
    expect(offsets.seen.length).toBeGreaterThan(2);
    expect(
      offsets.seen.every(
        (g) => g[0] === offsets.before[0] && g[1] === offsets.before[1],
      ),
    ).toBe(true);
  });
});

test("code coloring keeps each block's words and annotations", async ({
  page,
  serve,
}) => {
  const sources = {
    js: ["javascript", 'const value = "leaf"; // keep the source\n'],
    sh: ["bash", 'leaf page check "$PAGE" --render\n'],
  } as const;
  const blocks = Object.entries(sources)
    .flatMap(([alias, [name, source]]) =>
      [alias, name].map(
        (label) =>
          `<pre id="${label}"><code class="language-${label}">${escapeHtml(source)}</code></pre>`,
      ),
    )
    .join("");
  const served = await serve(
    leafPage(
      "Code coloring",
      blocks +
        '<pre id="marked"><code class="language-python">' +
        '<span id="target"></span>de<mark id="annotation">f load(path):\n' +
        '    return "rea</mark>d"</code></pre>' +
        '<pre id="lines"><code class="language-python">' +
        '<span class="line">def load(path):</span>\n' +
        '<span class="line">    return "read"</span></code></pre>' +
        '<pre id="breaks"><code class="language-python">' +
        'def load(path):<br>    return "read"</code></pre>' +
        '<pre id="later"><code class="language-python">x = 1</code></pre>',
    ),
  );
  await openPage(page, served.url);

  await test.step("language aliases", async () => {
    for (const [alias, [name, source]] of Object.entries(sources)) {
      const short = page.locator(`#${alias} code`);
      const full = page.locator(`#${name} code`);
      await expect(short).toHaveAttribute("data-lf-syntax", name);
      expect(await short.textContent()).toBe(source);
      expect(await full.textContent()).toBe(source);
      const painted = (await readSyntaxHighlights(short)).map((t) => [t.text, t.color]);
      expect(new Set(painted.map(([, c]) => c)).size).toBeGreaterThan(1);
      expect(painted).toEqual(
        (await readSyntaxHighlights(full)).map((t) => [t.text, t.color]),
      );
    }
  });

  await test.step("inline annotations", async () => {
    const marked = page.locator("#marked code");
    await expect(marked).toHaveAttribute("data-lf-syntax", "python");
    await expect(page.locator("#lines code")).toHaveAttribute(
      "data-lf-syntax",
      "python",
    );
    await expect(page.locator("#target")).toBeEmpty();
    expect(await marked.textContent()).toBe('def load(path):\n    return "read"');
    const markedTokens = await readSyntaxHighlights(marked);
    expect(
      markedTokens.some((t) => t.text === '"rea' && t.style === "var(--lf-syn-string)"),
    ).toBe(true);
    expect(
      markedTokens.some((t) => t.text === 'd"' && t.style === "var(--lf-syn-string)"),
    ).toBe(true);
    expect(
      (await readSyntaxHighlights(page.locator("#lines .line").first())).length,
    ).toBeGreaterThan(0);
    expect(await renderAnchors.call("redressAs", marked, "javascript")).toEqual({
      nodesKept: true,
      marked: 'f load(path):\n    return "rea',
      named: "javascript",
      repainted: true,
      repeatKept: true,
    });
    expect(
      await page.locator("#breaks code").getAttribute("data-lf-syntax"),
    ).toBeNull();
    expect(await readSyntaxHighlights(page.locator("#breaks code"))).toEqual([]);
  });

  await test.step("a block rewritten while it is colored", async () => {
    await expect(page.locator("#later code")).toHaveAttribute(
      "data-lf-syntax",
      "python",
    );
    expect(
      (await readSyntaxHighlights(page.locator("#later code"))).length,
    ).toBeGreaterThan(0);
    expect(
      await renderAnchors.call("dressWhileRewritten", page.locator("#later")),
    ).toBe("new = 2");
    const rewrittenTokens = await readSyntaxHighlights(page.locator("#rewritten code"));
    expect(rewrittenTokens.some((t) => t.text === "2")).toBe(true);
    expect(rewrittenTokens.some((t) => t.text === "1")).toBe(false);
  });
});

test.describe("shift-free code coloring", () => {
  test.use({ watchShifts: true });

  test("code is colored without a word moving", async ({ page, serve }) => {
    const served = await serve(CODE_PAGE);
    await openPage(page, served.url);
    await expect(page.locator("#walk-code .lf-code-line")).toHaveCount(4);

    const plainTokens = (
      await readSyntaxHighlights(page.locator("#walk > pre > code"))
    ).map((t) => [t.style, t.text]);
    const spans = await page.evaluate(() => {
      const spansAt = (node: Element) =>
        [...node.querySelectorAll<HTMLElement>("[data-lf-syn]")].map((e) => [
          e.style.color,
          e.textContent,
          getComputedStyle(e).fontStyle,
        ]);
      return {
        widget: spansAt(document.querySelector("#walk-code")!),
        undeclared: spansAt(document.querySelector("#plain-code")!),
      };
    });
    expect(spans.widget).toContainEqual(["var(--lf-syn-keyword)", "def", "normal"]);
    expect(spans.widget).toContainEqual(["var(--lf-syn-name)", "bucket_key", "normal"]);
    const widgetColors = new Set(spans.widget.map(([c]) => c));
    for (const expected of [
      "var(--lf-syn-keyword)",
      "var(--lf-syn-string)",
      "var(--lf-syn-name)",
    ]) {
      expect(widgetColors.has(expected)).toBe(true);
    }
    expect(plainTokens).toContainEqual([
      "var(--lf-syn-comment)",
      "# apply the migration, then run the marked suite",
    ]);
    expect(spans.undeclared).toEqual([]);

    expect(
      await page.evaluate(
        () => document.querySelector("#walk > pre > code")!.textContent,
      ),
    ).toBe(
      "# apply the migration, then run the marked suite\ncd gateway && alembic upgrade head",
    );
    const lines = page.locator("#walk-code .lf-code-line");
    expect(
      await lines.evaluateAll((rows) =>
        rows
          .map((l) =>
            [...l.childNodes]
              .filter((n) => !(n.nodeType === 1 && (n as HTMLElement).dataset["lfGen"]))
              .map((n) => n.textContent)
              .join(""),
          )
          .join(""),
      ),
    ).toBe(
      'def bucket_key(request):\n    if request.token:\n        return f"tok:{request.token.id}"\n    return "anon"\n',
    );
    expect(await lines.nth(1).ariaSnapshot()).toContain("highlighted");
    await expect(page.locator("#walk-code .lf-quiet")).toHaveCount(1);

    const appearance = await page.evaluate(() => {
      const root = document.querySelector("#walk-code")!;
      const block = root.querySelector(".lf-code-source")!;
      const line = root.querySelector(".lf-code-line")!;
      const note = root.querySelector(".lf-code-note")!;
      const noteStyle = getComputedStyle(note);
      const card = getComputedStyle(note, "::before");
      const cardProbe = document.createElement("div");
      cardProbe.style.background = "var(--lf-card)";
      document.querySelector("main")!.append(cardProbe);
      const cardColor = getComputedStyle(cardProbe).backgroundColor;
      cardProbe.remove();
      const blockRect = root.getBoundingClientRect();
      const noteRect = note.getBoundingClientRect();
      return {
        pageColor: getComputedStyle(document.body).backgroundColor,
        cardColor,
        blockColor: getComputedStyle(block).backgroundColor,
        blockImage: getComputedStyle(block).backgroundImage,
        gutterColor: getComputedStyle(line, "::before").backgroundColor,
        noteCardColor: card.backgroundColor,
        cardBorder: card.borderTopWidth,
        cardRadius: card.borderTopLeftRadius,
        noteFont: noteStyle.fontFamily.replaceAll('"', ""),
        noteSize: Number.parseFloat(noteStyle.fontSize),
        codeSize: Number.parseFloat(getComputedStyle(line).fontSize),
        sansFont: getComputedStyle(document.documentElement)
          .getPropertyValue("--lf-sans")
          .trim()
          .replaceAll(/\s+/g, " ")
          .replaceAll('"', ""),
        noteInset: {
          left:
            noteRect.left -
            Number.parseFloat(noteStyle.marginInlineStart) -
            blockRect.left,
          right: blockRect.right - noteRect.right,
        },
      };
    });
    expect(appearance.blockColor).toBe(appearance.cardColor);
    expect(appearance.blockColor).not.toBe(appearance.pageColor);
    expect(appearance.gutterColor).not.toBe(appearance.blockColor);
    expect(appearance.blockImage).toContain(appearance.gutterColor);
    expect(appearance.noteCardColor).toBe(appearance.gutterColor);
    expect(appearance.cardBorder).toBe("1px");
    expect(appearance.cardRadius).not.toBe("0px");
    expect(appearance.noteFont).toBe(appearance.sansFont);
    expect(appearance.noteSize).toBeLessThan(appearance.codeSize);
    expect(Math.abs(appearance.noteInset.left - 1)).toBeLessThanOrEqual(0.1);
    expect(appearance.noteInset.right).toBeGreaterThanOrEqual(1);

    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: "does prod want --sql here?",
      anchor: {
        element: "walk",
        quote: "alembic upgrade head",
        prefix: "on, then run the marked suite cd gateway &&",
        suffix: "",
      },
    });
    await told(page);
    await expectOpenThreads(page, 1);
    expect(await strandedQuotes(page)).toEqual([]);
    await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
    expect(
      await page.evaluate(() =>
        [...CSS.highlights.get("lf-mark")!.values()].map((r) => r.toString()).join(""),
      ),
    ).toBe("alembic upgrade head");
  });
});

test("shell commands share colors in plain code, widgets, and diffs", async ({
  page,
  serve,
}) => {
  const source = 'leaf page check "$OUTPUT" --render && cat ./review # inspect\n';
  const served = await serve(
    leafPage(
      "shell",
      `<h1 id="t">Shell commands</h1>
<pre id="shell-plain"><code class="language-bash">${escapeHtml(source)}</code></pre>
<lf-code id="shell-widget"><pre><code class="language-bash">${escapeHtml(source)}</code></pre></lf-code>
<lf-diff id="shell-diff"><pre>diff --git a/check.sh b/check.sh
--- a/check.sh
+++ b/check.sh
@@ -1 +1 @@
-leaf page check ./review
+${escapeHtml(source)}</pre></lf-diff>
<pre id="known"><code class="language-python">x = 1</code></pre>
<pre id="unknown"><code class="language-pythn">y = 2</code></pre>`,
    ),
  );
  await openPage(page, served.url);
  await expect(page.locator("#known code")).toHaveAttribute("data-lf-syntax", "python");
  expect(await page.locator("#unknown code").getAttribute("data-lf-syntax")).toBeNull();
  expect(await page.locator("#unknown code").textContent()).toBe("y = 2");

  const plainTokens = await readSyntaxHighlights(page.locator("#shell-plain code"));
  const unknownTokens = await readSyntaxHighlights(page.locator("#unknown code"));
  expect(unknownTokens).toEqual([]);
  const spans = await page.evaluate(() => {
    const read = (node: Element) =>
      [...node.querySelectorAll<HTMLElement>("[data-lf-syn]")].map((token) => ({
        style: token.style.color,
        text: token.textContent ?? "",
        color: getComputedStyle(token).color,
        fontStyle: getComputedStyle(token).fontStyle,
      }));
    const diff = document.querySelector(
      '#shell-diff [data-line][data-line-type="change-addition"]',
    )!;
    return {
      widget: read(document.querySelector("#shell-widget")!),
      source: document.querySelector("#shell-plain code")!.textContent,
      diffSource: diff.textContent,
    };
  });
  expect(spans.source).toBe(source);
  expect(spans.diffSource).toBe(source.trimEnd());

  const added = page.locator(
    '#shell-diff [data-line][data-line-type="change-addition"]',
  );
  await expect.poll(() => readSyntaxHighlights(added)).not.toHaveLength(0);
  const bySurface = {
    plain: plainTokens,
    widget: spans.widget,
    diff: await readSyntaxHighlights(added),
  };
  const plainPalette = new Set(plainTokens.map((t) => t.color));
  for (const tokens of Object.values(bySurface)) {
    for (const [color, text] of [
      ["name", "leaf"],
      ["keyword", "--render"],
      ["type", "$OUTPUT"],
    ] as const) {
      expect(
        tokens.some(
          (t) => t.style === `var(--lf-syn-${color})` && t.text.includes(text),
        ),
      ).toBe(true);
    }
    expect(
      tokens.some((t) => t.style === "var(--lf-syn-string)" && t.text.includes("page")),
    ).toBe(true);
    expect(
      tokens
        .filter((t) => t.style === "var(--lf-syn-comment)" && t.fontStyle === "normal")
        .map((t) => t.text)
        .join("")
        .trim(),
    ).toBe("# inspect");
    expect(new Set(tokens.map((t) => t.color))).toEqual(plainPalette);
  }

  const inherited = await page.evaluate(() =>
    (window as Window & { lfUnwatched<T>(fn: () => T): T }).lfUnwatched(() => {
      const holders = ["#shell-plain code", "#shell-diff"].map((selector) => {
        const root = document.querySelector(selector)!;
        return [...CSS.highlights.get("lf-syntax-syn-name")!].find(
          (r) =>
            root.contains(r.startContainer) &&
            (r.startContainer as Text).data.slice(r.startOffset, r.endOffset) ===
              "leaf",
        )!.startContainer.parentElement!;
      });
      const token = [
        ...document.querySelector("#shell-widget")!.querySelectorAll("[data-lf-syn]"),
      ].find(({ textContent }) => textContent === "leaf")!;
      const readAll = () => [
        ...holders.map(
          (holder) => getComputedStyle(holder, "::highlight(lf-syntax-syn-name)").color,
        ),
        getComputedStyle(token).color,
      ];
      const before = readAll();
      document.documentElement.style.setProperty("--lf-syn-name", "#a12345");
      return {
        before,
        after: readAll(),
        connected: [...holders, token].every((holder) => holder.isConnected),
      };
    }),
  );
  expect(inherited.connected).toBe(true);
  expect(inherited.after).toEqual([
    "rgb(161, 35, 69)",
    "rgb(161, 35, 69)",
    "rgb(161, 35, 69)",
  ]);
  expect(inherited.before.every((c) => c !== "rgb(161, 35, 69)")).toBe(true);
});

test("a diff is colored by each file's own path, marks inline word edits selectively, and can start collapsed", async ({
  page,
  serve,
}) => {
  const mostlyRewritten = `<lf-diff id="rewritten"><pre>
diff --git a/notes.md b/notes.md
--- a/notes.md
+++ b/notes.md
@@ -1,4 +1,4 @@
 Release steps:
-1. Run the test suite.
-2. Tell the team the build is ready.
+1. Run the full test suite.
+2. Tag the commit and push the tag.
 3. Close the milestone.
</pre></lf-diff>`;
  const collapsedCopy = DIFF_PAGE.slice(
    DIFF_PAGE.indexOf('<lf-diff id="patch">'),
    DIFF_PAGE.indexOf("</lf-diff>") + "</lf-diff>".length,
  ).replace(
    '<lf-diff id="patch"><pre>',
    '<lf-diff id="collapsed-patch" collapsed><pre>',
  );

  const served = await serve(
    DIFF_PAGE.replace("</main>", `${mostlyRewritten}\n${collapsedCopy}\n</main>`),
  );
  await openPage(page, served.url);
  await waitForDiffRendered(page);

  await test.step("each file renders in its own language, keeps indicators unselectable, and holds scheme contrast", async () => {
    await expect
      .poll(() => readSyntaxHighlights(page.locator("#patch")))
      .not.toHaveLength(0);
    const inks = new Map<string, [string, string, string][]>();
    for (const line of await page.locator("#patch [data-line]").all())
      inks.set(
        (await line.getAttribute("data-lf-item"))!,
        (await readSyntaxHighlights(line)).map((t) => [t.style, t.text, t.fontStyle]),
      );
    const files = await page.evaluate(() =>
      [...document.querySelectorAll("#patch details")].map((d) => {
        const p = d.querySelector(".lf-diff-path")!;
        const stat = d.querySelector<HTMLElement>(".lf-diff-stat")!;
        const marker = getComputedStyle(d.querySelector("summary")!, "::before");
        return {
          path: p.textContent ?? "",
          statGenerated: stat.dataset["lfGen"] === "1",
          disclosure:
            marker.maskImage.includes("svg") &&
            marker.rotate === ((d as HTMLDetailsElement).open ? "90deg" : "none"),
          summaryAligned:
            Math.abs(p.getBoundingClientRect().top - stat.getBoundingClientRect().top) <
            1,
          lines: [...d.querySelectorAll<HTMLElement>("[data-line]")].map((l) => ({
            kind: l.dataset["lineType"] ?? "",
            text: l.textContent ?? "",
            indicator: getComputedStyle(l, "::before").content,
            indicatorSelect: getComputedStyle(l, "::before").userSelect,
            item: l.dataset["lfItem"]!,
          })),
          separators: [...d.querySelectorAll("[data-separator]")].map((s) =>
            (s.textContent ?? "").trim(),
          ),
          numbers: [...d.querySelectorAll<HTMLElement>(".lf-diff-line-comment")].map(
            (n) => ({
              text: n.textContent ?? "",
              chrome: n.classList.contains("lf-ui"),
              generated: n.dataset["lfGen"] === "1",
              label: n.getAttribute("aria-label") ?? "",
              userSelect: getComputedStyle(n).userSelect,
              face: [getComputedStyle(n).fontFamily, getComputedStyle(n).fontSize],
            }),
          ),
          code: [
            getComputedStyle(d.querySelector("code[data-code]")!).fontFamily,
            getComputedStyle(d.querySelector("code[data-code]")!).fontSize,
          ],
        };
      }),
    );
    const byPath = Object.fromEntries(
      files.map((f) => [
        f.path,
        f.lines.map((l) => ({ ...l, colors: inks.get(l.item) ?? [] })),
      ]),
    );
    expect(new Set(Object.keys(byPath))).toEqual(
      new Set(["gateway/limits.py", "gateway/config.yaml", "deploy/Dockerfile"]),
    );
    expect(files.every((f) => f.summaryAligned)).toBe(true);
    expect(files.every((f) => f.disclosure)).toBe(true);
    expect(files.every((f) => f.statGenerated)).toBe(true);
    expect(files.flatMap((f) => f.separators).length).toBeGreaterThan(0);
    const numbers = files.flatMap((f) => f.numbers);
    expect(numbers.length).toBeGreaterThan(0);
    expect(
      numbers.every(
        (n) =>
          /^\d+$/.test(n.text.replaceAll(" ", "")) &&
          n.chrome &&
          n.generated &&
          n.label.startsWith("Comment on ") &&
          n.userSelect === "none",
      ),
    ).toBe(true);
    expect(
      files.every((f) =>
        f.numbers.every((n) => JSON.stringify(n.face) === JSON.stringify(f.code)),
      ),
    ).toBe(true);

    const drawing = page.locator("#patch > [data-lf-gen]");
    const words = await renderAnchors.call("wordsDrawn", drawing);
    const said = await pageWordsInPage.call("says", drawing);
    const named = await pageWordsInPage.call("named", drawing);
    const stat = (await drawing.locator(".lf-diff-stat").first().textContent()) ?? "";
    const reading = await page.evaluate(() => {
      const dr = document.querySelector("#patch > [data-lf-gen]")!;
      const reference = document.createElement("pre");
      reference.textContent = "literal evidence";
      document.querySelector("main")!.append(reference);
      const renderedCode = dr.querySelector("code[data-code]")!;
      const leafFont = getComputedStyle(reference).fontFamily;
      const leafFontSize = getComputedStyle(reference).fontSize;
      const leafLineHeight = getComputedStyle(reference).lineHeight;
      const leafBackground = getComputedStyle(reference).backgroundColor;
      const cardProbe = document.createElement("div");
      cardProbe.style.background = "var(--lf-card)";
      document.querySelector("main")!.append(cardProbe);
      const cardBackground = getComputedStyle(cardProbe).backgroundColor;
      cardProbe.remove();
      const pageBackground = getComputedStyle(document.body).backgroundColor;
      reference.remove();
      return {
        separators: [...dr.querySelectorAll("[data-separator]")].map((s) =>
          (s.textContent ?? "").trim(),
        ),
        font: getComputedStyle(renderedCode).fontFamily,
        fontSize: getComputedStyle(renderedCode).fontSize,
        lineHeight: getComputedStyle(renderedCode).lineHeight,
        background: getComputedStyle(renderedCode.parentElement!).backgroundColor,
        leafFont,
        leafFontSize,
        leafLineHeight,
        leafBackground,
        backgroundIsTheCard: leafBackground === cardBackground,
        backgroundIsSeparateFromPage: leafBackground !== pageBackground,
      };
    });
    expect(words.length).toBeGreaterThan(0);
    expect(said).toContain("gateway/limits.py");
    expect(named).not.toContain("gateway/limits.py");
    expect(said).toContain(stat);
    expect(named).not.toContain(stat);
    expect(words.filter((w) => w.lineComment)).toEqual([]);
    expect(words.filter((w) => w.separator).length).toBeGreaterThan(0);
    expect(reading.separators.filter((s) => named.includes(s))).toEqual([]);
    // A patch's text says how many lines it leaves out, never that they are unchanged.
    expect(reading.separators.filter((s) => !/^\d+ more lines?$/.test(s))).toEqual([]);
    expect(reading.font).toBe(reading.leafFont);
    expect(reading.fontSize).toBe("13.5px");
    expect(reading.leafFontSize).toBe("13.5px");
    expect(reading.lineHeight).toBe("20px");
    expect(reading.leafLineHeight).toBe("20px");
    expect(reading.background).toBe(reading.leafBackground);
    expect(reading.backgroundIsTheCard).toBe(true);
    expect(reading.backgroundIsSeparateFromPage).toBe(true);

    const py = byPath["gateway/limits.py"]!;
    expect(
      py.some((l) =>
        l.colors.some(
          ([c, t, s]) => c === "var(--lf-syn-keyword)" && t === "if" && s === "normal",
        ),
      ),
    ).toBe(true);
    const pyColors = new Set(py.flatMap((l) => l.colors.map(([c]) => c)));
    for (const c of [
      "var(--lf-syn-keyword)",
      "var(--lf-syn-string)",
      "var(--lf-syn-name)",
    ]) {
      expect(pyColors.has(c)).toBe(true);
    }
    const doc = py.filter((l) => l.text.includes("Called on logout"));
    expect(doc).toHaveLength(2);
    for (const line of doc) {
      expect(new Set(line.colors.map(([c]) => c))).toEqual(
        new Set(["var(--lf-syn-comment)"]),
      );
      expect(new Set(line.colors.map(([, , s]) => s))).toEqual(new Set(["normal"]));
      expect(line.colors.map(([, t]) => t).join("")).toBe(line.text);
    }

    const yml = byPath["gateway/config.yaml"]!.filter(
      (l) => l.kind === "change-addition" || l.kind === "change-deletion",
    );
    expect(yml).toHaveLength(2);
    for (const line of yml) {
      expect(
        line.colors.some(
          ([c, t]) => c === "var(--lf-syn-type)" && t!.includes("burst"),
        ),
      ).toBe(true);
    }
    expect(
      new Set(yml.map((l) => `${l.kind}|${l.indicator}|${l.indicatorSelect}`)),
    ).toEqual(new Set(['change-addition|"+"|none', 'change-deletion|"-"|none']));
    expect(py.some((l) => l.text.includes("No newline at end of file"))).toBe(false);
    expect(byPath["deploy/Dockerfile"]!.every((l) => l.colors.length === 0)).toBe(true);
    expect(byPath["gateway/config.yaml"]!.map((l) => l.text)).toEqual([
      "  burst: 20",
      "  burst: 40",
      "  window: 60",
    ]);

    expect(
      await page.evaluate(() => {
        const line = [
          ...document.querySelectorAll<HTMLElement>("#patch [data-line]"),
        ].find(
          (l) =>
            l.dataset["lineType"] === "change-addition" &&
            (l.textContent ?? "").includes("burst"),
        )!;
        const range = document.createRange();
        range.selectNodeContents(line);
        const sel = getSelection()!;
        sel.removeAllRanges();
        sel.addRange(range);
        return sel.toString();
      }),
    ).toBe("  burst: 40");
    await page.evaluate(() => getSelection()!.removeAllRanges());

    await page
      .locator("#patch [data-line]")
      .filter({ hasText: "burst: 20" })
      .scrollIntoViewIfNeeded();
    const ends = await page.evaluate(() => {
      const lines = [...document.querySelectorAll("#patch [data-line]")].filter(
        (line) =>
          line.closest("details")!.querySelector(".lf-diff-path")!.textContent ===
          "gateway/config.yaml",
      );
      const range = document.createRange();
      range.selectNodeContents(lines[0]!);
      const first = range.getBoundingClientRect();
      range.selectNodeContents(lines.at(-1)!);
      const last = range.getBoundingClientRect();
      return [
        [first.left, first.top + first.height / 2] as const,
        [last.right, last.top + last.height / 2] as const,
      ] as const;
    });
    await select(page, ends[0], ends[1]);
    const copied = "  burst: 20\n  burst: 40\n  window: 60";
    expect(await page.evaluate(() => getSelection()!.toString())).toBe(copied);
    await allowClipboard(page.context());
    await page.keyboard.press("ControlOrMeta+C");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(copied);
    await page.evaluate(() => getSelection()!.removeAllRanges());

    const spanFiles = await page.evaluate(() =>
      [...document.querySelectorAll("#patch details")].map((d) => ({
        path: d.querySelector(".lf-diff-path")!.textContent ?? "",
        lines: [...d.querySelectorAll<HTMLElement>("[data-line]")].map((line) => ({
          kind: line.dataset["lineType"] ?? "",
          text: line.textContent ?? "",
          marks: [...line.querySelectorAll("[data-diff-span]")].map(
            (span) => span.textContent ?? "",
          ),
          inked: [...CSS.highlights].flatMap(([name, highlight]) =>
            [...highlight]
              .filter(
                ({ startContainer: { parentElement: at } }) =>
                  name.startsWith("lf-syntax-") &&
                  line.contains(at) &&
                  at!.closest("[data-diff-span]"),
              )
              .map((range) => [
                `var(--lf-${name.slice("lf-syntax-".length)})`,
                (range.startContainer as Text).data.slice(
                  range.startOffset,
                  range.endOffset,
                ),
              ]),
          ),
          linePaint: getComputedStyle(line.parentElement!).backgroundColor,
          prePaint: getComputedStyle(line.closest("pre")!).backgroundColor,
          markPaint: [...line.querySelectorAll("[data-diff-span]")].map((span) => {
            const s = getComputedStyle(span);
            return [s.backgroundColor, s.textDecorationLine] as const;
          }),
        })),
      })),
    );
    const bySpanPath = Object.fromEntries(spanFiles.map((f) => [f.path, f.lines]));
    const changed = (p: string, kind: string, text: string) =>
      bySpanPath[p]!.find((l) => l.kind === kind && l.text.includes(text))!;
    const before = changed("gateway/config.yaml", "change-deletion", "burst: 20");
    const after = changed("gateway/config.yaml", "change-addition", "burst: 40");
    expect(before.marks.some((m) => m.includes("20"))).toBe(true);
    expect(after.marks.some((m) => m.includes("40"))).toBe(true);
    expect(before.inked).toContainEqual(["var(--lf-syn-number)", "20"]);
    expect(after.inked).toContainEqual(["var(--lf-syn-number)", "40"]);

    const changedLines = Object.values(bySpanPath)
      .flat()
      .filter((l) => l.kind === "change-addition" || l.kind === "change-deletion");
    expect(changedLines.length).toBeGreaterThan(0);
    expect(changedLines.every((l) => l.linePaint !== l.prePaint)).toBe(true);
    const inlinePaint = changedLines.flatMap((l) => l.markPaint);
    expect(inlinePaint.length).toBeGreaterThan(0);
    expect(inlinePaint.every(([bg]) => bg !== "rgba(0, 0, 0, 0)")).toBe(true);
    expect(new Set(inlinePaint.map(([, dec]) => dec))).toEqual(new Set(["none"]));
    expect(
      changedLines.every((l) => l.markPaint.every(([bg]) => bg !== l.linePaint)),
    ).toBe(true);

    const dist3 = (a: readonly number[], b: readonly number[]) =>
      Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
    const readPaints = () =>
      page.evaluate(() => {
        const root = document.querySelector("#patch > [data-lf-gen]")!;
        const probe = document.body.appendChild(document.createElement("i"));
        const oklab = (paint: string) => {
          probe.style.color = `oklab(from ${paint} l a b)`;
          return getComputedStyle(probe)
            .color.match(/-?\d*\.?\d+(?:e-?\d+)?/g)!
            .slice(0, 3)
            .map(Number);
        };
        const read = (kind: string) => {
          const line = root.querySelector(
            `.lf-diff-line[data-line-type="${kind}"]:has([data-diff-span])`,
          )!;
          return {
            row: oklab(getComputedStyle(line).backgroundColor),
            mark: oklab(
              getComputedStyle(line.querySelector("[data-diff-span]")!).backgroundColor,
            ),
          };
        };
        const paints = {
          canvas: oklab(getComputedStyle(root.querySelector("pre")!).backgroundColor),
          added: read("change-addition"),
          removed: read("change-deletion"),
        };
        probe.remove();
        return paints;
      });
    for (const scheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const paints = await readPaints();
      expect(dist3(paints.added.row, paints.removed.row)).toBeGreaterThanOrEqual(0.05);
      expect(dist3(paints.added.mark, paints.added.row)).toBeGreaterThanOrEqual(0.05);
      expect(dist3(paints.removed.mark, paints.removed.row)).toBeGreaterThanOrEqual(
        0.05,
      );
    }

    const darkCode: Record<string, string> = {
      "--lf-code-scheme": "dark",
    };
    const restyle = (tokens: Record<string, string>) =>
      page.evaluate((entries) => {
        for (const [name, value] of Object.entries(entries)) {
          if (value) document.documentElement.style.setProperty(name, value);
          else document.documentElement.style.removeProperty(name);
        }
      }, tokens);
    await restyle(darkCode);
    const darkPaints = await readPaints();
    expect(darkPaints.canvas[0]).toBeLessThan(0.3);
    expect(Math.abs(darkPaints.added.row[0]! - darkPaints.canvas[0]!)).toBeLessThan(
      0.1,
    );
    expect(Math.abs(darkPaints.removed.row[0]! - darkPaints.canvas[0]!)).toBeLessThan(
      0.1,
    );
    expect(await renderedWords.call("unreadSyntax", page)).toEqual([]);
    await restyle(Object.fromEntries(Object.keys(darkCode).map((k) => [k, ""])));

    const dockerBefore = changed(
      "deploy/Dockerfile",
      "change-deletion",
      "requirements.txt",
    );
    const dockerAfter = changed(
      "deploy/Dockerfile",
      "change-addition",
      "--no-cache-dir",
    );
    expect(dockerBefore.marks.length > 0 || dockerAfter.marks.length > 0).toBe(true);
    expect(bySpanPath["deploy/Dockerfile"]!.some((l) => l.inked.length > 0)).toBe(
      false,
    );
    expect(
      Object.values(bySpanPath)
        .flat()
        .every((l) => !l.text.startsWith("+") && !l.text.startsWith("-")),
    ).toBe(true);
  });

  await test.step("word marks appear only where the line mostly stayed", async () => {
    const marks = await page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll<HTMLElement>("#rewritten [data-line]")]
          .filter((line) => (line.dataset["lineType"] ?? "").startsWith("change-"))
          .map((line) => [
            line.textContent ?? "",
            [...line.querySelectorAll("[data-diff-span]")].map(
              (span) => span.textContent ?? "",
            ),
          ]),
      ),
    );
    expect(marks).toEqual({
      "1. Run the test suite.": [],
      "2. Tell the team the build is ready.": [],
      "1. Run the full test suite.": ["full "],
      "2. Tag the commit and push the tag.": [],
    });
  });

  await test.step("a collapsed inline diff renders each file only when opened", async () => {
    const details = page.locator("#collapsed-patch details");
    await expect(details).toHaveCount(3);
    expect(
      await details.evaluateAll((items) =>
        items.every((item) => !(item as HTMLDetailsElement).open),
      ),
    ).toBe(true);
    const lines = page.locator("#collapsed-patch [data-line]");
    await expect(lines).toHaveCount(0);
    await details.first().locator("summary").click();
    await expect(details.first()).toHaveAttribute("open", "");
    await expect(details.first().locator("[data-line]").first()).toBeVisible();
    expect(await lines.count()).toBe(
      await details.first().locator("[data-line]").count(),
    );
  });
});
