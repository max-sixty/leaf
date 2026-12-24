/** What every widget shares: its fallback face before it renders, loading/failure
 *  input guards, draft recovery, input-error recovery, control affordances, and
 *  diagram styling/events. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "playwright/test";
import type * as WidgetsLifecycleAndControls from "../../../in_page/widgets_lifecycle_and_controls.ts";
import { openDevtools, panelField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { ringsDrawn } from "../../harness/rings.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import {
  allowClipboard,
  holdRoutes,
  openPage,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { boxOf, widgetFixture } from "./helpers.ts";

test.use({ watchShifts: false });

const BREAKABLE_VIEW = widgetFixture("breakable-view.js");
const lifecycleInPage = inPage<typeof WidgetsLifecycleAndControls>(
  "tests/in_page/widgets_lifecycle_and_controls.js",
);

const CHIP_PAGE = leafPage(
  "chips",
  `<h1 id="h">Short facts</h1>
<p id="intro">The store is <span class="lf-tag">experimental</span> for now.</p>
<lf-group id="picks-decision" label="Should we keep the store?"><h2 id="picks-decision-h">Should we keep the store?</h2>
<lf-options id="picks"><lf-option id="p-keep" label="Keep the store"><small class="lf-tag">reversible</small> <strong>Keep the store</strong></lf-option></lf-options></lf-group>
<dl class="lf-facts"><dt>Owner</dt><dd id="owner-fact"><span class="lf-tag">finch</span></dd></dl>`,
);

const viewDeclaration = (description: string, properties: Record<string, unknown>) => ({
  description,
  attributes: { properties, required: ["id"] },
  content: "markup",
});

const SLOW_VIEW_REGISTRY = {
  "lf-slow-view": viewDeclaration("A view whose module the test holds.", {
    tabindex: { type: "string" },
  }),
};

function makeLayerPackage(
  sessionDir: string,
  name: string,
  registry: Readonly<Record<string, unknown>>,
  widgets: Readonly<Record<string, string>>,
): string {
  const dir = path.join(sessionDir, name);
  const widgetsDir = path.join(dir, "widgets");
  fs.mkdirSync(widgetsDir, { recursive: true });
  fs.writeFileSync(path.join(dir, "registry.json"), JSON.stringify(registry, null, 2));
  for (const [file, code] of Object.entries(widgets)) {
    fs.writeFileSync(path.join(widgetsDir, file), code);
  }
  return dir;
}

async function holdMatchingRoutes(
  page: Page,
  pattern: string,
  count: number,
  body: (allHeld: Promise<void>) => Promise<void>,
): Promise<void> {
  const allHeld = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let seen = 0;
  const disposable = await page.route(pattern, async (route: Route) => {
    seen += 1;
    if (seen >= count) allHeld.resolve();
    await release.promise;
    await route.continue().catch(() => {});
  });
  try {
    await body(allHeld.promise);
  } finally {
    release.resolve();
    if (!page.isClosed()) await disposable.dispose().catch(() => {});
  }
}

const wordsPoint = (locator: Locator) =>
  locator.evaluate((el): [number, number] => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const box = range.getClientRects()[0]!;
    return [box.left + 2, box.top + box.height / 2];
  });

const typedInAFrame = (locator: Locator) =>
  locator.evaluate((el) =>
    [...el.querySelectorAll("iframe")].some((frame) =>
      frame.contentDocument?.querySelector("input")?.value.includes("typed"),
    ),
  );

function failedLoadUrl(problem: {
  readonly values: Readonly<Record<string, unknown>>;
}): string | null {
  const text = String(problem.values["text"] ?? "");
  if (text.startsWith("Failed to load resource:")) {
    return typeof problem.values["url"] === "string" ? problem.values["url"] : null;
  }
  const mod =
    /^\[JavaScript Warning: "Loading failed for the module with source “([^”]+)”/.exec(
      text,
    );
  if (mod?.[1]) return mod[1];
  const cors =
    /(\S+)\. \(Reason|Warning: "Module source URI is not allowed in this document: “([^”]+)”\)/.exec(
      text,
    );
  return cors ? (cors[1] ?? cors[2] ?? null) : null;
}

async function fullAxRoles(page: Page): Promise<Set<string>> {
  const cdp = await openDevtools(page);
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
    nodes: readonly {
      ignored?: boolean;
      role?: { value?: string };
      name?: { value?: string };
    }[];
  };
  return new Set(
    nodes
      .filter((n) => !n.ignored && n.role?.value)
      .map((n) => `${n.role!.value}:${n.name?.value ?? ""}`),
  );
}

test("a source widget releases its fallback face when it renders", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const sourceDecl = {
    description: "Source that a reader draws.",
    attributes: { properties: {}, required: ["id"] },
    content: "data",
  };
  const pkg = makeLayerPackage(
    isolatedSession.dir,
    "pkg-source",
    {
      "lf-source-view": sourceDecl,
      "lf-source-stage": { ...sourceDecl, content: "markup", shadow: true },
    },
    {
      "lf-source-view.js": widgetFixture("rendered-evidence.js"),
      "lf-source-stage.js": widgetFixture("shadow-source-stage.js"),
    },
  );
  const served = await serve(
    leafPage(
      "Source states",
      '<h1>Source states</h1><p id="document-face">Document words.</p>' +
        '<lf-source-view id="document"><pre>source data</pre></lf-source-view>' +
        '<lf-source-stage id="stage"><p id="stage-face">Stage words.</p>' +
        '<lf-source-view id="nested"><pre>source data</pre></lf-source-view></lf-source-stage>' +
        '<lf-code id="code"><pre><code class="language-python">print(1)</code></pre></lf-code>' +
        '<lf-diagram id="diagram"><pre>flowchart LR\nA --> B</pre></lf-diagram>' +
        '<lf-diff id="diff"><pre>diff --git a/a.py b/a.py\n--- a/a.py\n+++ a/a.py\n@@ -1 +1 @@\n-old\n+new\n</pre></lf-diff>',
    ),
    { packages: ["diagram", "diff", pkg] },
  );

  const readFace = (locator: Locator) =>
    locator.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        font: s.fontFamily,
        size: s.fontSize,
        line: s.lineHeight,
        color: s.color,
        overflow: s.overflowX,
      };
    });

  let fallback!: Awaited<ReturnType<typeof readFace>>;
  await holdMatchingRoutes(
    page,
    "**/widgets/lf-{code,diagram,diff,source-view}.js",
    4,
    async (allHeld) => {
      await Promise.all([allHeld, page.goto(served.url, { waitUntil: "commit" })]);
      await expect(page.locator("#stage")).toHaveAttribute("data-lf-rendered", "");
      await expect(page.locator("#document pre")).toBeVisible();
      fallback = await readFace(page.locator("#document"));
      const { overflow: _, ...fallbackTypo } = fallback;
      for (const widgetId of ["code", "diagram", "diff"]) {
        const widget = page.locator(`#${widgetId}`);
        await expect(widget).not.toHaveAttribute("data-lf-rendered", "");
        await expect(widget.locator("pre")).toBeVisible();
        expect(
          await widget
            .locator("pre")
            .evaluate((el) =>
              el.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
            ),
          widgetId,
        ).toBe(true);
        const { overflow: __, ...actualTypo } = await readFace(widget);
        expect(actualTypo, widgetId).toEqual(fallbackTypo);
      }
      for (const [widgetId, refId] of [
        ["document", "document-face"],
        ["nested", "stage-face"],
      ] as const) {
        const ref = await readFace(page.locator(`#${refId}`));
        const before = await readFace(page.locator(`#${widgetId}`));
        expect(before.font).not.toBe(ref.font);
        expect(before.color).not.toBe(ref.color);
        expect(before.overflow).toBe("auto");
      }
    },
  );

  await waitUntilReady(page);
  await expect(page.locator("#diff")).toHaveAttribute("data-lf-rendered", "");
  await expect(page.locator("#diff")).toHaveCSS("font-family", fallback.font);
  const docFace = await readFace(page.locator("#document-face"));
  for (const widgetId of ["code", "diagram"]) {
    expect((await readFace(page.locator(`#${widgetId}`))).font).toBe(docFace.font);
  }
  for (const [widgetId, refId] of [
    ["document", "document-face"],
    ["nested", "stage-face"],
  ] as const) {
    const widget = page.locator(`#${widgetId}`);
    await expect(widget).toHaveAttribute("data-lf-rendered", "");
    expect(await readFace(widget)).toEqual(await readFace(page.locator(`#${refId}`)));
  }
});

