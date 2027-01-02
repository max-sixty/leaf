/** View switchers and tabbed sections. */
import fs from "node:fs";
import path from "node:path";
import { appendComment, openThreads } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  openPage,
  rendered,
  resized,
  scrollSettled,
  waitForRevision,
} from "../../harness/waits.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";

const FEATURE_GALLERY_SOURCE = fs.readFileSync(
  path.join(REPO_ROOT, "examples", "developer", "feature-gallery.html"),
  "utf8",
);

const HELD_FOLD_REGISTRY = {
  "lf-held-fold": {
    description: "Folds its children and draws them once the page lets it.",
    attributes: { properties: {}, required: ["id"] },
    content: "markup",
    example: '<lf-held-fold id="example"><p>Folded.</p></lf-held-fold>',
  },
};

const HELD_FOLD_WIDGET = widgetFixture("held-fold");

interface RetainedTabsWindow extends Window {
  __retainedTabs?: Element | null;
  __drawFold?: () => void;
}

// A live revision that puts a view switcher above this one moves it 430px down the window,
// since a page read from its top keeps its top (`readings/reading-place.js`).
test.describe("composition boundary", () => {
  test.use({ watchShifts: false });

  for (const placement of ["among-blocks", "nested"] as const) {
    test(`the gallery tab set uses the boundary of its composition (placement=${placement})`, async ({
      page,
      serve,
    }) => {
      const match = /<lf-tabs id="bg-tabs">[\s\S]*?<\/lf-tabs>/.exec(
        FEATURE_GALLERY_SOURCE,
      );
      expect(match).not.toBeNull();
      let sample = match![0];
      if (placement !== "nested") {
        sample = sample.replace("<lf-tabs ", '<lf-tabs flow="page" ');
      }
      const heading = "<header><h1>Project views</h1></header>";
      const body =
        placement === "among-blocks"
          ? `${heading}<aside><p>Contents</p></aside>${sample}<p>This conclusion follows the view switcher.</p>`
          : `${heading}<section>${sample}</section>`;
      const embedded = placement === "nested";
      const original = leafPage("Root tab gallery", body);
      const served = await serve(original);
      await openPage(page, served.baseUrl);

      const tabs = page.locator("#bg-tabs");
      await expect(tabs).toHaveCSS("border-left-width", embedded ? "1px" : "0px");
      const choices = tabs.getByRole("tab");
      await expect(choices).toHaveCount(2);
      await choices.nth(1).click();
      await expect(choices.nth(1)).toHaveAttribute("aria-selected", "true");
      if (!embedded) {
        await page.waitForURL(/#bg-tab-context$/);
        await page.goBack();
        await expect(choices.first()).toHaveAttribute("aria-selected", "true");
        await page.goForward();
        await expect(choices.nth(1)).toHaveAttribute("aria-selected", "true");
      }
      await page.reload();
      await expect(tabs.getByRole("tab").nth(1)).toHaveAttribute(
        "aria-selected",
        "true",
      );
      if (!embedded) {
        await page.evaluate(() => {
          (window as RetainedTabsWindow).__retainedTabs =
            document.querySelector("#bg-tabs");
        });
        // An earlier set takes over primary navigation; this one's authored flow
        // and retained panel stay as they were.
        await served.publish(
          2,
          original.replace(
            '<lf-tabs flow="page" id="bg-tabs">',
            '<lf-tabs id="earlier-tabs"><lf-tab id="earlier-tab" label="Earlier">' +
              "<p>Earlier views.</p></lf-tab></lf-tabs>" +
              '<lf-tabs flow="page" id="bg-tabs">',
          ),
          "Add an earlier view switcher",
        );
        await waitForRevision(page, 2);
        await expect(tabs).toHaveCSS("border-left-width", "0px");
        expect(
          await page.evaluate(
            () =>
              (window as RetainedTabsWindow).__retainedTabs ===
              document.querySelector("#bg-tabs"),
          ),
        ).toBe(true);
        await served.publish(3, original, "Restore page tabs");
        await waitForRevision(page, 3);
        await expect(tabs).toHaveCSS("border-left-width", "0px");
        await expect(tabs.getByRole("tab").nth(1)).toHaveAttribute(
          "aria-selected",
          "true",
        );
      }
    });
  }
});

test("wrapped section tabs show and open their sections", async ({ page, serve }) => {
  const match = /<lf-tabs id="bg-rollout-tabs">[\s\S]*?<\/lf-tabs>/.exec(
    FEATURE_GALLERY_SOURCE,
  );
  expect(match).not.toBeNull();
  const body =
    "<header><h1>Search rollout</h1></header>" +
    '<section id="bg-view-holder"><h2>A rollout review in a narrow column</h2>' +
    match![0] +
    "</section>";
  // The gallery's own rule narrows the column, so six names wrap at desktop.
  const narrow = "<style>#bg-rollout-tabs { max-inline-size: 26rem; }</style>";
  const served = await serve(leafPage("Rollout review", body, { head: narrow }));
  await openPage(page, `${served.baseUrl}#bg-view-holder`);
  await resized(page, 1200, 900);

  const tabs = page.locator("#bg-rollout-tabs");
  const strip = tabs.locator(":scope > .lf-tabstrip");
  await tabs.scrollIntoViewIfNeeded();
  const choices = tabs.getByRole("tab");
  await expect(choices).toHaveCount(6);
  await expect(choices.first()).toHaveAttribute("aria-selected", "true");
  const firstBox = await choices.first().boundingBox();
  const lastBox = await choices.last().boundingBox();
  if (!firstBox || !lastBox) throw new Error("missing tab bounding boxes");
  expect(lastBox.y).toBeGreaterThan(firstBox.y);
  for (const choice of await choices.all()) {
    await expect(choice).toBeInViewport({ ratio: 1 });
  }
  expect(await strip.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  await choices.first().click();
  await page.keyboard.press("End");
  await expect(choices.last()).toBeFocused();
  await expect(choices.last()).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#bg-rollout-handoff-text")).toBeVisible();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await expect(choices.nth(1)).toBeFocused();
  await expect(choices.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#bg-rollout-scope-text")).toBeVisible();
});

test("an inline tab keeps its panel inside one visible boundary", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "bounded tabs",
      `
<h1 id="heading">Parallel work</h1>
<p id="shared">This context belongs to every view.</p>
<section id="views-section">
<lf-tabs id="views">
  <lf-tab id="implementation" label="Implementation">
    <section id="implementation-section">
      <h2 id="implementation-heading">Build the narrow path</h2>
      <p id="implementation-end">This closing line still belongs to Implementation.</p>
    </section>
  </lf-tab>
  <lf-tab id="research" label="Research">
    <section id="research-section">
      <h2 id="research-heading">Test the broad premise</h2>
      <p id="research-end">This closing line still belongs to Research.</p>
    </section>
  </lf-tab>
</lf-tabs>
</section>
<section id="next-section"><h2 id="next-heading">Whole-page conclusion</h2></section>
`,
    ),
  );
  await openPage(page, served.url);

  const boundary = await page.evaluate(() => {
    const tabs = document.querySelector("#views")!;
    const strip = tabs.querySelector(".lf-tabstrip")!;
    const panel = tabs.querySelector("lf-tab:not([hidden])")!;
    const selected = strip.querySelector('[aria-selected="true"]')!;
    const inactive = strip.querySelector('[aria-selected="false"]')!;
    const opening = panel.querySelector("h2")!;
    const closing = panel.querySelector("p:last-child")!;
    const next = document.querySelector("#next-section")!;
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    };
    const style = (element: Element, pseudo?: string) =>
      getComputedStyle(element, pseudo);
    const face = (tab: Element) => {
      const tabStyle = style(tab);
      const label = tab.querySelector("[data-lf-said]")!;
      const labelStyle = style(label);
      return {
        ground: tabStyle.backgroundColor,
        border: tabStyle.borderWidth,
        shadow: tabStyle.boxShadow,
        tabDecoration: tabStyle.textDecorationLine,
        labelGround: labelStyle.backgroundColor,
        labelShadow: labelStyle.boxShadow,
        labelRule: {
          width: labelStyle.borderBottomWidth,
          color: labelStyle.borderBottomColor,
        },
        labelInk: labelStyle.color,
        labelDecoration: labelStyle.textDecorationLine,
        labelPadding: labelStyle.padding,
        beforeContent: style(label, "::before").content,
      };
    };
    return {
      tabs: box(tabs),
      strip: box(strip),
      opening: box(opening),
      closing: box(closing),
      next: box(next),
      frame: {
        top: parseFloat(style(tabs).borderTopWidth),
        right: parseFloat(style(tabs).borderRightWidth),
        bottom: parseFloat(style(tabs).borderBottomWidth),
        left: parseFloat(style(tabs).borderLeftWidth),
        color: style(tabs).borderTopColor,
        ground: style(tabs).backgroundColor,
      },
      divider: {
        ground: style(strip).backgroundColor,
        width: parseFloat(style(strip).borderBottomWidth),
        color: style(strip).borderBottomColor,
      },
      palette: {
        ink: style(document.body).color,
      },
      selected: face(selected),
      inactive: face(inactive),
    };
  });

  const frameEdges = [
    boundary.frame.top,
    boundary.frame.right,
    boundary.frame.bottom,
    boundary.frame.left,
  ];
  expect(
    Math.min(...frameEdges),
    `the tab surface has an open edge: ${JSON.stringify(boundary.frame)}`,
  ).toBeGreaterThan(0);
  expect(boundary.frame.color).not.toBe("rgba(0, 0, 0, 0)");
  expect(boundary.divider.width).toBeGreaterThan(0);
  expect(boundary.divider.color).not.toBe("rgba(0, 0, 0, 0)");
  expect(boundary.divider.ground).toBe(boundary.frame.ground);
  const baseFace = {
    ground: "rgba(0, 0, 0, 0)",
    border: "0px",
    shadow: "none",
    tabDecoration: "none",
    labelGround: "rgba(0, 0, 0, 0)",
    labelShadow: "none",
    labelDecoration: "none",
    labelPadding: boundary.inactive.labelPadding,
    beforeContent: "none",
  };
  expect(boundary.selected).toEqual({
    ...baseFace,
    labelInk: boundary.palette.ink,
    labelRule: { width: "2px", color: boundary.palette.ink },
  });
  expect(boundary.inactive).toEqual({
    ...baseFace,
    labelInk: boundary.inactive.labelInk,
    labelRule: { width: "2px", color: "rgba(0, 0, 0, 0)" },
  });
  expect(boundary.opening.top - boundary.strip.bottom).toBeGreaterThanOrEqual(16);
  expect(boundary.opening.left - boundary.tabs.left).toBeGreaterThanOrEqual(16);
  expect(boundary.tabs.right - boundary.opening.right).toBeGreaterThanOrEqual(16);
  expect(boundary.tabs.bottom - boundary.closing.bottom).toBeGreaterThanOrEqual(16);
  expect(boundary.next.top).toBeGreaterThan(boundary.tabs.bottom);

  const selected = page.locator('#views [aria-selected="true"]');
  await selected.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(selected).toBeFocused();
  const focus = await selected.locator(".lf-tab-name").evaluate((element) => {
    const style = getComputedStyle(element);
    return { width: parseFloat(style.outlineWidth), style: style.outlineStyle };
  });
  expect(focus.width).toBeGreaterThan(0);
  expect(focus.style).not.toBe("none");
});

