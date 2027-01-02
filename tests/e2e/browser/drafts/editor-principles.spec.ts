/** The editor's principles (`libraries/markdown-editor/PRINCIPLES.md`) that only a
 *  browser can show, held over one draft of every construct the field draws: what stays
 *  still as the caret moves, and where the arrow keys take it. The fuzzers hold the
 *  rest over drafts they make up (`tests/runtime/field-editor.test.mjs`,
 *  `tests/e2e/journeys/drafts/draft-fuzz.spec.ts`). */
import type { Locator, Page } from "playwright/test";
import type * as DraftDrawing from "../../../in_page/draft_drawing.ts";
import { EDITOR_ROOTS, type EditorRootsWindow } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { draftControl, openPage, rendered } from "../../harness/waits.ts";
import { readCaret, setCaret } from "./helpers.ts";

// These tests measure what the watch does, and move the caret by script.
test.use({ watchShifts: false });

const draftDrawing = inPage<typeof DraftDrawing>("tests/in_page/draft_drawing.js");

const EVERY_CONSTRUCT = `Words **in bold**, *stressed*, \`code\`, [a link](/x), &amp; \\*stars\\*.

## A heading

- an **item**
  - a nested one
- [ ] a task
1. a number

> quoted words
> on two lines

| Step | Owner | Day |
| --- | :---: | ---: |
| **Thaw** | Bo | \`Monday\` |
| Melt | *Cy* |

---

\`\`\`py
x = 1
\`\`\`

End.`;

async function openDraft(page: Page, serve: ServeFixture, source: string) {
  const served = await serve(
    leafPage("Draft", `<h1>Draft</h1><lf-draft id="d"><pre>${source}</pre></lf-draft>`),
  );
  await page.addInitScript(EDITOR_ROOTS);
  await openPage(page, served.url);
  await draftControl(page, "edit", "d").click();
  const draft = page.locator("#d");
  const field = draft.locator("leaf-text");
  await expect(field).toBeFocused();
  await rendered(page);
  return { draft, field };
}

/** Presses as a hand does: the pointer moves while the button is down, a pixel or two
 *  within the character pressed. */
async function press(page: Page, { x, y }: { x: number; y: number }, clickCount = 1) {
  await page.mouse.move(x, y);
  await page.mouse.down({ clickCount });
  await page.mouse.move(x + 1, y + 1);
  await page.mouse.move(x, y);
  await page.mouse.up({ clickCount });
}

/** The middle of `word`'s second letter, as the field draws it. */
const wordAt = (field: Locator, word: string) =>
  field.evaluate((f, word) => {
    const root = (window as EditorRootsWindow).editorRoots!.get(f)!;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = (node as Text).data.indexOf(word);
      if (at < 0 || node.parentElement?.closest(".lf-md-drawn-cells")) continue;
      const range = document.createRange();
      range.setStart(node, at + 1);
      range.setEnd(node, at + 2);
      const { left, top, width, height } = range.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    }
    throw new Error(`the field doesn't draw ${word}`);
  }, word);

const selected = async (field: Locator) => TABLE.slice(...(await readCaret(field)));

test(
  "the caret moves no line but its own",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { draft } = await openDraft(
      page,
      serve,
      EVERY_CONSTRUCT.replace("&amp;", "&amp;amp;"),
    );
    expect(await draftDrawing.call("movedByCaret", draft)).toEqual([]);
  },
);

test(
  "arrow keys stop at every line and every character",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const source = `Alpha\n\n\nBravo\n\n| a | **b** |\n| - | :-: |\n| c |  |\n\n\`\`\`math\nx^2\n+ y\n\`\`\`\n\nEnd`;
    const { field } = await openDraft(page, serve, source);
    const drawn = () =>
      field.evaluate((f) =>
        Boolean(
          (window as EditorRootsWindow)
            .editorRoots!.get(f)!
            .querySelector(".lf-md-formula-block"),
        ),
      );
    await expect.poll(drawn, { message: "the formula is drawn" }).toBe(true);
    const line = async () =>
      source.slice(0, (await readCaret(field))[0]).split("\n").length;
    const last = source.split("\n").length;
    for (const [key, from, step] of [
      ["ArrowDown", 0, 1],
      ["ArrowUp", source.length, -1],
    ] as const) {
      await setCaret(field, from);
      const visited = [await line()];
      for (let n = 1; n < last; n += 1) {
        await page.keyboard.press(key);
        visited.push(await line());
      }
      const lines = Array.from({ length: last }, (_, n) => n + 1);
      expect(visited, key).toEqual(step === 1 ? lines : lines.reverse());
    }
    const table = source.indexOf("| a");
    const end = source.indexOf("\n\n```");
    await setCaret(field, table);
    for (let at = table + 1; at <= end; at += 1) {
      await page.keyboard.press("ArrowRight");
      expect((await readCaret(field))[0]).toBe(at);
    }
    for (let at = end - 1; at >= table; at -= 1) {
      await page.keyboard.press("ArrowLeft");
      expect((await readCaret(field))[0]).toBe(at);
    }
  },
);