test("a widget whose module loads takes no focus or typing", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const pkg = makeLayerPackage(isolatedSession.dir, "pkg-slow", SLOW_VIEW_REGISTRY, {
    "lf-slow-view.js": BREAKABLE_VIEW,
  });
  const served = await serve(
    leafPage(
      "Loading widget",
      '<h1>Loading widget</h1><lf-slow-view id="card" tabindex="-1"><p>card words</p></lf-slow-view>' +
        '<div contenteditable="true"><lf-slow-view id="loose">loose words</lf-slow-view></div>',
    ),
    { packages: [pkg] },
  );

  const card = page.locator("#card");
  const loose = page.locator("#loose");
  await holdRoutes(page, "**/widgets/lf-slow-view.js", async (held) => {
    await Promise.all([held, page.goto(served.url, { waitUntil: "commit" })]);
    await expect(loose).toContainText("loose words");
    const [cx, cy] = await wordsPoint(card);
    await page.mouse.click(cx, cy);
    expect(await card.evaluate((el) => el.contains(document.activeElement))).toBe(
      false,
    );
    const [lx, ly] = await wordsPoint(loose);
    await page.mouse.click(lx, ly);
    await page.keyboard.type("typed");
    expect(await loose.textContent()).toBe("loose words");
  });
  await waitUntilReady(page);
  await expect(loose).toHaveAttribute("data-lf-rendered", "");
  await expect(card).toHaveAttribute("data-lf-rendered", "");
});

