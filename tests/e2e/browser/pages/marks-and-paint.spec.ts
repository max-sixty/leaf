/** The marks Leaf paints on a page's visuals stand above what the visual draws and
 *  never over its contents. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import { openPanelThread } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { readMark, type Rgb, ringsDrawn, sampleRect } from "../../harness/rings.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  marginsLaidOut,
  openPage,
  panelSettled,
  rendered,
  resized,
} from "../../harness/waits.ts";
import { showOnPage } from "../anchors/helpers.ts";
import { FAN_OUT, pagesInPage } from "./helpers.ts";

test.use({ watchShifts: false });

/** Open the thread in the panel and go from it to its words on the page, where it
 *  stands selected. */
async function standOnThread(page: Page, thread: string): Promise<void> {
  await openPanelThread(page, thread);
  await showOnPage(page);
  await panelSettled(page, false);
}

test("a widget declaring it renders a picture exposes a comment target", async ({
  page,
  serve,
}) => {
  // Which widgets those are is theirs to declare (`visual`), so one the runtime has
  // never treated as a picture becomes a target on the strength of its declaration.
  const shipped = (name: string) =>
    JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "packages", name, "registry.json"), "utf8"),
    ) as Record<string, Record<string, unknown>>;
  expect(shipped("diagram")["lf-diagram"]!["visual"]).toBeTruthy();
  const served = await serve(
    leafPage(
      "pictures",
      `
<h1 id="t">Pictures</h1>
<p id="p">Two renderings, neither of them the page's own words.</p>
<lf-diagram id="flow"><pre>
graph LR
  A --> B
</pre></lf-diagram>
<lf-code id="tree"><pre><code>feeders/
  mount.py  +2 -2
</code></pre></lf-code>
`,
    ),
    {
      files: {
        "page/registry.json": JSON.stringify({
          "lf-code": { ...shipped("default")["lf-code"], visual: "whole" },
        }),
      },
    },
  );
  await openPage(page, served.url);
  const response = page.locator(".lf-response-control");
  // The inner svg belongs to the renderer and carries generated ids; the anchor belongs
  // to the widget that holds it.
  for (const [id, press] of [
    ["flow", "#flow svg"],
    ["tree", "#tree"],
  ] as const) {
    await page.locator(press).click({ modifiers: ["Alt"] });
    await response.click();
    const target = page.locator(`#${id}`);
    await expect(target).toHaveAttribute("data-lf-projected-mark");
    await expect(target).toHaveAttribute("data-lf-mark", /\bpending\b/);
    if (id === "tree") {
      const mark = await readMark(target);
      expect(mark?.style).toBe("solid");
      expect(mark?.width).toBeGreaterThan(0);
    }
    await page.keyboard.press("Escape");
  }

  // A paragraph is still text: the click reaches no picture and raises nothing.
  await page.locator("#p").click();
  await expect(response).toBeHidden();
});

/** The shot release-notes ships, compared by slider, clear of the floating panel at the
 *  window's foot. */
async function openConsoleShot(page: Page, serve: ServeFixture): Promise<Locator> {
  await openPage(page, (await serve.authored("release-notes")).url);
  const shot = page.locator("#rn-console-shot");
  await shot.getByRole("radio", { name: "Slider", exact: true }).click();
  await expect(shot.locator(".lf-shotcomparison")).toBeVisible();
  await shot.evaluate((node) => node.scrollIntoView({ block: "center" }));
  return shot;
}

/** Take `shot`, or one picture of it, before and after `mark` marks it, and read what
 *  share of the mark's ink each side of its brackets and each of their four end caps
 *  newly shows. */
async function bracketInk(shot: Locator, mark: () => Promise<void>) {
  const page = shot.page();
  const box = (await shot.boundingBox())!;
  // Room for the mark, which stands outside the target.
  const room = 12;
  const clip = {
    x: Math.floor(box.x) - room,
    y: Math.floor(box.y) - room,
    width: Math.ceil(box.x + box.width) - Math.floor(box.x) + 2 * room,
    height: Math.ceil(box.y + box.height) - Math.floor(box.y) + 2 * room,
  };
  const quiet = await page.screenshot({ clip });
  await mark();
  const ink = await shot.evaluate((element) => {
    // A mixed ink computes as `color(srgb ...)`, and a canvas reads any colour as bytes.
    const pen = document.createElement("canvas").getContext("2d")!;
    pen.fillStyle = getComputedStyle(element).outlineColor;
    pen.fillRect(0, 0, 1, 1);
    return [...pen.getImageData(0, 0, 1, 1).data.slice(0, 3)] as unknown as Rgb;
  });
  const painted = await page.screenshot({ clip });

  // The mark's edges are its outline's outer box.
  const outline = (await readMark(shot))!;
  const reach = outline.offset + outline.width;
  const left = box.x - reach - clip.x;
  const top = box.y - reach - clip.y;
  const right = left + box.width + 2 * reach;
  const bottom = top + box.height + 2 * reach;
  const [low, high] = [Math.floor, Math.ceil];
  const sides = {
    left: [low(left) - 1, low(top) + 4, high(left) + 2, high(bottom) - 4],
    right: [low(right) - 2, low(top) + 4, high(right) + 1, high(bottom) - 4],
    "top-left": [low(left + 4), low(top) - 1, high(left + 10), high(top) + 2],
    "top-right": [low(right - 10), low(top) - 1, high(right - 4), high(top) + 2],
    "bottom-left": [low(left + 4), low(bottom) - 1, high(left + 10), high(bottom) + 2],
    "bottom-right": [
      low(right - 10),
      low(bottom) - 1,
      high(right - 4),
      high(bottom) + 2,
    ],
  } as const;
  const shares: Record<string, number> = {};
  for (const [side, edge] of Object.entries(sides)) {
    const [before, after] = [
      (await sampleRect(page, quiet, edge)).pixels,
      (await sampleRect(page, painted, edge)).pixels,
    ];
    const inked = after.filter(
      (pixel, n) =>
        pixel.some((channel, c) => channel !== before[n]![c]) &&
        pixel.every((channel, c) => Math.abs(channel - ink[c]!) <= 40),
    ).length;
    shares[side] = inked / Math.max(edge[2] - edge[0], edge[3] - edge[1]);
  }
  return shares;
}

