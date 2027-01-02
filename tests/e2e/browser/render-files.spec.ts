/** File editing stays quiet while saves, external changes and conflicts preserve work. */
import fs from "node:fs";
import path from "node:path";
import {
  type Browser,
  chromium,
  type Locator,
  type Page,
  type Route,
} from "playwright/test";
import type * as Aims from "../../in_page/aims.ts";
import { openDevtools, pressKeys, saveSource } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { tokenColor } from "../harness/rings.ts";
import { leafPage, runLeaf, type ServeFixture } from "../harness/serve.ts";
import {
  HANDOVER_DEADLINE_MS,
  type IsolatedSession,
  REPO_ROOT,
  SERVED_TIMEOUT_MS,
} from "../harness/session.ts";
import {
  contentFrameOf,
  expectNear,
  holdMatching,
  observeLiveRegion,
  oneFrame,
  openNewPage,
  openPage,
  panelMenu,
  rendered,
  scrollSettled,
  told,
  waitUntilReady,
  wordPoint,
} from "../harness/waits.ts";
import {
  confirmingResizeNotices,
  consumeBrowserErrors,
  httpErrorConsole,
  withLaunchedWatchedBrowser,
} from "../harness/watches.ts";

const aimsInPage = inPage<typeof Aims>("tests/in_page/aims.js");
const NO_ANSWER = {
  chromiumOnly: true as const,
  text: "Failed to load resource: net::ERR_FAILED",
};
const NOTES_BODY = '<lf-file-editor id="notes-file" source="notes"></lf-file-editor>';
const HEADED_NOTES = `<h1>Notes</h1>${NOTES_BODY}`;

const readText = (f: string) => fs.readFileSync(f, "utf8");
const writeText = (f: string, s: string) => fs.writeFileSync(f, s, "utf8");
const bindFile = (dir: string, b: string, fp: string, env: NodeJS.ProcessEnv) =>
  runLeaf(["file", "bind", dir, b, fp], env);

function writeTmp(dir: string, rel: string, content: string): string {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  writeText(full, content);
  return full;
}

interface BoundSetup {
  title?: string;
  body?: string;
  head?: string;
  packages?: readonly string[];
  files: Readonly<Record<string, readonly [string, string]>>;
  extraFiles?: Readonly<Record<string, string>>;
}

async function setupBound(serve: ServeFixture, ses: IsolatedSession, cfg: BoundSetup) {
  for (const [rel, text] of Object.entries(cfg.extraFiles ?? {}))
    writeTmp(ses.dir, rel, text);
  const paths: Record<string, string> = {};
  for (const [b, [rel, text]] of Object.entries(cfg.files))
    paths[b] = writeTmp(ses.dir, rel, text);
  const served = await serve(
    leafPage(
      cfg.title ?? "Notes",
      cfg.body ?? NOTES_BODY,
      cfg.head ? { head: cfg.head } : undefined,
    ),
    { packages: cfg.packages ?? ["file-editor"] },
  );
  for (const [b, full] of Object.entries(paths))
    await bindFile(served.pageDir, b, full, ses.env);
  return { served, paths };
}

const editorBox = (s: Page | Locator) =>
  s.getByRole("textbox", { name: "File contents", exact: true });
const retryBtn = (s: Page | Locator) =>
  s.getByRole("button", { name: "Retry", exact: true });
const failPost = (r: Route) =>
  r.request().method() === "POST" ? r.abort() : r.continue();
const postReceipt = (p: Page, b: string, text: string) =>
  p.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      r.url().endsWith(`/api/files/${b}`) &&
      r.status() === 200 &&
      (r.request().postDataJSON() as { text?: string })?.text === text,
  );
const fileResp = (
  p: Page,
  b: string,
  m: "GET" | "POST",
  pred?: (d: string) => boolean,
) =>
  p.waitForResponse(
    (r) =>
      r.request().method() === m &&
      r.url().includes(`/api/files/${b}`) &&
      (!pred || pred(r.request().postData() ?? "")),
  );
const judgeWords = (p: Page) =>
  p.evaluate(() =>
    (window as Window & { lfWordsJudged?: () => Promise<void> }).lfWordsJudged?.(),
  );
const openPhone = (b: Browser, url: string, width: number, height = 844) =>
  openNewPage(b, url, { viewport: { width, height } });

async function openNotes(
  page: Page,
  serve: ServeFixture,
  ses: IsolatedSession,
  text: string,
  opts?: { body?: string; missing?: boolean },
) {
  const { served, paths } = await setupBound(serve, ses, {
    ...(opts?.body ? { body: opts.body } : {}),
    files: { notes: ["work/notes.md", text] },
  });
  const file = paths["notes"]!;
  if (opts?.missing) fs.unlinkSync(file);
  await openPage(page, served.baseUrl);
  const widget = page.locator("lf-file-editor");
  const retry = retryBtn(widget);
  if (opts?.missing) await expect(retry).toBeVisible();
  return { served, file, widget, editor: editorBox(widget), retry };
}

async function mergeValues(
  page: Page,
  editor: Locator,
  file: string,
  trigger?: () => Promise<void>,
) {
  const held = await holdMatching(
    page,
    (r) => r.method() === "POST",
    "**/api/files/values",
  );
  try {
    await editor.click();
    await pressKeys(page, "ControlOrMeta+Home", "End", "Backspace");
    await page.keyboard.insertText("4");
    if (trigger) await trigger();
    const firstPost = await held.next();
    writeText(file, "replicas: 3\n\nautoscaling:\n  minReplicas: 4\n");
    const merged = "replicas: 4\n\nautoscaling:\n  minReplicas: 4\n";
    const saved = postReceipt(page, "values", merged);
    await firstPost.continue();
    await held.release();
    await saved;
    expect(readText(file)).toBe(merged);
  } finally {
    await held.release();
  }
}

test("file editor page navigation preserves the caret position", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const lines = `${Array.from({ length: 300 }, (_, i) => `Line ${i + 1}`).join("\n")}\n`;
  const { editor } = await openNotes(page, serve, ses, lines, { body: HEADED_NOTES });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+Home");
  for (let i = 0; i < 10; i += 1) await page.keyboard.press("ArrowDown");
  await rendered(page);

  const reading = () =>
    editor.evaluate((el) => {
      const root = el.getRootNode() as Document | ShadowRoot;
      const port = root.querySelector(".cm-scroller")!;
      const caret = root.querySelector(".cm-cursor-primary, .cm-cursor")!;
      return {
        scroll: port.scrollTop,
        offset: caret.getBoundingClientRect().top - port.getBoundingClientRect().top,
      };
    });

  const initial = await reading();
  let previous = initial.scroll;
  for (const [key, dir] of [
    ["PageDown", 1],
    ["PageUp", -1],
  ] as const) {
    for (let i = 0; i < 3; i += 1) {
      await page.keyboard.press(key);
      await rendered(page);
      const current = await reading();
      expectNear(current.offset, initial.offset, 1);
      expect((current.scroll - previous) * dir).toBeGreaterThan(0);
      previous = current.scroll;
    }
  }
});

