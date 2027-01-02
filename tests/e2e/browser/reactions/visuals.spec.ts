/** Responses to pictures and drawings: the parts a visual declares, the proxies that
 *  reach them from the keyboard, and where the box stands beside them. */
import type { Locator, Page } from "playwright/test";
import type * as LayoutPasses from "../../../../dev/in_page/layout_passes.ts";
import type * as RenderReactions from "../../../in_page/render_reactions.ts";
import {
  accessibleDetails,
  boxOf,
  commentOn,
  selectionField,
  selectionText,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { expectDrawnIn, tokenColor } from "../../harness/rings.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  expectNear,
  heldFrames,
  openPage,
  putPreviewAway,
  rendered,
  resized,
  scrollSettled,
  select,
  sending,
} from "../../harness/waits.ts";
import { widgetFiles, widgetFixture } from "../../harness/widget-fixture.ts";
import { pendingText } from "../drafts/helpers.ts";
import { BAR, button, hintCode, lastEvent, painted, reactionOn } from "./helpers.ts";

test.use({ watchShifts: false });

const layoutPasses = inPage<typeof LayoutPasses>("dev/in_page/layout_passes.js");
const visuals = inPage<typeof RenderReactions>("tests/in_page/render_reactions.js");

const PENDING = /\bpending\b/;
const PROXY = ".lf-visual-action";
const START = '#flow g[data-id="S"]';
const FIELD = ".lf-response-control";

const PART_DIAGRAM_PAGE = leafPage(
  "diagram parts",
  `
<h1 id="t">Request path</h1>
<lf-diagram id="flow"><pre>
graph LR
  S[Start request] --> H[Handle request] --> U[Result]
</pre></lf-diagram>
`,
);

const altClick = (target: Locator) => target.click({ modifiers: ["Alt"] });
const pendingIn = (part: Locator) => part.locator('[data-lf-mark~="pending"]');
const respondTo = (page: Page, name: string) => button(page, `Respond to ${name}`);
const selectedText = async (page: Page) => (await selectionText(page)).trim();

const circle = (attributes = "", radius = 8) =>
  `<svg viewBox="0 0 20 20" width="40" height="40" ${attributes}><circle cx="10" cy="10" r="${radius}" /></svg>`;
const plainPicture = (name: string) =>
  `<svg viewBox="0 0 80 40" width="160" height="80" role="img" aria-label="${name}"><rect x="2" y="2" width="76" height="36" /></svg>`;

interface DrawnWindow extends Window {
  __lfWas?: Element | null;
}

/** Run `redraw` on the diagram and wait until it has drawn `selector` anew. */
async function redrawn(
  page: Page,
  selector: string,
  redraw: () => Promise<unknown>,
): Promise<void> {
  await page.evaluate((sel) => {
    (window as DrawnWindow).__lfWas = document.querySelector(sel);
  }, selector);
  await redraw();
  await page.waitForFunction(
    (sel) => document.querySelector(sel) !== (window as DrawnWindow).__lfWas,
    selector,
  );
}
const setWidth = (diagram: Locator, width: string) =>
  diagram.evaluate((node: HTMLElement, value) => {
    node.style.width = value;
  }, width);

test("a reaction on a visual part names that part", async ({ page, serve }) => {
  const served = await serve(PART_DIAGRAM_PAGE);
  await openPage(page, served.url);
  await altClick(page.locator(START));
  const bar = page.locator(BAR);
  await expect(bar).toBeVisible();
  await page.keyboard.press("Tab");
  const reaction = reactionOn(bar, "🎯");
  await reaction.focus();
  await expect(reaction).toBeFocused();
  // A focused button keeps its native Space activation, which clicks on keyup.
  await sending(page, "the 🎯 reaction", () => page.keyboard.press("Space"));
  await expect(page.locator(".lf-live")).toContainText("🎯 on Start request");
  const sent = await lastEvent(served);
  expect(sent["emoji"]).toBe("🎯");
  expect(sent["anchor"]).toEqual({
    element: "flow",
    part: "node:S",
    shown: { label: "Start request" },
  });
  expect((await painted(page, ["flow"])).washed).toBe("");
  // Keyboard return may project focus; the reaction itself adds no contour.
  await rendered(page);
  await expect(page.locator('[data-lf-mark]:not([data-lf-mark~="focus"])')).toHaveCount(
    0,
  );
});

