/** Someone writing in the page itself. */
import fs from "node:fs";
import path from "node:path";
import { expect } from "playwright/test";
import { runLeaf } from "../../harness/serve.ts";
import { compose, pressDraftControl } from "../../harness/waits.ts";
import { type Block, type Place, reaches, type Rig } from "../matrix.ts";
import { byMethod, method } from "./input-method.ts";

const LETTER = [
  "Dear Jim,",
  "We leave on Friday with the van, and the tents go in first.",
  "The stove goes in last, so that it can come out first.",
  "See you there.",
];
const LONG = [
  ...LETTER.slice(0, 3),
  ...Array.from(
    { length: 24 },
    (_, n) =>
      `Item ${n} on the list. ${"It goes in the van with the rest. ".repeat(5)}`,
  ),
  LETTER[3]!,
];
const EDITED = "We leave on Saturday with the van, and the tents go in first.";

const valueOf = (node: Element) => (node as HTMLTextAreaElement).value;

const letter = (paragraphs: readonly string[]): Block => ({
  id: "letter",
  html: `<lf-draft id="letter"><pre>\n${paragraphs.join("\n\n")}</pre></lf-draft>`,
  reworded: `<lf-draft id="letter"><pre>\n${[
    "Dear James,",
    "We go by train, with two bags each.",
    ...paragraphs.slice(2),
  ].join("\n\n")}</pre></lf-draft>`,
});

/** A letter being edited at the end of its paragraph `at`. With `edited`, they saved an
 *  edit of it earlier. */
function draft(
  name: string,
  paragraphs: readonly string[],
  at: number,
  { edited = false, composes = false } = {},
): Place {
  const stands = edited
    ? paragraphs.map((words, n) => (n === 1 ? EDITED : words))
    : paragraphs;
  const words = stands.join("\n\n");
  const caret = stands.slice(0, at + 1).join("\n\n").length;
  return {
    name,
    settles: true,
    ...(composes && { only: "chromium" as const, type: byMethod }),
    block: letter(paragraphs),
    async seed(served) {
      const edit = edited
        ? await served.postEvent({
            kind: "action",
            revision: 1,
            widget: "letter",
            verb: "edit",
            detail: { value: words },
            answered: true,
          })
        : undefined;
      return {
        letter: { id: "letter", words, ...(edit && { edit: edit.id }) },
        draft: "widget:edit:letter",
      };
    },
    async enter(rig) {
      const { page } = rig;
      if (composes) await method(rig);
      await pressDraftControl(page, "edit", "letter");
      const field = page.locator("#letter leaf-text");
      await expect(field).toBeFocused();
      await field.evaluate((node, to) => {
        (node as HTMLTextAreaElement).setSelectionRange(to, to);
      }, caret);
      // The keys that bring the caret into view, as a click where it is would find it.
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowRight");
    },
    async leave({ page, served }) {
      await page.keyboard.press("Escape");
      const field = page.locator("#letter leaf-text");
      const refused = page.locator("#letter .lf-draft-status:visible");
      await page.waitForTimeout(500);
      const heard = await reaches(page);
      // A letter the agent took away can't be saved, so its box stands with the words.
      if (await refused.count()) return (await field.evaluate(valueOf)) as string;
      if (!heard) return page.locator("#letter").innerText();
      await expect(field).toHaveCount(0);
      const last = (await served.readEvents()).findLast(
        (event) => event["verb"] === "edit",
      );
      // Where both devices changed a sentence, the save gives the agent the other's too.
      const { value, unmerged = [] } = last?.["detail"] as {
        value: string;
        unmerged?: { now: string }[];
      };
      const left = unmerged.flatMap(({ now }) => (value.includes(now) ? [] : [now]));
      return [value, ...left].join("\n");
    },
  };
}

const NOTES = "Tents\nStove\nRope\n";
const fileOf = ({ subject }: Rig) => fs.readFileSync(subject.file!, "utf8");

/** Fields that the page's author wrote. The one beside theirs holds words of theirs. */
function field(
  name: string,
  at: "note" | "who",
  wrap: (fields: string) => string,
): Place {
  const block = (label: string): string =>
    wrap(
      `<p><label for="who">${label}</label> <input id="who" name="who"></p>` +
        `<p><label for="note">What do they bring?</label> <textarea id="note" name="note"></textarea></p>`,
    );
  const beside = at === "note" ? "who" : "note";
  return {
    name,
    block: { id: "own", html: block("Who comes?"), reworded: block("Who drives?") },
    async enter({ page }) {
      await page.locator(`#${beside}`).click();
      await page.keyboard.type("Ada and Sam");
      await page.locator(`#${at}`).click();
      await expect(page.locator(`#${at}`)).toBeFocused();
    },
  };
}
const inDiv = (fields: string) => `<div id="own">${fields}</div>`;
const inForm = (fields: string) =>
  `<form id="own">${fields}<button type="button">Add</button></form>`;

export const WRITING: readonly Place[] = [
  draft("letter, first paragraph", LETTER, 0),
  draft("letter, later paragraph", LETTER, 2, { edited: true }),
  draft("long letter", LONG, 14, { edited: true }),
  draft("letter, first paragraph, composing", LETTER, 0, { composes: true }),
  draft("letter, later paragraph, composing", LETTER, 2, {
    composes: true,
    edited: true,
  }),
  draft("long letter, composing", LONG, 14, { composes: true, edited: true }),
  {
    name: "comment on a text document",
    block: {
      id: "doc",
      html: '<lf-text-document id="doc" label="packing.md"><pre>The tents go in first.\nThe stove goes in last.</pre></lf-text-document>',
      reworded:
        '<lf-text-document id="doc" label="packing.md"><pre>Two bags each.\nThe stove stays at home.</pre></lf-text-document>',
    },
    enter: ({ page }) => compose(page, "#doc"),
  },
  {
    name: "file editor",
    packages: ["file-editor"],
    block: {
      id: "notes",
      html: '<lf-file-editor id="notes" source="notes"></lf-file-editor>',
      reworded: '<lf-file-editor id="notes" source="notes list"></lf-file-editor>',
    },
    async seed(served, env) {
      const file = path.join(path.dirname(served.pageDir), "packing.txt");
      fs.writeFileSync(file, NOTES, "utf8");
      await runLeaf(["file", "bind", served.pageDir, "notes", file], env);
      const list = path.join(path.dirname(served.pageDir), "list.txt");
      fs.writeFileSync(list, "Bread\n", "utf8");
      await runLeaf(["file", "bind", served.pageDir, "list", list], env);
      return { file };
    },
    async enter({ page }) {
      const box = page
        .locator("#notes")
        .getByRole("textbox", { name: "File contents" });
      await box.click();
      await page.keyboard.press("ControlOrMeta+Home");
      await page.keyboard.press("End");
      await expect(box).toBeFocused();
    },
    stored: async (rig) => [fileOf(rig)],
  },
  field("own textarea", "note", inDiv),
  field("own input", "who", inDiv),
  field("textarea in a plain form", "note", inForm),
  field("input in a plain form", "who", inForm),
  {
    name: "inbox search",
    packages: ["inbox"],
    block: {
      id: "inbox",
      html: '<lf-inbox id="inbox" layout="queue"></lf-inbox>',
      reworded: '<lf-inbox id="inbox" layout="split"></lf-inbox>',
    },
    async enter({ page }) {
      const search = page.locator("#inbox .lf-inbox-search");
      await search.click();
      await expect(search).toBeFocused();
    },
  },
];