test("a markdown preview draws the file's HTML and the pictures beside it", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const md =
    '<!-- hidden note -->\n<a name="top"></a>\n' +
    '<p align="center"><img src="assets/logo.svg" height="40" alt="Logo"></p>\n\n' +
    "<details><summary>More</summary>\n\nInside the fold.\n\n</details>\n\n" +
    '<script>window.ran = "script"</script><img src="assets/logo.svg" onload="window.ran = `handler`" alt="Again">\n\n' +
    '<a href="javascript:window.ran = `link`">Bad</a> <a href="https://example.com/" rel="opener">Out</a> ' +
    "[Guide](docs/guide.md) [Back to top](#top) [Follow](#stable)\n\n" +
    '<h2 id="stable">New Title</h2>\n\n' +
    '<div id="preview" class="note" style="color: teal" data-lf-said>Styled</div>\n\n' +
    '<lf-options id="pick"><lf-option id="yes">Yes</lf-option></lf-options>\n\n' +
    '<input type="text" value="typed">\n\n| Name | Size |\n| :-: | --: |\n| logo | 40 |\n\n' +
    '<table><tr><td align="right">Sponsor</td></tr></table>\n\n- [x] Done\n';
  const { served } = await setupBound(serve, ses, {
    title: "Readme",
    body:
      '<p><a id="to-fold" href="#readme-file:readme:7">the fold</a></p>' +
      '<lf-file-editor id="readme-file" source="readme"></lf-file-editor>' +
      '<lf-text-document id="preview" for="readme-file" label="README.md" preview="markdown"></lf-text-document>' +
      '<lf-text-document id="direct" source="readme" preview="markdown"></lf-text-document>',
    extraFiles: {
      "work/assets/logo.svg":
        '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="teal"/></svg>',
      "work/docs/guide.md": "# Guide\n",
    },
    files: { readme: ["work/README.md", md] },
  });
  await openPage(page, served.baseUrl);
  const directLogo = page
    .locator("#direct .lf-text-document-preview")
    .getByRole("img", { name: "Logo" });
  await expect(directLogo).toHaveJSProperty("naturalWidth", 200);
  const preview = page.locator("#preview .lf-text-document-preview");
  const logo = preview.getByRole("img", { name: "Logo" });
  await expect(logo).toHaveJSProperty("complete", true);
  const logoInfo = await logo.evaluate((el) => {
    const img = el as HTMLImageElement;
    const [b, l] = [
      img.getBoundingClientRect(),
      img.parentElement!.getBoundingClientRect(),
    ];
    return [
      img.naturalWidth,
      b.height,
      getComputedStyle(img).boxShadow,
      Math.abs(b.x + b.width / 2 - (l.x + l.width / 2)) < 1,
    ];
  });
  expect(logoInfo).toEqual([200, 40, "none", true]);
  await expect(preview.getByRole("img", { name: "Again" })).toHaveJSProperty(
    "complete",
    true,
  );
  await expect(preview).not.toContainText("hidden note");
  await expect(preview.getByRole("link", { name: "Out" })).toHaveAttribute(
    "target",
    "_blank",
  );
  const guide = preview.getByRole("link", { name: "Guide" });
  await expect(guide).toHaveAttribute("target", "_blank");
  const href = await guide.evaluate((l) => (l as HTMLAnchorElement).href);
  expect(href).toContain("/api/files/readme/relative?path=docs%2Fguide.md");
  const opened = await page.request.get(href);
  expect(opened.ok()).toBe(true);
  expect(await opened.text()).toBe("# Guide\n");
  expect(opened.headers()["content-type"]).toMatch(/^text\/plain/);
  expect(await preview.getByText("Bad").evaluate((l) => l.hasAttribute("href"))).toBe(
    false,
  );
  const styled = preview.getByText("Styled");
  const attrs = await styled.evaluate((d) =>
    Object.fromEntries([...d.attributes].map((a) => [a.name, a.value])),
  );
  expect(attrs).toEqual({
    class: "note",
    style: "color: teal;",
    "data-lf-address": "preview:preview",
  });
  await expect(styled).toHaveCSS("color", "rgb(0, 128, 128)");
  await expect(page.locator("#preview")).toHaveCount(1);
  await expect(preview.locator("lf-options, lf-option")).toHaveCount(0);
  await preview.getByRole("link", { name: "Back to top" }).click();
  const topAnchor = page.locator('#preview [data-lf-address="preview:top"]');
  await expect(topAnchor).toHaveCount(1);
  expect(await topAnchor.evaluate((el) => el.localName)).toBe("a");

  const follow = preview.getByRole("link", { name: "Follow" });
  await expect(follow).toHaveAttribute("href", "#preview:preview:new-title");
  await follow.click();
  await expect(preview.getByRole("heading", { name: "New Title" })).toBeFocused();
  const aligns = await preview
    .locator("td")
    .evaluateAll((cs) =>
      cs.map((c) => getComputedStyle(c).textAlign.replace(/^-(webkit|moz)-/, "")),
    );
  expect(aligns).toEqual(["center", "right", "right"]);
  const fields = preview.locator("input");
  await expect(fields).toHaveCount(2);
  await expect(fields.nth(0)).toHaveValue("typed");
  await expect(fields.nth(1)).toBeDisabled();
  await expect(fields.nth(1)).toBeChecked();
  expect(
    await page.evaluate(() => (window as Window & { ran?: unknown }).ran ?? null),
  ).toBeNull();

  const fold = preview.locator("details");
  await fold.locator("summary").click();
  await expect(fold).toHaveAttribute("open", "");
  await page.locator("#to-fold").click();
  await expect(editorBox(page.locator("#readme-file"))).toBeFocused();
  await page.keyboard.insertText("Typed here. ");
  await expect(fold).toContainText("Typed here. Inside the fold.");
  await expect(fold).toHaveAttribute("open", "");
});

test(
  "a file link followed with a finger shows its line and leaves the keyboard down until a tap edits",
  { tag: "@webkit" },
  async ({ browser, isolatedSession: ses, serve }) => {
    const { served } = await setupBound(serve, ses, {
      body:
        '<h1>Deploy</h1><p><a href="#config:alerts:22">alerts.yaml</a></p>' +
        '<lf-file-editor id="config" source="values alerts"></lf-file-editor>',
      files: {
        values: ["values.yaml", "replicas: 3\n"],
        alerts: [
          "alerts.yaml",
          Array.from({ length: 35 }, (_, i) => `rule_${i + 1}: on\n`).join(""),
        ],
      },
    });
    const page = await openPage(
      await browser.newPage({
        viewport: { width: 411, height: 806 },
        hasTouch: true,
        isMobile: true,
      }),
      served.baseUrl,
    );
    const widget = page.locator("#config");
    const editor = editorBox(widget);
    await page.getByRole("link", { name: "alerts.yaml" }).tap();
    await expect(widget.locator(".lf-file-editor-view")).toBeFocused();
    await expect(editor.locator(".cm-activeLine")).toHaveText("rule_22: on");
    await expect(editor.locator(".cm-activeLine")).toBeInViewport({ ratio: 1 });

    await editor.tap();
    await expect(editor).toBeFocused();
  },
);

test("paper keeps the file's words and drops the editor's controls", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { served } = await setupBound(serve, ses, {
    title: "Printed files",
    body: `<h1>Printed files</h1>${NOTES_BODY}<lf-file-editor id="missing-file" source="missing"></lf-file-editor>`,
    files: {
      notes: [
        "work/notes.md",
        `Words worth printing.\n${"line\n".repeat(80)}The end.\n`,
      ],
    },
  });
  await openPage(page, served.baseUrl);
  const bound = page.locator("#notes-file");
  const retry = page.locator("#missing-file").getByRole("button", { name: "Retry" });
  const words = bound.locator(".cm-line", { hasText: "Words worth printing." });
  await expect(words).toBeVisible();
  await expect(retry).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(retry).toBeHidden();
  await expect(bound.getByText("notes.md", { exact: true })).toBeVisible();
  await expect(words).toBeVisible();
  const [scroller, last] = [
    bound.locator(".cm-scroller"),
    bound.locator(".cm-line", { hasText: "The end." }),
  ];
  await expect(last).toHaveCount(1);
  const [frame, end] = [await scroller.boundingBox(), await last.boundingBox()];
  expect(end!.y + end!.height).toBeLessThanOrEqual(frame!.y + frame!.height + 1);
});

test("file editor uses package typography and the inherited focus ring", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { served } = await setupBound(serve, ses, {
    title: "Editor theme",
    body: '<h1>Editor theme</h1><button id="change-theme">Change theme</button><lf-file-editor id="styled-file" source="style"></lf-file-editor>',
    files: {
      style: [
        "work/style.markdown",
        "# A real file\n\nEditable words and `literal` evidence.\n",
      ],
    },
  });
  await openPage(page, served.baseUrl);
  const widget = page.locator("lf-file-editor");
  const editor = editorBox(widget);
  await expect(editor).toHaveAttribute("aria-readonly", "false");
  const heading = editor
    .locator(".cm-line", { hasText: "A real file" })
    .locator("span")
    .first();
  await expect(heading).toHaveCSS("color", await tokenColor(page, "--lf-syn-name"));
  const fontSize = (l: Locator) =>
    l.evaluate((n) => Number.parseFloat(getComputedStyle(n).fontSize));
  expectNear(
    await fontSize(editor),
    await page.evaluate(() => {
      const probe = document.createElement("i");
      probe.style.fontSize = "var(--lf-msg-size)";
      document.body.append(probe);
      const size = Number.parseFloat(getComputedStyle(probe).fontSize);
      probe.remove();
      return size;
    }),
    0.01,
  );

  await page.evaluate(() =>
    document.querySelector("#change-theme")!.addEventListener("click", () => {
      const s = document.createElement("style");
      s.textContent =
        ":root { --lf-focus-ring: 7px dashed magenta; --lf-focus-ring-w: 7px; --lf-syn-string: rgb(0, 85, 102); } lf-file-editor { --lf-font-message: 30px / 1.5 var(--lf-sans); }";
      document.head.append(s);
    }),
  );
  const changeBtn = page.getByRole("button", { name: "Change theme", exact: true });
  await changeBtn.click();
  await expect(editor.getByText("`literal`", { exact: true })).toHaveCSS(
    "color",
    "rgb(0, 85, 102)",
  );
  await page.keyboard.press("Tab");
  await editor.focus();
  expect(await editor.evaluate((n) => n.matches(":focus-visible"))).toBe(true);
  expect(await editor.evaluate((n) => getComputedStyle(n).fontSize)).toBe("30px");
  const focusPaint = (n: Element) => {
    const s = getComputedStyle(n.closest(".cm-editor")!, "::after");
    const b = n.getBoundingClientRect();
    return [
      s.outlineWidth,
      s.outlineStyle,
      s.outlineColor,
      getComputedStyle(n).outlineStyle,
      b.width > 0 && b.height > 0,
    ] as const;
  };
  const ring = await editor.evaluate(focusPaint);
  expect(ring).toEqual(["7px", "dashed", "rgb(255, 0, 255)", "none", true]);
  await changeBtn.focus();
  await editor.click();
  await expect(editor).toBeFocused();
  expect(await editor.evaluate(focusPaint)).toEqual(ring);
  expect(await widget.evaluate((n) => getComputedStyle(n).outlineStyle)).toBe("none");

  const shot = (await widget.locator(".cm-editor").screenshot()).toString("base64");
  const edgeCounts = await page.evaluate(async (b64: string) => {
    const bmp = await createImageBitmap(
      new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], {
        type: "image/png",
      }),
    );
    const ctx = Object.assign(document.createElement("canvas"), {
      width: bmp.width,
      height: bmp.height,
    }).getContext("2d")!;
    ctx.drawImage(bmp, 0, 0);
    const { data, width: w, height: h } = ctx.getImageData(0, 0, bmp.width, bmp.height);
    bmp.close();
    const count = (x0: number, y0: number, x1: number, y1: number) => {
      let n = 0;
      for (let y = y0; y < y1; y += 1)
        for (let x = x0; x < x1; x += 1) {
          const i = (y * w + x) * 4;
          if (data[i]! > 245 && data[i + 1]! < 10 && data[i + 2]! > 245) n += 1;
        }
      return n;
    };
    return [
      count(0, 0, 7, h),
      count(w - 7, 0, w, h),
      count(0, 0, w, 7),
      count(0, h - 7, w, h),
    ];
  }, shot);
  for (const c of edgeCounts) expect(c).toBeGreaterThan(100);
  await page.keyboard.insertText("Theme override works. ");
  await expect(editor).toContainText("Theme override works.");
});

