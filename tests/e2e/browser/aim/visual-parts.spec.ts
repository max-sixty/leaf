/** Aims and comments on the parts of a picture: the groups an author names in their own
 *  drawing, the parts a widget's `visual` contract offers, and a diagram's boxes. */
import type { Locator, Page } from "playwright/test";
import {
  boxOf,
  expectCommentNotes,
  openPanelThread,
  PANEL_THREAD,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { readMark, tokenColor } from "../../harness/rings.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import {
  openPage,
  panelSettled,
  rendered,
  resized,
  sending,
  waitForRevision,
} from "../../harness/waits.ts";
import {
  altClick,
  COMMENT_BAR,
  lastComment,
  legendFor,
  legendIds,
  openCompactComment,
  openSource,
  renderAim,
  SELECT_HINT,
} from "./helpers.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { widgetFiles } from "../../harness/widget-fixture.ts";

test.use({ watchShifts: false });

const AIMED = "[data-lf-aimed]";
const DRAFT = `${COMMENT_BAR}-draft`;
const QUOTE = `#${COMMENT_BAR.slice(1)}-quote`;
const PROJECTED = "data-lf-projected-mark";

const strokesOf = (part: Locator) =>
  part.evaluate((node) => {
    const shapes = "path, rect, circle, ellipse, line, polyline, polygon";
    const drawn = node.matches(shapes) ? [node] : [...node.querySelectorAll(shapes)];
    return drawn.map((shape): [string, number] => {
      const { stroke, strokeWidth } = getComputedStyle(shape);
      return [stroke, parseFloat(strokeWidth)];
    });
  });
const strokeOf = (shape: Locator) =>
  shape.evaluate((node) => getComputedStyle(node).stroke);

/** Require `part` to wear the comment mark along each shape it draws, with no outline
 *  round it. */
async function expectDrawnIn(part: Locator): Promise<void> {
  await expect(part).toHaveCSS("outline-style", "none");
  const ink = await tokenColor(part.page(), "--lf-mark-ink");
  const strokes = await strokesOf(part);
  expect(strokes.length).toBeGreaterThan(0);
  for (const stroke of strokes) expect(stroke).toEqual([ink, 1.5]);
}

/** Hold ⌥ over `target`, run `check` on the one thing aimed at, and let go. */
async function aimingAt(
  target: Locator,
  check: (aimed: Locator) => Promise<void>,
  position?: { x: number; y: number },
): Promise<void> {
  const page = target.page();
  const aimed = page.locator(AIMED);
  await target.hover(position ? { position } : {});
  await page.keyboard.down("Alt");
  await expect(aimed).toHaveCount(1);
  await check(aimed);
  await page.keyboard.up("Alt");
  await expect(aimed).toHaveCount(0);
}

test("a picture is one element however many ids its renderer coined", async ({
  page,
  serve,
}) => {
  // The aim over an edge, which the renderer draws for no declared part, and the legend
  // stop at the widget.
  await openSource(
    page,
    serve,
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
  );
  const edge = page.locator("#flow svg .pele-edge .pele-marker").first();
  await expect(edge).toBeVisible();
  await aimingAt(edge, (aimed) => expect(aimed).toHaveId("flow"));
  await page.keyboard.press("l");
  await expect(legendFor(page, "t")).toBeVisible();
  expect(new Set(await legendIds(page))).toEqual(new Set(["t", "p", "flow", "tree"]));
  await edge.hover();
  await expect(page.locator(".lf-inspect-tag")).toHaveText("lf-diagram · flow");
});