test("a whole visual's reaction does not stand on one of its parts", async ({
  page,
  serve,
}) => {
  const served = await serve(PART_DIAGRAM_PAGE, {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        emoji: "🎯",
        anchor: { element: "flow" },
      },
    ],
  });
  await openPage(page, served.url);
  await altClick(page.locator(START));
  await expect(page.locator(BAR)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(reactionOn(page.locator(BAR), "🎯")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("a visual target places the box from the target and keeps it through reflow", async ({
  page,
  serve,
}) => {
  const served = await serve(PART_DIAGRAM_PAGE.replace("graph LR", "graph TD"));
  await openPage(page, served.url);
  const start = page.locator(START);
  const bar = page.locator(BAR);
  const clickAt = async (at: (w: number, h: number) => [number, number]) => {
    const { width, height } = await boxOf(start);
    const [x, y] = at(width, height);
    await start.click({ position: { x, y }, modifiers: ["Alt"] });
    await expect(bar).toBeVisible();
    await expect(pendingIn(start)).toHaveCount(1);
    return boxOf(bar);
  };

  const first = await clickAt((_, h) => [4, h / 2]);
  const second = await clickAt((w, h) => [w - 4, h / 2]);
  expectNear(second.x, first.x, 1);
  expectNear(second.y, first.y, 1);

  await resized(page, 860, 720);
  const reflowed = await boxOf(bar);
  const again = await clickAt((w, h) => [w / 2, h - 4]);
  expectNear(reflowed.x, again.x, 1);
  expectNear(reflowed.y, again.y, 1);

  const result = page.locator('#flow g[data-id="U"]');
  await altClick(result);
  await expect(pendingIn(result)).toHaveCount(1);
  await expect(pendingIn(start)).toHaveCount(0);
  const moved = await boxOf(bar);
  expect(
    Math.max(Math.abs(moved.x - again.x), Math.abs(moved.y - again.y)),
  ).toBeGreaterThan(1);

  await altClick(start);
  await expect(pendingIn(start)).toHaveCount(1);
  await expect(page.locator("#flow")).not.toHaveAttribute("data-lf-mark", PENDING);
  await page.locator("h1").click();
  await expect(bar).toBeHidden();
  await expect(pendingIn(start)).toHaveCount(0);
});

test("a declared visual and its figure keep their own targets", async ({
  page,
  serve,
}) => {
  const served = await serve(
    PART_DIAGRAM_PAGE.replace("<lf-diagram", '<figure id="frame"><lf-diagram').replace(
      "</lf-diagram>",
      '</lf-diagram><figcaption id="caption">Request path caption</figcaption></figure>',
    ),
  );
  await openPage(page, served.url);
  const start = page.locator(START);
  const caption = page.locator("#caption");

  await altClick(caption);
  await expect(caption).toHaveAttribute("data-lf-mark", PENDING);
  await expect(page.locator("#flow")).not.toHaveAttribute("data-lf-mark", PENDING);
  await expect(page.locator("#frame")).not.toHaveAttribute("data-lf-mark", PENDING);
  // The figure frames the drawing rather than being a picture itself.
  const targets = await visuals.all("targets", page.locator(PROXY));
  expect(targets).toHaveLength(4);
  expect(targets).toEqual(
    expect.arrayContaining(
      [null, "node:S", "node:H", "node:U"].map((part) => ({ element: "flow", part })),
    ),
  );
  await page.keyboard.press("Escape");
  await page.keyboard.type(await hintCode(page, "#caption", 7));
  await expect(caption).toHaveAttribute("data-lf-mark", PENDING);
  await page.keyboard.press("Escape");
  await expect(caption).not.toHaveAttribute("data-lf-mark", PENDING);

  await altClick(start);
  await expect(pendingIn(start)).toHaveCount(1);
  await expect(page.locator(BAR)).toHaveAttribute("aria-label", /Start request/);
  await expect(respondTo(page, "Start request")).toHaveCount(1);
});

test("plain clicks stay native and explicit gestures comment on visuals", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "visual target gestures",
      `
<h1 id="top">Visual target gestures</h1>
<p id="prose">Plain prose remains ordinary page content.</p>
<figure id="figure">${plainPicture("Plain picture")}<figcaption>Plain picture</figcaption></figure>
<lf-diagram id="flow"><pre>
graph LR
  S[Start request] --&gt; H[Handle request]
</pre></lf-diagram>
<a id="visit" href="#destination">${circle('id="linked-picture"')}</a>
<p id="destination">Destination</p>
`,
    ),
  );
  await openPage(page, served.url);
  const field = page.locator(FIELD);
  const start = page.locator(START);
  for (const selector of ["#prose", "#figure svg", START]) {
    await page.locator(selector).click();
    await expect(field).toBeHidden();
  }
  await page.locator("#linked-picture").click();
  await expect(page).toHaveURL(/#destination$/);
  await expect(field).toBeHidden();

  await altClick(page.locator("#figure svg"));
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-label", /figure/);
  await writeField(field, "Words about the figure.");
  await field.blur();

  await respondTo(page, "Start request").focus();
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-label", /Start request/);
  // The part's own draft opens; the figure's words stay with the figure.
  await expect(field).toHaveJSProperty("value", "");
  await expect(pendingIn(start)).toHaveCount(1);
  await expect(page.locator("#flow")).not.toHaveAttribute("data-lf-mark", PENDING);
  await page.keyboard.press("Escape");
  await expect(start).toBeFocused();
});