test(
  "file editor keeps the user typing through a move",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession: ses, page, serve }) => {
    const others = '<div id="one"></div><div id="two"></div><div id="three"></div>';
    const { served, editor } = await openNotes(
      page,
      serve,
      ses,
      "First line.\nSecond line.\n",
      {
        body: `${HEADED_NOTES}${others}`,
      },
    );
    await expect(editor).toHaveAttribute("aria-readonly", "false");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("Half");
    await pressKeys(page, "ArrowLeft", "ArrowLeft");
    await served.publish(
      2,
      leafPage("Notes", `<h1>Notes</h1>${others}${NOTES_BODY}`),
      "moved",
    );
    await expect(page.locator("#three + lf-file-editor")).toHaveCount(1);
    await rendered(page);
    await expect(editor).toBeFocused();
    await page.keyboard.type("XY");
    await expect(editor).toHaveText("First line.Second line.HaXYlf");
  },
);

test("a file tree opens each file the editor holds", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { served, paths } = await setupBound(serve, ses, {
    title: "Deploy files",
    body:
      '<h1>Deploy files</h1><p><a id="to-line" href="#config:values:3">values</a></p>' +
      '<lf-file-tree id="files" for="config"></lf-file-tree>' +
      '<lf-file-editor id="config" source="values runbook notes"></lf-file-editor>',
    packages: ["file-editor", "file-tree"],
    files: {
      values: [
        "work/deploy/values.yaml",
        "replicas: 3\n\nautoscaling:\n  minReplicas: 3\n",
      ],
      runbook: ["work/docs/runbook.md", "# Runbook\n"],
    },
  });
  await bindFile(served.pageDir, "notes", paths["runbook"]!, ses.env);
  await openPage(page, served.baseUrl);
  const tree = page.locator("lf-file-tree");
  const widget = page.locator("lf-file-editor");
  const editor = editorBox(widget);
  const name = widget.locator(".lf-file-editor-name");
  const item = (label: string) => tree.getByRole("treeitem", { name: label });
  await expect(editor).toContainText("replicas: 3");
  await expect(name).toHaveText("deploy/values.yaml");
  await expect(item("values.yaml")).toHaveAttribute("aria-selected", "true");
  await expect(item("runbook.md")).toHaveCount(1);

  await mergeValues(page, editor, paths["values"]!, () => item("runbook.md").click());
  await expect(name).toHaveText("docs/runbook.md");
  await expect(editor).toContainText("# Runbook");
  await expect(item("runbook.md")).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => location.hash)).toBe("#config:runbook");

  await item("values.yaml").click();
  await expect(name).toHaveText("deploy/values.yaml");
  await expect(editor).toHaveText("replicas: 4autoscaling:  minReplicas: 4");

  await item("runbook.md").click();
  await expect(name).toHaveText("docs/runbook.md");
  await page.locator("#to-line").click();
  await expect(name).toHaveText("deploy/values.yaml");
  await expect(editor).toBeFocused();
  await expect(editor.locator(".cm-activeLine")).toHaveText("autoscaling:");

  await item("runbook.md").focus();
  await page.keyboard.press("d");
  await expect(tree.locator("input")).toHaveValue("d");
  await consumeBrowserErrors(page, httpErrorConsole(409));
});

test("a short file tree keeps its height while it is searched", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const names = ["alpha", "beta", "config", "guide"] as const;
  const { served } = await setupBound(serve, ses, {
    title: "Short tree",
    body: `<h1>Files</h1><lf-file-tree id="files" for="editor"></lf-file-tree><lf-file-editor id="editor" source="${names.join(" ")}"></lf-file-editor>`,
    packages: ["file-editor", "file-tree"],
    files: Object.fromEntries(
      names.map((n) => [n, [`work/${n}.md`, `# ${n}\n`] as const]),
    ),
  });
  await openPage(page, served.baseUrl);
  const tree = page.locator("#files");
  const row = tree.getByRole("treeitem", { name: "alpha.md" });
  await expect(row).toBeVisible();
  const stood = await tree.boundingBox();
  expect(stood).not.toBeNull();
  await row.focus();
  await page.keyboard.press("c");
  const field = tree.locator("input");
  await expect(field).toHaveValue("c");
  await expect(row).toHaveCount(0);
  const found = await tree.getByRole("treeitem", { name: "config.md" }).boundingBox();
  expect(found).not.toBeNull();
  expect(found!.y + found!.height).toBeLessThanOrEqual(stood!.y + stood!.height);
  expect(await tree.boundingBox()).toEqual(stood);
  await page.keyboard.press("z");
  await expect(tree.getByText("Nothing matches.")).toBeVisible();
  await expect(field).toBeInViewport();
  expect(await tree.boundingBox()).toEqual(stood);
});

test("design mode names the file tree row a press comments on", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { served } = await setupBound(serve, ses, {
    title: "Design files",
    body: '<h1 id="t">Files</h1><lf-file-tree id="files" for="config"></lf-file-tree><lf-file-editor id="config" source="runbook"></lf-file-editor>',
    packages: ["file-editor", "file-tree"],
    files: { runbook: ["work/runbook.md", "# Runbook\n"] },
  });
  await openPage(page, served.baseUrl);
  const row = page
    .locator("lf-file-tree")
    .getByRole("treeitem", { name: "runbook.md" });
  await expect(row).toHaveCount(1);
  await page.keyboard.press("l");
  await row.hover();
  await expect(page.locator(".lf-inspect-tag")).toHaveText(
    "runbook.md · lf-file-tree · files",
  );
  await row.click();
  await expect(page.locator("#lf-anchored-comment-box-quote")).toHaveText(
    "design · runbook.md · lf-file-tree · files",
  );
});

test("words typed after the tab returns twice reach the file", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { file, widget, editor } = await openNotes(page, serve, ses, "Notes.\n", {
    body: HEADED_NOTES,
  });
  type VisWin = Window & { lfShown?: string };
  await page.evaluate(() => {
    const win = window as VisWin;
    win.lfShown = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => win.lfShown,
    });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => win.lfShown === "hidden",
    });
  });
  await expect(editor).toContainText("Notes.");
  await expect(widget.locator(".lf-file-editor-retry")).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await editor.click();
  const flip = (state: "hidden" | "visible", ev: "blur" | "focus") =>
    page.evaluate(
      ([s, e]) => {
        (window as VisWin).lfShown = s;
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event(e));
      },
      [state, ev] as const,
    );
  for (let i = 0; i < 2; i += 1) {
    await flip("hidden", "blur");
    const refreshed = fileResp(page, "notes", "GET");
    await flip("visible", "focus");
    await refreshed;
    await expect(widget.locator(".lf-file-editor-retry")).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  }
  await page.keyboard.type("DRAFT");
  const shortcuts = await editor.getAttribute("aria-keyshortcuts");
  expect(shortcuts).toBeTruthy();
  await page.locator("h1").click();
  await expect(editor).not.toHaveAttribute("aria-keyshortcuts", shortcuts!);
  expect((await editor.textContent()) ?? "").toContain("DRAFT");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  const saved = fileResp(page, "notes", "POST", (d) => d.includes("!"));
  await page.keyboard.type("!");
  await saved;
  expect(readText(file)).toContain("DRAFT");
});

test("a file reverted on disk after a save shows its earlier words", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { file, widget, editor } = await openNotes(page, serve, ses, "Notes.\n", {
    body: HEADED_NOTES,
  });
  await expect(editor).toContainText("Notes.");
  writeText(file, "Revised.\n");
  await expect(editor).toContainText("Revised.");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  const saved = fileResp(page, "notes", "POST", (d) => d.includes("Draft."));
  await page.keyboard.type("Draft.");
  await saved;
  expect(readText(file)).toBe("Revised.\nDraft.");
  await expect(widget.locator(".lf-file-editor-retry")).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  writeText(file, "Revised.\n");
  await expect(editor).not.toContainText("Draft.");
  await expect(editor).toContainText("Revised.");
  await consumeBrowserErrors(page, {
    code: "words-left-screen",
    words: "Revised.Draft.",
  });
});