test("an authored drawing offers each named group to a comment", async ({
  page,
  serve,
}) => {
  const served = await openSource(
    page,
    serve,
    leafPage(
      "drawing",
      `
<h1 id="t">Drawing</h1>
<figure id="fig"><svg viewBox="0 0 250 80" width="250" height="80" role="img"
aria-label="A drawer beside a page"><g id="fig-drawer" aria-label="The drawer"><rect
x="2" y="2" width="100" height="56" fill="#ddd"></rect><text x="52" y="34"
text-anchor="middle" fill="#333">Drawer</text><g id="fig-handle"><rect x="36" y="44"
width="32" height="8" fill="#999"></rect></g></g>
<g id="fig-arrow"><line x1="104" y1="14" x2="128" y2="46" stroke="#333"></line><polygon
points="126,43 117,38 124,32" fill="#333"></polygon></g>
<rect x="130" y="2" width="100" height="56" fill="#ddd"></rect>
<g id="fig-key"><text x="130" y="76" fill="#333">page, 600px</text></g>
<g id="fig-dot"><defs><circle id="fig-mark" r="3" fill="#333"></circle></defs><use
href="#fig-mark" x="236" y="70"></use></g></svg></figure>
`,
    ),
  );
  const ink = await tokenColor(page, "--lf-mark-ink");
  const words = "rgb(51, 51, 51)";
  const drawer = page.locator("#fig-drawer > rect");
  const handle = page.locator("#fig-handle rect");
  const corner = { x: 8, y: 8 };
  await test.step("a part drawn in a frame is marked on the frame alone", async () => {
    await aimingAt(
      drawer,
      async () => {
        await expectDrawnIn(drawer);
        expect(await strokeOf(handle)).toBe("none");
        await expect(page.locator("#fig-drawer text")).toHaveCSS("fill", words);
      },
      corner,
    );
    await aimingAt(handle, async () => {
      await expectDrawnIn(handle);
      expect(await strokeOf(drawer)).toBe("none");
    });
  });
  // Its diagonal line's box holds its tip, so it has no frame.
  await test.step("an arrow is marked on every shape", () =>
    aimingAt(page.locator("#fig-arrow polygon"), async (aimed) => {
      await expect(aimed).toHaveId("fig-arrow");
      await expectDrawnIn(aimed);
    }));
  await test.step("a part of words, or of a marker used, wears an outline", async () => {
    const key = page.locator("#fig-key");
    for (const [inside, id] of [
      ["#fig-key text", "fig-key"],
      ["#fig-dot use", "fig-dot"],
    ] as const) {
      await aimingAt(page.locator(inside), async (aimed) => {
        await expect(aimed).toHaveId(id);
        await expect(aimed).toHaveCSS("outline-style", "solid");
        await expect(aimed).toHaveCSS("outline-color", ink);
        await expect(key.locator("text")).toHaveCSS("fill", words);
      });
      await expect(key).toHaveCSS("outline-style", "none");
    }
  });
  await test.step("a shape with no id reaches the figure", () =>
    aimingAt(page.locator("#fig svg > rect"), (aimed) =>
      expect(aimed).toHaveId("fig"),
    ));

  // The comment names the part as a figure by its label, not by SVG's `g`.
  await altClick(drawer, corner);
  await expect(page.locator(QUOTE)).toHaveText("§ figure · The drawer");
  await openCompactComment(page, "wider");
  await sending(page, "the comment on the drawer", () => page.keyboard.press("Enter"));
  expect((await lastComment(served)).anchor).toEqual({ element: "fig-drawer" });
});

/** Open a page of one registered visual, with a user's comment on `part` where given. */
async function openVisual(
  page: Page,
  serve: ServeFixture,
  part?: string,
  attributes = "",
  comments = part === undefined ? [] : [partComment("visual", part)],
) {
  const served = await serve(
    leafPage(
      "registered visual parts",
      `<h1 id="title">Registered visual parts</h1>
<lf-test-visual id="visual"${attributes}></lf-test-visual>`,
    ),
    {
      files: widgetFiles(
        "lf-test-visual",
        {
          description:
            "A generic rendered visual used to exercise Leaf's package contract.",
          attributes: {
            properties: {
              staged: { type: "boolean" },
              "outer-part": { type: "string" },
            },
            required: ["id"],
          },
          content: "empty",
          visual: { prefixes: ["out", "inn", "htm"] },
          example: '<lf-test-visual id="visual"></lf-test-visual>',
        },
        "visual-fixture",
      ),
      events: comments,
    },
  );
  await openPage(page, served.url);
  return served;
}