test("a visual fallback yields to stable targets inside the picture", async ({
  page,
  serve,
}) => {
  // The datum marked in `<lf-projecting>` is its own, since it draws the element.
  const served = await serve(
    leafPage(
      "nested visual targets",
      `
<h1 id="top">Nested visual targets</h1>
<figure id="figure">${plainPicture("Plain picture")}<figcaption id="caption">Plain picture</figcaption></figure>
<section id="outer"><p>Context above an unadorned picture.</p><figure>${plainPicture("Nested picture")}</figure></section>
<lf-projecting id="source"><figure id="projected-source"><pre>Current instructions.</pre></figure></lf-projecting>
`,
    ),
    {
      files: {
        "page/registry.json": JSON.stringify({
          "lf-projecting": {
            description: "A widget that draws what its author wrote.",
            attributes: { properties: {} },
            example: '<lf-projecting id="example"></lf-projecting>',
          },
        }),
        "page/widgets/lf-projecting.js": widgetFixture("authored-wrapper"),
      },
    },
  );
  await openPage(page, served.url);
  await page.locator("#projected-source").evaluate((figure) =>
    Object.assign((figure as HTMLElement).dataset, {
      lfProjection: "",
      lfItem: "document",
      lfItemLabel: "Captured document",
    }),
  );

  const nested = page.locator('#outer svg[aria-label="Nested picture"]');
  await nested.hover();
  await page.keyboard.down("Alt");
  await expect(
    page.locator("[data-lf-aimed]"),
    "the aim shows the box the comment will be anchored to",
  ).toHaveId("outer");
  await page.keyboard.up("Alt");
  await altClick(nested);
  await expect(page.locator("#outer")).toHaveAttribute("data-lf-mark", PENDING);
  await expect(page.locator("#outer figure")).not.toHaveAttribute(
    "data-lf-mark",
    PENDING,
  );
  await page.keyboard.press("Escape");

  await altClick(page.locator("#caption"));
  await expect(page.locator("#caption")).toHaveAttribute("data-lf-mark", PENDING);
  await expect(page.locator("#figure")).not.toHaveAttribute("data-lf-mark", PENDING);
  await page.keyboard.press("Escape");

  await altClick(page.locator('[data-lf-item="document"] pre'));
  const field = page.locator(FIELD);
  await expect(field).toBeFocused();
  await sending(page, "the comment on the projected document", async () => {
    await writeField(field, "Keep the captured source coordinate.");
    await page.keyboard.press("ControlOrMeta+Enter");
  });
  const anchor = (await lastEvent(served))["anchor"] as Record<string, unknown>;
  expect([anchor["element"], anchor["item"]]).toEqual(["source", "document"]);
});