test("a file reads in the colors of a code block of it", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const yaml = "# Worker\nreplicas: 3\nenabled: true\nceiling: null\nowner: 'oncall'\n";
  const markdown =
    "# Runbook\n\nWhen **every** slot is busy, *only* then, [see](notes.md).\n";
  const { served } = await setupBound(serve, ses, {
    title: "Colors",
    body:
      '<h1>Colors</h1><p><a id="to-runbook" href="#config:runbook">runbook</a></p>' +
      '<lf-file-editor id="config" source="values runbook"></lf-file-editor>' +
      `<lf-code id="code-yaml"><pre><code class="language-yaml">${yaml}</code></pre></lf-code>` +
      `<lf-code id="code-markdown"><pre><code class="language-markdown">${markdown}</code></pre></lf-code>`,
    files: {
      values: ["work/values.yaml", yaml],
      runbook: ["work/runbook.md", markdown],
    },
  });
  await openPage(page, served.baseUrl);
  const editor = editorBox(page.locator("lf-file-editor"));
  const readFaces = (words: readonly string[], lang: string) =>
    page.evaluate(
      ([ws, l]: readonly [readonly string[], string]) => {
        const face = (root: Element) => {
          const ink = getComputedStyle(root).color;
          return Object.fromEntries(
            ws.map((w) => {
              const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
              for (
                let t = tw.nextNode() as Text | null;
                t;
                t = tw.nextNode() as Text | null
              ) {
                if (t.data.trim() === w) {
                  const s = getComputedStyle(t.parentElement!);
                  return [
                    w,
                    [
                      s.color === ink ? "ink" : s.color,
                      s.fontStyle,
                      s.fontWeight,
                      s.textDecorationLine,
                    ] as const,
                  ];
                }
              }
              return [w, null] as const;
            }),
          );
        };
        return [
          face(document.querySelector("lf-file-editor .cm-content")!),
          face(document.querySelector(`#code-${l} pre`)!),
        ] as const;
      },
      [words, lang] as const,
    );

  let lastBlock: Record<string, readonly [string, string, string, string] | null> = {};
  for (const [words, lang, shown] of [
    [["# Worker", "replicas", "3", "true", "null", "'oncall'"], "yaml", "ceiling"],
    [["# Runbook", "**every**", "*only*", "notes.md"], "markdown", "Runbook"],
  ] as const) {
    if (lang === "markdown") await page.locator("#to-runbook").click();
    await expect(editor).toContainText(shown);
    await page.waitForFunction(() =>
      Boolean(document.querySelector("lf-file-editor .cm-content span[class]")),
    );
    const [inEditor, inBlock] = await readFaces(words, lang);
    expect(Object.values(inBlock).every(Boolean)).toBe(true);
    expect(inEditor).toEqual(inBlock);
    lastBlock = inBlock;
  }
  const styles = Object.fromEntries(
    Object.entries(lastBlock).map(([w, f]) => [w, f!.slice(1)]),
  );
  expect(styles).toEqual({
    "# Runbook": ["normal", "700", "none"],
    "**every**": ["normal", "700", "none"],
    "*only*": ["italic", "400", "none"],
    "notes.md": ["normal", "400", "underline"],
  });
});

test("file editor takes in an outside write to other lines", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { served, paths } = await setupBound(serve, ses, {
    title: "Values",
    body: '<h1>Values</h1><lf-file-editor id="values-file" source="values"></lf-file-editor>',
    files: {
      values: ["work/values.yaml", "replicas: 3\n\nautoscaling:\n  minReplicas: 3\n"],
    },
  });
  const file = paths["values"]!;
  await openPage(page, served.baseUrl);
  const widget = page.locator("lf-file-editor");
  const editor = editorBox(widget);
  await expect(editor).toHaveAttribute("aria-readonly", "false");
  await mergeValues(page, editor, file);
  await expect(widget.locator(".lf-file-editor-status")).toHaveText("Auto-saves", {
    useInnerText: true,
  });
  await expect(editor).toHaveAccessibleDescription("Auto-saves");
  const written = editor.locator(".cm-line.lf-written");
  await expect(written).toHaveText(["  minReplicas: 4"]);
  // Replace atomically so the page does not read a truncated file and mark every line as written elsewhere.
  fs.renameSync(
    writeTmp(
      ses.dir,
      "work/later.yaml",
      "replicas: 4\n\nautoscaling:\n  minReplicas: 2\n",
    ),
    file,
  );
  await expect(written).toHaveText(["  minReplicas: 2"]);
  await written.click();
  await page.keyboard.press("End");
  await page.keyboard.insertText("0");
  await expect(written).toHaveCount(0);
  // Settle the words watch for the replaced outside line before consuming the expected error.
  await judgeWords(page);
  await consumeBrowserErrors(page, httpErrorConsole(409), {
    code: "words-left-screen",
    words: "replicas: 4autoscaling:  minReplicas: 3",
  });
});

test("a reload that loses a save's answer keeps the typing after it", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { file, widget, editor } = await openNotes(page, serve, ses, "Original.\n");
  await expect(editor).toHaveAttribute("aria-readonly", "false");
  const firstPost = Promise.withResolvers<Route>();
  const hold = (r: Route) =>
    r.request().method() === "POST" ? firstPost.resolve(r) : r.continue();
  await page.route("**/api/files/notes", hold);
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("Draft.");
  await (await firstPost.promise).fetch();
  expect(readText(file)).toBe("Original.\nDraft.");
  for (let i = 0; i < 6; i += 1) await page.keyboard.press("Backspace");
  await expect(editor).toHaveText("Original.");
  await page.unroute("**/api/files/notes", hold);

  const left: string[] = [];
  page.on("dialog", async (d) => {
    left.push(d.type());
    await d.accept();
  });
  const savedOriginal = postReceipt(page, "notes", "Original.\n");
  await page.reload();
  await waitUntilReady(page);
  await expect(editor).toHaveText("Original.");
  await savedOriginal;
  expect(readText(file)).toBe("Original.\n");
  expect(left).toEqual(["beforeunload"]);
  await expect(widget.locator(".lf-file-editor-status")).toHaveText("Auto-saves", {
    useInnerText: true,
  });
});