const partComment = (element: string, part?: string) => ({
  kind: "comment" as const,
  id: `${part ?? "whole"}-comment`,
  author: "user" as const,
  revision: 1,
  text: "Why does this branch?",
  anchor: part === undefined ? { element } : { element, part },
});

test("a package's visual gets nested hits and can narrow a paint surface", async ({
  page,
  serve,
}) => {
  await openVisual(page, serve);
  const ink = await tokenColor(page, "--lf-mark-ink");
  // The outer part names a surface, which leaves out its decorative line.
  await aimingAt(
    page.locator("#outer-surface"),
    async (aimed) => {
      await expect(aimed).toHaveId("outer-surface");
      await expectDrawnIn(aimed);
      expect(await strokeOf(page.locator("#outer-decoration"))).not.toBe(ink);
    },
    { x: 20, y: 20 },
  );
  // The inner part wins though the containing part is stated first. It names no surface,
  // so it draws along the diamond it is drawn in.
  const diamond = page.locator("#inner path");
  await aimingAt(diamond, async () => {
    await expectDrawnIn(diamond);
    expect(await strokeOf(page.locator("#inner line"))).not.toBe(ink);
  });
});

test("a part drawn in another state stands on its visual until travel reveals it", async ({
  page,
  serve,
}) => {
  await openVisual(page, serve, "inner", " staged");
  const inner = page.locator("#inner");
  await expect(inner).toBeHidden();
  await resized(page, 1800, 900);
  await page.keyboard.press("t");
  await expect(page.locator(".lf-page-thread")).toBeFocused();
  await expect(inner).toBeVisible();
  const diamond = inner.locator("path");
  await expect(diamond).toHaveAttribute("data-lf-mark", /\bhere\b/);
  await expect(page.locator("#visual")).not.toHaveAttribute("data-lf-mark", /.*/);
  await expectDrawnIn(diamond);
});

for (const by of ["user", "agent"] as const)
  test(`the ${by}'s Resolve ${by === "user" ? "opens the comment on an undrawn part, which the visual then draws" : "keeps the card the user is in, and the visual leaves the next undrawn part undrawn"}`, async ({
    page,
    serve,
  }) => {
    const served = await openVisual(page, serve, undefined, " staged", [
      partComment("visual"),
      partComment("visual", "inner"),
    ]);
    await resized(page, 1800, 900);
    await page.locator(".lf-margin-marker").first().click();
    const card = page.locator(".lf-margin-preview .lf-page-thread");
    const resolve = card.getByRole("button", { name: "Resolve thread", exact: true });
    const inner = page.locator("#inner");
    await expect(card).toHaveAttribute("data-lf-thread", "whole-comment");
    await expect(inner).toBeHidden();
    if (by === "user") await resolve.click();
    else {
      await resolve.focus();
      await served.appendEvent({
        kind: "resolve",
        author: "agent",
        agent: "Claude",
        thread: "whole-comment",
      });
    }
    if (by === "user") {
      await expect(card).toHaveAttribute("data-lf-thread", "inner-comment");
      await expect(inner).toBeVisible();
    } else {
      await expect(card).toHaveAttribute("data-lf-resolved", "");
      await rendered(page);
      await expect(card).toHaveAttribute("data-lf-thread", "whole-comment");
      await expect(inner).toBeHidden();
    }
  });

test("a visual part replays its comment and takes a new one from a click", async ({
  page,
  serve,
}) => {
  await openVisual(page, serve, "inner");
  await page.keyboard.press("t");
  await expect(page.locator(".lf-page-thread")).toBeFocused();
  await expect(page.locator("#inner")).toHaveAttribute(PROJECTED, "");
  await expect(page.locator("#outer")).not.toHaveAttribute(PROJECTED, "");

  await page.keyboard.press("Escape");
  await altClick(page.locator("#html-surface"));
  await expect(page.locator(DRAFT)).toBeVisible();
  await expect(page.locator('[data-lf-mark~="pending"]')).toHaveId("html-surface");
  await expect(page.locator("#html")).toHaveAttribute(PROJECTED, "");
});

