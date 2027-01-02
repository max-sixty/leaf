/** The acts, each done at a desk and on a phone by the route a practised person takes:
 *  the keys `?` lists, where a key is quicker, and at a phone what `docs/using.html` and
 *  the page itself offer. */
import type { Locator } from "playwright/test";
import type { ServedPage } from "../../tests/e2e/harness/serve.ts";
import type { Hand } from "./hand.ts";

export interface Act {
  id: string;
  name: string;
  page: string;
  at?: string;
  agent?: false;
  /** What stands on the server first. An address it returns is opened in place of the page. */
  before?: (served: ServedPage, beside: Beside) => Promise<unknown>;
  /** What stands before the act begins, which costs it nothing. */
  setting?: (hand: Hand) => Promise<unknown>;
  desk: (hand: Hand) => Promise<unknown>;
  phone: (hand: Hand) => Promise<unknown>;
}
/** Serve another example on the same machine, held by the session `holder`. */
export type Beside = (
  source: string,
  holder: string,
) => Promise<{ pageDir: string; baseUrl: string; env: NodeJS.ProcessEnv }>;
export const ACTS: Act[] = [];
const act = (one: Act) => ACTS.push(one);

const icon = (h: Hand) => h.page.locator(".lf-fp-icon");
const button = (h: Hand, name: string | RegExp, within: Locator | Hand["page"] = h.page) =>
  within.getByRole("button", { name }).filter({ visible: true }).first();
const send = (h: Hand) => h.page.locator(".lf-compose-submit:visible").first();
const offer = (h: Hand) => h.page.locator(".lf-fp-field leaf-text").first();
/** The panel's Menu, from a page with nothing open. */
async function menu(h: Hand) {
  await h.press("Leaf's icon", icon(h));
  await h.press("Menu", button(h, /^Menu/, h.panel()));
}
const row = (h: Hand, name: string) =>
  h.panel(".lf-fp-item").filter({ hasText: name }).first();
async function selectMode(h: Hand) {
  await menu(h);
  await h.press("Select", row(h, "Select"));
}
async function write(h: Hand, words: string) {
  await h.type(words);
  if (h.phone) await h.press("Send", send(h));
  else await h.key("Enter");
}

/* Commenting */

act({
  id: "comment-word",
  name: "Comment on a word",
  page: "review-a-plan",
  setting: (h) => h.scrollTo("the step", h.page.locator("#plan-billing")),
  async desk(h) {
    h.subject = h.page.locator("#plan-billing");
    await h.select("#plan-billing", "subscription");
    await h.key("c");
    await write(h, "Which plans?");
  },
  async phone(h) {
    h.subject = h.page.locator("#plan-billing");
    await h.select("#plan-billing", "subscription");
    await h.press("Comment on “…”", offer(h));
    await write(h, "Which plans?");
  },
});
act({
  id: "comment-phrase",
  name: "Comment on a sentence",
  page: "review-a-plan",
  setting: (h) => h.scrollTo("the step", h.page.locator("#plan-files")),
  async desk(h) {
    h.subject = h.page.locator("#plan-files");
    await h.select("#plan-files", await first(h, "#plan-files"));
    await h.key("c");
    await write(h, "Does this cover thumbnails?");
  },
  async phone(h) {
    h.subject = h.page.locator("#plan-files");
    await h.select("#plan-files", await first(h, "#plan-files"));
    await h.press("Comment on “…”", offer(h));
    await write(h, "Does this cover thumbnails?");
  },
});
/** The second sentence of `selector`, to its full stop. */
const first = (h: Hand, selector: string) =>
  h.page
    .locator(selector)
    .evaluate((node) => node.textContent!.replace(/\s+/g, " ").split(". ")[1]!.trim());

const whole = (
  id: string,
  name: string,
  page: string,
  selector: string,
  words: string,
  how: "select" | "hold" = "select",
) =>
  act({
    id,
    name,
    page,
    setting: (h) => h.scrollTo("it", h.page.locator(selector).first()),
    async desk(h) {
      h.subject = h.page.locator(selector).first();
      await h.altPress("it", h.subject, { told: "⌥-click is on the Using page alone" });
      await write(h, words);
    },
    async phone(h) {
      h.subject = h.page.locator(selector).first();
      if (how === "hold") {
        await h.hold("it", h.subject, { told: "nothing says a picture can be held" });
        await h.press("Comment on “…”", offer(h));
      } else {
        await selectMode(h);
        await h.press("it", h.subject);
      }
      await write(h, words);
    },
  });
whole("comment-paragraph", "Comment on a whole paragraph", "review-a-plan", "#plan-result", "Say who does this.");
whole("comment-row", "Comment on a table's row", "pr-walkthrough", "#pr-focus-latency", "How long does this take?");
whole("comment-option", "Comment on an option", "heat-loss", "#heat-opt-window", "Could I fit this myself?");
whole("comment-bar", "Comment on a chart's bar", "heat-loss", '#heat-loss-chart [aria-label=bar] rect >> nth=1', "Measured or guessed?", "hold");
whole("comment-picture", "Comment on a picture", "release-notes", "#rn-console-shot img >> nth=0", "Warmer grey?", "hold");