test("a picture in a control stays the control's, and any other takes a comment", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Pictures and controls",
      `
<h1 id="top">Pictures and controls</h1>
<a id="visit" href="#after">${circle('id="linked"')}</a>
<button id="native-button" type="button">${circle('id="button-picture"')}Run</button>
<div id="gain" role="slider" tabindex="0" aria-label="Gain" aria-valuemin="0" aria-valuemax="10" aria-valuenow="5">
  <svg id="gain-picture" viewBox="0 0 100 20" width="200" height="40"><rect x="0" y="8" width="100" height="4" /></svg>
</div>
<a id="historical">${circle('id="unlinked" role="img" aria-label="Historical illustration"')}</a>
<p id="after">Destination</p>
`,
    ),
  );
  await openPage(page, served.url);
  const proxies = page.locator(PROXY);
  await expect(proxies).toHaveCount(1);
  expect(await visuals.call("target", proxies)).toEqual({
    element: "unlinked",
    part: null,
  });
  const raised = page.locator(BAR);

  await test.step("linked", async () => {
    await page.locator("#linked").click();
    await expect(page).toHaveURL(/#after$/);
    await expect(raised).toBeHidden();
  });
  for (const id of ["button-picture", "gain-picture"]) {
    await test.step(id, async () => {
      await page.locator(`#${id}`).click();
      await expect(raised).toBeHidden();
    });
  }
  await test.step("in an anchor without a destination", async () => {
    const unlinked = page.locator("#unlinked");
    const field = page.locator(FIELD);
    await unlinked.click();
    await expect(page).toHaveURL(/#after$/);
    await expect(field).toBeHidden();
    await altClick(unlinked);
    await expect(field).toBeFocused();
    await sending(page, "the comment on the illustration", async () => {
      await writeField(field, "Keep this historical illustration.");
      await page.keyboard.press("ControlOrMeta+Enter");
    });
    expect((await lastEvent(served))["anchor"]).toEqual({
      element: "unlinked",
      shown: { label: "Historical illustration" },
    });
  });
});

test("a focus stop leaves the pictures it holds commentable", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "focusable holders",
      `
<h1 id="top">Focusable holders</h1>
<lf-tabs id="tabs"><lf-tab id="first" label="First">
<figure id="tabbed">${circle()}</figure>
</lf-tab><lf-tab id="second" label="Second"><p>More.</p></lf-tab></lf-tabs>
<div id="stage" role="application" tabindex="0" aria-label="Stage">
<lf-diagram id="flow"><pre>
graph LR
  S[Start request] --> H[Handle request]
</pre></lf-diagram>
</div>
`,
    ),
  );
  await openPage(page, served.url);
  // The figure has no name of its own, so the tab holding it names it.
  for (const name of ["figure · First", "Start request", "Handle request"])
    await expect(page.getByRole("button", { name: `Respond to ${name}` })).toHaveCount(
      1,
    );
});

