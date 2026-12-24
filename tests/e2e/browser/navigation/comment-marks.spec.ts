/** Comment marks painted on the page, the cues that tie them to their thread cards,
 *  highlight precedence and scheme contrast, and the notes that tell a screen reader
 *  of them. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import {
  expectCommentNotes,
  openDevtools,
  openThreads,
  selectionField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { readMark, type Rgb, tokenColour } from "../../harness/rings.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  openPage,
  panelView,
  rendered,
  scrollSettled,
  select,
  sending,
  told,
} from "../../harness/waits.ts";
import { commentNote, INLINE_PAGE, NOTED_PAGE, PANEL, userComment } from "./helpers.ts";

test.use({ watchShifts: false });

interface MarksWindow extends Window {
  __lfHeld?: Animation[];
  lfTestMark?: Highlight | undefined;
  __lfNote?: Element | null;
  __churn?: number;
}

const SEEN_APART = 2.3;

const COLOR_CUE_PAGE = leafPage(
  "Color cue surfaces",
  '<h1>Review</h1><section id="review"><lf-tabs id="views">' +
    (["first", "second"] as const)
      .map(
        (n) =>
          `<lf-tab id="${n}" label="${n}"><lf-group id="ask-${n}" label="Choose ${n}?"><h2 id="ask-${n}-h">Choose ${n}?</h2>` +
          `<lf-options id="choice-${n}"><lf-option id="yes-${n}">Yes</lf-option><lf-option id="no-${n}">No</lf-option></lf-options></lf-group></lf-tab>`,
      )
      .join("") +
    "</lf-tabs></section>",
);

const DIFF_PAGE = leafPage(
  "diff",
  `<h1 id="t">Diff</h1><lf-diff id="patch"><pre>
diff --git a/gateway/limits.py b/gateway/limits.py
--- a/gateway/limits.py
+++ b/gateway/limits.py
@@ -38,2 +38,3 @@ class Limiter:
     def bucket_key(self, request):
-        return request.remote_addr
\\ No newline at end of file
+        if request.token:
+            return f"tok:{request.token.id}"
</pre></lf-diff>`,
);

const SCHEMED_PAGE = leafPage(
  "schemed",
  `<h1 id="t">Schemed</h1><p id="on-page">Words on the page that someone commented on in the middle of a line.</p>
<section class="dark-panel"><p id="in-panel">Words in the panel that someone commented on in the middle of a line.</p></section>`,
  {
    head: "<style>.dark-panel { color-scheme: dark; background: var(--lf-paper); color: var(--lf-ink); }</style>",
  },
);

const COMMENTED_LIST_PAGE = leafPage(
  "commented list",
  `<h1 id="t">Commented list</h1><div id="list" class="list"><p id="one">The first item.</p><p id="two">The second item, which the page's rule gives room below.</p></div><p id="after">The paragraph after the list.</p>`,
  { head: "<style>.list > :last-child { margin-bottom: 80px; }</style>" },
);

const ROOT_TABS_HTML = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "fixtures", "pages", "root-tabs.html"),
  "utf8",
);

const painted = (page: Page, name: string) =>
  page.evaluate(
    (n: string) =>
      [...(CSS.highlights.get(n) ?? [])]
        .map((r) => (r as Range).toString())
        .join("")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .join(" "),
    name,
  );

async function markPoint(page: Page, name: string): Promise<readonly [number, number]> {
  const b = await page.evaluate((n: string) => {
    const r = [...(CSS.highlights.get(n) ?? [])][0] as Range;
    const rect = r.getClientRects()[0]!;
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      w: innerWidth,
      h: innerHeight,
    };
  }, name);
  expect(b.x >= 0 && b.x < b.w && b.y >= 0 && b.y < b.h).toBe(true);
  return [b.x, b.y];
}

const currentLocationMark = async (page: Page) => ({
  text: await painted(page, "lf-mark-lit"),
  elements: await page.evaluate(() =>
    [...document.querySelectorAll("[data-lf-mark~=here]")].map((e) => e.id),
  ),
});

const waitCurrentLocation = (page: Page, text: string, ids: readonly string[] = []) =>
  expect.poll(() => currentLocationMark(page)).toEqual({ text, elements: [...ids] });

function cielabApart(one: Rgb, other: Rgb): number {
  const toLab = (rgb: Rgb) => {
    const [r, g, b] = rgb.map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const x = f((r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047);
    const y = f(r * 0.2126729 + g * 0.7151522 + b * 0.072175);
    const z = f((r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)] as const;
  };
  const [a, b] = [toLab(one), toLab(other)];
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

const decodePngRgba = (page: Page, png: Uint8Array) =>
  page.evaluate(async (b64: string) => {
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return [...ctx.getImageData(0, 0, canvas.width, canvas.height).data];
  }, Buffer.from(png).toString("base64"));

async function drawnPassage(page: Page, passage: readonly [string, string]) {
  const box = await page.evaluate(([id, text]: readonly [string, string]) => {
    const walker = document.createTreeWalker(
      document.getElementById(id)!,
      NodeFilter.SHOW_TEXT,
    );
    let node = walker.nextNode() as Text | null;
    while (node && !node.data.includes(text)) node = walker.nextNode() as Text | null;
    node!.parentElement!.scrollIntoView({ block: "center", behavior: "instant" });
    const r = new Range();
    const start = node!.data.indexOf(text);
    r.setStart(node!, start);
    r.setEnd(node!, start + text.length);
    const b = r.getBoundingClientRect();
    return {
      x: Math.round(b.x),
      y: Math.round(b.y),
      width: Math.round(b.width),
      height: Math.round(b.height),
    };
  }, passage);
  const data = await decodePngRgba(page, await page.screenshot({ clip: box }));
  const counts = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4) {
    const k = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const unpack = (k: number): Rgb => [(k >> 16) & 255, (k >> 8) & 255, k & 255];
  const groundKey = [...counts.entries()].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const ground = unpack(groundKey);
  const dists = [...counts.keys()].map(
    (k) => [k, Math.hypot(...unpack(k).map((v, i) => v - ground[i]!))] as const,
  );
  const top = Math.max(...dists.map(([, d]) => d));
  const inkKey = dists
    .filter(([, d]) => d >= 0.85 * top)
    .reduce((a, b) => (counts.get(b[0])! > counts.get(a[0])! ? b : a))[0];
  return { ground, ink: unpack(inkKey) };
}

async function accessibleDetails(page: Page, selector: string): Promise<string[]> {
  type AxNode = {
    name?: { value?: string };
    properties?: readonly {
      name: string;
      value?: { relatedNodes?: readonly { backendDOMNodeId: number }[] };
    }[];
  };
  const cdp = await openDevtools(page);
  try {
    const { root } = (await cdp.send("DOM.getDocument")) as {
      root: { nodeId: number };
    };
    const { nodeId } = (await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    })) as { nodeId: number };
    const axTree = (params: Record<string, unknown>) =>
      cdp.send("Accessibility.getPartialAXTree", {
        ...params,
        fetchRelatives: false,
      }) as Promise<{ nodes: readonly AxNode[] }>;
    const ids = ((await axTree({ nodeId })).nodes[0]?.properties ?? [])
      .filter((p) => p.name === "details")
      .flatMap((p) => p.value?.relatedNodes?.map((r) => r.backendDOMNodeId) ?? []);
    return Promise.all(
      ids.map(
        async (backendNodeId) =>
          (await axTree({ backendNodeId })).nodes[0]?.name?.value ?? "",
      ),
    );
  } finally {
    await cdp.detach();
  }
}

const redrawBlocks = (page: Page, ids: readonly string[]) =>
  page.evaluate((list: readonly string[]) => {
    for (const id of list) {
      const block = document.getElementById(id)!;
      const copy = block.cloneNode(true) as HTMLElement;
      copy.dataset["redrawn"] = "";
      copy.removeAttribute("data-lf-proxied");
      block.replaceWith(copy);
    }
  }, ids);

async function expectRingRound(page: Page, selector: string): Promise<void> {
  const block = page.locator(selector);
  await expect(block).toHaveAttribute("data-lf-proxied", "");
  const mark = await readMark(block);
  expect(mark).toMatchObject({
    style: "solid",
    width: 2,
    brackets: false,
    color: await tokenColour(page, "--lf-ok"),
  });
  expect(mark!.offset).toBeGreaterThan(0);
}

const noteOwners = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".lf-mark-note")].map((n) =>
      [...document.querySelectorAll("[aria-details]")]
        .filter((b) => b.isConnected && b.ariaDetailsElements?.includes(n))
        .map((b) => b.id),
    ),
  );

test(
  "color cues fade smoothly to the live surface",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await openPage(page, (await serve(COLOR_CUE_PAGE)).url);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => {
      const win = window as MarksWindow;
      win.__lfHeld = [];
      const inner = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const m = inner.apply(this, args);
        if (
          m.timeline !== document.timeline ||
          m.effect?.getComputedTiming().endTime === Infinity
        )
          return m;
        m.pause();
        m.currentTime = 0;
        win.__lfHeld!.push(m);
        m.finished.then(
          () => win.__lfHeld!.splice(win.__lfHeld!.indexOf(m), 1),
          () => {},
        );
        return m;
      };
    });
    await page.keyboard.press("q");
    await expect(page.locator("#ask-first")).toBeFocused();
    await page.keyboard.press("q");
    await expect(page.locator("#ask-second")).toBeFocused();
    const cueTarget = page.locator('#views [aria-controls="second"] .lf-tab-name');
    const colours = await cueTarget.evaluate(async (node) => {
      const cue = node.getAnimations()[0]!;
      cue.pause();
      const duration = Number(cue.effect!.getComputedTiming().endTime);
      const seen: string[] = [];
      for (const f of [0, 0.25, 0.5, 0.75, 0.99]) {
        cue.currentTime = duration * f;
        await new Promise(requestAnimationFrame);
        seen.push(getComputedStyle(node).backgroundColor);
      }
      return seen;
    });
    expect(new Set(colours).size).toBeGreaterThanOrEqual(4);

    await page.emulateMedia({ colorScheme: "dark" });
    const fills = await cueTarget.evaluate(async (node) => {
      const ctx = document
        .createElement("canvas")
        .getContext("2d", { willReadFrequently: true })!;
      const read = () => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = getComputedStyle(node).backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
      };
      const cue = node.getAnimations()[0]!;
      cue.effect!.updateTiming({ fill: "forwards" });
      cue.currentTime = cue.effect!.getComputedTiming().endTime ?? 0;
      await new Promise(requestAnimationFrame);
      const end = read();
      cue.cancel();
      await new Promise(requestAnimationFrame);
      return { end, rest: read() };
    });
    expect(fills.end).toEqual(fills.rest);
  },
);

test(
  "highlight paint reaches nested syntax in the widget's theme",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const comment = userComment("Why the address?", {
      element: "patch",
      datum: JSON.stringify([
        "gateway/limits.py",
        "old",
        "        return request.remote_addr",
      ]),
      quote: "return request.remote_addr",
    });
    await openPage(page, (await serve(DIFF_PAGE, { events: [comment] })).url);
    await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
    const widget = page.locator("#patch");
    const row = widget
      .locator("[data-line]")
      .filter({ hasText: "return request.remote_addr" });
    await expect(row).toHaveCount(1);
    await row.scrollIntoViewIfNeeded();
    await widget.evaluate((h) =>
      (h as HTMLElement).style.setProperty(
        "--lf-mark",
        "light-dark(rgb(250, 160, 180), rgb(90, 50, 120))",
      ),
    );
    const backgrounds: string[] = [];
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const paint = await row.evaluate((el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let word = walker.nextNode() as Text | null;
        while (word && !word.data.includes("remote_addr"))
          word = walker.nextNode() as Text | null;
        const token = word!.parentElement!;
        const probe = el.appendChild(document.createElement("span"));
        probe.style.color = "var(--lf-mark-ink-text)";
        const commentInk = getComputedStyle(probe).color;
        probe.remove();
        return {
          commentInk,
          marks: Object.fromEntries(
            ["lf-mark", "lf-mark-lit", "lf-pending"].map((n) => {
              const s = getComputedStyle(token, `::highlight(${n})`);
              return [n, { background: s.backgroundColor, color: s.color }];
            }),
          ),
        };
      });
      for (const [name, style] of Object.entries(paint.marks)) {
        expect(style.background, `${scheme} ${name}`).not.toBe("rgba(0, 0, 0, 0)");
      }
      expect(paint.marks["lf-mark"]!.color).toBe(paint.commentInk);
      expect(paint.marks["lf-pending"]!.color).toBe(paint.commentInk);
      backgrounds.push(paint.marks["lf-mark"]!.background);

      const marked = await row.screenshot();
      await page.evaluate(() => {
        (window as MarksWindow).lfTestMark = CSS.highlights.get("lf-mark");
        CSS.highlights.delete("lf-mark");
      });
      const quiet = await row.screenshot();
      await page.evaluate(() =>
        CSS.highlights.set("lf-mark", (window as MarksWindow).lfTestMark!),
      );
      const [a, b] = await Promise.all([
        decodePngRgba(page, quiet),
        decodePngRgba(page, marked),
      ]);
      expect(
        a.some((v, i) => i % 4 !== 3 && v !== b[i]),
        `no highlight in ${scheme}`,
      ).toBe(true);
    }
    expect(backgrounds).toEqual(["rgb(250, 160, 180)", "rgb(90, 50, 120)"]);
  },
);

test(
  "words marked in a dark panel wear a dark page's marks",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openPage(
      page,
      (
        await serve(SCHEMED_PAGE, {
          events: (["on-page", "in-panel"] as const).map((where) =>
            userComment(
              "Why these words?",
              { element: where, quote: "someone commented on" },
              { id: `c-${where}` },
            ),
          ),
        })
      ).url,
    );
    await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) === 2);
    await page.emulateMedia({ colorScheme: "light" });
    const inPanel = await drawnPassage(page, ["in-panel", "someone commented on"]);
    await page.emulateMedia({ colorScheme: "dark" });
    const onDarkPage = await drawnPassage(page, ["on-page", "someone commented on"]);
    expect(cielabApart(inPanel.ground, onDarkPage.ground)).toBeLessThan(SEEN_APART);
    expect(cielabApart(inPanel.ink, onDarkPage.ink)).toBeLessThan(SEEN_APART);
  },
);

test("anchored comment box marks the passage instead of quoting it", async ({
  page,
  serve,
}) => {
  const served = await serve(INLINE_PAGE);
  await openPage(page, served.url);

  await page.locator("#p").click({ clickCount: 3 });
  await page.keyboard.press("c");
  await page.locator(".lf-response-control").click();
  await page.waitForFunction(
    () => document.querySelector(".lf-anchored-comment-box-draft") !== null,
  );

  const passage = (await page.locator("#p").innerText()).trim().split(/\s+/).join(" ");
  const quote = () => page.locator("#lf-anchored-comment-box-quote").textContent();
  expect(await painted(page, "lf-pending")).toBe(passage);
  await expect(page.locator("#lf-anchored-comment-box-quote")).toBeHidden();
  expect(await quote()).toBe(`“${passage}”`);
  expect(
    await page.evaluate(() =>
      document
        .querySelector(".lf-anchored-comment-box-draft leaf-text")!
        .getAttribute("aria-describedby"),
    ),
  ).toBe("lf-anchored-comment-box-quote");
  expect(
    await page.evaluate(
      () =>
        document
          .getElementById("lf-anchored-comment-box-quote")!
          .closest("[id]:not(.lf-ui)")?.id ?? null,
    ),
  ).toBeNull();

  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "arriving mid-sentence",
    anchor: { element: "p", quote: "bold text" },
  });
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  expect(await painted(page, "lf-pending")).toBe(passage);
  await page.keyboard.press("Escape");
  expect(await painted(page, "lf-pending")).toBe("");

  await page.evaluate(() => {
    const r = document.createRange();
    r.selectNodeContents(document.querySelector("#opts")!);
    const s = getSelection()!;
    s.removeAllRanges();
    s.addRange(r);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await selectionField(page).click();
  await page.locator(".lf-response-control").click();
  expect(await quote()).toBe(
    "“Keep the store Sessions stay where they are, which costs a replica and buys " +
      "revocation for free. Signed tokens No store at all, until revocation quietly puts one back.”",
  );
  expect(await painted(page, "lf-pending")).toBe("");
  await page.keyboard.press("Escape");

  await page.locator("#fig svg").click({ modifiers: ["Alt"] });
  await page.locator(".lf-response-control").click();
  await page.locator("#fig[data-lf-mark~=pending]").waitFor();
  await served.postEvent({ kind: "comment", revision: 1, text: "and another" });
  await told(page);
  await expect(page.locator("#fig[data-lf-mark~=pending]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("#fig[data-lf-mark~=pending]")).toHaveCount(0);

  const cap = (await page.locator("#fig figcaption").boundingBox())!;
  const y = cap.y + cap.height / 2;
  await select(page, [cap.x + 2, y], [cap.x + cap.width - 2, y]);
  await page.locator(".lf-response-control").click();
  await page.waitForFunction(
    () =>
      (CSS.highlights.get("lf-pending")?.size ?? 0) > 0 ||
      document.querySelector("[data-lf-mark~=pending]") !== null,
  );
  expect(await painted(page, "lf-pending")).toContain("sample");
  await expect(page.locator("#fig[data-lf-mark~=pending]")).toHaveCount(0);
  await page.keyboard.press("Escape");
});

for (const [label, replyParagraphs] of [
  ["short", 0],
  ["near-fit", 10],
  ["long", 18],
] as const) {
  test(`pressing a page mark stands in the thread it opens (${label})`, async ({
    page,
    serve,
  }) => {
    const [firstId, secondId] = ["b0000001", "b0000002"];
    const events: Array<{
      kind: string;
      author: "user" | "agent";
      [key: string]: unknown;
    }> = [
      userComment(
        "First thread.",
        { element: "p", quote: "bold text" },
        { id: firstId },
      ),
      userComment(
        "Second thread.",
        { element: "p2", quote: "neighbouring block" },
        { id: secondId },
      ),
    ];
    if (replyParagraphs > 0) {
      events.push({
        kind: "reply",
        author: "agent",
        parent: firstId,
        revision: 1,
        text: Array.from(
          { length: replyParagraphs },
          (_, i) => `Consideration ${i}: the response needs room for its explanation.`,
        ).join("\n\n"),
      });
    }
    await openPage(page, (await serve(INLINE_PAGE, { events })).url);
    await page.emulateMedia({ reducedMotion: "reduce" });

    const preview = page.locator(".lf-margin-preview");
    const thread = preview.locator(`.lf-page-thread[data-lf-thread="${firstId}"]`);
    const second = preview.locator(`.lf-page-thread[data-lf-thread="${secondId}"]`);
    const reply = thread.locator("leaf-text");
    const closeCard = async (card = thread) => {
      await page.keyboard.press("Escape");
      await expect(card).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(preview).toBeHidden();
    };
    const reopenFirst = async () => {
      await (await commentNote(page, "#p")).press("Enter");
      await expect(thread).toBeFocused();
    };

    const [x, y] = await markPoint(page, "lf-mark");
    await page.mouse.click(x, y);
    await expect(preview).toBeVisible();
    await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /./);
    await expect(reply).toBeFocused();
    await expect(reply).toBeVisible();
    await waitCurrentLocation(page, "bold text");
    await page.keyboard.press("Escape");
    await expect(thread).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(reply).toBeFocused();
    await expect(reply).toBeVisible();
    await page.keyboard.type("t");
    await expect(reply).toHaveJSProperty("value", "t");
    await expect(reply).toBeFocused();
    await closeCard();

    await reopenFirst();
    await page.keyboard.press("g");
    await expect(page.locator("body")).toHaveAttribute("data-lf-go-to-active", "");
    await page.keyboard.press("Escape");
    await expect(thread).toBeFocused();
    await expect(preview).toBeVisible();
    await page.keyboard.press("c");
    await expect(reply).toBeFocused();
    await closeCard();

    await reopenFirst();
    await page.mouse.move(0, 0);
    await page.keyboard.press("t");
    await expect(second).toBeFocused();
    await waitCurrentLocation(page, "neighbouring block");
    await page.keyboard.press("Enter");
    await expect(second.locator("leaf-text")).toBeFocused();
    await closeCard(second);

    await reopenFirst();
    await page.keyboard.press("t");
    await expect(second).toBeFocused();
    await page.keyboard.press("Shift+t");
    await expect(thread).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(reply).toBeFocused();
    await expect(reply).toBeVisible();
  });
}

test("the page marks the comment the user is located in", async ({ page, serve }) => {
  const served = await serve(INLINE_PAGE);
  await openPage(page, served.url);
  const roots: string[] = [];
  for (const [anchor, text] of [
    [{ element: "p", quote: "bold text" }, "on the first"],
    [{ element: "p2", quote: "neighbouring block" }, "on the second"],
    [{ element: "fig" }, "on the figure"],
  ] as const) {
    roots.push(
      (await served.postEvent({ kind: "comment", revision: 1, text, anchor })).id,
    );
  }
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) >= 2);
  await page.locator('[data-lf-margin-for="fig"]').waitFor();
  expect(await currentLocationMark(page)).toEqual({ text: "", elements: [] });

  await page.keyboard.press("t");
  await waitCurrentLocation(page, "bold text");
  await scrollSettled(page);
  await rendered(page);
  const point = await markPoint(page, "lf-mark-lit");
  await page.mouse.move(...point);
  await page.waitForFunction(
    ([x, y]: readonly [number, number]) =>
      getComputedStyle(document.elementFromPoint(x, y)!).cursor === "pointer",
    point,
  );
  const ranks = await page.evaluate(() =>
    ["lf-mark-lit", "lf-mark", "lf-pending"].map(
      (n) => CSS.highlights.get(n)?.priority ?? null,
    ),
  );
  expect(ranks.every((r) => r !== null)).toBe(true);
  expect(ranks).toEqual([...new Set(ranks)].sort((a, b) => a! - b!));
  expect((await currentLocationMark(page)).text).toBe("bold text");

  await page.mouse.move(0, 0);
  await page.keyboard.press("t");
  await waitCurrentLocation(page, "neighbouring block");
  await page.keyboard.press("t");
  await waitCurrentLocation(page, "", ["fig"]);

  const first = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${roots[0]}"]`,
  );
  await page.keyboard.press("t");
  await expect(first).toBeFocused();
  await waitCurrentLocation(page, "bold text");
  await page.keyboard.press("Shift+t");
  await expect(
    page.locator(`.lf-margin-preview .lf-page-thread[data-lf-thread="${roots[2]}"]`),
  ).toBeFocused();
  await waitCurrentLocation(page, "", ["fig"]);
  await page.keyboard.press("Shift+t");
  await waitCurrentLocation(page, "neighbouring block");
  await page.keyboard.press("Shift+t");
  await expect(first).toBeFocused();
  await waitCurrentLocation(page, "bold text");

  await first.locator("leaf-text").focus();
  await waitCurrentLocation(page, "bold text");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await waitCurrentLocation(page, "");
  expect(await painted(page, "lf-mark")).not.toBe("");
});

test("the mark ramp ranks posted and lit", async ({ page, serve }) => {
  const served = await serve(INLINE_PAGE);
  await openPage(page, served.url);
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "on the first",
    anchor: { element: "p", quote: "bold text" },
  });
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) >= 1);
  const composited = await page.evaluate(() => {
    const paper = getComputedStyle(document.body).backgroundColor;
    const ctx = Object.assign(document.createElement("canvas"), {
      width: 1,
      height: 1,
    }).getContext("2d", {
      willReadFrequently: true,
    })!;
    const over = (css: string | null): [number, number, number] => {
      ctx.fillStyle = paper;
      ctx.fillRect(0, 0, 1, 1);
      if (css !== null) {
        ctx.fillStyle = css;
        ctx.fillRect(0, 0, 1, 1);
      }
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0]!, d[1]!, d[2]!];
    };
    const declared = (n: string) =>
      getComputedStyle(document.querySelector("#p strong")!, `::highlight(${n})`)
        .backgroundColor;
    return {
      ground: over(null),
      posted: over(declared("lf-mark")),
      lit: over(declared("lf-mark-lit")),
    };
  });
  expect(cielabApart(composited.posted, composited.ground)).toBeLessThan(
    cielabApart(composited.lit, composited.ground),
  );
  expect(cielabApart(composited.posted, composited.lit)).toBeGreaterThanOrEqual(4);
});

test("a commented block says so to a screen reader user", async ({ page, serve }) => {
  const [c1, c2] = ["c0000001", "c0000002"];
  const served = await serve(NOTED_PAGE, {
    events: [
      userComment("Sharpen this.", { quote: "first passage" }, { id: c1 }),
      userComment("Second thought.", { quote: "two separate remarks" }, { id: c2 }),
      userComment("The figure too.", { element: "fig" }),
    ],
  });
  await openPage(page, served.url);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  await expectCommentNotes(page, "#p1", 1);
  expect(await accessibleDetails(page, "#p1")).toEqual([
    "2 comments on § paragraph · The first passage under discussion, with words enough for…",
  ]);

  const note = await commentNote(page, "#p1");
  expect(
    await note.evaluate(
      (el) =>
        el.getBoundingClientRect().width <= 1 && el.getBoundingClientRect().height <= 1,
    ),
  ).toBe(true);
  await expect(note).toHaveCSS("opacity", "0");
  expect(await note.evaluate((el) => (el as HTMLElement).tabIndex)).toBe(-1);

  await page.evaluate(() => {
    (window as MarksWindow).__lfNote =
      document.getElementById("p1")!.ariaDetailsElements?.[0] ?? null;
  });
  const inline1 = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${c1}"]`,
  );
  const inline2 = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${c2}"]`,
  );
  await expect(note).toHaveRole("button");

  await page.locator("#p1").evaluate((p) => {
    (p as HTMLElement).style.marginTop = "150vh";
  });
  await page.keyboard.press("Tab");
  await note.focus();
  await expect(note).toBeFocused();
  await expect(note).toHaveCSS("opacity", "0");
  await expect(page.locator("#p1")).toBeInViewport();
  await expect(page.locator("[data-lf-proxied]")).toHaveCount(1);
  await expectRingRound(page, "#p1");
  await page.locator("#p1").evaluate((p) => {
    (p as HTMLElement).style.marginTop = "";
    scrollTo({ top: 0, behavior: "instant" });
  });
  await note.press("Enter");
  await expect(inline1).toBeFocused();
  await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /./);
  await page.keyboard.press("t");
  await expect(inline2).toBeFocused();

  served.appendEvent({ kind: "resolve", author: "user", thread: c1 });
  await note.focus();
  await told(page);
  await expect(note).toHaveText("1 comment");
  await expect(note).toBeFocused();
  expect(
    await page.evaluate(
      () =>
        (window as MarksWindow).__lfNote ===
        document.getElementById("p1")!.ariaDetailsElements?.[0],
    ),
  ).toBe(true);
  await note.press("Enter");
  await expect(inline2).toBeFocused();
  expect(
    (await accessibleDetails(page, "#fig")).some((d) =>
      d.startsWith("1 comment on § figure"),
    ),
  ).toBe(true);

  await rendered(page);
  await page.evaluate(() => {
    (window as MarksWindow).__churn = 0;
    new MutationObserver((rs) => {
      (window as MarksWindow).__churn! += rs.length;
    }).observe(document.getElementById("p1")!, {
      childList: true,
      characterData: true,
      attributes: true,
      subtree: true,
    });
  });
  served.appendEvent(userComment("On the page as a whole.", {}));
  await told(page);
  expect(await page.evaluate(() => (window as MarksWindow).__churn)).toBe(0);

  await page.locator("#p1").click({ clickCount: 3 });
  expect(await page.evaluate(() => getSelection()?.toString())).not.toContain(
    "comment",
  );
  await page.locator(".lf-response-control").click();
  expect(
    await page.locator("#lf-anchored-comment-box-quote").textContent(),
  ).not.toContain("comment");
  await page.keyboard.press("Escape");

  const box = (await page.locator("#p2").boundingBox())!;
  const y = box.y + box.height / 2;
  await select(page, [box.x + 2, y], [box.x + box.width - 2, y]);
  await page.locator(".lf-response-control").click();
  await page.waitForFunction(
    () => document.querySelector(".lf-anchored-comment-box-draft") !== null,
  );
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Too short.",
  );
  await sending(page, "the comment on the second passage", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await expectCommentNotes(page, "#p2", 1);
  const c4 = String(
    (await served.readEvents()).filter((e) => e.kind === "comment").at(-1)!["id"],
  );
  served.appendEvent({ kind: "resolve", author: "user", thread: c4 });
  await told(page);
  await expectCommentNotes(page, "#p2", 0);
  await expect(page.locator("#p2")).not.toHaveAttribute("aria-details", /.*/);
  expect((await accessibleDetails(page, "#p1"))[0]).toMatch(/^1 comment on /);

  served.appendEvent(
    userComment("Crosses the boundary.", { quote: "to land in it. A short second" }),
  );
  await told(page);
  await expectCommentNotes(page, "#p2", 1);
  expect((await accessibleDetails(page, "#p1"))[0]).toMatch(/^2 comments on /);
  expect((await accessibleDetails(page, "#p2"))[0]).toMatch(/^1 comment on /);
});

