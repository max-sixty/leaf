/** What the user pastes or drops on the page with no box open goes to the box `c` opens,
 *  as the same paste there would, unless something else on the page takes it. */
import { pathToFileURL } from "node:url";
import path from "node:path";
import type { Page } from "playwright/test";
import { panelField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, LONG_PAGE, runLeaf } from "../../harness/serve.ts";
import { openPage, waitUntilReady } from "../../harness/waits.ts";
import { SAMPLE_PNG } from "./helpers.ts";

test.use({ watchShifts: false });

type Held = Readonly<{
  words?: Readonly<Record<string, string>>;
  files?: readonly (readonly [name: string, type: string, content: string | Buffer])[];
}>;
const PICTURE = ["plan.png", "image/png", SAMPLE_PNG] as const;
/** `held` as the browser hands it over, in the page. */
const carrying = (page: Page, { words = {}, files = [] }: Held) =>
  page.evaluateHandle(
    ({ words, files }) => {
      const data = new DataTransfer();
      for (const [type, text] of Object.entries(words)) data.setData(type, text);
      for (const [name, type, content] of files) {
        const bytes = Uint8Array.from(atob(content), (char) => char.charCodeAt(0));
        data.items.add(new File([bytes], name, { type }));
      }
      return data;
    },
    {
      words,
      files: files.map(
        ([name, type, content]) =>
          [name, type, Buffer.from(content).toString("base64")] as const,
      ),
    },
  );

/** Presses the paste key where the user is, with `held` on the clipboard. */
async function paste(page: Page, held: Held) {
  await (
    await carrying(page, held)
  ).evaluate((value) => {
    Object.defineProperty(ClipboardEvent.prototype, "clipboardData", {
      configurable: true,
      value,
    });
  });
  await page.keyboard.press("ControlOrMeta+v");
}

/** Drags `held` over `target` and drops it there, and says which of the two the page took. */
const drop = async (page: Page, target: string, held: Held) =>
  page.locator(target).evaluate(
    (node, dataTransfer) =>
      ["dragover", "drop"].map(
        (type) =>
          !node.dispatchEvent(
            new DragEvent(type, {
              dataTransfer,
              bubbles: true,
              cancelable: true,
              composed: true,
            }),
          ),
      ),
    await carrying(page, held),
  );

/** Leaves the box for the page, its words kept. */
const leave = async (page: Page) => {
  await page.keyboard.press("Escape");
  await expect(panelField(page)).not.toBeFocused();
};