test("a declared visual part raises the same box from the keyboard", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(PART_DIAGRAM_PAGE)).url);
  const title = await boxOf(page.locator("h1"));
  const line = title.y + title.height / 2;
  await select(page, [title.x + 2, line], [title.x + title.width - 2, line]);
  const bar = page.locator(BAR);
  await expect(bar).toBeVisible();

  const start = page.locator(START);
  const flow = page.locator("#flow");
  await expect(start).not.toHaveAttribute("role", "button");
  await expect(start).not.toHaveAttribute("tabindex", /.+/);
  await expect(respondTo(page, "Handle request")).toHaveCount(1);

  // The whole drawing's proxy wins over the older text selection.
  await flow.evaluate((node: HTMLElement) => {
    node.style.marginTop = "1100px";
  });
  await page.locator(PROXY).first().focus();
  await expect(flow).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(flow).toHaveAttribute("data-lf-mark", PENDING);
  expect(await selectedText(page)).toBe("");
  const whole = await boxOf(bar);
  const row = await boxOf(page.locator(".lf-fp-row"));
  expect(
    whole.x + whole.width <= row.x ||
      row.x + row.width <= whole.x ||
      whole.y + whole.height <= row.y - 6,
    JSON.stringify({ whole, row }),
  ).toBe(true);

  await respondTo(page, "Start request").focus();
  await page.keyboard.press("Enter");
  await expect(bar).toBeVisible();
  await expect(pendingIn(start)).toHaveCount(1);
  expect(await selectedText(page)).toBe("");
  await expect(page.locator(FIELD)).toBeFocused();

  // Escape hands the user back to the part, not the proxy, which shows nothing itself;
  // no box rests beside the diagram, and the panel names the ringed diagram for `c`.
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  await expect(pendingIn(start)).toHaveCount(0);
  await expect(start).toBeFocused();
  await expect(
    page.locator(".lf-fp-field .lf-compose-press .lf-compose-press-word"),
  ).toHaveText("Comment on diagram…");
});

test("one semantic visual target takes one proxy and hands back its subject", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "picture gallery",
      `<h1 id="top">Picture gallery</h1><section id="gallery"><h2>Gallery</h2>${circle()}${circle("", 6)}</section>`,
    ),
  );
  await openPage(page, served.url);
  const proxy = page.locator(PROXY);
  const bar = page.locator(BAR);
  const gallery = page.locator("#gallery");
  await expect(proxy).toHaveCount(1);

  await test.step("aim", async () => {
    await altClick(gallery.locator("svg").first());
    await expect(bar).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(gallery).toBeFocused();
  });
  await test.step("keyboard", async () => {
    await proxy.focus();
    await page.keyboard.press("Enter");
    await expect(bar).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(gallery).toBeFocused();
  });
  // Opening the other responses re-places the bar, which is the same gesture continuing.
  await test.step("keyboard, through the other responses", async () => {
    await proxy.focus();
    await page.keyboard.press("Enter");
    await expect(bar).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.locator(".lf-response-options :focus")).toHaveCount(1);
    await putPreviewAway(page);
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-response-options")).toBeHidden();
    await expect(bar.locator(FIELD)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(BAR)).toBeHidden();
    await expect(gallery).toBeFocused();
  });
});

test("a drawing names its proxies and keeps its place among the page", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "picture gallery",
      `
<style>svg + p { margin-top: 40px; }</style>
<h1 id="top">Picture gallery</h1>
<section id="gallery">
  <h2>Gallery</h2>
  ${circle('id="pic"')}
  <p id="caption">The drawing's caption.</p>
</section>
`,
    ),
  );
  await openPage(page, served.url);
  const proxy = page.locator(PROXY);
  await expect(proxy).toHaveCount(1);
  await expect(page.locator("#pic + p")).toHaveCount(1);
  await expect(page.locator("#caption")).toHaveCSS("margin-top", "40px");
  // An unnamed drawing takes the name of the section holding it.
  expect(await accessibleDetails(page, "#pic")).toEqual([
    "Responses to figure · Gallery",
  ]);
  // From the chrome's shelf the proxy would come after the whole page, so it is no stop.
  expect(
    await proxy.evaluate((node: HTMLElement) => [
      node.closest(".lf-chrome") !== null,
      node.tabIndex,
    ]),
  ).toEqual([true, -1]);
});