test(
  "a loading widget's frames take no typing its draw would lose",
  { tag: "@webkit" },
  async ({ isolatedSession, page, serve }) => {
    const pkg = makeLayerPackage(
      isolatedSession.dir,
      "pkg-slow-frames",
      SLOW_VIEW_REGISTRY,
      { "lf-slow-view.js": BREAKABLE_VIEW },
    );
    const served = await serve(
      leafPage(
        "Loading frames",
        '<h1>Loading frames</h1><button id="open" commandfor="dialog" command="show-modal">Open</button>' +
          '<lf-slow-view id="slow"><p>Frames below.</p>' +
          '<iframe id="focusing" srcdoc="<input autofocus aria-label=Focusing>"></iframe>' +
          '<lf-tabs id="nested"><lf-tab id="nested-tab" label="Nested">' +
          '<dialog id="dialog"><iframe id="dialogued" srcdoc="<input aria-label=Dialogued>"></iframe></dialog>' +
          "</lf-tab></lf-tabs></lf-slow-view>",
      ),
      { packages: [pkg] },
    );

    const slow = page.locator("#slow");
    await holdRoutes(page, "**/widgets/lf-slow-view.js", async (held) => {
      await Promise.all([held, page.goto(served.url, { waitUntil: "commit" })]);
      await expect(slow).toHaveAttribute("inert", "");
      await page.waitForFunction(() => {
        const frame =
          document.querySelector<HTMLIFrameElement>("#focusing")?.contentDocument;
        const field = frame?.querySelector("input");
        return (
          frame?.readyState === "complete" && (!field || frame.activeElement === field)
        );
      });
      await page.keyboard.type("typed");
      await expect(page.locator("#nested")).toHaveAttribute("data-lf-rendered", "");
      await page.locator("#open").click();
      await expect(page.locator("#dialog")).toHaveJSProperty("open", true);
      const box = await boxOf(page.locator("#dialogued"));
      await page.mouse.click(box.x + 20, box.y + 15);
      await page.keyboard.type("typed");
      expect(await typedInAFrame(slow)).toBe(false);
      await page.evaluate(() =>
        document.querySelector<HTMLDialogElement>("#dialog")!.close(),
      );
    });
    await waitUntilReady(page);
    await expect(slow).toHaveAttribute("data-lf-rendered", "");
    await expect(page.frameLocator("#focusing").getByLabel("Focusing")).toBeAttached();
    await expect(
      page.frameLocator("#dialogued").getByLabel("Dialogued"),
    ).toBeAttached();
  },
);