test("a screenshot's comment contour paints above its edge-to-edge frame", async ({
  page,
  serve,
}) => {
  // The picture fills its side of the slider, so its brackets stand on the slider's frame,
  // its divider and the other picture.
  const shot = await openConsoleShot(page, serve);
  const picture = shot.locator('[data-lf-part="image:before"]');
  const shares = await bracketInk(picture, async () => {
    const comparison = shot.locator(".lf-shotcomparison");
    const { width } = (await shot.boundingBox())!;
    await comparison.click({ modifiers: ["Alt"], position: { x: width / 4, y: 80 } });
    await expect(comparison).toHaveAttribute("data-lf-position", "50");
    await expect(page.locator(".lf-response-control")).toBeVisible();
    await expect(picture).toHaveAttribute("data-lf-projected-mark", "");
    await expect(picture).toHaveAttribute("data-lf-mark", /\bpending\b/);
  });
  for (const [side, share] of Object.entries(shares)) {
    expect(share, side).toBeGreaterThan(0);
  }
});

test("a screenshot's margin trace paints both quiet brackets", async ({
  page,
  serve,
}) => {
  const shot = await openConsoleShot(page, serve);
  const shares = await bracketInk(shot, async () => {
    // Trace a package's contribution; the shot's own actions live in its control rail.
    await pagesInPage.call("offerReview", shot, "Review capture");
    await marginsLaidOut(page);
    await page.getByRole("button", { name: "Review capture", exact: true }).hover();
    await expect(shot).toHaveAttribute("data-lf-traced", "");
  });
  for (const [side, share] of Object.entries(shares)) {
    expect(share, side).toBeGreaterThanOrEqual(0.5);
  }
  await shot.getByRole("radio", { name: "Pair", exact: true }).click();
  await expect(shot.locator('.lf-shotframe[data-lf-shot-state="after"]')).toBeVisible();
});

test("a focused card's comment never paints over the card's contents", async ({
  page,
  serve,
}) => {
  // The metric fills its host edge to edge, so a mark projected above the widget would
  // sit above every word it draws. The interior is compared with the mark taken off.
  const served = await serve.authored("live-progress");
  await served.appendEvent({
    kind: "comment",
    id: "blocked-card-comment",
    author: "user",
    revision: served.version,
    text: "Swap this with the next block.",
    anchor: { element: "lp-k-checks" },
  });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await standOnThread(page, "blocked-card-comment");
  const card = page.locator("#lp-k-checks");
  await expect(card).toHaveAttribute("data-lf-mark", /\bhere\b/);
  await card.scrollIntoViewIfNeeded();
  // Include the floating thread's final placement and shadow in both captures.
  await rendered(page);
  const box = (await card.boundingBox())!;
  const inset = 3;
  const clip = {
    x: Math.ceil(box.x) + inset,
    y: Math.ceil(box.y) + inset,
    width: Math.floor(box.width) - 2 * inset - 1,
    height: Math.floor(box.height) - 2 * inset - 1,
  };
  const marked = await page.screenshot({ clip });
  await card.evaluate((node) => node.style.setProperty("outline", "none", "important"));
  const bare = await page.screenshot({ clip });
  await card.evaluate((node) => node.style.removeProperty("outline"));
  // One encoder writes both files, so equal pictures are equal bytes.
  expect(
    marked.equals(bare),
    "the selected comment painted inside the metric card",
  ).toBe(true);
});

test("a marked scrolling visual keeps its keyboard focus ring", async ({
  page,
  serve,
}) => {
  // The drawing takes focus and the host, which holds the comment, shows it as the
  // drawing's face, so the comment's trace there must not clip the ring to its sides.
  const served = await serve(
    leafPage(
      "scrolling diagram",
      `\n<h1 id="t">Calls</h1>\n<lf-diagram id="flow"><pre>\n${FAN_OUT}</pre></lf-diagram>\n`,
    ),
    {
      events: [
        {
          kind: "comment",
          id: "diagram-comment",
          author: "user",
          revision: 1,
          text: "Keep the focus visible.",
          anchor: { element: "flow" },
        },
      ],
    },
  );
  await openPage(page, served.url);
  await resized(page, 760, 900);
  const diagram = page.locator("#flow");
  const drawing = diagram.locator(".lf-diagram-drawing");
  await expect(drawing).toHaveAttribute("data-lf-more-after", "");
  await page.keyboard.press("Shift");
  await drawing.focus();
  await expect(drawing).toBeFocused();
  expect(await drawing.evaluate((node) => node.matches(":focus-visible"))).toBe(true);
  const rings = await ringsDrawn(page);
  expect(rings).toHaveLength(1);
  expect(rings[0]).toMatchObject({ focused: true, cuts: [], covers: [] });

  // Entering its thread marks the host, one outline, rather than adding a second.
  await resized(page, 1200, 900);
  await standOnThread(page, "diagram-comment");
  await expect(diagram).toHaveAttribute("data-lf-mark", /\bhere\b/);
  await expect(page.locator("[data-lf-mark]")).toHaveCount(1);
  await expect(diagram).toHaveCSS("outline-style", "solid");
});