test("any focus on a note rings its block and follows it redrawn", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    (
      await serve(NOTED_PAGE, {
        events: [userComment("Sharpen this.", { element: "p1" })],
      })
    ).url,
  );
  await expectCommentNotes(page, "#p1", 1);
  await page.locator("#p2").click();
  const note = await commentNote(page, "#p1");
  await note.evaluate((el) => (el as HTMLElement).focus());
  await expect(note).toBeFocused();
  expect(await note.evaluate((el) => el.matches(":focus-visible"))).toBe(false);
  await expectRingRound(page, "#p1");

  await page.keyboard.press("Tab");
  await expect(page.locator("#p1")).not.toHaveAttribute("data-lf-proxied", "");
  await page.evaluate(() => new Promise((r) => setTimeout(r)));
  await note.focus();
  await expect(page.locator("#p1")).toHaveAttribute("data-lf-traced", "comment");
  await expectRingRound(page, "#p1");

  await redrawBlocks(page, ["p1"]);
  await rendered(page);
  expect(
    await note.evaluate((el) =>
      Boolean(document.getElementById("p1")!.ariaDetailsElements?.includes(el)),
    ),
  ).toBe(true);
  await expect(note).toBeFocused();
  await expectRingRound(page, "#p1[data-redrawn]");
});