test("a tab opened by Enter stops naming the key that opens it", async ({
  page,
  serve,
}) => {
  const body =
    "<header><h1>Two views</h1></header><section><h2>Views</h2>" +
    '<lf-tabs id="views"><lf-tab id="views-one" label="One"><p>First view.</p>' +
    '</lf-tab><lf-tab id="views-two" label="Two"><p>Second view.</p></lf-tab>' +
    "</lf-tabs></section>";
  const served = await serve(leafPage("Two views", body));
  await openPage(page, served.baseUrl);

  const strip = page.locator("#views > .lf-tabstrip");
  const tab = page.locator("#views").getByRole("tab", { name: "Two" });
  // A press let go elsewhere focuses the tab and leaves it closed.
  await tab.hover();
  await page.mouse.down();
  await page.getByRole("heading", { name: "Two views" }).hover();
  await page.mouse.up();
  await expect(tab).toBeFocused();
  await expect(tab).toHaveAttribute("aria-selected", "false");
  await expect(strip).toHaveAttribute("aria-keyshortcuts", /\bEnter\b/);
  await page.keyboard.press("Enter");
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(tab).toBeFocused();
  await rendered(page);
  expect((await strip.getAttribute("aria-keyshortcuts")) ?? "").not.toContain("Enter");
});

