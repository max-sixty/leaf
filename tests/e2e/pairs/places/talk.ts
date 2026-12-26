/** Someone writing to the agent. */
import { expect, type Page } from "playwright/test";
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
import type { Block, Place, Rig, Subject } from "../matrix.ts";
import { question } from "./answers.ts";
import { byMethod, method } from "./input-method.ts";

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

/** What a thread is about: words of the paragraph, or a question. */
interface About {
  readonly name: string;
  readonly block: Block;
  readonly subject?: Subject;
  readonly anchor: Readonly<Record<string, string>>;
}
const WORDS: About = {
  name: "",
  block: paragraph,
  anchor: {
    element: "plan",
    quote: "the tents go in first",
    prefix: "with the van, and ",
    suffix: ". The stove",
  },
};
const asked: Pick<Place, "block" | "subject"> & { readonly subject: Subject } = {
  block: question,
  subject: { question: { group: "which-ask", widget: "which", option: "sat" } },
};
const QUESTION: About = {
  name: ", about a question",
  ...asked,
  anchor: { element: "which" },
};

/** A thread in which the agent has asked them something. */
async function thread(served: ServedPage, { anchor }: About): Promise<Subject> {
  const root = appendComment(served, "How long is it?", { anchor });
  const said = appendAgentReply(served, root, "Two days. Is that enough?", {
    responds: root,
  }).id;
  return { thread: root, message: root, said, draft: `reply:${root}` };
}

/** The same thread several turns on. `message` is the last of theirs. */
async function longThread(served: ServedPage, about: About): Promise<Subject> {
  const { thread: root } = await thread(served, about);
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
  await openPanelThread(page, subject.thread!);
  const message = byEvent(page.locator(".lf-floating-panel"), subject.message!);
  const box = message.locator(".lf-msg-editor leaf-text");
  if (await box.isVisible()) await box.click();
  else await message.getByRole("button", { name: "Edit message", exact: true }).click();
  await expect(box).toBeFocused();
}

async function replyInPanel({ page, subject }: Rig): Promise<void> {
  await openPanelThread(page, subject.thread!);
  await page.locator(PANEL_REPLY).click();
  await expect(page.locator(PANEL_REPLY)).toBeFocused();
}

const uploads = new WeakMap<Page, Awaited<ReturnType<typeof holdMatching>>>();

const threads = (about: About): Place[] => [
  {
    name: `reply in the panel${about.name}`,
    block: about.block,
    ...(about.subject && { subject: about.subject }),
    seed: (served) => thread(served, about),
    enter: replyInPanel,
  },
  {
    name: `reply in a card${about.name}`,
    block: about.block,
    ...(about.subject && { subject: about.subject }),
    seed: (served) => thread(served, about),
    async enter({ page, subject }) {
      const card = await openMarginCard(
        page,
        subject.thread!,
        about.anchor["element"]!,
      );
      const reply = card.locator(".lf-thread-reply leaf-text");
      await reply.click();
      await expect(reply).toBeFocused();
    },
  },
  {
    name: `another reply in a long thread${about.name}`,
    block: about.block,
    ...(about.subject && { subject: about.subject }),
    seed: (served) => longThread(served, about),
    async first(rig) {
      const { page, served, subject } = rig;
      await replyInPanel(rig);
      await page.keyboard.type("How many poles?");
      await sending(page, "the reply", () => page.keyboard.press("Enter"));
      const sent = (await served.readEvents()).at(-1)!;
      appendAgentReply(served, subject.thread!, "Six.", { responds: String(sent.id) });
      await told(page);
    },
    enter: replyInPanel,
  },
  {
    name: `editing a comment${about.name}`,
    block: about.block,
    ...(about.subject && { subject: about.subject }),
    async seed(served) {
      const { draft: _, ...subject } = await thread(served, about);
      return subject;
    },
    enter: edit,
  },
  {
    name: `editing a reply, another begun${about.name}`,
    block: about.block,
    ...(about.subject && { subject: about.subject }),
    seed: (served) => longThread(served, about),
    async first(rig) {
      await replyInPanel(rig);
      await writeField(rig.page.locator(PANEL_REPLY), "Or the trailer");
    },
    enter: edit,
  },
  {
    name: `reply by an input method${about.name}`,
    block: about.block,
    ...(about.subject && { subject: about.subject }),
    only: "chromium",
    seed: (served) => thread(served, about),
    async enter(rig) {
      await method(rig);
      await replyInPanel(rig);
    },
    type: byMethod,
  },
];

export const TALK: readonly Place[] = [
  {
    name: "comment on words",
    block: paragraph,
    enter: ({ page }) => compose(page, "#plan"),
  },
  {
    name: "comment on the page",
    block: paragraph,
    subject: { draft: "general" },
    enter: async ({ page }) => void (await pageComment(page)),
  },
  {
    name: "comment on a widget",
    ...packing,
    async enter({ page }) {
      // Undo elsewhere scrolls to what it took back.
      await page.locator("#patch").scrollIntoViewIfNeeded();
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
    ...asked,
    enter: ({ page }) => chooseCommentTarget(page, "#sat"),
  },
  {
    name: "comment in Design mode",
    ...asked,
    // A press on the page there comments on what it lands on.
    settles: true,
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
      if (uploads.has(page)) return;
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
  ...threads(WORDS),
  ...threads(QUESTION),
];