test(
  "two parts of a picture named alike leave the page and the other parts working",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await openVisual(page, serve, undefined, ' outer-part="inner"');
    // A comment on either of the two is on the picture, rather than on the wrong one.
    for (const [at, anchor] of [
      ["#html-surface", { element: "visual", part: "html" }],
      ["#inner path", { element: "visual" }],
    ] as const) {
      await altClick(page.locator(at));
      await expect(page.locator(DRAFT)).toBeVisible();
      await page.keyboard.type("Which store is this?");
      await sending(page, "the comment", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );
      expect((await lastComment(served)).anchor).toMatchObject(anchor);
      await page.keyboard.press("Escape");
    }
    expect((await lastComment(served)).anchor).not.toHaveProperty("part");
    await consumeBrowserErrors(
      page,
      '<lf-test-visual id="visual"> failed: A visual source names part inner twice',
    );
  },
);

test("a press on a mark over a picture takes the part under the mark", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "calls",
      `<p id="above" style="margin: 0">${"Six hours of a town's calls. ".repeat(12)}</p><svg id="map" viewBox="0 0 300 200" style="display: block;
width: 100%; margin: 0"><g id="call" aria-label="The call at the station"><rect width="300"
height="200" fill="#ddd"></rect></g></svg><p id="below" style="margin: 0">${"Each dot is a call. ".repeat(12)}</p>`,
    ),
    {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Which town is this?",
          anchor: { element: "map" },
        },
      ],
    },
  );
  await openPage(page, served.url);
  const mark = page.locator('[data-lf-margin-for="map"] .lf-margin-marker');
  const pressMark = async () => {
    await page.keyboard.press("s");
    await expect(page.locator(SELECT_HINT).first()).toBeVisible();
    await mark.click();
    await openCompactComment(page, "This one waited an hour.");
    await sending(page, "the comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    return (await lastComment(served)).anchor;
  };
  const covers = async () => {
    const [on, map] = [await boxOf(mark), await boxOf(page.locator("#map"))];
    return on.y >= map.y && on.x + on.width <= map.x + map.width;
  };
  // On a narrow window the mark covers the part.
  await resized(page, 390, 780);
  await expect.poll(covers).toBe(true);
  expect(await pressMark()).toEqual({ element: "call" });
  // In the margin it covers nothing, and stands for the picture.
  await page.keyboard.press("Escape");
  await resized(page, 1400, 900);
  await expect.poll(covers).toBe(false);
  expect(await pressMark()).toEqual({ element: "map" });
});

test("a visual surface narrows paint without narrowing interaction", async ({
  page,
  serve,
}) => {
  await openVisual(page, serve, "outer");
  const marked = page.locator("[data-lf-mark]");
  await expect(marked).toHaveCount(0);
  await page.locator(".lf-margin-marker").first().click();
  await expect(
    page.locator('.lf-margin-preview .lf-page-thread[data-lf-thread="outer-comment"]'),
  ).toBeVisible();
  await expect(page.locator("#outer")).toHaveAttribute(PROJECTED, "");
  await expect(marked).toHaveId("outer-surface");
  await expect(page.locator(".lf-floating-panel")).not.toHaveAttribute(
    "data-lf-open",
    /./,
  );
  await expect(page.locator(DRAFT)).toBeHidden();

  // A press on the line the surface leaves out still aims at the part.
  const { x, y } = await page
    .locator("#outer-decoration")
    .evaluate((line: SVGLineElement) => {
      const middle = (a: SVGAnimatedLength, b: SVGAnimatedLength) =>
        (a.baseVal.value + b.baseVal.value) / 2;
      const at = new DOMPoint(
        middle(line.x1, line.x2),
        middle(line.y1, line.y2),
      ).matrixTransform(line.getScreenCTM()!);
      return { x: at.x, y: at.y };
    });
  await page.keyboard.down("Alt");
  await page.mouse.click(x, y);
  await page.keyboard.up("Alt");
  await expect(page.locator(DRAFT)).toBeVisible();
  await expect(page.locator("#outer-surface")).toHaveAttribute(
    "data-lf-mark",
    /\bpending\b/,
  );
});