test("notes of one passage across two blocks each follow their block redrawn", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    (
      await serve(NOTED_PAGE, {
        events: [
          userComment("Crosses the boundary.", {
            quote: "to land in it. A short second",
          }),
        ],
      })
    ).url,
  );
  await expectCommentNotes(page, "#p1", 1);
  await expectCommentNotes(page, "#p2", 1);
  const note = await commentNote(page, "#p1");
  await note.evaluate((el) => {
    (window as MarksWindow).__lfNote = el;
    (el as HTMLElement).focus();
  });
  await redrawBlocks(page, ["p1", "p2"]);
  await rendered(page);
  expect(await noteOwners(page)).toEqual([["p1"], ["p2"]]);
  expect(
    await page.evaluate(() => {
      const held = (window as MarksWindow).__lfNote!;
      return (
        document.activeElement === held &&
        Boolean(document.getElementById("p1")!.ariaDetailsElements?.includes(held))
      );
    }),
  ).toBe(true);
  await expectRingRound(page, "#p1[data-redrawn]");
});

test("a note follows its words into another block while their first stays", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    (
      await serve(NOTED_PAGE, {
        events: [userComment("Moves on.", { quote: "to land in it." })],
      })
    ).url,
  );
  await expectCommentNotes(page, "#p1", 1);
  await page.evaluate(() => {
    const text = document.getElementById("p1")!.firstChild as Text;
    document
      .getElementById("p2")!
      .append(text.splitText(text.data.indexOf("to land in it.")));
  });
  await rendered(page);
  expect(await noteOwners(page)).toEqual([["p2"]]);
});