test("a failed widget's authored words stay usable and take no typing", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const pkg = makeLayerPackage(
    isolatedSession.dir,
    "pkg-broken",
    {
      "lf-broken-view": viewDeclaration("A view whose module throws as it draws.", {
        mode: { type: "string" },
      }),
    },
    { "lf-broken-view.js": BREAKABLE_VIEW },
  );
  const served = await serve(
    leafPage(
      "Failed widget",
      '<h1>Failed widget</h1><div contenteditable="true">' +
        '<lf-broken-view id="broken" mode="broken">loose words' +
        '<p>See the <a href="#evidence">evidence</a>.</p><textarea>notes</textarea>' +
        '<div class="box" contenteditable="true">box words</div>' +
        '<pre class="editable" contenteditable="true">pre words</pre>' +
        '<iframe srcdoc="<input value=framed>"></iframe>' +
        '<pre>code <iframe srcdoc="<input aria-label=Coded>"></iframe></pre>' +
        '<lf-tabs id="nested"><lf-tab id="nested-tab" label="Nested">' +
        '<iframe srcdoc="<input aria-label=Nested>"></iframe></lf-tab></lf-tabs>' +
        '</lf-broken-view></div><h2 id="evidence">Evidence</h2>',
    ),
    { packages: [pkg] },
  );
  await openPage(page, served.url);

  const broken = page.locator("#broken");
  await expect(broken).toHaveAttribute("data-lf-failed", "");
  await consumeBrowserErrors(page, "cannot draw");

  const written = await broken.innerText();
  for (const target of [
    broken.locator('[data-lf-authored="text"]'),
    broken.locator(".lf-error"),
    broken.locator(".box"),
    broken.locator("pre.editable"),
  ]) {
    const [x, y] = await wordsPoint(target);
    await page.mouse.click(x, y);
    await page.keyboard.type("typed");
  }
  const textarea = broken.locator("textarea");
  for (const field of [textarea, ...(await broken.locator("iframe").all())]) {
    const box = await boxOf(field);
    await page.mouse.click(box.x + 20, box.y + 15);
    await page.keyboard.type("typed");
  }
  expect(await broken.innerText()).toBe(written);
  await expect(textarea).toHaveValue("notes");
  expect(await typedInAFrame(broken)).toBe(false);
  await broken.getByRole("link", { name: "evidence" }).click();
  expect(await page.evaluate(() => location.hash)).toBe("#evidence");

  const exposed = await fullAxRoles(page);
  for (const expected of [
    "link:evidence",
    "StaticText:See the ",
    "StaticText:pre words",
  ]) {
    expect(exposed.has(expected), expected).toBe(true);
  }
});