test("a widget's Comment button opens the box on a part of its drawing", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("plan", '<h1 id="t">Plan</h1><lf-picked-part id="plan"></lf-picked-part>'),
    {
      files: widgetFiles(
        "lf-picked-part",
        {
          description: "A drawing with a Comment button of its own.",
          attributes: { required: ["id"] },
          content: "empty",
          visual: { prefixes: ["thing:"] },
          example: '<lf-picked-part id="plan"></lf-picked-part>',
        },
        "picked-part",
      ),
    },
  );
  await openPage(page, served.url);
  await page.getByRole("button", { name: "Comment on the sofa" }).click();
  await openCompactComment(page, "Could it stand by the window?");
  await sending(page, "the comment", () => page.keyboard.press("ControlOrMeta+Enter"));
  expect((await lastComment(served)).anchor).toEqual({
    element: "plan",
    part: "thing:sofa",
    shown: { label: "Sofa" },
  });
});

test("c on a part, a shape or a row comments on it, past the question's thread", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "room",
      `<lf-group id="ask"><h2>Which piece goes first?</h2>
<svg id="plan" viewBox="0 0 200 60" width="200" role="img" aria-label="Plan">
<g id="door" tabindex="0" aria-label="Door"><rect width="60" height="60"/></g></svg>
<table><tbody><tr id="rug" tabindex="0"><td>Rug</td></tr></tbody></table>
<lf-picked-part id="room"></lf-picked-part></lf-group>
<table id="paints"><tbody><tr id="ochre" tabindex="0"><td>Ochre</td></tr></tbody></table>`,
    ),
    {
      files: widgetFiles(
        "lf-picked-part",
        {
          description: "A drawing that asks the user to pick one of its parts.",
          attributes: { required: ["id"] },
          content: "empty",
          visual: { prefixes: ["thing:"] },
          verbs: {
            pick: { detail: { properties: { value: { type: "string" } } } },
          },
          question: "pick",
          example: '<lf-picked-part id="room"></lf-picked-part>',
        },
        "picked-part",
      ),
      events: [
        { ...partComment("ask"), id: "ask-comment" },
        partComment("room"),
        { ...partComment("paints"), id: "paints-comment" },
      ],
    },
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const card = page.locator(".lf-margin-preview");
  const box = page.locator(DRAFT);
  const sofa = page.locator('[data-lf-part="thing:sofa"]');
  const onSofa = () => sofa.click({ position: { x: 20, y: 40 } });
  const expectNew = async (named: string) => {
    await page.keyboard.press("c");
    await expect(box).toBeVisible();
    await expect(page.locator(QUOTE)).toContainText(named);
    await page.keyboard.press("Escape");
    await expect(box).toBeHidden();
  };

  await test.step("by keyboard", async () => {
    for (const [at, named] of [
      ["#door", "Door"],
      ["#rug", "Rug"],
      ["#ochre", "Ochre"],
      ['[data-lf-part="thing:sofa"]', "Sofa"],
    ] as const) {
      await page.keyboard.press("Tab");
      await page.locator(at).focus();
      await rendered(page);
      await expect(card).toBeHidden();
      await expectNew(named);
    }
  });
  await test.step("by pointer, with the picture's card closed and open", async () => {
    await onSofa();
    await expectNew("Sofa");
    await page.locator('[data-lf-margin-for="room"] .lf-margin-marker').click();
    await expect(card).toBeVisible();
    await onSofa();
    await expectNew("Sofa");
  });
  await test.step("the part's own thread is the one c continues there", async () => {
    await onSofa();
    await page.keyboard.press("c");
    await openCompactComment(page, "This one blocks the door.");
    await sending(page, "the comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const { id, anchor } = await lastComment(served);
    expect(anchor).toMatchObject({ element: "room", part: "thing:sofa" });
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    await onSofa();
    await page.keyboard.press("c");
    await expect(
      page.locator(`[data-lf-thread="${id}"]`).locator("leaf-text"),
    ).toBeFocused();
  });
  await test.step("a control of the widget goes on with its thread", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.locator('[data-lf-part="thing:table"]').focus();
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("button", { name: "Comment on the sofa" }),
    ).toBeFocused();
    await page.keyboard.press("c");
    await expect(
      page.locator('[data-lf-thread="whole-comment"]').locator("leaf-text"),
    ).toBeFocused();
  });
});

