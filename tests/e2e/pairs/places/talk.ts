/** Someone writing to the agent. */
import { type CDPSession, expect, type Page } from "playwright/test";
import { enterDesignMode } from "../../browser/aim/helpers.ts";
import {
  BOX,
  chooseCommentTarget,
  dispatchPaste,
  SAMPLE_PNG,
} from "../../browser/drafts/helpers.ts";
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  byEvent,
  openMarginCard,
  PANEL_REPLY,
} from "../../browser/threads/support.ts";
import {
  hintCodeAt,
  openPanelThread,
  pageComment,
  writeField,
} from "../../harness/actions.ts";
import type { ServedPage } from "../../harness/serve.ts";
import { compose, holdMatching, sending, told } from "../../harness/waits.ts";
import { BEFORE, type Block, type Place, type Rig, type Subject } from "../matrix.ts";
import { question } from "./answers.ts";

const paragraph: Block = {
  id: "plan",
  html: '<p id="plan">We leave on Friday with the van, and the tents go in first. The stove goes in last, so that it can come out first.</p>',
  reworded:
    '<p id="plan">We leave on Saturday by train, with two bags each. Food is bought there, so the stove stays at home.</p>',
};

const patch = (stove: string) =>
  `diff --git a/packing.txt b/packing.txt\n--- a/packing.txt\n+++ b/packing.txt\n@@ -1,3 +1,3 @@\n tents\n-stove\n+${stove}\n water\n`;
const diff = (heading: string) =>
  `<section id="packing"><h2 id="packing-h">${heading}</h2><lf-diff id="patch" source="packing-patch"></lf-diff></section>`;

/** A widget that draws from data. */
const packing: Pick<Place, "block" | "packages" | "seed"> = {
  block: {
    id: "packing",
    html: diff("What goes in the van"),
    reworded: diff("What we carry"),
  },
  packages: ["diff"],
  async seed(served) {
    await served.setData("packing-patch", patch("stove, last"));
    return { source: "packing-patch", next: patch("stove, on the roof") };
  },
};

/** A thread on the paragraph, in which the agent has asked them something. */
async function thread(served: ServedPage): Promise<Subject> {
  const root = appendComment(served, "How long is it?", {
    anchor: {
      element: "plan",
      quote: "the tents go in first",
      prefix: "with the van, and ",
      suffix: ". The stove",
    },
  });
  const said = appendAgentReply(served, root, "Two days. Is that enough?", {
    responds: root,
  }).id;
  return { thread: root, message: root, said };
}

/** The same thread several turns on. `message` is the last of theirs. */
async function longThread(served: ServedPage): Promise<Subject> {
  const { thread: root } = await thread(served);
  let message = "";
  let said = "";
  for (const [asked, answered] of [
    ["And the food?", "Bread and cheese for both days, and the rest on the way."],
    ["Who drives?", "Whoever slept. It's five hours with one stop."],
    ["Can the dog come?", "Yes, if the tents go on the roof."],
    ["And the roof box?", "It holds both tents and the poles."],
  ] as const) {
    message = appendUserReply(served, root!, asked).id;
    said = appendAgentReply(served, root!, answered, { responds: message }).id;
  }
  return { thread: root!, message, said };
}

async function edit({ page, subject }: Rig): Promise<void> {
  const message = byEvent(page.locator(".lf-floating-panel"), subject.message!);
  await message.getByRole("button", { name: "Edit message", exact: true }).click();
  await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
}

async function replyInPanel({ page, subject }: Rig): Promise<void> {
  await openPanelThread(page, subject.thread!);
  await page.locator(PANEL_REPLY).click();
  await expect(page.locator(PANEL_REPLY)).toBeFocused();
}

const uploads = new WeakMap<Page, Awaited<ReturnType<typeof holdMatching>>>();
const methods = new WeakMap<Page, CDPSession>();

/** Chromium's input method, from before the box opens, noting whether the page's box is
 *  still composing: the system ends a composition itself when its box goes. */
async function method({ page }: Rig): Promise<void> {
  methods.set(page, await page.context().newCDPSession(page));
  await page.evaluate(() => {
    const win = window as { lfPairComposing?: EventTarget | null };
    addEventListener(
      "compositionstart",
      (event) => (win.lfPairComposing = event.composedPath()[0] ?? null),
      true,
    );
    addEventListener("compositionend", () => (win.lfPairComposing = null), true);
  });
}