test("a visual proxy resolves a rebuilt part and reveals it on focus", async ({
  page,
  serve,
}) => {
  const served = await serve(
    PART_DIAGRAM_PAGE.replace(
      "<lf-diagram",
      '<details id="folded" open><summary>Flow</summary><div style="height: 200vh"></div><lf-diagram',
    ).replace("</lf-diagram>", "</lf-diagram></details>"),
  );
  await openPage(page, served.url);
  const proxy = respondTo(page, "Start request");
  await expect(proxy).toHaveCount(1);
  await redrawn(page, START, () => setWidth(page.locator("#flow"), "200px"));
  const part = page.locator(START);
  await expect(part).not.toBeInViewport();
  const fold = page.locator("#folded");
  await fold.evaluate((node: HTMLDetailsElement) => {
    node.open = false;
  });

  await page.keyboard.press("Tab");
  await proxy.evaluate((node: HTMLElement) => node.focus({ preventScroll: true }));
  await expect(proxy).toBeFocused();
  await expect(fold).toHaveAttribute("open", "");
  await expect(part).toBeInViewport();
  // The proxy shows nothing of its own: the part wears the focus ring along its edge.
  await expect(proxy).toHaveCSS("opacity", "0");
  await expect(page.locator("[data-lf-proxied]")).toHaveCount(1);
  const ring = part.locator("[data-lf-proxied]");
  await expect(ring).toHaveCount(1);
  await expectDrawnIn(ring, await tokenColor(page, "--lf-ok"), 2);
});

test("a focused proxy's ring follows its part as the drawing redraws", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(PART_DIAGRAM_PAGE)).url);
  const control = respondTo(page, "Start request");
  await control.evaluate((node: HTMLElement) => node.focus({ preventScroll: true }));
  const ring = page.locator(`${START} [data-lf-proxied]`);
  await expect(ring).toHaveCount(1);
  await redrawn(page, START, () => setWidth(page.locator("#flow"), "200px"));
  await expect(control).toBeFocused();
  await expect(ring).toHaveCount(1);
  await expect(page.locator("[data-lf-proxied]")).toHaveCount(1);
});

test("a visual proxy keeps the user's place across provider updates", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "registered visual parts",
      '<h1 id="title">Registered visual parts</h1><lf-test-visual id="flow"></lf-test-visual>',
    ),
    {
      files: widgetFiles(
        "lf-test-visual",
        {
          description: "A generic rendered visual.",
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
    },
  );
  await openPage(page, served.url);
  const visual = page.locator("#flow");
  const retained = (await respondTo(page, "Outer store").elementHandle())!;
  await retained.focus();
  await visuals.call("relabelPart", visual, "outer", "Outer revised");
  await page.waitForFunction(
    (node) => node.textContent?.endsWith("Outer revised"),
    retained,
  );
  expect(
    await retained.evaluate(
      (node) => node.isConnected && document.activeElement === node,
    ),
  ).toBe(true);
  await page.keyboard.press("Enter");
  await expect(page.locator(FIELD)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#flow #outer")).toBeFocused();

  await retained.focus();
  await visuals.call("reverseParts", visual);
  await visuals.waitFor("partsForAre", page, [
    "flow",
    [null, "html", "inner", "outer"],
  ]);
  expect(
    await retained.evaluate(
      (node) => node.isConnected && document.activeElement === node,
    ),
  ).toBe(true);
  expect(
    await visuals.call("focusedLastFor", respondTo(page, "Outer revised"), "flow"),
  ).toBe(true);
});

test("a commented picture a script replaces keeps its note and responses", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "replaced picture",
      `<h1 id="rp-h">Pictures</h1>${circle('id="pic" role="img" aria-label="Dot"')}`,
    ),
    { events: [commentOn("pic", "Why round?")] },
  );
  await openPage(page, served.url);
  const named = () =>
    page
      .locator("#pic")
      .evaluate((node) =>
        [...(node.ariaDetailsElements ?? [])].map((el) => el.className).sort(),
      );
  await expect.poll(async () => (await named()).length).toBe(2);
  const before = await named();
  await page.locator("#pic").evaluate((old) => {
    const drawn = old.cloneNode(true) as Element;
    drawn.setAttribute("data-redrawn", "");
    drawn.querySelector("circle")!.setAttribute("r", "7");
    old.replaceWith(drawn);
  });
  await expect(page.locator("#pic")).toHaveAttribute("data-redrawn", "");
  await expect.poll(named).toEqual(before);
  await expect(page.locator(PROXY).filter({ hasText: /^Respond to/ })).toHaveCount(1);
});