test("a save over the reader's words is a step of their undo history, and save retries", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { file, widget, editor, retry } = await openNotes(
    page,
    serve,
    ses,
    "Baseline notes.\n",
  );
  await expect(editor).toHaveAttribute("aria-readonly", "false");
  await editor.focus();
  await expect(editor).toHaveAttribute("aria-keyshortcuts", "Meta+s Control+s");
  await (await panelMenu(page)).locator('.lf-fp-item[data-lf-row="keyboard"]').click();
  await expect(
    page.locator(".lf-command-reference [role=option]", { hasText: "Save" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await page.route("**/api/files/notes", failPost);
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("Draft.");
  await expect(retry).toBeVisible();
  await page.unroute("**/api/files/notes", failPost);

  // Wait for the save's follow-up GET before writing again so the words watch does not blame Ctrl+S.
  let savedDone = false;
  const saved = postReceipt(page, "notes", "Baseline notes.\nDraft.").then(
    (r) => ((savedDone = true), r),
  );
  const reread = fileResp(page, "notes", "GET", () => savedDone);
  await page.keyboard.press("ControlOrMeta+s");
  await Promise.all([saved, reread]);
  await expect(widget.locator(".lf-file-editor-retry")).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(retry).toBeHidden();

  writeText(file, "Latest file version.\n");
  await expect(editor).toContainText("Latest file version.");
  // Judge the outside replacement before ⌘Z so the words watch does not attribute it to undo.
  await judgeWords(page);
  await consumeBrowserErrors(page, NO_ANSWER, {
    code: "words-left-screen",
    words: "Baseline notes.Draft.",
  });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toHaveText("Baseline notes.Draft.");
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(editor).toHaveText("Latest file version.");

  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("New draft.");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toHaveText("Latest file version.");
  const redone = postReceipt(page, "notes", "Latest file version.\nNew draft.");
  await pressKeys(page, "ControlOrMeta+Shift+Z", "ControlOrMeta+s");
  await redone;
});

for (const width of [320, 390] as const) {
  test(`a phone shows a file's whole path in every status (${width}px)`, async ({
    browser,
    isolatedSession: ses,
    serve,
  }) => {
    const rels: Record<string, string> = {
      production: "services/receipts_worker/overlays/production/values.yaml",
      staging: "services/receipts_worker/overlays/staging/values.yaml",
      java: "src/main/java/com/acme/receipts/ReceiptsBacklogMonitor.java",
      runbook: "runbook.md",
    };
    const links = Object.keys(rels)
      .map((n) => `<a href="#config:${n}">${n}</a>`)
      .join(" ");
    const { served, paths } = await setupBound(serve, ses, {
      title: "Deploy files",
      body: `<p>${links}</p><lf-file-editor id="config" source="${Object.keys(rels).join(" ")}"></lf-file-editor>`,
      files: Object.fromEntries(
        Object.entries(rels).map(([k, p]) => [
          k,
          [`work/${p}`, "replicas: 3\n"] as const,
        ]),
      ),
    });
    const page = await openPhone(browser, served.baseUrl, width);
    const widget = page.locator("lf-file-editor");
    const head = widget.locator(".lf-file-editor-head");
    const shown = () =>
      head.evaluate((el) => {
        const name = el.querySelector(".lf-file-editor-name")!;
        const at = new Range();
        const rows = (node: Element) => {
          const tops = new Set<number>();
          let text = "";
          const tw = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
          for (
            let t = tw.nextNode() as Text | null;
            t;
            t = tw.nextNode() as Text | null
          ) {
            for (let i = 0; i < t.data.length; i += 1) {
              at.setStart(t, i);
              at.setEnd(t, i + 1);
              const { left, right, top, bottom } = at.getBoundingClientRect();
              if (
                name.contains(
                  document.elementFromPoint((left + right) / 2, (top + bottom) / 2),
                )
              )
                text += t.data[i];
              tops.add(Math.round(top));
            }
          }
          return { text, tops: [...tops] };
        };
        const own = rows(name.lastElementChild!);
        const folders =
          name.children.length > 1
            ? rows(name.firstElementChild!)
            : { text: "", tops: [] as number[] };
        return {
          path: folders.text + own.text,
          alone: own.tops.length === 1 && !folders.tops.includes(own.tops[0]!),
        };
      });

    for (const [binding, relPath] of Object.entries(rels)) {
      await page.getByRole("link", { name: binding }).click();
      await expect(widget.locator(".lf-file-editor-name")).toHaveText(relPath);
      expect(await shown()).toEqual({ path: relPath, alone: true });
    }

    await page.getByRole("link", { name: "production" }).click();
    await expect(widget.locator(".lf-file-editor-name")).toHaveText(
      rels["production"]!,
    );
    const resting = (await head.boundingBox())!.height;
    await page.route("**/api/files/production", failPost);
    await editorBox(widget).click();
    await page.keyboard.insertText("# draft");
    await expect(retryBtn(widget)).toBeVisible();
    expect((await head.boundingBox())!.height).toBe(resting);
    expect((await shown()).path).toBe(rels["production"]);
    await page.unroute("**/api/files/production", failPost);
    writeText(paths["production"]!, "replicas: 3\n# from elsewhere\n");
    await expect(widget.locator(".lf-file-editor-conflict")).toBeVisible();
    expect((await head.boundingBox())!.height).toBe(resting);
    expect((await shown()).path).toBe(rels["production"]);
    await consumeBrowserErrors(page, NO_ANSWER, httpErrorConsole(409));
  });
}

test("one file's editor stands as tall as its words, up to a bound, and a Markdown file is typed as prose", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { editor, widget } = await openNotes(page, serve, ses, "A short reply.\n");
  await expect(editor).toHaveAttribute("aria-readonly", "false");
  await expect(editor).toHaveAttribute("spellcheck", "true");
  await expect(widget.locator(".cm-lineNumbers")).toHaveCount(0);
  const scroller = widget.locator(".cm-scroller");
  const sizes = () =>
    scroller.evaluate((port) => [port.clientHeight, port.scrollHeight] as const);
  const [short, words] = await sizes();
  expect(short).toBe(words);
  expect(short).toBeLessThan(150);
  await editor.click();
  await page.keyboard.insertText("Another line.\n".repeat(80));
  await expect.poll(async () => (await sizes())[1]).toBeGreaterThan(1000);
  const [bound, all] = await sizes();
  expect(bound).toBeGreaterThan(300);
  expect(bound).toBeLessThan(all);
});

test("a reading of the file shows what is on disk, and a folded editor says it holds other words", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { file, editor } = await openNotes(page, serve, ses, "Draft.\n", {
    body: `<h1>Reply</h1><details id="edit"><summary>Edit</summary>${NOTES_BODY}</details><lf-text-document id="reply" source="notes" preview="markdown"></lf-text-document>`,
  });
  const summary = page.locator("#edit > summary");
  const note = () => summary.evaluate((n) => getComputedStyle(n, "::after").content);
  await summary.click();
  const held = await holdMatching(
    page,
    (r) => r.method() === "POST",
    "**/api/files/notes",
  );
  try {
    await editor.click();
    await pressKeys(page, "ControlOrMeta+a");
    await page.keyboard.insertText("Please hold this for review.\n");
    const first = await held.next();
    writeText(file, "Approved, ship it.\n");
    await first.continue();
    await held.release();
    await expect(
      page.getByRole("button", { name: "Changed on disk", exact: true }),
    ).toBeVisible();
    await summary.click();
    const reading = page.locator("#reply .lf-text-document-view");
    for (const reloaded of [false, true]) {
      if (reloaded) {
        await page.reload();
        await waitUntilReady(page);
      }
      await expect(reading).toContainText("Approved, ship it.");
      await expect(reading).not.toContainText("hold this");
      await expect.poll(note).toContain("aren’t in the file");
    }
    expect(readText(file)).toBe("Approved, ship it.\n");
  } finally {
    await held.release();
  }
  await consumeBrowserErrors(page, httpErrorConsole(409));
});

test("file editor long filename keeps the phone editable", async ({
  browser,
  isolatedSession: ses,
  serve,
}) => {
  const filename = `${"research-notes-".repeat(16)}.md`;
  const text = `Editable on a phone.\n    - ${"a long indented line that wraps onto rows of its own ".repeat(2)}\n`;
  const { served } = await setupBound(serve, ses, {
    files: { notes: [`work/${filename}`, text] },
  });
  const page = await openPhone(browser, served.baseUrl, 320, 740);
  const widget = page.locator("lf-file-editor");
  const editor = editorBox(widget);
  await expect(editor).toHaveAttribute("aria-readonly", "false");
  await expect(widget.locator(".lf-file-editor-name")).toHaveText(filename);
  const scroller = widget.locator(".cm-scroller");
  expect(await scroller.evaluate((port) => port.scrollHeight - port.clientHeight)).toBe(
    0,
  );
  expect(
    (await widget.locator(".lf-file-editor-head").boundingBox())!.width,
  ).toBeLessThan(320);
  const rows = await editor
    .locator(".cm-line", { hasText: "a long indented line" })
    .evaluate((el) => {
      const starts = new Map<number, number>();
      const at = document.createRange();
      const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = tw.nextNode() as Text | null; t; t = tw.nextNode() as Text | null) {
        for (let i = 0; i < t.data.length; i += 1) {
          if (t.data[i] === " ") continue;
          at.setStart(t, i);
          at.setEnd(t, i + 1);
          const { top, left } = at.getBoundingClientRect();
          if (!starts.has(Math.round(top))) starts.set(Math.round(top), left);
        }
      }
      return [...starts.values()];
    });
  expect(rows.length).toBeGreaterThan(2);
  expect(rows.slice(1).every((s) => s > rows[0]!)).toBe(true);
  await editor.click();
  await expect(editor).toBeFocused();
});

test(
  "a file editor wraps a long indented line inside it",
  { tag: "@firefox" },
  async ({ browserName, isolatedSession: ses, page, serve }) => {
    test.skip(
      browserName !== "firefox",
      "exercises Firefox's wrapped hanging-indent measurement",
    );
    const { served } = await setupBound(serve, ses, {
      body: '<div style="inline-size: 26rem"><lf-file-editor id="notes" source="notes"></lf-file-editor></div>',
      files: {
        notes: [
          "work/notes.py",
          `def describe():\n${" ".repeat(30)}value = "${"a long line ".repeat(12)}"\n`,
        ],
      },
    });
    await openPage(page, served.baseUrl);
    const line = page.locator("#notes .cm-line", { hasText: "value =" });
    await expect(line.locator("span", { hasText: "a long line" })).toBeVisible();
    const box = await line.evaluate((el) => ({
      rows: Math.round(
        el.getBoundingClientRect().height /
          Number.parseFloat(getComputedStyle(el).lineHeight),
      ),
      content: Math.round(el.closest(".cm-content")!.getBoundingClientRect().right),
      scroller: Math.round(el.closest(".cm-scroller")!.getBoundingClientRect().right),
    }));
    expect(box.rows).toBeGreaterThan(2);
    expect(box.content).toBeLessThanOrEqual(box.scroller);
  },
);