test(
  "a paste on the page goes to its comment box, unless something else takes it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const source = leafPage(
      "pastes",
      `<h1 id="t">Pastes</h1><p id="p0">Words.</p>
<textarea id="words" aria-label="Notes"></textarea>
<dialog id="dialog"><button id="in-dialog">Close</button></dialog>`,
    );
    await openPage(page, (await serve(source)).url);
    const field = panelField(page);
    const seat = page.locator(".lf-fp-field");
    const pictures = seat.getByRole("button", { name: "Remove image" });
    const refusal = seat.locator(".lf-compose-error:visible");
    const REFUSED = ["Files other than images can’t be attached"];
    const cases: Record<string, [Held, string, number, string[]]> = {
      words: [{ words: { "text/plain": "From my notes" } }, "From my notes", 0, []],
      "formatted words": [
        {
          words: {
            "text/plain": "Bold and a link",
            "text/html": `<p><strong>Bold</strong> and <a href="https://a.example/">a link</a></p>`,
          },
        },
        "**Bold** and [a link](https://a.example/)",
        0,
        [],
      ],
      "a picture, and the words copied with it": [
        { words: { "text/plain": "1\t2" }, files: [PICTURE] },
        "",
        1,
        [],
      ],
      "a file that is no picture": [
        { files: [["note.txt", "text/plain", "door"]] },
        "",
        0,
        REFUSED,
      ],
    };
    for (const [name, [held, value, count, refused]] of Object.entries(cases))
      await test.step(name, async () => {
        await paste(page, held);
        await expect(field).toBeFocused();
        await expect(pictures).toHaveCount(count);
        await expect(refusal).toHaveText(refused);
        await expect(field).toHaveJSProperty("value", value);
        // One step of undo takes it back.
        if (!refused.length) await page.keyboard.press("ControlOrMeta+z");
        await expect(pictures).toHaveCount(0);
        await expect(field).toHaveJSProperty("value", "");
        await leave(page);
      });

    await test.step("dropped files go in at the caret the box kept", async () => {
      await page.keyboard.press("c");
      await page.keyboard.type("See this: ");
      await leave(page);
      const note = ["note.txt", "text/plain", "door"] as const;
      expect(await drop(page, "#p0", { files: [PICTURE, note] })).toEqual([true, true]);
      await expect(field).toHaveJSProperty("value", "See this: door");
      await expect(pictures).toHaveCount(1);
    });

    // From here on the user has left a box that holds words and a picture.
    await leave(page);
    const held = { files: [PICTURE] };
    for (const on of ["document", "window"] as const)
      await test.step(`a listener of the page's on the ${on} goes first`, async () => {
        // Listening long after Leaf began to, each claims what it hears.
        const heard = await page.evaluateHandle((where) => {
          const types: string[] = [];
          const off = new AbortController();
          for (const type of ["paste", "drop"])
            (where === "window" ? window : document).addEventListener(
              type,
              (event) => {
                types.push(event.defaultPrevented ? `${type} taken` : type);
                event.preventDefault();
              },
              { signal: off.signal },
            );
          return { types, off };
        }, on);
        await paste(page, held);
        await drop(page, "#p0", held);
        // Each is heard once, before Leaf, which opens no box.
        expect(await heard.evaluate(({ types }) => types)).toEqual(["paste", "drop"]);
        await expect(field).not.toBeFocused();
        await heard.evaluate(({ off }) => off.abort());
      });

    await test.step("a drop on a field is the field's, and offered nowhere else", async () => {
      expect(await drop(page, "#words", held)).toEqual([false, false]);
    });
    await test.step("a picture of the page's own is no new file, until its drag is over", async () => {
      const drag = (type: string) =>
        page
          .locator("#p0")
          .evaluate(
            (node, type) => node.dispatchEvent(new DragEvent(type, { bubbles: true })),
            type,
          );
      // The page hears no end of a drag that it cancelled, and the pointer then moves.
      for (const [ends, count] of [
        [() => drag("dragend"), 2],
        [() => page.mouse.move(8, 8), 3],
      ] as const) {
        await page.mouse.move(6, 6);
        await drag("dragstart");
        expect(await drop(page, "#p0", { files: [PICTURE] })).toEqual([false, false]);
        await ends();
        expect(await drop(page, "#p0", { files: [PICTURE] })).toEqual([true, true]);
        await expect(field).toBeFocused();
        await expect(pictures).toHaveCount(count);
        await leave(page);
      }
    });
    await test.step("nothing goes to the page behind a dialog", async () => {
      await page.evaluate(() =>
        document.querySelector<HTMLDialogElement>("#dialog")!.showModal(),
      );
      expect(await drop(page, "#in-dialog", held)).toEqual([false, false]);
      await paste(page, held);
      await page.keyboard.press("Escape");
      await expect(page.locator("#dialog")).toBeHidden();
      // WebKit takes the focus out of a closed dialog after it has hidden it.
      await expect(page.locator("#in-dialog")).not.toBeFocused();
    });
    // None of it went to the box the user had left, which takes the next.
    await expect(pictures).toHaveCount(3);
    await paste(page, held);
    await expect(field).toBeFocused();
    await expect(pictures).toHaveCount(4);
    await expect(field).toHaveJSProperty("value", "See this: door");
  },
);

test("a page exported with its runtime leaves a paste and a drop alone", async ({
  page,
  serve,
  isolatedSession: session,
}) => {
  const { pageDir } = await serve(LONG_PAGE);
  const out = path.join(session.dir, "export.html");
  await runLeaf(["page", "export", pageDir, "--out", out, "--runtime"], session.env);
  await page.goto(pathToFileURL(out).href);
  await waitUntilReady(page);
  expect(await drop(page, "#p0", { files: [PICTURE] })).toEqual([false, false]);
});