test("a failed widget's saved draft can be copied", async ({ page, serve }) => {
  const saved = "First paragraph of unsent work.\n\nSecond paragraph to keep.";
  const served = await serve(
    leafPage(
      "Draft recovery",
      '<h1>Draft recovery</h1><lf-draft id="notes"><pre>Original note.</pre></lf-draft>',
    ),
  );
  await openPage(page, served.baseUrl);
  await allowClipboard(page.context());
  await lifecycleInPage.call("saveDraft", page, "notes", "edit", saved);
  await page.route("**/widgets/lf-draft.js*", (route) => route.abort());
  await page.reload();

  const error = page.locator("#notes .lf-error");
  await expect(error).toBeVisible();
  let seenLoad = false;
  let seenFailed = false;
  while (!seenLoad || !seenFailed) {
    for (const problem of await consumeBrowserErrors(
      page,
      (p) => (failedLoadUrl(p) ?? "").endsWith("/widgets/lf-draft.js"),
      '<lf-draft id="notes"> failed:',
    )) {
      if ((failedLoadUrl(problem) ?? "").endsWith("/widgets/lf-draft.js"))
        seenLoad = true;
      else seenFailed = true;
    }
  }
  await expect(error.locator(".lf-error-head")).toHaveText("<lf-draft> failed");
  await expect(error.locator(".lf-error-draft-label")).toHaveText("Your draft");
  await expect(error.locator("pre.lf-unsent")).toHaveText(saved);
  await error.getByRole("button", { name: "Copy draft", exact: true }).click();
  await expect(page.locator(".lf-live")).toHaveText("Draft copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(saved);
});

test("words typed in a widget outlast its failure and its recovery", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const source = leafPage(
    "Trip",
    '<h1>Trip</h1><lf-trip-view id="trip" mode="whole">' +
      '<p><label>City <input id="city" autocomplete="off"></label></p>' +
      '<p><label>Stay <input autocomplete="off"></label></p>' +
      '<pre>code <input aria-label="Code" autocomplete="off"></pre>' +
      '<div class="declared"><template shadowrootmode="open"><input aria-label="Shade" autocomplete="off"></template></div>' +
      '<div class="scripted"></div></lf-trip-view>',
  );
  const pkg = makeLayerPackage(
    isolatedSession.dir,
    "pkg-trip",
    {
      "lf-trip-view": viewDeclaration(
        "A view that draws its children unless told to fail.",
        { mode: { type: "string" } },
      ),
    },
    { "lf-trip-view.js": BREAKABLE_VIEW },
  );
  const served = await serve(source, { packages: [pkg] });
  await openPage(page, served.baseUrl);
  const trip = page.locator("#trip");
  const draft = panelField(page);

  const turn = async (mode: string) => {
    fs.writeFileSync(
      path.join(served.pageDir, "index.html"),
      source.replace('mode="whole"', `mode="${mode}"`),
    );
    await told(page);
  };
  const writeIn = async (field: Locator, text: string) => {
    await field.click();
    await page.keyboard.type(text);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  };

  await writeIn(page.getByLabel("City"), "Paris");
  await writeIn(page.getByLabel("Stay"), "two nights");
  await turn("broken");
  await expect(trip).toHaveAttribute("data-lf-failed", "");
  await expect(page.getByLabel("City")).toHaveValue("Paris");
  await expect(draft).toHaveJSProperty("value", "Stay: two nights");

  await trip.locator(".scripted").evaluate((el) => {
    const box = document.createElement("div");
    box.contentEditable = "true";
    box.ariaLabel = "Notes";
    box.style.height = "2em";
    el.append(box);
  });
  await writeIn(page.getByLabel("Code"), "print");
  await writeIn(page.getByLabel("Shade"), "awning");
  await writeIn(page.getByLabel("Notes"), "bring maps");
  await turn("whole");
  await expect(trip).toHaveAttribute("data-lf-rendered", "");
  await expect(page.getByLabel("City")).toHaveValue("Paris");
  await expect(page.getByLabel("City")).toBeEnabled();
  for (const label of ["Stay", "Code", "Shade"]) {
    await expect(page.getByLabel(label)).toHaveValue("");
  }
  await expect(draft).toHaveJSProperty(
    "value",
    "Stay: two nights\n\nCode: print\n\nShade: awning\n\nNotes: bring maps",
  );

  const seenWords = new Set<string>();
  const wanted = ["print", "awning", "bring maps"];
  while (!wanted.every((w) => seenWords.has(w))) {
    for (const problem of await consumeBrowserErrors(page, "cannot draw", {
      code: "words-left-screen",
    })) {
      if (
        problem.code === "words-left-screen" &&
        typeof problem.values["words"] === "string"
      ) {
        seenWords.add(problem.values["words"]);
      }
    }
  }
});

async function openFailedNote(
  sessionDir: string,
  page: Page,
  serve: ServeFixture,
  authored: string,
): Promise<Locator> {
  const pkg = makeLayerPackage(
    sessionDir,
    "pkg-note",
    {
      "lf-note-source": {
        description: "A note the test makes readable.",
        attributes: { properties: {}, required: ["id"] },
        content: "empty",
        outputs: { note: { contract: "text-document" } },
      },
      "lf-answer": {
        description: "A question the user answers in a word or a press.",
        attributes: { properties: {}, required: ["id"] },
        content: "empty",
      },
      "lf-note-view": {
        description: "A view of a note another widget holds.",
        attributes: { properties: { for: { type: "string" } }, required: ["id"] },
        content: "markup",
        inputs: {
          note: { reference: "for", property: "note", contract: "text-document" },
        },
      },
    },
    {
      "lf-note-source.js": widgetFixture("unreadable-note.js"),
      "lf-answer.js": widgetFixture("word-or-press-answer.js"),
      "lf-note-view.js": widgetFixture("note-input-view.js"),
    },
  );
  const served = await serve(
    leafPage(
      "Recovered input",
      `<h1>Recovered input</h1><lf-note-source id="source"></lf-note-source><lf-note-view id="view" for="source">${authored}</lf-note-view>`,
    ),
    { packages: [pkg] },
  );
  const view = page.locator("#view");
  await holdRoutes(page, "**/widgets/lf-note-view.js", async (held) => {
    await Promise.all([held, page.goto(served.url, { waitUntil: "commit" })]);
    await expect(view).toHaveAttribute("data-lf-failed", "");
  });
  await waitUntilReady(page);
  await expect(view.locator(".lf-error")).toHaveCount(0);
  await expect(view.locator("output")).toHaveText("");
  await expect(
    page.locator(".lf-fp-field leaf-text[data-lf-says='error']"),
  ).toContainText("cannot be copied");
  await consumeBrowserErrors(page, "cannot be copied");
  return view;
}