test("file editor status controls take a finger on a phone", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { served, paths } = await setupBound(serve, ses, {
    files: { notes: ["work/notes.md", "Original.\n"] },
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const cdp = await openDevtools(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await openPage(page, served.baseUrl);

  const widget = page.locator("lf-file-editor");
  const editor = editorBox(widget);
  await expect(editor).toHaveAttribute("aria-readonly", "false");
  const size = await editor.evaluate((n) =>
    Number.parseFloat(getComputedStyle(n).fontSize),
  );
  expect(size).toBeGreaterThanOrEqual(16);

  const css = readText(
    path.join(REPO_ROOT, "browser", "styles", "components", "surfaces.css"),
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  const aimRule =
    "min-width: var(--lf-target-min); min-height: var(--lf-face-floor, var(--lf-target-min));";
  const matched = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
    .filter((m) => m[2]!.replace(/\s+/g, " ").trim() === aimRule)
    .map((m) => m[1]!.replace(/\s+/g, " ").trim());
  expect(matched).toHaveLength(1);
  const selectors = matched[0]!;

  const shortAims = async (control: string) => {
    await expect(widget.locator(control)).toBeVisible();
    return (
      await aimsInPage.all("flooredAims", widget, {
        selectors,
        deadline: SERVED_TIMEOUT_MS,
      })
    ).short;
  };
  await page.route("**/api/files/notes", failPost);
  await editor.click();
  await page.keyboard.insertText("Draft.\n");
  expect(await shortAims(".lf-file-editor-retry")).toEqual([]);
  await page.unroute("**/api/files/notes", failPost);
  writeText(paths["notes"]!, "Original.\nChanged on disk.\n");
  expect(await shortAims(".lf-file-editor-conflict")).toEqual([]);
  await consumeBrowserErrors(page, NO_ANSWER, httpErrorConsole(409));
});

test("an exported file editor stays unavailable without starting a read", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "Captured file",
    '<h1>File</h1><lf-file-editor id="file" source="notes"></lf-file-editor>',
  );
  await openPage(page, (await serve(html, { packages: ["file-editor"] })).url);
  const editor = page.locator("lf-file-editor");
  await expect(editor.locator(".lf-file-editor-status")).toContainText("Unavailable");
  await expect(editorBox(editor)).toHaveAttribute("aria-readonly", "true");
  await expect(editorBox(editor)).toHaveAccessibleDescription("");
  await expect(editor.getByRole("button", { name: "Retry" })).toBeHidden();
});

test("a file opened while its first read has waited a second says it is loading", async ({
  isolatedSession: ses,
  serve,
  watchedBrowser,
}) => {
  const { served } = await setupBound(serve, ses, {
    body: '<p><a href="#notes-file:plan">Plan</a> <a href="#notes-file:todo">To do</a></p><lf-file-editor id="notes-file" source="notes plan todo"></lf-file-editor>',
    files: {
      notes: ["work/notes.md", "Notes.\n"],
      plan: ["work/plan.md", "Plan.\n"],
      todo: ["work/todo.md", "Todo.\n"],
    },
  });
  // The clock drives only the loading notice's timer. With the clock's frames, CodeMirror
  // measured its lines outside the browser's frame, so a starved host painted the gutter
  // at estimated heights and then moved it.
  const page = await watchedBrowser.newPage({ nativeFrames: true });
  // The editor reads every file as it connects, To do's here held until released.
  const held = await holdMatching(page, () => true, "**/api/files/todo");
  try {
    await openPage(page, served.baseUrl);
    const widget = page.locator("lf-file-editor");
    const editor = editorBox(widget);
    const placeholder = widget.locator(".cm-placeholder");
    await expect(editor).toHaveText("Notes.");

    const editorRoom = () =>
      widget.evaluate((h) => {
        const b = h.querySelector(".lf-file-editor-edit")!.getBoundingClientRect();
        return [b.top - h.getBoundingClientRect().top, b.height] as const;
      });
    const room = await editorRoom();
    await widget.evaluate((h) => {
      const win = window as Window & { placeholdersShown?: string[]; shown?: string[] };
      win.placeholdersShown = [];
      win.shown = [];
      new MutationObserver(() => {
        const s = h.querySelector(".cm-placeholder");
        if (s) win.placeholdersShown!.push(s.textContent ?? "");
        win.shown!.push(h.querySelector(".cm-content")?.textContent ?? "");
      }).observe(h, { childList: true, subtree: true, characterData: true });
    });

    // Plan, read as the editor connected, opens on its text, never on an empty line
    // that its read then fills and widens the gutter for.
    await page.getByRole("link", { name: "Plan" }).click();
    await expect(editor).toHaveText("Plan.");
    expect(
      await page.evaluate(
        () => (window as Window & { placeholdersShown?: string[] }).placeholdersShown,
      ),
    ).toEqual([]);
    expect(
      await page.evaluate(() => (window as Window & { shown?: string[] }).shown),
    ).not.toContain("");

    const read = await held.next();
    await page.clock.runFor(1100);
    await page.getByRole("link", { name: "To do" }).click();
    await expect(placeholder).toHaveText("Loading file…");
    expect(await editorRoom()).toEqual(room);
    await read.continue();
    await held.release();
    await expect(editor).toHaveText("Todo.");
    await expect(placeholder).toHaveCount(0);
    expect(await editorRoom()).toEqual(room);
  } finally {
    await held.release();
  }
});

test("a closed file that can't be read announces nothing until the reader opens it", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { served, paths } = await setupBound(serve, ses, {
    body: '<p><a href="#notes-file:plan">Plan</a></p><lf-file-editor id="notes-file" source="notes plan"></lf-file-editor>',
    files: {
      notes: ["work/notes.md", "Notes.\n"],
      plan: ["work/plan.md", "Plan.\n"],
    },
  });
  fs.rmSync(paths.plan!);
  await openPage(page, served.baseUrl);
  await expect(editorBox(page.locator("lf-file-editor"))).toHaveText("Notes.");
  const announced = await observeLiveRegion(page);
  // Coming back online asks again for each file whose read failed, Plan's among them.
  const asked = page.waitForResponse("**/api/files/plan");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await asked;
  await page.getByRole("link", { name: "Plan" }).click();
  await expect.poll(announced).not.toEqual([]);
  expect((await announced()).filter((words) => words.includes("not saved"))).toEqual(
    [],
  );
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a page presents without a file whose first read has waited a second", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { served } = await setupBound(serve, ses, {
    files: { notes: ["work/notes.txt", "Notes.\n"] },
  });
  const held = await holdMatching(page, () => true, "**/api/files/notes");
  try {
    await confirmingResizeNotices(page, async () => {
      await page.goto(served.baseUrl, {
        waitUntil: "load",
        timeout: HANDOVER_DEADLINE_MS,
      });
      await page.waitForFunction(
        () => document.querySelector(".lf-floating-panel") !== null,
        undefined,
        { timeout: HANDOVER_DEADLINE_MS },
      );
      await oneFrame(page);
    });
    const widget = page.locator("lf-file-editor");
    const editor = editorBox(widget);
    const placeholder = widget.locator(".cm-placeholder");
    const numbers = widget.locator(".cm-lineNumbers");
    await expect(page.locator("body[data-lf-presented]")).toHaveCount(1);
    await expect(placeholder).toHaveText("Loading file…");
    await expect(editor).toHaveAttribute("aria-readonly", "true");
    await expect(numbers).toHaveCount(0);
    await (await held.next()).continue();
    await held.release();
    await expect(editor).toHaveText("Notes.");
    await expect(numbers).toBeVisible();
    await expect(placeholder).toHaveCount(0);
    await waitUntilReady(page);
  } finally {
    await held.release();
  }
});

test("file tree and editor fill ordinary grid and flex containers without workspace", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const lines = `${Array.from({ length: 120 }, (_, i) => `line_${i} = ${i}`).join("\n")}\n`;
  const { served } = await setupBound(serve, ses, {
    title: "Grid and flex sizing",
    packages: ["file-editor", "file-tree"],
    body:
      "<h1>Grid and flex sizing</h1>" +
      '<div id="grid-tall" class="grid-box"><lf-file-tree id="tree-tall" for="ed-tall" label="Tall files"></lf-file-tree><lf-file-editor id="ed-tall" source="alpha beta"></lf-file-editor></div>' +
      '<div id="grid-short" class="grid-box"><lf-file-tree id="tree-short" for="ed-short" label="Short files"></lf-file-tree><lf-file-editor id="ed-short" source="alpha beta"></lf-file-editor></div>' +
      '<div id="flex-col" class="flex-box"><div class="bar">Header</div><lf-file-tree id="tree-flex" for="ed-tall" label="Flex files"></lf-file-tree></div>' +
      '<lf-file-tree id="tree-flow" for="ed-tall" label="Flow files"></lf-file-tree><lf-file-editor id="ed-flow" source="alpha beta"></lf-file-editor>',
    head: `<style>
  .grid-box { display: grid; grid-template-columns: 14rem minmax(0, 1fr); gap: 8px; }
  #grid-tall { height: 560px; } #grid-short { height: 210px; } .grid-box > * { margin: 0; }
  .flex-box { display: flex; flex-direction: column; height: 480px; } .flex-box > .bar { height: 40px; flex: none; }
  #tree-flex { flex: 1; margin: 0; } #tree-flow { --lf-file-tree-height: 260px; } #ed-flow { --lf-file-editor-height: 260px; }
</style>`,
    files: {
      alpha: ["work/alpha.toml", `# alpha\n${lines}`],
      beta: ["work/beta.toml", `# beta\n${lines}`],
    },
  });
  await openPage(page, served.baseUrl);
  await expect(editorBox(page.locator("#ed-tall"))).toContainText("# alpha");
  await expect(
    page.locator("#tree-tall").getByRole("treeitem", { name: "alpha.toml" }),
  ).toBeVisible();

  const m = await page.evaluate(() => {
    const h = (id: string) =>
      Math.round(document.getElementById(id)!.getBoundingClientRect().height);
    const sc = (id: string) => {
      const el = document.querySelector(`#${id} .cm-scroller`)!;
      return el.scrollHeight > el.clientHeight;
    };
    const rows = [
      ...document
        .querySelector("#tree-flow .lf-file-tree-rows")!
        .shadowRoot!.querySelectorAll('[role="treeitem"]'),
    ].reduce((s, r) => s + r.getBoundingClientRect().height, 0);
    return {
      fullVar: getComputedStyle(document.getElementById("grid-tall")!)
        .getPropertyValue("--lf-full-height")
        .trim(),
      pairs: [
        [h("tree-tall"), 560],
        [h("ed-tall"), 560],
        [h("tree-short"), 210],
        [h("ed-short"), 210],
        [h("tree-flex"), 440],
        [h("tree-flow"), rows],
        [h("ed-flow"), 300],
      ] as const,
      scrolls: [sc("ed-tall"), sc("ed-short"), sc("ed-flow")] as const,
    };
  });
  expect(m.fullVar).toBe("");
  for (const [actual, expected] of m.pairs) expectNear(actual, expected, 1);
  expect(m.scrolls).toEqual([true, true, true]);
});