test("a focused note rings its block where the page draws its own annotations", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    (
      await serve(NOTED_PAGE.replace("<body>", '<body data-annotations="page">'), {
        events: [userComment("Sharpen this.", { element: "p1" })],
      })
    ).url,
  );
  await expectCommentNotes(page, "#p1", 1);
  const note = await commentNote(page, "#p1");
  await page.keyboard.press("Tab");
  await note.focus();
  await expect(note).toBeFocused();
  await expectRingRound(page, "#p1");
  await note.evaluate((el) => (el as HTMLElement).blur());
  await expect(page.locator("[data-lf-proxied]")).toHaveCount(0);
});

test("a revision keeps a block naming its comment note alongside authored aria-details", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE, {
    events: [
      userComment("Note on first passage.", { element: "p1", quote: "first passage" }),
    ],
  });
  await openPage(page, served.baseUrl);
  await expectCommentNotes(page, "#p1", 1);
  await served.publish(
    2,
    NOTED_PAGE.replace('<p id="p1">', '<p id="p1" aria-details="p2">'),
    "Point the first passage at the second",
  );
  await told(page);
  await expect(page.locator("#p2")).toBeAttached();
  await rendered(page);
  expect(
    await page.evaluate(() =>
      document
        .getElementById("p1")!
        .ariaDetailsElements?.map((el) => el.id || el.textContent)
        .join("|"),
    ),
  ).toBe("p2|1 comment");
});