test("a widget inside a widget whose input failed stays live", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const view = await openFailedNote(
    isolatedSession.dir,
    page,
    serve,
    '<lf-answer id="nested"></lf-answer>',
  );
  const nested = view.locator("#nested");
  await expect(nested).toHaveAttribute("data-lf-rendered", "");
  await expect(nested).not.toHaveAttribute("inert", "");
  await nested.getByRole("button", { name: "Answer" }).click();
  await expect(nested.locator("output")).toHaveText("answered");
  await nested.getByLabel("Words").click();
  await page.keyboard.type("typed");
  await expect(nested.getByLabel("Words")).toHaveValue("typed");
  expect((await fullAxRoles(page)).has("button:Answer")).toBe(true);
});

test("a widget whose input fails before it draws draws once the input recovers", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const view = await openFailedNote(
    isolatedSession.dir,
    page,
    serve,
    "<p>authored</p>",
  );
  await expect(view.locator("p")).toHaveText("authored");

  await page.evaluate(() => {
    (window as Window & { lfWrites?: unknown[] }).lfWrites = [];
  });
  await page.locator("#source .mend").click();
  await expect(view).toHaveAttribute("data-lf-rendered", "");
  await expect(view.locator("output")).toHaveText("mended");
  await expect(view.locator(".lf-error")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      (
        (window as Window & { lfWrites?: { attribute?: string }[] }).lfWrites ?? []
      ).filter((w) => w.attribute === "inert" || w.attribute === "aria-busy"),
    ),
  ).toEqual([]);
});

test("a control a widget built is told from a label it wrote", async ({
  page,
  serve,
}) => {
  const served = await serve(CHIP_PAGE);
  await openPage(page, served.url);

  const rest = await page.evaluate(() =>
    (window as Window & { lfUnwatched: <T>(fn: () => T) => T }).lfUnwatched(() => {
      const face = (el: Element) =>
        [getComputedStyle(el), getComputedStyle(el, "::before")]
          .map((cs) =>
            [
              cs.opacity,
              cs.color,
              cs.backgroundColor,
              cs.borderTopColor,
              cs.filter,
            ].join(" "),
          )
          .join(" / ");
      const armed = (el: HTMLElement) => {
        const control = el as HTMLButtonElement;
        const native = Boolean(control.disabled);
        const declared = el.getAttribute("aria-disabled");
        if (native) control.disabled = false;
        if (declared !== null) el.removeAttribute("aria-disabled");
        const reading = face(el);
        if (native) control.disabled = true;
        if (declared !== null) el.setAttribute("aria-disabled", declared);
        return reading;
      };
      const kind = (el: HTMLElement) => {
        const cs = getComputedStyle(el);
        const off = el.matches('[aria-disabled="true"], :disabled');
        return {
          cursor: cs.cursor,
          off,
          face: face(el),
          armed: off ? armed(el) : null,
        };
      };
      const presses = [
        ...document.querySelectorAll<HTMLElement>("[data-lf-offer]"),
      ].filter(
        (el) =>
          el.dataset["lfOffer"] !== "" &&
          !el.matches(".lf-anchored-comment-box-rest") &&
          !el.hidden,
      );
      const said = [
        document.querySelector<HTMLElement>("#intro > .lf-tag")!,
        document.querySelector<HTMLElement>("#owner-fact > .lf-tag")!,
      ];
      return {
        presses: presses.map(kind),
        said: said.map(kind),
        saidMarked: said.map((el) => el.hasAttribute("data-lf-offer")),
      };
    }),
  );

  const live = rest.presses.filter((p) => !p.off);
  const spent = rest.presses.filter((p) => p.off);
  expect(live.length).toBeGreaterThan(0);
  expect(spent.length).toBeGreaterThan(0);
  expect(rest.said).toHaveLength(2);
  expect(live.every((p) => p.cursor === "pointer")).toBe(true);
  expect(spent.every((p) => p.cursor === "not-allowed" && p.face !== p.armed)).toBe(
    true,
  );
  expect(rest.said.some((s) => s.cursor === "pointer")).toBe(false);
  expect(rest.saidMarked).toEqual([false, false]);

  const readAimFace = (locator: Locator) =>
    locator.evaluate((el) =>
      [el, el.closest("lf-option") ?? el]
        .map((box) => getComputedStyle(box))
        .map((cs) => `${cs.boxShadow} / ${cs.backgroundColor}`)
        .join(" | "),
    );
  const mark = page.locator("#p-keep .lf-pick");
  const before = await readAimFace(mark);
  await mark.hover();
  expect(await readAimFace(mark)).not.toBe(before);

  const tag = page.locator("#intro > .lf-tag");
  const tagRest = await readAimFace(tag);
  await tag.hover();
  expect(await readAimFace(tag)).toBe(tagRest);

  await mark.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const drawn = await ringsDrawn(page);
  expect(
    drawn.some((ring) => ring.here && ring.sample && !ring.fault),
    JSON.stringify(drawn),
  ).toBe(true);
});

