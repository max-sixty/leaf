/** Reader code views copy only their source across plain HTTP, sample sandboxes,
 *  and thread surfaces without losing keyboard place. */
import {
  dispatchTouch,
  openDevtools,
  openPanelThread,
  overPlainHttp,
  postUserEvent,
  saveSource,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { PANEL_PAGE } from "../harness/pages.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import {
  allowClipboard,
  copiedText,
  openPage,
  rendered,
  scrollSettled,
} from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

for (const gesture of ["click", "Enter"] as const) {
  test(`code copy works over plain HTTP machine name (${gesture})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Code copy over HTTP",
        "<h1>Code copy over HTTP</h1><pre><code>echo hello</code></pre>",
      ),
    );
    const { context, url: remoteUrl } = await overPlainHttp(browser, served.baseUrl);
    await allowClipboard(context);
    const page = await context.newPage();
    await openPage(page, remoteUrl);

    expect(
      await page.evaluate(
        () => !window.isSecureContext && navigator.clipboard === undefined,
      ),
    ).toBe(true);
    if (gesture === "click") {
      await page.locator("pre").hover();
      await page.getByRole("button", { name: "Copy code", exact: true }).click();
    } else {
      await page.locator("pre").focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("pre")).toBeFocused();
    }
    await expect(page.locator(".lf-code-copy")).toHaveAttribute(
      "data-lf-copy-status",
      "success",
    );

    await page.goto(served.baseUrl);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "echo hello",
    );
  });
}

test(
  "a line of code reads left to right whatever its words are written in",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const code = "שלום = greet()";
    await openPage(
      page,
      (
        await serve(
          leafPage(
            "Greeting",
            `<h1>Greeting</h1><lf-code id="greeting"><pre><code>${code}</code></pre></lf-code>`,
          ),
        )
      ).baseUrl,
    );
    const line = page.locator("#greeting .lf-code-line");
    await expect(line).toHaveText(code);
    const [name, call] = await line.evaluate((node) => {
      const words = document
        .createTreeWalker(node, NodeFilter.SHOW_TEXT)
        .nextNode() as Text;
      return ["ש", "("].map((letter) => {
        const range = new Range();
        range.setStart(words, words.data.indexOf(letter));
        range.setEnd(words, words.data.indexOf(letter) + 1);
        return range.getBoundingClientRect().left;
      });
    });
    expect(name).toBeLessThan(call!);
  },
);

test("sample code copy keeps its clipboard boundary", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "Chromium enforces Permissions-Policy clipboard denials in sample iframes",
  );
  const served = await serve(
    leafPage(
      "Sample copy boundary",
      '<h1>Sample copy boundary</h1><lf-sample id="sample" label="Sample">' +
        '<template id="sample-page" data-sample>' +
        "<pre><code>private sample</code></pre></template></lf-sample>",
    ),
  );
  await allowClipboard(page.context());
  await openPage(page, served.baseUrl);
  await page.evaluate(() => navigator.clipboard.writeText("kept"));

  const sample = page.frameLocator("#sample iframe");
  await sample.locator("pre").hover();
  await sample.getByRole("button", { name: "Copy code", exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("kept");
  await consumeBrowserErrors(page, "Permissions policy violation: The Clipboard API");
});

for (const surface of ["panel", "margin"] as const) {
  test(`thread code block copies just its source and returns Tab focus (${surface})`, async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 1,
      text: "Which command?",
      anchor: { element: "lede" },
    });
    await runLeaf(
      [
        "thread",
        "reply",
        served.pageDir,
        root.id,
        "--text",
        "Run this:\n\n```sh\necho hello\n```\n\nThen continue.",
      ],
      isolatedSession.env,
    );

    const context = await browser.newContext({ hasTouch: true });
    await allowClipboard(context);
    const page = await context.newPage();
    await openPage(page, served.url);

    const thread =
      surface === "panel"
        ? await openPanelThread(page, root.id)
        : (await page.locator(".lf-margin-marker").first().click(),
          page.locator(".lf-margin-preview .lf-page-thread"));

    const block = thread.locator("pre");
    await expect(block).toHaveText("echo hello\n");
    await block.hover();
    const copy = thread.locator(".lf-code-copy");
    await expect(copy).toHaveCount(1);
    expect(await copy.evaluate((el) => getComputedStyle(el).positionAnchor)).toBe(
      await block.evaluate((el) => getComputedStyle(el).anchorName),
    );
    expect(
      await copy.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return el.contains(
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
        );
      }),
    ).toBe(true);
    await expect(copy).toHaveAccessibleName("Copy code");
    expect(await copiedText(copy)).toBe("echo hello\n");
    await expect(thread).toBeVisible();

    if (surface === "panel") {
      // Tab and Shift+Tab from a pressed Copy return focus to the code block it copies.
      for (const key of ["Tab", "Shift+Tab"] as const) {
        await block.hover();
        await copy.click();
        await expect(copy).toBeFocused();
        await page.keyboard.press(key);
        await expect(block).toBeFocused();
      }
    }

    await page.evaluate(() => navigator.clipboard.writeText("reset"));
    await block.tap();
    expect(await copiedText(copy, () => copy.tap())).toBe("echo hello\n");

    await block.click();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(block).toBeFocused();
    await page.evaluate(() => navigator.clipboard.writeText("reset"));
    expect(await copiedText(copy, () => page.keyboard.press("Enter"))).toBe(
      "echo hello\n",
    );
    await expect(thread).toBeVisible();
  });
}

test("unwrapped code keeps its line numbers, elisions and notes in view as it scrolls", async ({
  page,
  serve,
}) => {
  const code =
    "def short():\n    pass\n\n" +
    `def long_call(${Array.from({ length: 12 }, (_, i) => `argument_${i}`).join(", ")}):\n` +
    `    return upload(${Array.from({ length: 16 }, (_, i) => `argument_${i}`).join(", ")})\n`;
  const served = await serve(
    leafPage(
      "Sticky code gutter",
      `<h1>Sticky code gutter</h1><lf-code id="code" lines="10-12,50-51" hi="51"><pre><code class="language-python">${code}</code></pre>` +
        '<lf-note at="25">Skipped helpers.</lf-note><lf-note at="51">Highlighted retry call.</lf-note></lf-code>',
    ),
  );
  await page.setViewportSize({ width: 640, height: 800 });
  await openPage(page, served.url);
  const pre = page.locator("#code .lf-code-source");
  await pre.click({ position: { x: 80, y: 20 } });
  await page.keyboard.press("w");
  await rendered(page);
  await pre.evaluate((node) => {
    node.scrollLeft = node.scrollWidth;
  });
  await scrollSettled(page, "#code .lf-code-source", "x");
  await expect(pre).toHaveAttribute("data-lf-more-before", "");

  const reading = await pre.evaluate((node) => {
    const port = node.getBoundingClientRect();
    const across = (selector: string) => {
      const { left, right } = node.querySelector(selector)!.getBoundingClientRect();
      return left >= port.left - 1 && right <= port.right + 1;
    };
    return {
      scrollLeft: node.scrollLeft,
      scrollWidth: node.scrollWidth,
      // A fade over the start edge would cover the numbers pinned there.
      fade: getComputedStyle(node).getPropertyValue("--lf-more-fade-start").trim(),
      elision: across(".lf-code-elided"),
      note: across(".lf-code-note"),
      lines: [...node.querySelectorAll(".lf-code-line")].map((line) => {
        const { position, left } = getComputedStyle(line, "::before");
        const { width, height } = line.getBoundingClientRect();
        return { position, left, width, height };
      }),
    };
  });
  expect(reading.scrollLeft).toBeGreaterThan(0);
  expect(reading).toMatchObject({ fade: "0px", elision: true, note: true });
  expect(reading.lines).toHaveLength(5);
  for (const line of reading.lines) {
    expect(line).toMatchObject({ position: "sticky", left: "0px" });
    // Each row spans the whole scrolled width, which its number stays pinned across.
    expect(Math.abs(line.width - reading.scrollWidth)).toBeLessThanOrEqual(1);
    expect(line.height).toBe(reading.lines[0]!.height);
  }
});

test("a reader's wrap choice and place in code hold through revisions, and Copy takes the source", async ({
  browser,
  serve,
}) => {
  const code =
    'def upload(client, job, payload, max_attempts=2):\n    key = f"upload:{job.tenant_id}:{job.id}"\n';
  const source = leafPage(
    "Code reading",
    `<h1>Code reading</h1><p id="note">Original review.</p><lf-code id="code" hi="2"><pre><code class="language-python">${code}</code></pre></lf-code>`,
  );
  const served = await serve(source);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    ...(browser.browserType().name() === "firefox" ? {} : { isMobile: true }),
  });
  await allowClipboard(context);
  const page = await openPage(await context.newPage(), served.baseUrl);
  const pre = page.locator("#code .lf-code-source");
  const copy = page.locator('#code .lf-code-bar > [aria-label="Copy code"]');
  const rows = await page.locator("#code .lf-code-line").elementHandles();
  const sameRows = () =>
    page.evaluate(
      (kept) =>
        [...document.querySelectorAll("#code .lf-code-line")].every(
          (row, i) => row === kept[i],
        ),
      rows,
    );
  const unwrapped = async (says = true) => {
    await rendered(page);
    await expect(pre).toBeFocused();
    expect(await pre.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(says);
  };
  const runCommand = async (name: RegExp) => {
    await page.keyboard.press("?");
    await page.locator(".lf-command-reference").getByRole("option", { name }).tap();
  };

  // A finger reaches both commands through the reference, from the code it touched.
  await pre.tap({ position: { x: 30, y: 20 } });
  await unwrapped(false);
  const wrappedHeight = await pre.evaluate((el) => el.clientHeight);
  await runCommand(/^Wrap or unwrap lines\b.*\bw$/);
  await unwrapped();
  expect(await pre.evaluate((el) => el.clientHeight)).toBeLessThan(wrappedHeight);
  expect(await sameRows()).toBe(true);
  // Wrapping and unwrapping again returns to the column the reader had scrolled to.
  await pre.evaluate((el) => el.scrollTo(120, 0));
  await rendered(page);
  const column = await pre.evaluate((el) => el.scrollLeft);
  expect(column).toBeGreaterThan(0);
  await page.keyboard.press("w");
  await unwrapped(false);
  await page.keyboard.press("w");
  await unwrapped();
  expect(await pre.evaluate((el) => el.scrollLeft)).toBeGreaterThanOrEqual(column);
  expect(await copiedText(copy, () => runCommand(/^Copy code\b/))).toBe(code.trimEnd());
  await unwrapped();

  await saveSource(served, page, source.replace("Original review.", "Revised review."));
  await expect(page.locator("#note")).toHaveText("Revised review.");
  await unwrapped();
  expect(await sameRows()).toBe(true);

  await saveSource(served, page, source.replace("max_attempts=2", "max_attempts=3"));
  await expect(pre).toContainText("max_attempts=3");
  await unwrapped();
  expect(await copiedText(copy, () => page.keyboard.press("Enter"))).toBe(
    code.trimEnd().replace("max_attempts=2", "max_attempts=3"),
  );
});

test("a finger's first tap on a block shows its Copy without pressing it", async ({
  browser,
  serve,
}) => {
  const source = `dense_source_${"dense_source_".repeat(30)}`;
  const served = await serve(
    leafPage(
      "Code copy by touch",
      `<h1 id="title">Code copy by touch</h1><pre id="plain" style="white-space: pre"><code>${source}</code></pre>`,
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await allowClipboard(context);
  const page = await openPage(await context.newPage(), served.url);
  const block = page.locator("#plain");
  const control = page.locator(".lf-chrome .lf-code-copy");
  await rendered(page);
  await expect(control).toHaveCount(0);

  await test.step("the tap lands where Copy then shows, and copies nothing", async () => {
    await page.evaluate(() => navigator.clipboard.writeText("cleared"));
    const frame = (await block.boundingBox())!;
    const [inset, size] = await page.evaluate(() =>
      ["--lf-block-control-inset", "--lf-code-copy-box"].map((name) =>
        parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)),
      ),
    );
    await page.touchscreen.tap(
      frame.x + frame.width - inset! - size! / 2,
      frame.y + inset! + size! / 2,
    );
    await expect(control).toHaveCSS("opacity", "1");
    await rendered(page);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("cleared");
    expect(await copiedText(control, () => control.tap())).toBe(source);
  });

  await test.step("a sideways swipe scrolls the block", async () => {
    // Off the block, whose Copy would otherwise stand where the finger lands.
    await page.locator("#title").tap();
    await expect(control).toHaveCount(0);
    const frame = (await block.boundingBox())!;
    const cdp = await openDevtools(page);
    const [x, y] = [frame.x + frame.width - 60, frame.y + 20];
    await dispatchTouch(cdp, "touchStart", [[x, y]]);
    for (let step = 1; step < 15; step += 1)
      await dispatchTouch(cdp, "touchMove", [[x - (240 * step) / 14, y]]);
    await dispatchTouch(cdp, "touchEnd", []);
    await expect.poll(() => block.evaluate((pre) => pre.scrollLeft)).toBeGreaterThan(0);
  });
  await context.close();
});