test("pictures sharing a section give it one response at the first", async ({
  page,
  serve,
}) => {
  const folded = (name: string, radius: number) =>
    `<details open><summary>${name}</summary>${circle("", radius)}</details>`;
  const served = await serve(
    leafPage(
      "shared section",
      `<h1 id="top">Shared section</h1><section id="figs"><h2 id="figs-h">Figures</h2>${folded("First", 8)}${folded("Second", 6)}</section>`,
    ),
  );
  await openPage(page, served.url);
  await expect(page.locator(PROXY)).toHaveCount(1);
  await expect(page.locator(".lf-visual-actions")).toHaveCount(1);
  const groups = await page
    .locator("#figs details")
    .evaluateAll((nodes) =>
      nodes.map(
        (node) =>
          [...(node.ariaDetailsElements ?? [])].filter((el) =>
            el.matches(".lf-visual-actions"),
          ).length,
      ),
    );
  expect(groups).toEqual([1, 0]);
});

test("a picture a control comes to hold loses its proxy and regains it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "control round a picture",
      `<h1 id="top">Control round a picture</h1><div id="wrap">${circle('id="pic" role="img" aria-label="Dot"')}</div>`,
    ),
  );
  await openPage(page, served.url);
  const proxies = page.locator(PROXY);
  const wrap = page.locator("#wrap");
  await expect(proxies).toHaveCount(1);
  await visuals.call("takeRole", wrap, "button");
  await expect(proxies).toHaveCount(0);
  await visuals.call("takeRole", wrap, null);
  await expect(proxies).toHaveCount(1);
});

test("visual proxies keep focus when one shadow host is repainted", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "shadow pictures",
      '<h1 id="top">Shadow pictures</h1><lf-staged id="patch"><p>The pictures follow.</p></lf-staged>',
    ),
    {
      files: widgetFiles(
        "lf-staged",
        {
          description: "A widget that stages its children as it connects.",
          attributes: { required: ["id"] },
          content: "markup",
          shadow: true,
          example: '<lf-staged id="example"><p>Words.</p></lf-staged>',
        },
        "authored-shadow-stage",
      ),
    },
  );
  await openPage(page, served.url);
  const patch = page.locator("#patch");
  await visuals.call("stagePictures", patch, ["shadow-first", "shadow-second"]);
  const proxies = page.locator(PROXY);
  await expect(proxies).toHaveCount(2);
  await expect(page.locator(".lf-visual-actions")).toHaveCount(1);
  await proxies.nth(1).focus();
  await expect(proxies.nth(1)).toBeFocused();
  await layoutPasses.call("layoutChanged", patch);
  await expect(proxies.nth(1)).toBeFocused();
});

test("a visual action follows its own scroller even when the target is gone", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(PART_DIAGRAM_PAGE)).url);
  const diagram = page.locator("#flow");
  const scroller = diagram.locator(".lf-diagram-drawing");
  const start = page.locator(START);
  const bar = page.locator(BAR);
  const field = page.locator(FIELD);
  // Narrower than any layout of the flow, so the drawing laid out for it still scrolls.
  // It wraps the boxes' labels, and their controls keep the words' spaces.
  await redrawn(page, "#flow svg", () => setWidth(diagram, "100px"));
  await expect(start.locator("tspan")).toHaveCount(2);

  await respondTo(page, "Start request").focus();
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await rendered(page);
  const stand = async () => ({ part: await boxOf(start), bar: await boxOf(bar) });
  const before = await stand();
  const moved = await scroller.evaluate((node) => {
    node.scrollLeft = Math.min(24, node.scrollWidth - node.clientWidth);
    return node.scrollLeft;
  });
  expect(moved).toBeGreaterThan(0);
  await expect
    .poll(async () => Math.abs((await boxOf(bar)).x - before.bar.x))
    .toBeGreaterThan(1);
  const after = await stand();
  expect(after.part.x).toBeLessThan(before.part.x);
  expectNear(after.bar.x - before.bar.x, after.part.x - before.part.x, 2);

  await scroller.evaluate((node) => {
    node.scrollLeft = node.scrollWidth;
  });
  await expect(bar).toHaveAttribute("data-lf-plane", "page");
  await scrollSettled(page, "#flow .lf-diagram-drawing");
  const away = await stand();
  expectNear(away.bar.x - before.bar.x, away.part.x - before.part.x, 2);
  await expect(field).toBeFocused();
  await scroller.evaluate((node) => {
    node.scrollLeft = 0;
  });
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute("data-lf-plane", "page");
  await expect(field).toBeFocused();

  // The provider says its geometry changed, with no scroll to tell the attachment.
  const still = await stand();
  await visuals.call("movePart", diagram, "node:S");
  await rendered(page);
  const shifted = await stand();
  expectNear(shifted.bar.y - still.bar.y, shifted.part.y - still.part.y, 2);

  // Given the column's room, the diagram draws the flow anew, which replaces the part
  // the field is about; the field keeps its draft and the user's place in it.
  await page.keyboard.type("Why here?");
  await redrawn(page, "#flow svg", () => setWidth(diagram, ""));
  await rendered(page);
  await expect(bar).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "Why here?");
});