act({
  id: "comment-page",
  name: "Comment on the whole page",
  page: "review-a-plan",
  async desk(h) {
    await h.key("c");
    await write(h, "Looks right to me. Start on step one.");
  },
  async phone(h) {
    await h.press("the field at the foot", offer(h));
    await write(h, "Looks right to me. Start on step one.");
  },
});
act({
  id: "draw-picture",
  name: "Ring a place in a picture",
  page: "release-notes",
  setting: (h) => h.scrollTo("it", h.page.locator("#rn-console-shot")),
  async desk(h) {
    h.subject = h.page.locator("#rn-console-shot img").first();
    const box = (await h.subject.boundingBox())!;
    await h.key("Alt (held)", { told: "⌥-drag is on the Using page alone" }, false);
    await h.page.keyboard.down("Alt");
    await h.ring("a ring", box);
    await h.page.keyboard.up("Alt");
    await write(h, "This corner looks off.");
  },
  async phone(h) {
    h.subject = h.page.locator("#rn-console-shot img").first();
    await menu(h);
    await h.press("Draw", row(h, "Draw"));
    await h.ring("a ring", (await h.subject.boundingBox())!);
    await h.press("the comment's field", h.page.locator("leaf-text[name=comment]:visible").first());
    await write(h, "This corner looks off.");
  },
});
act({
  id: "comment-code",
  name: "Comment on a line of a diff",
  page: "pr-walkthrough",
  setting: (h) => h.scrollTo("the diff", h.page.locator("#pr-key-hunk [data-line]").nth(6)),
  async desk(h) {
    h.subject = h.page.locator("#pr-key-hunk [data-line]").nth(6);
    await h.press("the line's number", h.page.locator("#pr-key-hunk [data-column-number]").nth(6));
    await write(h, "Why not lazily?");
  },
  async phone(h) {
    h.subject = h.page.locator("#pr-key-hunk [data-line]").nth(6);
    await h.press("the line's number", h.page.locator("#pr-key-hunk [data-column-number]").nth(6));
    await write(h, "Why not lazily?");
  },
});

/* Threads */

const LONG =
  "I read the three jobs that touch this table and the restore script. The nightly job takes its list from the same place, so moving it changes both. I kept the old name until the next deploy, and the test restores last night's copy and looks for the erased account in every store.";
const thread = async (served: ServedPage, element: string, quote: string, turns: number) => {
  const asked = await served.postEvent({
    kind: "comment",
    revision: 3,
    text: "What else reads this?",
    anchor: { section: "", element, quote },
  });
  let last = asked["id"] as string;
  for (let i = 0; i < turns; i += 1) {
    const said = await served.postReply({ responds: last } as never, `${i + 1}. ${LONG}`);
    if (i < turns - 1)
      last = (
        await served.postEvent({
          kind: "reply",
          parent: said["id"],
          revision: 3,
          text: "And after that, who looks at it?",
        })
      )["id"] as string;
  }
  return asked["id"] as string;
};
act({
  id: "reply-arrived",
  name: "Read a reply that just arrived, and answer it",
  page: "review-a-plan",
  async before(served) {
    const open = (await served.readEvents()).find((e) => e["kind"] === "comment" && e["anchor"] && JSON.stringify(e).includes("backup"))!;
    await served.postEvent({ kind: "resolve", thread: open["id"], revision: 3 }).catch(() => {});
  },
  async setting(h) {
    const asked = await h.served.postEvent({
      kind: "comment",
      revision: 3,
      text: "Could a file job fail twice?",
      anchor: { section: "", element: "plan-files", quote: "Either can fail halfway" },
    });
    await h.settle(600);
    await h.served.postReply({ responds: asked["id"] } as never, "Yes. It tries again each night and opens a ticket after three. Is a ticket after three right, or sooner?");
    await h.settle(900);
  },
  async desk(h) {
    await h.key("t");
    await h.end("the reply");
    await h.key("c");
    await write(h, "After two.");
  },
  async phone(h) {
    await h.press("Leaf's icon", icon(h));
    await h.press("its row", h.panel(".lf-fp-thread").first());
    await h.end("the reply");
    await h.press("Reply…", offer(h));
    await write(h, "After two.");
  },
});
act({
  id: "thread-long",
  name: "Read a long thread through",
  page: "review-a-plan",
  before: (served) => thread(served, "plan-files", "Either can fail halfway", 5).then(() => {}),
  setting: (h) => h.scrollTo("it", h.page.locator("#plan-files")),
  async desk(h) {
    h.subject = h.page.locator("#plan-files");
    await h.press("its marker", h.page.locator(".lf-margin-marker, .lf-pin, .lf-comment-pin").filter({ visible: true }).first());
    await h.end("open");
  },
  async phone(h) {
    h.subject = h.page.locator("#plan-files");
    await h.press("its marker", h.page.locator(".lf-margin-marker, .lf-pin, .lf-comment-pin").filter({ visible: true }).first());
    await h.end("open");
    console.log(await h.page.evaluate(() => [...document.querySelectorAll(".lf-chrome *")].filter((n) => /pin|marker|margin/.test(n.className?.toString?.() ?? "")).map((n) => n.tagName + "." + n.className).join("\n").slice(0, 3000)));
  },
});

/* Fleet */

const fleet = async (_served: ServedPage, beside: Beside) => {
  const pages = ["review-a-plan", "ship-review", "heat-loss", "alert-review"];
  for (const [i, page] of pages.entries()) await beside(page, `session-${i}`);
  return (await beside("fleet", "fleet")).baseUrl;
};
act({
  id: "fleet-pages",
  name: "Go between two pages in Fleet",
  page: "jpeg",
  before: fleet,
  async desk(h) {
    await h.end();
  },
  async phone(h) {
    await h.end();
    console.log(await h.page.evaluate(() => document.querySelector("lf-fleet")!.outerHTML.replace(/<svg.*?<\/svg>/gs, "").slice(0, 6000)));
  },
});