test("a visual's HTML surface uses one box for aim and mark", async ({
  page,
  serve,
}) => {
  await openVisual(page, serve, "html");
  const surface = page.locator("#html-surface");
  const ring = async () => {
    const mark = (await readMark(surface))!;
    return { box: await boxOf(surface), grow: mark.offset + mark.width };
  };
  await page.locator(".lf-margin-marker").first().click();
  await expect(page.locator("#html")).toHaveAttribute(PROJECTED, "");
  await expect(page.locator("[data-lf-mark]")).toHaveId("html-surface");
  await expect(surface).toHaveCSS("outline-style", "solid");
  const marked = await ring();
  await aimingAt(surface, async (aimed) => {
    await expect(aimed).toHaveId("html-surface");
    expect(await ring()).toEqual(marked);
  });
});

const SHADOW_VISUAL = widgetFiles(
  "lf-test-shadow-visual",
  {
    description:
      "A clipped shadow-root visual used to exercise Leaf's package contract.",
    attributes: { required: ["id"] },
    content: "empty",
    shadow: true,
    visual: { prefixes: ["wid"] },
    example: '<lf-test-shadow-visual id="shadow-visual"></lf-test-shadow-visual>',
  },
  "shadow-visual",
);

test("a shadow visual's surface is clipped by its host", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "shadow visual clipping",
      `<h1 id="title">Shadow visual clipping</h1>
<lf-test-shadow-visual id="shadow-visual"></lf-test-shadow-visual>`,
    ),
    {
      files: SHADOW_VISUAL,
      events: [partComment("shadow-visual", "wide")],
    },
  );
  await openPage(page, served.url);
  const host = page.locator("#shadow-visual");
  const surface = host.locator("#wide-surface");
  await page.locator(".lf-margin-marker").first().click();
  await expect(surface).toHaveAttribute("data-lf-mark", /./);
  await expectDrawnIn(surface);
  await expect(host).toHaveCSS("overflow-x", "hidden");
  expect((await boxOf(surface)).width).toBeGreaterThan((await boxOf(host)).width + 10);
  await aimingAt(
    surface,
    async (aimed) => {
      await expect(aimed).toHaveId("wide-surface");
      await expectDrawnIn(surface);
    },
    { x: 20, y: 20 },
  );
});

test("a press on a mark over a shadow visual takes the part under the mark", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "shadow visual under a mark",
      `<style>#shadow-visual { zoom: 3.42 }</style>
<p style="margin: 0">${"Six hours of a town's calls. ".repeat(12)}</p>
<lf-test-shadow-visual id="shadow-visual"></lf-test-shadow-visual>
<p style="margin: 0">${"Each dot is a call. ".repeat(12)}</p>`,
    ),
    {
      files: SHADOW_VISUAL,
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "What does this show?",
          anchor: { element: "shadow-visual" },
        },
      ],
    },
  );
  await openPage(page, served.url);
  await resized(page, 390, 780);
  // The part reaches the corner the mark stands in.
  await page.locator("#wide-surface").evaluate((part) => part.setAttribute("y", "0"));
  await page.keyboard.press("s");
  await expect(page.locator(SELECT_HINT).first()).toBeVisible();
  await page.locator(".lf-margin-marker").click();
  await openCompactComment(page, "This runs past the edge.");
  await sending(page, "the comment", () => page.keyboard.press("ControlOrMeta+Enter"));
  expect((await lastComment(served)).anchor).toMatchObject({
    element: "shadow-visual",
    part: "wide",
  });
});

const partDiagram = (graph: string) =>
  leafPage(
    "diagram parts",
    `
<h1 id="t">Request path</h1>
<lf-diagram id="flow"><pre>
graph LR
${graph}
</pre></lf-diagram>
`,
  );
const PART_DIAGRAM_PAGE = partDiagram(
  "  S[Start request] --> H[Handle request] --> U[Result]",
);