const TABLE = `Words

| Step | Owner | Day |
| --- | :---: | ---: |
| Thaw | **Bo** | Monday |
| Melt | [Cy](https://a.example) | \`Tuesday\` |

See the **guide**`;

test(
  "a row of a table shows its syntax while the caret is in it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { field } = await openDraft(page, serve, TABLE);
    const shown = () =>
      field.evaluate((f) =>
        [
          ...(window as EditorRootsWindow)
            .editorRoots!.get(f)!
            .querySelectorAll(".lf-md-shows-source .lf-md-row-source"),
        ].map((row) => row.textContent),
      );
    for (const [caret, source] of [
      ["Words", []],
      ["Owner", ["| Step | Owner | Day |"]],
      [":---:", ["| --- | :---: | ---: |"]],
      ["Monday", ["| Thaw | Bo | Monday |"]],
      ["Bo", ["| Thaw | **Bo** | Monday |"]],
    ] as const) {
      await setCaret(field, TABLE.indexOf(caret) + 1);
      await rendered(page);
      expect(await shown(), caret).toEqual(source);
    }
  },
);

test(
  "a heading shows its hashes only while the caret is in them",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { field } = await openDraft(page, serve, "## Plan the day\n\nWords");
    const drawn = async () => ({
      plan: (await wordAt(field, "Plan")).x,
      hashes: await field.evaluate((f) =>
        [
          ...(window as EditorRootsWindow)
            .editorRoots!.get(f)!
            .querySelectorAll(".lf-md-heading .lf-md-mark"),
        ].map((mark) => mark.textContent),
      ),
    });
    await setCaret(field, "## Plan the day\n\nWo".length);
    const away = await drawn();
    expect(away.hashes).toEqual([]);
    await setCaret(field, "## Pl".length);
    expect(await drawn()).toEqual(away);
    await setCaret(field, 1);
    const marked = await drawn();
    expect(marked.hashes).toEqual(["## "]);
    expect(marked.plan).toBeGreaterThan(away.plan);
  },
);

test(
  "a press puts the caret where the pointer is and selects nothing",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    // The last line is empty, and reads differently while the caret is on it.
    const source = `${TABLE}\n\n>`;
    const { field } = await openDraft(page, serve, source);
    for (const start of [0, source.length])
      for (const word of ["Owner", "Monday", "Bo", "Cy", "Tuesday", "guide"]) {
        await setCaret(field, start);
        await rendered(page);
        const point = await wordAt(field, word);
        await press(page, point);
        const at = TABLE.indexOf(word);
        expect(await selected(field), word).toBe("");
        const [caret] = await readCaret(field);
        expect([at + 1, at + 2], word).toContain(caret);
        // The source the first press showed has moved the word from under the second.
        await press(page, point, 2);
        expect(await selected(field)).toBe(word);
      }
    // A drag selects the words it crosses as they stood when it began.
    await setCaret(field, 0);
    await rendered(page);
    const [from, to] = [await wordAt(field, "Thaw"), await wordAt(field, "Monday")];
    await page.mouse.move(from.x - 2, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x + 2, to.y, { steps: 4 });
    await page.mouse.up();
    expect(await selected(field)).toMatch(/^h?aw \| \*\*Bo\*\* \| Mo$/);
  },
);

test(
  "End and a press past a line leave its last words whole",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { field } = await openDraft(page, serve, TABLE);
    const { x, y } = await wordAt(field, "guide");
    for (const [letter, go, below] of [
      ["x", () => page.keyboard.press("End"), "\nx"],
      ["y", () => press(page, { x: x + 200, y }), "\ny\nx"],
    ] as const) {
      await setCaret(field, TABLE.indexOf("See"));
      await rendered(page);
      await go();
      await page.keyboard.press("Enter");
      await page.keyboard.type(letter);
      const words = await field.evaluate((f) => (f as HTMLTextAreaElement).value);
      expect(words).toBe(TABLE + below);
    }
  },
);

test("Shift and an arrow select onto a formula that ends the draft, and back", async ({
  page,
  serve,
}) => {
  const { field } = await openDraft(page, serve, "ab\n```math\nx^2\n```");
  await setCaret(field, 1);
  await rendered(page);
  for (const [key, end] of [
    ["ArrowRight", 2],
    ["ArrowRight", 3],
    ["ArrowRight", 4],
    ["ArrowLeft", 3],
    ["ArrowLeft", 2],
    ["ArrowDown", 3],
    ["ArrowDown", 18],
    ["ArrowUp", 2],
  ] as const) {
    await page.keyboard.press(`Shift+${key}`);
    await rendered(page);
    expect(await readCaret(field), key).toEqual([1, end]);
  }
});