test("a link into a tab lands while another widget is still drawing", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const heldFoldDir = path.join(isolatedSession.dir, "held-fold");
  fs.mkdirSync(path.join(heldFoldDir, "widgets"), { recursive: true });
  fs.writeFileSync(
    path.join(heldFoldDir, "registry.json"),
    JSON.stringify(HELD_FOLD_REGISTRY),
    "utf8",
  );
  fs.writeFileSync(
    path.join(heldFoldDir, "widgets", "lf-held-fold.js"),
    HELD_FOLD_WIDGET,
    "utf8",
  );
  const served = await serve(
    leafPage(
      "Views",
      '<h1 id="top">Views</h1>' +
        '<p><a id="to-later" href="#later-note">The later note</a></p>' +
        '<lf-held-fold id="fold"><p>Folded words.</p></lf-held-fold>' +
        '<div style="height:1600px"></div>' +
        '<lf-tabs id="views">' +
        '<lf-tab id="first" label="First"><p>The first view.</p></lf-tab>' +
        '<lf-tab id="later" label="Later"><div style="height:800px"></div>' +
        '<p id="later-note">The later note.</p></lf-tab>' +
        "</lf-tabs>" +
        '<div style="height:1600px"></div>',
    ),
    { pageFilesDir: heldFoldDir },
  );
  await openPage(page, served.baseUrl);
  // The fold opens, and its widget goes on drawing what it opened.
  await page.evaluate(() => {
    document
      .querySelector('#fold [hidden="until-found"]')!
      .dispatchEvent(new Event("beforematch"));
  });
  await page.waitForFunction(
    () => typeof (window as RetainedTabsWindow).__drawFold === "function",
  );
  await page.click("#to-later");
  const note = page.locator("#later-note");
  await expect(note).toBeFocused();
  await expect(
    page.locator("#views").getByRole("tab", { name: "Later" }),
  ).toHaveAttribute("aria-selected", "true");
  await scrollSettled(page);
  await expect(note).toBeInViewport();
  expect(await page.locator("#fold [data-stand-in]").count()).toBe(1);
});