test("a rounded diagram part's aim follows its rounded edge", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    PART_DIAGRAM_PAGE.replace("S[Start request]", "S([Start request])"),
  );
  const rounded = page.locator('#flow g[data-id="S"]');
  const border = await strokesOf(rounded);
  await aimingAt(rounded, async (aimed) => {
    await expectDrawnIn(aimed);
    expect(await strokeOf(rounded.locator("text").first())).toBe("none");
  });
  expect(await strokesOf(rounded)).toEqual(border);
});

test("a declared flowchart node keeps its comment across renderings", async ({
  page,
  serve,
}) => {
  // The authored node id, rather than its generated SVG id, is the anchor.
  const served = await serve(PART_DIAGRAM_PAGE);
  await openPage(page, served.baseUrl);
  const diagram = page.locator("#flow");
  const start = diagram.locator('g[data-id="S"]');
  await altClick(start);
  await expect(start.locator('[data-lf-mark~="pending"]')).toHaveCount(1);
  await expect(diagram).not.toHaveAttribute("data-lf-mark", /.*/);
  await writeField(page.locator(`${DRAFT} leaf-text`), "name the retry path here");
  await sending(page, "the comment on the node", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const { id, anchor } = await lastComment(served);
  expect(anchor).toMatchObject({ element: "flow", part: "node:S" });
  await openPanelThread(page, id);
  await expect(page.locator(PANEL_THREAD).locator(".lf-quote-label")).toHaveText(
    "§ diagram · Start request",
  );
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  const expectOnNode = async () => {
    await expectCommentNotes(page, "#flow", 1);
    await expect(
      page.locator('[data-lf-margin-for="flow"][aria-label*="Start request"]'),
    ).toHaveCount(1);
  };
  await expectOnNode();

  const stamp = await served.publish(
    2,
    partDiagram(`  U[Result]
  H[Handle request]
  S[Start request]
  S --> H
  H --> U`),
    "reordered",
  );
  await waitForRevision(page, stamp.revision);
  await expectOnNode();
});

test("Design mode treats a renderer's node as part of its widget", async ({
  page,
  serve,
}) => {
  const served = await openSource(page, serve, PART_DIAGRAM_PAGE);
  await page.keyboard.press("l");
  await page.locator('#flow g[data-id="H"]').click();
  await expect(page.locator(QUOTE)).toHaveText("design · lf-diagram · flow");
  await writeField(
    page.locator(`${DRAFT} leaf-text`),
    "the diagram needs a stronger affordance",
  );
  await sending(page, "the comment on the diagram", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  expect(await lastComment(served)).toMatchObject({
    about: "design",
    anchor: { element: "flow" },
  });
  expect((await lastComment(served)).anchor).toEqual({ element: "flow" });
  // No node's margin entry stands beside the diagram's.
  await expect(page.locator('[data-lf-margin-for="flow"]')).toHaveCount(1);
});

test("a sequence diagram's actor takes a comment of its own", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "sequence diagram parts",
      `
<h1 id="t">Exchange</h1>
<lf-diagram id="exchange"><pre>
sequenceDiagram
  participant A as User
  participant B as Server
  A->>B: Request
</pre></lf-diagram>
`,
    ),
  );
  const actor = page.locator('#exchange g[data-id="A"]:not(.pele-actor-footer)');
  await altClick(actor);
  await openCompactComment(page);
  await expect(page.locator(QUOTE)).toHaveText("§ diagram · User");
  await expect(actor.locator('[data-lf-mark~="pending"]')).toHaveCount(1);
});