test("an address that ends a line wraps in the field where the sent one does", async ({
  page,
  serve,
}) => {
  const words = "see it at https://example.com/way\nnext words";
  const served = await serve(
    leafPage(
      "Drafts",
      `<h1>Drafts</h1><lf-draft id="sent"><pre>${words}</pre></lf-draft>` +
        `<lf-draft id="open"><pre>${words}</pre></lf-draft>`,
    ),
  );
  await page.addInitScript(EDITOR_ROOTS);
  await openPage(page, served.url);
  await draftControl(page, "edit", "open").click();
  const [sent, open] = [page.locator("#sent"), page.locator("#open")];
  await expect(open.locator("leaf-text")).toBeFocused();
  // The caret stands outside the address, which shows its mark there.
  await setCaret(open.locator("leaf-text"), 0);
  const top = async (draft: Locator) => {
    const { glyphs } = await draftDrawing.call("drawnGlyphs", draft);
    // The address's last letter, since Firefox also breaks an address after a `/`.
    return glyphs.find(([, at]) => at === words.indexOf("\n"))![3];
  };
  // The widths either side of the one that just holds the first line, in any font. The mark
  // is 16px wide, so a step of 4px meets the widths that hold the address without it.
  const fits = await sent.evaluate((draft) => {
    const address = draft.querySelector("a")!;
    const box = draft.getBoundingClientRect();
    const padding = address.closest("p")!.getBoundingClientRect().left - box.left;
    return Math.ceil(address.getBoundingClientRect().right - box.left + padding);
  });
  const wrapped = new Set<number>();
  for (let width = fits + 8; width > fits - 24; width -= 4) {
    await page.addStyleTag({ content: `lf-draft { width: ${width}px }` });
    await rendered(page);
    const place = await top(sent);
    wrapped.add(Math.round(place));
    expect(await top(open), `${width}px wide`).toBeCloseTo(place, 0);
  }
  expect(wrapped.size).toBe(2);
});

test("the caret goes through the spaces that indent a line, and moves no word", async ({
  page,
  serve,
}) => {
  const words =
    "- buy milk\n  and eggs\n\n> - Ada\n>   and Lin\n\n- run\n\n  ```\n  npm test\n  ```";
  const served = await serve(
    leafPage(
      "Drafts",
      `<h1>Drafts</h1><lf-draft id="d"><pre>${words}</pre></lf-draft>`,
    ),
  );
  await page.addInitScript(EDITOR_ROOTS);
  await openPage(page, served.url);
  await draftControl(page, "edit", "d").click();
  const draft = page.locator("#d");
  const editor = draft.locator("leaf-text");
  await expect(editor).toBeFocused();
  const caretLeft = () =>
    editor.evaluate((f) => (f as HTMLElement & { caretBox: DOMRect }).caretBox.left);
  for (const word of ["and eggs", "and Lin", "npm test"]) {
    const at = words.indexOf(word);
    await setCaret(editor, at);
    const before = await draftDrawing.call("drawnGlyphs", draft);
    let left = await caretLeft();
    for (let n = 0; n < 2; n += 1) {
      await page.keyboard.press("ArrowLeft");
      const next = await caretLeft();
      expect(next, `${word}, ${n + 1} to the left`).toBeLessThan(left - 2);
      left = next;
    }
    expect(await draftDrawing.call("drawnGlyphs", draft)).toEqual(before);
  }
});

test("a code block shows both its fences while the caret is in it", async ({
  page,
  serve,
}) => {
  const words = "Run:\n\n```sh\nnpm test\n```\n\nThen:\n\n```\nnpm publish";
  const served = await serve(
    leafPage(
      "Drafts",
      `<h1>Drafts</h1><lf-draft id="d"><pre>${words}</pre></lf-draft>`,
    ),
  );
  await page.addInitScript(EDITOR_ROOTS);
  await openPage(page, served.url);
  await draftControl(page, "edit", "d").click();
  const draft = page.locator("#d");
  const editor = draft.locator("leaf-text");
  await expect(editor).toBeFocused();
  const look = async (caret: number) => {
    await setCaret(editor, caret);
    return {
      // What stands where, whether or not it shows.
      glyphs: (await draftDrawing.call("drawnGlyphs", draft)).glyphs,
      height: (await draft.boundingBox())!.height,
      ...(await editor.evaluate((field) => {
        const root = (window as EditorRootsWindow).editorRoots!.get(field)!;
        const texts = (selector: string) =>
          [...root.querySelectorAll(selector)].map((each) => each.textContent);
        return {
          shown: texts(".lf-md-code-block .lf-md-mark"),
          bottomless: [...root.querySelectorAll(".lf-md-code-last")]
            .filter((line) => getComputedStyle(line).clipPath !== "none")
            .map((line) => line.textContent),
        };
      })),
    };
  };
  const away = await look(0);
  expect(away).toMatchObject({ shown: [], bottomless: [] });
  const closed = await look(words.indexOf("test"));
  expect(closed).toMatchObject({ shown: ["```sh", "```"], bottomless: [] });
  const open = await look(words.length);
  expect(open).toMatchObject({ shown: ["```"], bottomless: ["npm publish"] });
  for (const { glyphs, height } of [closed, open])
    expect({ glyphs, height }).toEqual({ glyphs: away.glyphs, height: away.height });
  // The line that closes it gives it its bottom.
  await page.keyboard.type("\n```");
  expect(await look(`${words}\n`.length)).toMatchObject({
    shown: ["```", "```"],
    bottomless: [],
  });
});