test("dragging a diagram label keeps the passage and a plain click dismisses it", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(PART_DIAGRAM_PAGE)).url);
  const start = page.locator(START);
  const bar = page.locator(BAR);
  const box = await boxOf(start.getByText("Start request", { exact: true }));
  const line = box.y + box.height / 2;
  const drag = () => select(page, [box.x + 2, line], [box.x + box.width - 2, line], 12);

  await drag();
  await expect(bar).toBeVisible();
  const selected = (await selectedText(page)).split(/\s+/).join(" ");
  expect(selected).not.toBe("");
  expect(await pendingText(page)).toContain(selected);
  await expect(pendingIn(start)).toHaveCount(0);
  expect(await bar.getAttribute("aria-label")).toContain(selected);

  // The same drag again ends on the selection that stood before its press.
  await drag();
  await expect.poll(() => pendingText(page)).toContain(selected);
  await expect(pendingIn(start)).toHaveCount(0);

  await start.click();
  expect(await selectedText(page)).toBe("");
  await expect(bar).toBeHidden();
  await expect(pendingIn(start)).toHaveCount(0);
});

for (const entry of ["keyboard", "aim"] as const) {
  test(`a reaction returns focus to the visual target (${entry})`, async ({
    page,
    serve,
  }) => {
    await openPage(page, (await serve(PART_DIAGRAM_PAGE)).url);
    const part = page.locator(START);
    if (entry === "keyboard") {
      await respondTo(page, "Start request").focus();
      await page.keyboard.press("Enter");
    } else {
      await altClick(part);
    }
    await expect(page.locator(FIELD)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator(".lf-response-options :focus")).toHaveCount(1);
    await sending(page, "the reaction", () => page.keyboard.press("1"));
    await expect(page.locator(BAR)).toBeHidden();
    await expect(part).toBeFocused();
    const returned = (await part.elementHandle())!;
    await layoutPasses.call("layoutChanged", page.locator("html"));
    expect(
      await returned.evaluate((node) => node.isConnected && node.matches(":focus")),
    ).toBe(true);
  });
}

test("a selection change offers a visual target without replacing an open box", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(PART_DIAGRAM_PAGE)).url);
  // Holding the frames keeps the box's focus handoff in flight while the user selects,
  // as a touch handle or browser command does, with no mouseup or keyup in the page.
  await heldFrames(page, async () => {
    await respondTo(page, "Start request").focus();
    await page.keyboard.press("Enter");
    await page.evaluate(() => {
      (document.activeElement as HTMLElement).blur();
      getSelection()!.selectAllChildren(document.querySelector("h1")!);
    });
  });
  const bar = page.locator(BAR);
  const offered = selectionField(page);
  await expect(offered).toBeVisible();
  await expect(bar).toHaveAttribute("aria-label", /Start request/);
  await expect(bar).toBeVisible();

  await page.evaluate(() => {
    (document.activeElement as HTMLElement).blur();
    getSelection()!.removeAllRanges();
  });
  await expect(offered).toBeHidden();
  await expect(bar).toBeVisible();

  await page.locator("h1").selectText();
  await offered.click();
  await expect(bar).toHaveAttribute("aria-label", /Request path/);
  await expect(pendingIn(page.locator(START))).toHaveCount(0);
});