test("every box a diagram names takes its own comment", async ({ page, serve }) => {
  await openSource(
    page,
    serve,
    leafPage(
      "Every diagram's boxes",
      `
<h1 id="t">Boxes</h1>
<lf-diagram id="board"><pre>
kanban
  Todo
    t1[Write docs]
    [Review]
  Done
    [Review]
</pre></lf-diagram>
<lf-diagram id="years"><pre>
timeline
  2024 : Plan
  2024 : Build
  2025 : Ship
</pre></lf-diagram>
<lf-diagram id="model"><pre>
classDiagram
  namespace Job {
    class Job
  }
</pre></lf-diagram>
<lf-diagram id="blocks"><pre>
block-beta
  block
    a
  end
</pre></lf-diagram>
<lf-diagram id="release"><pre>
journey
  section Build
    Review: 5: Me
</pre></lf-diagram>
`,
    ),
  );
  await expect(page.locator("lf-diagram[data-lf-rendered]")).toHaveCount(5);
  // Each part's marks stand on these shapes, named here by the box that draws each. A
  // group leaves a name it shares to the box. A name drawn twice, a group Pele numbers for
  // want of a name, and a journey's steps take the whole diagram's comment.
  expect(await renderAim.all("partMarks", page.locator("lf-diagram"))).toEqual({
    board: [
      ["node:Todo", "Todo 2", [["rect", "Todo"]]],
      ["node:t1", "Write docs", [["rect", "t1"]]],
      ["node:Done", "Done 1", [["rect", "Done"]]],
    ],
    years: [["node:2025", "2025 Ship", [["g", "2025"]]]],
    model: [["node:Job", "Job", [["rect", "Job"]]]],
    blocks: [["node:a", "a", [["rect", "a"]]]],
    release: [],
  });
});

test("a comment on a dot says which one, and keeps its words as the drawing gains another", async ({
  page,
  serve,
}) => {
  const dots = (count: number) =>
    leafPage(
      "Dots",
      '<h1 id="t">Dots</h1><figure id="dots"><svg width="240" height="60">' +
        Array.from(
          { length: count },
          (_, n) => `<circle cx="${20 + 40 * n}" cy="30" r="9"></circle>`,
        ).join("") +
        "</svg></figure>",
    );
  const served = await serve(dots(3));
  await openPage(page, served.baseUrl);
  const second = page.locator("#dots circle").nth(1);
  const icon = page.locator(".lf-fp-icon");
  await altClick(second);
  await openCompactComment(page, "Why so late?");
  await page.keyboard.press("Escape");
  await served.publish(2, dots(4), "A fourth dot");
  await waitForRevision(page, 2);

  // The dot is now one of four, so its box is a new one, and the first keeps its words.
  await altClick(second);
  const field = await openCompactComment(page);
  await expect(field).toHaveJSProperty("value", "");
  await expect(icon).toHaveAccessibleName(/1 draft unsent/);
  await page.keyboard.type("And this one?");
  await sending(page, "the comment", () => page.keyboard.press("ControlOrMeta+Enter"));
  expect((await lastComment(served))["anchor"]).toMatchObject({
    element: "dots",
    name: "circle 2 of 4",
  });
  await expect(icon).toHaveAccessibleName(/1 draft unsent/);
});

test("a comment on a control a widget drew says which one, the last the user pointed at", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Rota",
      '<h1 id="t">Rota</h1><lf-rota id="rota" style="display:block;padding:20px"></lf-rota>',
    ),
    {
      files: widgetFiles(
        "lf-rota",
        { description: "A rota.", content: "empty" },
        "undeclared-buttons",
      ),
    },
  );
  await openPage(page, served.baseUrl);
  await altClick(page.getByRole("button", { name: "Amara" }));
  const field = await openCompactComment(page, "New here");
  await page.keyboard.press("Escape");
  // A press on the widget that lands on none of them leaves the comment on the first.
  await page.locator("#rota").click({ modifiers: ["Alt"], position: { x: 2, y: 2 } });
  await openCompactComment(page);
  await expect(field).toHaveAttribute("aria-label", /Amara/);
  await page.keyboard.press("Escape");
  await altClick(page.getByRole("button", { name: "Dev" }));
  await openCompactComment(page);
  await expect(field).toHaveJSProperty("value", "New here");
  await expect(field).toHaveAttribute("aria-label", /Dev/);
  await sending(page, "the comment", () => page.keyboard.press("ControlOrMeta+Enter"));
  expect((await lastComment(served))["anchor"]).toEqual({
    element: "rota",
    shown: { label: "Dev" },
  });
});