test("diagram unifies edge tone, node vars, and dispatches node click", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Diagram ergonomics",
      `<h1>Diagram ergonomics</h1>
<lf-diagram id="flow"><pre>flowchart LR
  alpha[Alpha] -->|send| beta[Beta]</pre></lf-diagram>
<lf-diagram id="styled"><pre>flowchart LR
  a[A] --> b[B]
  linkStyle 0 stroke:#008060</pre></lf-diagram>
<lf-diagram id="classes"><pre>classDiagram
  Animal &lt;|-- Dog</pre></lf-diagram>
<lf-diagram id="dark-group"><pre>flowchart LR
  subgraph G[Dark]
    x[X] --> y[Y]
  end
  style G fill:#111</pre></lf-diagram>`,
      {
        head: `<style>
#flow .pele-edge, #flow .pele-edge-label { color: rgb(220, 38, 38); }
#flow .pele-node[data-id="alpha"] { --lf-diagram-fill: rgb(254, 240, 138); --lf-diagram-stroke: rgb(202, 138, 4); }
#classes .pele-edge { color: rgb(220, 38, 38); }
</style>`,
      },
    ),
  );
  await openPage(page, served.url);
  for (const id of ["flow", "styled", "classes", "dark-group"]) {
    await expect(page.locator(`#${id}[data-lf-rendered] svg`)).toBeVisible();
  }

  const styles = await page.evaluate(() => {
    const css = (sel: string) => getComputedStyle(document.querySelector(sel)!);
    return {
      edgeStroke: css("#flow .pele-edge path:not(.pele-marker)").stroke,
      markerFill: css("#flow .pele-edge .pele-marker").fill,
      labelFill: css("#flow .pele-edge-label text").fill,
      nodeFill: css('#flow .pele-node[data-id="alpha"] rect').fill,
      nodeStroke: css('#flow .pele-node[data-id="alpha"] rect').stroke,
      linkStroke: css("#styled .pele-edge path:not(.pele-marker)").stroke,
      linkMarkerFill: css("#styled .pele-edge .pele-marker").fill,
      hollowMarkerFill: css("#classes .pele-edge .pele-marker").fill,
      hollowMarkerStroke: css("#classes .pele-edge .pele-marker").stroke,
      darkStroke: css("#dark-group .pele-edge path:not(.pele-marker)").stroke,
      darkMarkerFill: css("#dark-group .pele-edge .pele-marker").fill,
    };
  });
  expect(styles).toMatchObject({
    edgeStroke: "rgb(220, 38, 38)",
    markerFill: "rgb(220, 38, 38)",
    labelFill: "rgb(220, 38, 38)",
    nodeFill: "rgb(254, 240, 138)",
    nodeStroke: "rgb(202, 138, 4)",
    linkStroke: "rgb(0, 128, 96)",
    linkMarkerFill: "rgb(0, 128, 96)",
    hollowMarkerStroke: "rgb(220, 38, 38)",
    darkStroke: "rgb(255, 255, 255)",
    darkMarkerFill: "rgb(255, 255, 255)",
  });
  expect(styles.hollowMarkerFill).not.toBe("rgb(220, 38, 38)");

  await lifecycleInPage.call("hearNodeClicks", page);
  await page.locator('#flow .pele-node[data-id="beta"]').click();
  expect(await lifecycleInPage.call("nodeClicks", page)).toEqual([
    { id: "beta", target: "flow" },
  ]);
});