/** Whether the editor shows its caret inside its own scrolling room. */
const caretShown = (page: Page) =>
  page.waitForFunction(() => {
    const edit = document.querySelector(".lf-file-editor-edit")!;
    const caret = edit.querySelector(".cm-cursor")?.getBoundingClientRect();
    const port = edit.querySelector(".cm-scroller")!.getBoundingClientRect();
    return caret && caret.top >= port.top && caret.bottom <= port.bottom;
  });

test("a failed save and a conflict leave the editor's room, focus and caret where they were", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { file, widget, editor, retry } = await openNotes(
    page,
    serve,
    ses,
    "# Notes\n\nOriginal.\n",
    { body: HEADED_NOTES },
  );
  await expect(editor).toHaveAttribute("aria-readonly", "false");
  const status = widget.locator(".lf-file-editor-status");
  const conflict = widget.getByRole("button", { name: "Changed on disk", exact: true });
  const comparison = widget.getByRole("textbox", { name: "Compare versions" });
  const compare = widget.getByRole("menuitemcheckbox", { name: "Compare" });
  const saveDraft = widget.getByRole("menuitem", { name: "Save draft" });
  const menu = widget.getByRole("menu", { name: "The file changed on disk" });
  const room = () =>
    widget.evaluate((host) => {
      const box = host.querySelector(".lf-file-editor-edit")!.getBoundingClientRect();
      return [box.top - host.getBoundingClientRect().top, box.height];
    });

  let draft = Array.from({ length: 40 }, (_, i) => `Draft line ${i}.\n`).join("");
  await page.route("**/api/files/notes", failPost);
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(draft);
  // The region grows to its bound with the words, before the save that fails.
  await rendered(page);
  const resting = await room();
  await expect(retry).toBeVisible();
  expect(await room()).toEqual(resting);
  await expect(editor).toBeFocused();
  await caretShown(page);

  // Retry reads the file first, and that read finds it changed: the button the reader
  // stands on goes, and they are back in the editor.
  const held = await holdMatching(
    page,
    (request) => request.method() === "GET",
    "**/api/files/notes",
  );
  await retry.click();
  const read = await held.next();
  await expect(retry).toBeFocused();
  writeText(file, "# Other version\n");
  await read.continue();
  await held.release();
  await expect(conflict).toBeVisible();
  await expect(retry).toBeHidden();
  expect(await room()).toEqual(resting);
  await expect(editor).toBeFocused();
  await caretShown(page);
  await page.keyboard.type("Still typing.\n");
  draft += "Still typing.\n";
  await expect(editor).toContainText("Still typing.");
  expect(readText(file)).toBe("# Other version\n");

  await test.step("the choices are a menu the keyboard walks", async () => {
    await conflict.focus();
    await page.keyboard.press("Enter");
    await expect(compare).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(saveDraft).toBeFocused();
    // The page's letters wait while the reader stands in the menu.
    await page.keyboard.press("c");
    await expect(saveDraft).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(conflict).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(compare).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(menu).toBeHidden();
    await expect(editor).toBeFocused();
  });

  await test.step("Compare shares the room between the two versions", async () => {
    await expect(comparison).toHaveCount(0);
    await conflict.focus();
    await page.keyboard.press("Enter");
    await expect(compare).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(comparison).toHaveAttribute("aria-readonly", "true");
    await expect(conflict).toBeFocused();
    for (const half of [".lf-file-editor-edit", ".lf-file-editor-comparison"]) {
      expect((await widget.locator(half).boundingBox())!.height).toBeGreaterThan(100);
    }
  });

  await test.step("a Save draft that fails says the draft isn't saved", async () => {
    await conflict.click();
    await saveDraft.click();
    await expect(status).toContainText("Not saved");
    await expect(conflict).toHaveCount(0);
    await expect(comparison).toHaveCount(0);
    expect(await room()).toEqual(resting);
    expect(readText(file)).toBe("# Other version\n");
    await page.unroute("**/api/files/notes", failPost);
    const saved = postReceipt(page, "notes", draft);
    await retry.click();
    await saved;
    await expect(widget.getByRole("button")).toHaveCount(0);
    expect(await room()).toEqual(resting);
    expect(readText(file)).toBe(draft);
  });
  await consumeBrowserErrors(page, NO_ANSWER);
});

test("picking a file under an open panel brings its editor clear of the panel", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  for (const name of ["values", "alerts"])
    writeTmp(ses.dir, `${name}.yaml`, `# ${name}.yaml\n`);
  const served = await serve(
    leafPage(
      "Deploy files",
      `<header><h1>Deploy files</h1></header><div id="regions">
        <lf-pane id="files-pane" label="Files"><lf-file-tree id="files" for="config"></lf-file-tree></lf-pane>
        <lf-pane id="notes-pane" label="Notes"><div><p>Notes</p></div></lf-pane>
        <lf-pane id="editor-pane" label="File"><lf-file-editor id="config" source="values alerts"></lf-file-editor></lf-pane>
      </div>`,
      {
        head: `<style>
#regions { display: grid; grid-template-columns: 16rem 1fr; grid-template-rows: 1fr 20rem; }
#files-pane { grid-row: 1 / span 2; }
</style>`,
        layout: "workspace",
      },
    ),
    { packages: ["file-editor", "file-tree"] },
  );
  for (const name of ["values", "alerts"])
    await bindFile(served.pageDir, name, path.join(ses.dir, `${name}.yaml`), ses.env);
  await openPage(page, served.baseUrl);
  await page.setViewportSize({ width: 1200, height: 900 });
  const widget = page.locator("lf-file-editor");
  await expect(editorBox(widget)).toContainText("values.yaml");
  // Room below the workspace for the page to scroll into.
  await page.evaluate(() =>
    document.body.append(
      Object.assign(document.createElement("div"), { style: "height: 600px" }),
    ),
  );
  await page.keyboard.press("c");
  for (let line = 0; line < 8; line += 1) {
    await page.keyboard.type(`line ${line}`);
    await page.keyboard.press("Shift+Enter");
  }
  const card = page.locator(".lf-floating-panel .lf-fp-card");
  const covers = async () => {
    const [panel, box] = [(await card.boundingBox())!, (await widget.boundingBox())!];
    return box.y + box.height - panel.y;
  };
  await expect.poll(covers).toBeGreaterThan(0);
  await page
    .locator("lf-file-tree")
    .getByRole("treeitem", { name: "alerts.yaml" })
    .click();
  await expect(widget.locator(".lf-file-editor-name")).toHaveText("alerts.yaml");
  // The address names the file as the landing starts its scroll.
  await expect(page).toHaveURL(/#config:alerts$/);
  await scrollSettled(page);
  expect(await covers()).toBeLessThanOrEqual(0);
});

test("a link to a line far down a file brings it to the middle of the editor", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { served } = await setupBound(serve, ses, {
    body: `<h1>Notes</h1><p><a id="to-line" href="#notes-file:notes:150">line 150</a></p>${NOTES_BODY}`,
    files: {
      notes: [
        "work/notes.md",
        Array.from({ length: 200 }, (_, i) => `Line ${i + 1}.\n`).join(""),
      ],
    },
  });
  const centered = async () => {
    const editor = editorBox(page.locator("lf-file-editor"));
    await expect(editor.locator(".cm-activeLine")).toHaveText("Line 150.");
    await page.waitForFunction(() => {
      const root = document.querySelector("lf-file-editor")!;
      const line = root.querySelector(".cm-activeLine")!.getBoundingClientRect();
      const port = root.querySelector(".cm-scroller")!.getBoundingClientRect();
      const middle = (line.top + line.bottom) / 2 - port.top;
      return Math.abs(middle - port.height / 2) < port.height / 6;
    });
  };
  await openPage(page, served.baseUrl);
  await page.locator("#to-line").click();
  await expect(editorBox(page)).toBeFocused();
  await centered();
  // Loaded with the line in its address, the page starts there too.
  await page.reload();
  await waitUntilReady(page);
  await centered();
});