async function byMethod({ page }: Rig, words: string, standing: boolean) {
  const ime = methods.get(page)!;
  const composing = (text: string) =>
    ime.send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  if (standing) return void (await composing(words));
  const still = await page.evaluate(() => {
    const at = (window as { lfPairComposing?: Element | null }).lfPairComposing;
    return Boolean(at?.isConnected);
  });
  if (still) await ime.send("Input.insertText", { text: BEFORE });
  for (const part of words.match(/ *[^ ]+/g)!) {
    const box = await page.evaluate(
      () => document.activeElement?.matches("leaf-text, textarea, input") ?? false,
    );
    // Outside a box the system sends the keys themselves.
    if (!box) await page.keyboard.type(part, { delay: 25 });
    else {
      await composing(part);
      // A word finished within the frame that began it isn't one anyone typed.
      await page.waitForTimeout(40);
      await ime.send("Input.insertText", { text: part });
      await page.waitForTimeout(40);
    }
  }
}

export const TALK: readonly Place[] = [
  {
    name: "comment on words",
    block: paragraph,
    enter: ({ page }) => compose(page, "#plan"),
  },
  {
    name: "comment on the page",
    block: paragraph,
    enter: async ({ page }) => void (await pageComment(page)),
  },
  {
    name: "reply in the panel",
    block: paragraph,
    seed: thread,
    enter: replyInPanel,
  },
  {
    name: "reply in a card",
    block: paragraph,
    seed: thread,
    async enter({ page, subject }) {
      const card = await openMarginCard(page, subject.thread!, "plan");
      const reply = card.locator(".lf-thread-reply leaf-text");
      await reply.click();
      await expect(reply).toBeFocused();
    },
  },
  {
    name: "another reply in a long thread",
    block: paragraph,
    seed: longThread,
    async enter(rig) {
      const { page, served, subject } = rig;
      await replyInPanel(rig);
      await page.keyboard.type("How many poles?");
      await sending(page, "the reply", () => page.keyboard.press("Enter"));
      const sent = (await served.readEvents()).at(-1)!;
      appendAgentReply(served, subject.thread!, "Six.", { responds: String(sent.id) });
      await told(page);
      await page.locator(PANEL_REPLY).click();
      await expect(page.locator(PANEL_REPLY)).toBeFocused();
    },
  },
  {
    name: "editing a comment",
    block: paragraph,
    seed: thread,
    async enter(rig) {
      await openPanelThread(rig.page, rig.subject.thread!);
      await edit(rig);
    },
  },
  {
    name: "editing a reply, another begun",
    block: paragraph,
    seed: longThread,
    async enter(rig) {
      await replyInPanel(rig);
      await writeField(rig.page.locator(PANEL_REPLY), "Or the trailer");
      await edit(rig);
    },
  },
  {
    name: "comment on a widget",
    ...packing,
    async enter({ page }) {
      await page.keyboard.press("s");
      await expect(page.locator(".lf-select-mode-hint")).not.toHaveCount(0);
      await page.keyboard.type(await hintCodeAt(page, "#patch"));
      await expect(page.locator(BOX)).toBeFocused();
    },
  },
  {
    name: "comment on a line of a diff",
    ...packing,
    async enter({ page }) {
      await page
        .getByRole("button", { name: "Comment on packing.txt · new line 2" })
        .click();
      await expect(page.locator(".lf-anchored-comment-box leaf-text")).toBeFocused();
    },
  },
  {
    name: "comment on an option",
    block: question,
    subject: { question: { group: "which-ask", widget: "which", option: "sat" } },
    enter: ({ page }) => chooseCommentTarget(page, "#sat"),
  },
  {
    name: "comment in Design mode",
    block: question,
    subject: { question: { group: "which-ask", widget: "which", option: "sat" } },
    async enter({ page }) {
      await enterDesignMode(page);
      await page.locator("#sat").click();
      const field = page.locator(".lf-anchored-comment-box leaf-text");
      await field.click();
      await expect(field).toBeFocused();
    },
  },
  {
    name: "comment with a picture uploading",
    block: paragraph,
    async enter({ page }) {
      await compose(page, "#plan");
      const held = await holdMatching(page, () => true, "**/api/media");
      uploads.set(page, held);
      await dispatchPaste(page.locator(BOX), SAMPLE_PNG);
      await expect.poll(() => held.pending).toBe(1);
    },
    landed: ({ page }) => uploads.get(page)!.release(),
    async then({ page }) {
      const shown = page.locator(".lf-compose-media-item img");
      return (await shown.count()) === 1 &&
        (await shown.evaluate((img) => (img as HTMLImageElement).naturalWidth > 0))
        ? []
        : ["the picture went"];
    },
  },
  {
    name: "comment by an input method",
    block: paragraph,
    only: "chromium",
    async enter(rig) {
      await method(rig);
      await compose(rig.page, "#plan");
    },
    type: byMethod,
  },
  {
    name: "reply by an input method",
    block: paragraph,
    only: "chromium",
    seed: thread,
    async enter(rig) {
      await method(rig);
      await replyInPanel(rig);
    },
    type: byMethod,
  },
];
