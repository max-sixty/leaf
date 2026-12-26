/** Someone writing to the agent. */
import { expect } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  PANEL_REPLY,
} from "../../browser/threads/support.ts";
import { openPanelThread, pageComment } from "../../harness/actions.ts";
import type { ServedPage } from "../../harness/serve.ts";
import { compose } from "../../harness/waits.ts";
import type { Block, Place, Subject } from "../matrix.ts";

const paragraph: Block = {
  id: "plan",
  html: '<p id="plan">We leave on Friday with the van, and the tents go in first. The stove goes in last, so that it can come out first.</p>',
  reworded:
    '<p id="plan">We leave on Saturday by train, with two bags each. Food is bought there, so the stove stays at home.</p>',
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
  const said = appendAgentReply(served, root, "Two days. Is that enough?").id;
  return { thread: root, message: root, said, draft: `reply:${root}` };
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
    subject: { draft: "general" },
    enter: async ({ page }) => void (await pageComment(page)),
  },
  {
    name: "reply in the panel",
    block: paragraph,
    seed: thread,
    async enter({ page, subject }) {
      await openPanelThread(page, subject.thread!);
      await page.locator(PANEL_REPLY).click();
      await expect(page.locator(PANEL_REPLY)).toBeFocused();
    },
  },
];