test("a preview of a bound file follows writes from elsewhere, and an editor open before the binding reads it", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const file = writeTmp(ses.dir, "README.md", "# Notes\n\nFirst words.\n");
  // Side by side, so neither moves as the other takes in the file.
  const sourceWith = (editor: string) =>
    leafPage(
      "Notes",
      '<h1>Notes</h1><div style="display: grid; grid-template-columns: 1fr 1fr">' +
        `<lf-text-document id="preview" source="notes" preview="markdown"></lf-text-document>${editor}</div>`,
    );
  const served = await serve(sourceWith(NOTES_BODY), {
    packages: ["file-editor"],
  });
  await openPage(page, served.baseUrl);
  const editor = editorBox(page.locator("lf-file-editor"));
  await expect(editor).toContainText("No file is bound as 'notes'.");
  await bindFile(served.pageDir, "notes", file, ses.env);
  await told(page);
  await expect(editor).toContainText("First words.");
  const shown = page.locator("#preview .lf-text-document-preview");
  await expect(shown).toContainText("First words.");

  // With no editor on the page to read the file, the preview still follows it.
  await saveSource(served, page, sourceWith(""));
  await expect(page.locator("lf-file-editor")).toHaveCount(0);
  const revision = (await shown.getAttribute("data-lf-source-revision"))!;
  writeText(file, "# Notes\n\nFirst words.\n\nAdded elsewhere.\n");
  await expect(shown).toContainText("Added elsewhere.");
  await expect(shown).toHaveAttribute("data-lf-source", "notes");
  await expect(shown).not.toHaveAttribute("data-lf-source-revision", revision);
});

test("a double-click on the rendered copy types at its line in the editor", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const { served } = await setupBound(serve, ses, {
    body:
      '<h1>Notes</h1><div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr))">' +
      NOTES_BODY +
      '<lf-text-document id="preview" for="notes-file" preview="markdown"></lf-text-document>' +
      '<lf-text-document id="written" label="NOTE.md" preview="markdown"><pre>One written word.</pre></lf-text-document></div>',
    files: {
      notes: [
        "work/README.md",
        '<p align="center" title="Gizmo">\n  <!-- Gizmo\'s logo -->\n' +
          "  <style>.Gizmo { color: red }</style>\n  <strong>Gizmo</strong>\n  <br>\n  A tool.\n</p>\n\n" +
          "[To the end](#the-end)\n\nA paragraph's first line\nwraps onto a second line.\n\n" +
          "<details>\n<summary>From source</summary>\n\nRun the build.\n\n</details>\n\n" +
          Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}.\n\n`).join("") +
          "## The end\n",
      ],
    },
  });
  await openPage(page, served.baseUrl);
  const editor = editorBox(page.locator("lf-file-editor"));
  const preview = page.locator("#preview .lf-text-document-preview");
  await expect(preview.getByText("wraps onto")).toBeVisible();
  const selected = () => page.evaluate(() => getSelection()!.toString());
  const doubleClick = async (scope: Locator, word: string) => {
    await scope.getByText(word).first().scrollIntoViewIfNeeded();
    const { x, y } = await wordPoint(scope, word);
    await page.mouse.dblclick(x, y);
  };

  // A copy that names no editor selects its word as the browser does.
  await doubleClick(page.locator("#written .lf-text-document-preview"), "written");
  expect(await selected()).toBe("written");

  await preview.locator("details > summary").click();
  await expect(preview.getByText("Run the build.")).toBeVisible();
  // A paragraph's second line, the file's own HTML and Markdown inside a fold of it each
  // lead to their own line; tests/runtime/body-text.test.mjs places the other blocks.
  for (const [word, line] of [
    ["wraps", "wraps onto a second line."],
    ["Gizmo", "<strong>Gizmo</strong>"],
    ["build", "Run the build."],
  ] as const) {
    await doubleClick(preview, word);
    await expect(editor).toBeFocused();
    await expect(editor.locator(".cm-activeLine")).toHaveText(line);
    expect(await selected(), word).toBe("");
  }
  // The caret stands at the line's start: selecting to its end takes the whole line.
  await page.keyboard.press("Shift+End");
  expect(await selected()).toBe("Run the build.");

  // A link's own scroll puts other words under the second press, which only follows
  // the link.
  await preview.getByText("To the end").scrollIntoViewIfNeeded();
  const { x, y } = await wordPoint(preview, "To the end");
  await page.mouse.click(x, y);
  await expect(preview.getByRole("heading", { name: "The end" })).toBeInViewport();
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await expect(page).toHaveURL(/#preview:preview:the-end$/);
  await expect(editor).not.toBeFocused();
});

test("an editor resized in a sample with classic scrollbars leaves the page around it still", async ({
  browserName,
  cpuThrottle,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "classic scrollbars need Chromium without --hide-scrollbars and ::-webkit-scrollbar",
  );
  const served = await serve(
    leafPage(
      "File editor containment",
      `<h1>Containing page</h1><div style="height:1400px"></div>
<lf-sample id="practice" label="File practice" window><template id="practice-source" data-sample>
<style>
  html { overflow-x:scroll !important; }
  ::-webkit-scrollbar { width:16px; height:16px; background:#ddd; }
  ::-webkit-scrollbar-thumb { background:#888; }
</style>
<script type="module">
  let height = 220;
  // Capturing, since the key that lets go of the editor scrolled away stops there.
  document.addEventListener('keydown', event => {
    if (event.key !== 'F2') return;
    event.preventDefault();
    document.querySelector('#file').style.setProperty('--lf-file-editor-height', \`\${height}px\`);
    height -= 40;
  }, true);
</script>
<h1>File practice</h1><div style="width:3000px;height:4px"></div>
<lf-file-editor id="file" source="notes"></lf-file-editor><div style="height:3000px"></div>
</template></lf-sample><div style="height:1400px"></div>`,
    ),
    { packages: ["file-editor"] },
  );
  await withLaunchedWatchedBrowser(
    () => chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] }),
    { watchShifts: true, cpuThrottle },
    async (watched) => {
      const page = await openPage(await watched.newPage(), served.url);
      const sample = page.locator("#practice");
      await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
      const frame = sample.locator("iframe");
      const child = await contentFrameOf(frame);
      const editor = child.getByRole("textbox", { name: "File contents", exact: true });
      await editor.click();
      await expect(editor).toBeFocused();
      // The bar takes room, which a phone's keyboard also does.
      expect(
        await child.evaluate("innerHeight - visualViewport.height"),
      ).toBeGreaterThan(1);

      const height = () =>
        child.evaluate(() =>
          document
            .querySelector<HTMLElement>("#file")!
            .style.getPropertyValue("--lf-file-editor-height"),
        );
      // Resized while its document is out of the window, the editor puts its layout off
      // until it shows.
      await child.evaluate("scrollTo(0, 2000)");
      await page.evaluate("scrollTo(0, 0)");
      await scrollSettled(page);
      await page.keyboard.press("F2");
      expect(await height()).toBe("220px");
      const top = await frame.evaluate(
        (el) => el.getBoundingClientRect().top + scrollY,
      );
      const at = Math.round(top - page.viewportSize()!.height + 100);
      await page.evaluate((y) => scrollTo(0, y), at);
      await scrollSettled(page);
      const drawn = async () => {
        await rendered(child);
        await oneFrame(child);
        await rendered(child);
      };
      await drawn();
      expect(await page.evaluate("scrollY")).toBe(at);
      await page.keyboard.press("F2");
      expect(await height()).toBe("180px");
      await drawn();
      expect(await page.evaluate("scrollY")).toBe(at);
    },
  );
});

test(
  "a link to a bound document downloads it as the user last saved it",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    const { paths, served } = await setupBound(serve, isolatedSession, {
      body:
        '<h1>Your letter</h1><p><a href="/files/letter">Word file</a></p>' +
        '<lf-draft id="note"><pre>\nSend the [letter](/files/letter).</pre></lf-draft>',
      files: { letter: ["Job application/Covering letter.docx", "first\0"] },
    });
    await openPage(page, served.baseUrl);
    // The link names this page, so a copy of it opens no other page's file.
    const links = [
      page.getByRole("link", { name: "Word file" }),
      page.locator("#note").getByRole("link", { name: "letter" }),
    ];
    for (const link of links)
      await expect(link).toHaveAttribute(
        "href",
        `${new URL(page.url()).pathname}files/letter`,
      );
    for (const [link, words] of [
      [links[0]!, "first\0"],
      [links[0]!, "as the user left it\0"],
      [links[1]!, "and as they left it again\0"],
    ] as const) {
      writeText(paths["letter"]!, words);
      const downloading = page.waitForEvent("download");
      await link.click();
      const download = await downloading;
      expect(download.suggestedFilename()).toBe("Covering letter.docx");
      expect(readText(await download.path())).toBe(words);
    }
    await expect(page.getByRole("heading", { name: "Your letter" })).toBeVisible();
  },
);