// The form `skills/leaf/references/page-behavior.md` gives a page's own script.
test(
  "a thread opens the slide a page's own script hid",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const slides = ["one", "two", "three"];
    const served = await serve(
      leafPage(
        "Slides",
        slides
          .map((id) => `<section id="${id}"><h2>Slide ${id}</h2></section>`)
          .join("") +
          `<script>
            let [shown, ...rest] = document.querySelectorAll("section");
            for (const slide of rest) {
              slide.setAttribute("hidden", "until-found");
              slide.addEventListener("beforematch", ({ target }) => {
                if (target !== slide) return;
                shown.setAttribute("hidden", "until-found");
                slide.removeAttribute("hidden");
                shown = slide;
              });
            }
          </script>`,
      ),
    );
    await appendComment(served, "Shorter?", { anchor: { element: "three" } });
    await openPage(page, served.url);
    const showing = async (id: string) => {
      for (const slide of slides) {
        const heading = page.locator(`#${slide} h2`);
        if (slide === id) await expect(heading).toBeInViewport();
        else await expect(heading).not.toBeInViewport();
      }
    };
    await showing("one");
    await openThreads(page);
    await page.locator(".lf-fp-thread").click();
    await showing("three");
  },
);

test(
  "Back from a thread in another tab returns to the line read and the Threads list",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const prose = (tab: string) =>
      Array.from(
        { length: 60 },
        (_, n) => `<p id="${tab}-${n}">Paragraph ${n} of the ${tab} plan.</p>`,
      ).join("");
    const served = await serve(
      leafPage(
        "Two plans",
        `<h1>Two plans</h1><lf-tabs id="plans"><lf-tab id="old" label="Old">${prose("old")}</lf-tab>` +
          `<lf-tab id="new" label="New">${prose("new")}</lf-tab></lf-tabs>`,
      ),
    );
    await appendComment(served, "Why this one?", { anchor: { element: "old-40" } });
    await openPage(page, served.url);
    await page.getByRole("tab", { name: "New", exact: true }).click();
    await page.waitForURL(/#new$/);
    const line = page.locator("#new-30");
    // A key ends the hold on the tab just pressed, which would undo a script's scroll.
    await page.keyboard.press("Shift");
    await line.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await scrollSettled(page);
    const top = () => line.evaluate((node) => node.getBoundingClientRect().top);
    const read = await top();

    await openThreads(page);
    await page.locator(".lf-fp-thread").click();
    await expect(page.locator("#old-40")).toBeInViewport();
    await page.goBack();
    await expect(page.locator(".lf-fp-thread")).toBeVisible();
    await rendered(page);
    expect(Math.abs((await top()) - read)).toBeLessThanOrEqual(1);
  },
);