test("a comment leaves its block as the page wrote it", async ({ page, serve }) => {
  const served = await serve(COMMENTED_LIST_PAGE);
  await openPage(page, served.url);
  const readList = () =>
    page.evaluate(() => ({
      children: [...document.getElementById("list")!.children].map((el) => el.id),
      after: document.getElementById("after")!.getBoundingClientRect().top,
    }));
  const before = await readList();
  served.appendEvent(userComment("Is this list complete?", { element: "list" }));
  await told(page);
  await expectCommentNotes(page, "#list", 1);
  expect(await readList()).toEqual(before);
});

test("a mark in a shadow tree paints there and hands its host the pointer", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Shadow words",
      '<h1>Shadow words</h1><lf-staged-words id="host"></lf-staged-words>',
    ),
    {
      events: [
        userComment("Which words?", {
          element: "staged",
          quote: "stages in its shadow",
        }),
      ],
      files: {
        "page/registry.json": JSON.stringify({
          "lf-staged-words": {
            description: "A widget whose shadow root holds a sentence.",
            attributes: { properties: {}, required: ["id"] },
            content: "empty",
            shadow: true,
            example: '<lf-staged-words id="example"></lf-staged-words>',
          },
        }),
        "page/widgets/lf-staged-words.js": fs.readFileSync(
          path.join(REPO_ROOT, "tests", "fixtures", "widgets", "staged-words.js"),
          "utf8",
        ),
      },
    },
  );
  await openPage(page, served.url);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  expect(await painted(page, "lf-mark")).toBe("stages in its shadow");
  const holder = page.locator("#host").locator("#staged");
  await expect(holder).toHaveAttribute("data-lf-marked-words", "");
  expect(
    await holder.evaluate(
      (p) => getComputedStyle(p, "::highlight(lf-mark)").backgroundColor,
    ),
  ).not.toBe("rgba(0, 0, 0, 0)");
  const [x, y] = await markPoint(page, "lf-mark");
  await page.mouse.move(x - 40, y - 40);
  await page.mouse.move(x, y, { steps: 3 });
  await expect(page.locator("[data-lf-over-mark]")).toHaveCount(1);
  await expect(page.locator("#host[data-lf-over-mark]")).toHaveCount(1);
});

test("a thread on a tab not chosen lights once the tab is chosen", async ({
  page,
  serve,
}) => {
  const served = await serve(ROOT_TABS_HTML, {
    events: [
      userComment(
        "Which run is this?",
        { element: "rehearsal-results" },
        { id: "results-thread" },
      ),
    ],
  });
  await openPage(page, served.url);
  const results = page.locator("#rehearsal-results");
  await expect(results).toBeHidden();
  await page.getByRole("tab", { name: "Evidence" }).click();
  await expect(results).toBeVisible();
  await openThreads(page);
  await page
    .locator(`${panelView("threads")} .lf-fp-thread[data-lf-key="results-thread"]`)
    .hover();
  await rendered(page);
  expect(((await results.getAttribute("data-lf-mark")) ?? "").split(/\s+/)).toContain(
    "hover",
  );
});
