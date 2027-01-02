/** The acts, each done at a desk and on a phone by the route a practised person takes:
 *  the keys `?` lists, where a key is quicker, and at a phone what `docs/using.html` and
 *  the page itself offer. */
import fs from "node:fs";
import type { Locator } from "playwright/test";
import type { ServedPage } from "../../tests/e2e/harness/serve.ts";
import { pasteImage } from "../../tests/e2e/harness/actions.ts";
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
const button = (
  h: Hand,
  name: string | RegExp,
  within: Locator | Hand["page"] = h.page,
) => within.getByRole("button", { name }).filter({ visible: true }).first();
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

/** The second bar of the chart in heat-loss. */
const BAR = "#heat-elements [data-lf-plot=bar] rect >> nth=1";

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
/** The marker beside the text whose first words are `owner`. */
const marker = (h: Hand, owner: string) =>
  h.page.locator(`.lf-margin-marker[aria-label*="${owner}"]:visible`).first();
/** The second sentence of `selector`, to its full stop. */
const first = (h: Hand, selector: string) =>
  h.page
    .locator(selector)
    .evaluate((node) =>
      node.textContent!.replace(/\s+/g, " ").split(". ")[1]!.trim(),
    );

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
      await h.altPress("it", h.subject, {
        told: "⌥-click is on the Using page alone",
      });
      await write(h, words);
    },
    async phone(h) {
      h.subject = h.page.locator(selector).first();
      if (how === "hold") {
        await h.hold("it", h.subject, {
          told: "nothing says a picture can be held",
        });
        await h.press("Comment on “…”", offer(h));
      } else {
        await selectMode(h);
        await h.press("it", h.subject);
      }
      await write(h, words);
    },
  });
whole(
  "comment-paragraph",
  "Comment on a whole paragraph",
  "review-a-plan",
  "#plan-result",
  "Say who does this.",
);
whole(
  "comment-row",
  "Comment on a table's row",
  "pr-walkthrough",
  "#pr-focus-latency",
  "How long does this take?",
);
whole(
  "comment-option",
  "Comment on an option",
  "heat-loss",
  "#heat-opt-window",
  "Could I fit this myself?",
);
whole(
  "comment-bar",
  "Comment on a chart's bar",
  "heat-loss",
  BAR,
  "Measured or guessed?",
  "hold",
);
whole(
  "comment-picture",
  "Comment on a picture",
  "release-notes",
  "#rn-console-shot img >> nth=0",
  "Warmer grey?",
  "hold",
);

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
    await h.key(
      "Alt (held)",
      { told: "⌥-drag is on the Using page alone" },
      false,
    );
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
    await h.press(
      "the comment's field",
      h.page.locator("leaf-text[name=comment]:visible").first(),
    );
    await write(h, "This corner looks off.");
    await h.press("✕, to stop drawing", button(h, "Exit Draw mode"));
  },
});
act({
  id: "comment-code",
  name: "Comment on a line of a diff",
  page: "pr-walkthrough",
  setting: (h) =>
    h.scrollTo("the diff", h.page.locator("#pr-key-hunk [data-line]").nth(6)),
  async desk(h) {
    h.subject = h.page.locator("#pr-key-hunk [data-line]").nth(6);
    await h.press(
      "the line's number",
      h.page.locator("#pr-key-hunk button.lf-diff-line-comment").nth(6),
    );
    await write(h, "Why not lazily?");
  },
  async phone(h) {
    h.subject = h.page.locator("#pr-key-hunk [data-line]").nth(6);
    await h.press(
      "the line's number",
      h.page.locator("#pr-key-hunk button.lf-diff-line-comment").nth(6),
    );
    await write(h, "Why not lazily?");
  },
});

/* Threads */

const LONG =
  "I read the three jobs that touch this table and the restore script. The nightly job takes its list from the same place, so moving it changes both. I kept the old name until the next deploy, and the test restores last night's copy and looks for the erased account in every store.";
const thread = async (
  served: ServedPage,
  element: string,
  quote: string,
  turns: number,
) => {
  const asked = await served.postEvent({
    kind: "comment",
    revision: 3,
    text: "What else reads this?",
    anchor: { element, quote },
  });
  let last = asked["id"] as string;
  for (let i = 0; i < turns; i += 1) {
    const said = await served.postReply(
      { responds: last } as never,
      `${i + 1}. ${LONG}`,
    );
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
    const open = (await served.readEvents()).find(
      (e) =>
        e["kind"] === "comment" &&
        e["anchor"] &&
        JSON.stringify(e).includes("backup"),
    )!;
    await served
      .postEvent({ kind: "resolve", thread: open["id"], revision: 3 })
      .catch(() => {});
  },
  async setting(h) {
    const asked = await h.served.postEvent({
      kind: "comment",
      revision: 3,
      text: "Could a file job fail twice?",
      anchor: { element: "plan-files", quote: "Either can fail halfway" },
    });
    await h.settle(600);
    await h.served.postReply(
      { responds: asked["id"] } as never,
      "Yes. It tries again each night and opens a ticket after three. Is a ticket after three right, or sooner?",
    );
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
  before: (served) =>
    thread(served, "plan-files", "Either can fail halfway", 5).then(() => {}),
  setting: (h) => h.scrollTo("it", h.page.locator("#plan-files")),
  async desk(h) {
    h.subject = h.page.locator("#plan-files");
    await h.press("its marker", marker(h, "Delete the files"));
    await h.thread("back through the thread");
  },
  async phone(h) {
    h.subject = h.page.locator("#plan-files");
    await h.press("its marker", marker(h, "Delete the files"));
    await h.thread("back through the thread");
  },
});

act({
  id: "thread-triage",
  name: "Go through three threads, resolving each",
  page: "ship-review",
  async desk(h) {
    await h.key("t");
    for (let i = 0; i < 2; i += 1) await h.key("r");
  },
  async phone(h) {
    await h.press("Leaf's icon", icon(h));
    await h.press("the first row", h.panel(".lf-fp-thread").first());
    for (let i = 0; i < 2; i += 1)
      await h.press("✓ Resolve", button(h, "Resolve thread", h.panel()));
  },
});
act({
  id: "thread-edit",
  name: "Fix a word in a comment I sent",
  page: "review-a-plan",
  setting: async (h) => {
    await h.scrollTo("it", h.page.locator("#plan-files"));
    await sent(h);
  },
  async desk(h) {
    await h.press(
      "Edit message",
      h.page
        .getByRole("button", { name: "Edit message" })
        .filter({ visible: true })
        .last(),
    );
    await h.type(" Or twice?");
    await h.key("Enter");
  },
  async phone(h) {
    await h.press(
      "Edit message",
      h
        .panel()
        .getByRole("button", { name: "Edit message" })
        .filter({ visible: true })
        .last(),
    );
    await h.type(" Or twice?");
    await h.press(
      "Save",
      h
        .panel(
          "button[class*=submit]:visible, button[aria-label*=Save]:visible",
        )
        .first(),
    );
  },
});
/** A comment just sent, with its thread open. */
async function sent(h: Hand) {
  await h.select("#plan-files", "halfway");
  if (h.phone) await h.press("offer", offer(h));
  else await h.key("c");
  await write(h, "Can it fail once?");
}
act({
  id: "comment-read-on",
  name: "Read on after sending a comment",
  page: "review-a-plan",
  setting: async (h) => {
    await h.scrollTo("it", h.page.locator("#plan-files"));
    await sent(h);
  },
  async desk(h) {
    await h.scroll("on", 400);
  },
  async phone(h) {
    await h.scroll("on", 400);
    await h.press("Close", close(h));
  },
});
act({
  id: "comment-three",
  name: "Comment on three passages, one after another",
  page: "review-a-plan",
  setting: (h) => h.scrollTo("the step", h.page.locator("#plan-billing")),
  desk: three,
  phone: three,
});
async function three(h: Hand) {
  for (const [id, word] of [
    ["plan-billing", "subscription"],
    ["plan-rows", "nightly"],
    ["plan-files", "halfway"],
  ] as const) {
    h.subject = h.page.locator(`#${id}`);
    await h.select(`#${id}`, word);
    if (h.phone) await h.press("Comment on “…”", offer(h));
    else await h.key("c");
    await write(h, "Why?");
  }
}
act({
  id: "draft-resume",
  name: "Put a half-written comment away and go back to it",
  page: "review-a-plan",
  setting: async (h) => {
    await h.scrollTo("it", h.page.locator("#plan-files"));
    await h.select("#plan-files", "halfway");
    if (h.phone) await h.press("offer", offer(h));
    else await h.key("c");
    await h.type("Could it");
  },
  async desk(h) {
    await h.key("Escape");
    await h.key("t");
  },
  async phone(h) {
    await h.press("the page, off the box", [195, 20]);
    await h.press(
      "Resume writing",
      h.page.locator(".lf-compose-press:visible").first(),
    );
  },
});

/* Fleet */

const fleet = async (_served: ServedPage, beside: Beside) => {
  const pages = ["review-a-plan", "ship-review", "heat-loss", "alert-review"];
  for (const [i, page] of pages.entries()) await beside(page, `session-${i}`);
  return (await beside("fleet", "fleet")).baseUrl;
};
const fleetRow = (h: Hand, name: string) =>
  h.page
    .locator(".lf-fleet-row")
    .filter({ hasText: name, visible: true })
    .first();
const sidebar = (h: Hand) =>
  h.press("the page's title ⌄", h.page.locator(".lf-fleet-ribbon-trigger"));
act({
  id: "fleet-pages",
  name: "Go to another page in Fleet",
  page: "jpeg",
  before: fleet,
  desk: (h) => h.press("its row", fleetRow(h, "heat-loss")),
  async phone(h) {
    await sidebar(h);
    await h.press("its row", fleetRow(h, "heat-loss"));
  },
});
act({
  id: "fleet-answer",
  name: "Answer a question from Fleet's Summary",
  page: "jpeg",
  before: fleet,
  async desk(h) {
    await h.press("Summary", fleetRow(h, "Summary"));
    await h.press("Hold the release", button(h, "Hold the release"));
  },
  async phone(h) {
    await sidebar(h);
    await h.press("Summary", fleetRow(h, "Summary"));
    await h.press("Hold the release", button(h, "Hold the release"));
  },
});
act({
  id: "fleet-new",
  name: "Start a session in Fleet with a pasted picture",
  page: "jpeg",
  before: fleet,
  async desk(h) {
    await h.press("New session", button(h, "New session"));
    await h.key("Control+v", {}, false);
    await paste(h, FIELD);
    await h.type("Why is this row red?");
    await h.end("ready to start");
  },
  async phone(h) {
    await sidebar(h);
    await h.press("New session", button(h, "New session"));
    await h.press(
      "the field, for the phone's own Paste",
      h.page.locator(FIELD).first(),
    );
    await h.own("Paste, in the phone's menu", [195, 200]);
    await paste(h, FIELD);
    await h.type("Why is this row red?");
    await h.end("ready to start");
  },
});

/* Answers */

const option = (h: Hand, id: string) => h.page.locator(`#${id}`);
const close = (h: Hand) => button(h, /^Close$/, h.panel());
act({
  id: "answer-sight",
  name: "Answer a question that's in sight",
  page: "heat-loss",
  setting: (h) => h.scrollTo("it", option(h, "heat-opt-window")),
  async desk(h) {
    h.subject = h.page.locator("#heat-first");
    await h.press("the option", option(h, "heat-opt-window"));
  },
  async phone(h) {
    h.subject = h.page.locator("#heat-first");
    await h.press("the option", option(h, "heat-opt-window"));
  },
});
act({
  id: "answer-three",
  name: "Go through three things that wait, answering each",
  page: "alert-review",
  async desk(h) {
    for (let i = 0; i < 3; i += 1) {
      await h.key("q");
      await h.key("1");
    }
  },
  async phone(h) {
    for (const id of [
      "ar-canary-choice",
      "ar-latency-choice",
      "ar-webhooks-choice",
    ]) {
      await h.press(
        "Next question, in the page's head",
        h.page.locator(".lf-tally-next"),
      );
      h.subject = h.page.locator(`#${id}`);
      await h.press(
        "the first option",
        h.page.locator(`#${id} lf-option`).first(),
      );
    }
  },
});
act({
  id: "answer-change",
  name: "Change an answer given further up",
  page: "pr-walkthrough",
  async setting(h) {
    await h.press(
      "it",
      h.page.locator("#pr-approval-decision lf-option").first(),
    );
    await h.scrollTo("the diff", h.page.locator("#pr-key-hunk"));
  },
  async desk(h) {
    await h.press(
      "another option",
      h.page.locator("#pr-approval-decision lf-option").nth(1),
    );
  },
  async phone(h) {
    await h.press(
      "another option",
      h.page.locator("#pr-approval-decision lf-option").nth(1),
    );
  },
});
act({
  id: "answer-words",
  name: "Answer a question in my own words",
  page: "heat-loss",
  setting: (h) => h.scrollTo("it", option(h, "heat-opt-window")),
  desk: words,
  phone: words,
});
async function words(h: Hand) {
  h.subject = h.page.locator("#heat-first");
  await h.press(
    "Something else…",
    h.page.locator("#heat-first leaf-text").first(),
  );
  await h.type("The bay, but after the loft is done.");
  if (h.phone)
    await h.press(
      "Send",
      h.page
        .locator(
          "#heat-first button[class*=submit]:visible, #heat-first button[aria-label*=Send]:visible",
        )
        .first(),
    );
  else await h.key("Enter");
}
act({
  id: "answer-several",
  name: "Change a tick in a thread's question and send it",
  page: "ship-review",
  async desk(h) {
    await h.key("q");
    await h.key("2");
    await h.key("4");
  },
  async phone(h) {
    await h.press(
      "Next question",
      h.page.locator(".lf-compose-press:visible").first(),
    );
    await h.press("the second option", h.panel("lf-option").nth(1));
    await h.press("Done", h.panel(".lf-done"));
  },
});
act({
  id: "undo",
  name: "Undo a pick made by mistake",
  page: "heat-loss",
  setting: async (h) => {
    await h.press("the option", option(h, "heat-opt-window"));
  },
  async desk(h) {
    h.subject = h.page.locator("#heat-first");
    await h.key("Control+z");
  },
  async phone(h) {
    h.subject = h.page.locator("#heat-first");
    await menu(h);
    await h.press("Undo", row(h, "Undo"));
  },
});

/* Drafts and suggestions */

act({
  id: "draft-edit",
  name: "Change a word in a draft",
  page: "edit-a-draft",
  setting: (h) => h.scrollTo("it", h.page.locator("#ed-opening p").first()),
  desk: edit,
  phone: edit,
});
async function edit(h: Hand) {
  h.subject = h.page.locator("#ed-opening");
  await h.press(
    "Edit",
    h.page.locator('#ed-opening button[aria-label="Edit"]'),
  );
  const field = h.page.locator(".lf-draft-edit").first();
  // The place is in the draft's first line, which the phone has scrolled away from.
  const top = (await field.boundingBox())!.y;
  await h.settle(900);
  if (top < 0) await h.scroll("back to the first line", top - 40);
  const box = (await field.boundingBox())!;
  await h.press("the place", [box.x + box.width * 0.45, box.y + 24]);
  await h.type(" roughly");
  if (h.phone)
    await h.press("Save", h.page.locator('button[aria-label="Save"]').first());
  else await h.key("Control+Enter");
}
act({
  id: "suggestion",
  name: "Accept a suggested change",
  page: "release-notes",
  setting: (h) => h.scrollTo("it", h.page.locator("#rn-sug-only")),
  desk: accept,
  phone: accept,
});
async function accept(h: Hand) {
  h.subject = h.page.locator("#rn-sug-only");
  await h.press(
    "✓ Accept",
    h.page.locator('button[aria-label^="Accept the suggest"]:visible').first(),
  );
}
act({
  id: "comment-paste",
  name: "Send a comment with a pasted picture",
  page: "review-a-plan",
  async desk(h) {
    await h.key("c");
    await h.key("Control+v", {}, false);
    await paste(h, FIELD);
    await write(h, "Like this one.");
  },
  async phone(h) {
    await h.press("the field at the foot", offer(h));
    await h.press(
      "the field, for the phone's own Paste",
      h.page.locator(FIELD).first(),
    );
    await h.own("Paste, in the phone's menu", [195, 420]);
    await paste(h, FIELD);
    await write(h, "Like this one.");
  },
});
/** The field being written in. */
const FIELD = "leaf-text:focus-within, leaf-text:focus";
async function paste(h: Hand, field: string) {
  await pasteImage(
    h.page.locator(field).first(),
    fs.readFileSync(h.steps[0]!.picture),
  );
  await h.settle(900);
}

/* Looking */

const look = (
  id: string,
  name: string,
  page: string,
  selector: string,
  sides = true,
) => {
  const read = async (h: Hand) => {
    h.subject = h.page.locator(selector).first();
    if (sides) await h.across("it", h.subject);
    await h.down("it", h.subject);
  };
  act({
    id,
    name,
    page,
    setting: async (h) => {
      await h.page
        .locator(selector)
        .first()
        .evaluate((n) => n.scrollIntoView({ block: "start" }));
      await h.settle(500);
    },
    desk: read,
    phone: read,
  });
};
look(
  "look-table",
  "Look over a wide table",
  "pr-walkthrough",
  "#pr-evidence-table",
);
look("look-table-wide", "Look over a table of findings", "table", "#findings");
look("look-diff", "Read a diff", "pr-walkthrough", "#pr-key-hunk");
look("look-diagram", "Read a diagram", "pr-walkthrough", "#pr-flow-diagram");
look(
  "look-picture",
  "Compare two versions of a picture",
  "release-notes",
  "#rn-console-shot",
);
look("read-page", "Read a page to its end", "review-a-plan", "main", false);
act({
  id: "look-slider",
  name: "Slide between two versions of a picture",
  page: "release-notes",
  setting: (h) => h.scrollTo("it", h.page.locator("#rn-console-shot")),
  desk: slide,
  phone: slide,
});
async function slide(h: Hand) {
  h.subject = h.page.locator("#rn-console-shot .lf-shotstage");
  await h.press(
    "Slider",
    h.page.locator("#rn-console-shot .lf-shot-view").first(),
  );
  const box = (await h.subject.boundingBox())!;
  const y = box.y + box.height / 2;
  await h.drag(
    "the slider",
    [box.x + box.width / 2, y],
    [box.x + box.width / 4, y],
  );
}
act({
  id: "look-large",
  name: "See a picture at its actual size",
  page: "release-notes",
  setting: (h) => h.scrollTo("it", h.page.locator("#rn-console-shot")),
  desk: large,
  phone: large,
});
async function large(h: Hand) {
  await h.press(
    "the picture",
    h.page.locator("#rn-console-shot .lf-shot-open").first(),
  );
  await h.press("Zoom to actual size", h.page.locator(".lf-media-viewer-zoom"));
  await h.end("large");
  if (h.phone) await h.press("✕", button(h, "Close image viewer"));
  else await h.key("Escape");
}
act({
  id: "look-value",
  name: "Read one bar's value off a chart",
  page: "heat-loss",
  setting: (h) => h.scrollTo("it", h.page.locator("#heat-elements")),
  async desk(h) {
    h.subject = h.page.locator("#heat-elements");
    const box = (await h.page.locator(BAR).boundingBox())!;
    await h.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await h.settle(700);
    await h.end("pointing at it");
  },
  async phone(h) {
    h.subject = h.page.locator("#heat-elements");
    await h.press("the bar", h.page.locator(BAR));
  },
});
act({
  id: "gloss",
  name: "See what a marked phrase means",
  page: "pr-walkthrough",
  setting: (h) => h.scrollTo("it", h.page.locator("lf-gloss").first()),
  desk: gloss,
  phone: gloss,
});
async function gloss(h: Hand) {
  h.subject = h.page.locator("lf-gloss").first();
  await h.press("the phrase", h.page.locator("lf-gloss button").first());
}

/* Finding */

act({
  id: "find-word",
  name: "Find a word on the page",
  page: "review-a-plan",
  async desk(h) {
    await h.key("/");
    await h.type("backup");
    await h.key("Enter");
    await h.key("Escape");
  },
  async phone(h) {
    await menu(h);
    await h.press("Search page", row(h, "Search page"));
    await h.type("backup");
    await h.end("found");
  },
});
act({
  id: "find-section",
  name: "Go to another section from halfway down",
  page: "pr-walkthrough",
  setting: (h) => h.scrollTo("the diff", h.page.locator("#pr-key-hunk")),
  async desk(h) {
    await h.press(
      "its dot in the contents",
      h.page.locator("#pr-contents a").nth(2),
    );
  },
  async phone(h) {
    await h.press("On this page", h.page.locator("#pr-contents summary"));
    await h.press("its name", h.page.locator("#pr-contents a").nth(2));
  },
});

act({
  id: "find-changed",
  name: "See what changed since the version I read",
  page: "review-a-plan",
  async desk(h) {
    await h.key("g V v h");
  },
  async phone(h) {
    await menu(h);
    await h.press("Versions", row(h, "Versions"));
    await h.press("Compare with v2", button(h, "Compare with v2"));
    await h.press("Close", close(h));
    await h.press(
      "Next change",
      h.page.locator(".lf-compose-press:visible").first(),
    );
  },
});
act({
  id: "follow-link",
  name: "Follow a reference to another part and come back",
  page: "pr-walkthrough",
  setting: (h) =>
    h.scrollTo(
      "it",
      h.page.locator('main a[href^="#"]:not(.lf-toc-link)').first(),
    ),
  async desk(h) {
    await h.press(
      "the link",
      h.page.locator('main a[href^="#"]:not(.lf-toc-link)').first(),
    );
    await h.key("Alt+ArrowLeft", {}, false);
    await h.page.goBack();
    await h.settle();
  },
  async phone(h) {
    await h.press(
      "the link",
      h.page.locator('main a[href^="#"]:not(.lf-toc-link)').first(),
    );
    await h.own("the phone's own swipe back", [6, 420]);
    await h.page.goBack();
    await h.settle();
  },
});

/* Playgrounds and boards */

act({
  id: "playground",
  name: "Set two things in a playground and send them",
  page: "alert-thresholds",
  desk: play,
  phone: play,
});
async function play(h: Hand) {
  const pick = (name: string, value: string) =>
    h.page.locator(`label:has(input[name=${name}][value="${value}"])`).first();
  await h.press("5xx rate, over 5%", pick("rate-threshold", "5%"));
  await h.press("Webhooks, a ticket", pick("webhooks-route", "ticket"));
  await h.end("after");
  await h.press("Apply these settings", button(h, "Apply these settings"));
}
act({
  id: "playground-feel",
  name: "Try a slider and watch what it changes",
  page: "drawer",
  setting: (h) => h.scrollTo("it", h.page.locator("#feel")),
  desk: feel,
  phone: feel,
});
async function feel(h: Hand) {
  h.subject = h.page.locator("iframe").first();
  const range = h.page.locator("#f-overshoot");
  if (!(await h.reachable(range))) await h.scrollTo("the setting", range);
  const box = (await range.boundingBox())!;
  const y = box.y + box.height / 2;
  await h.drag(
    "the setting",
    [box.x + box.width * 0.45, y],
    [box.x + box.width * 0.7, y],
  );
}
act({
  id: "board",
  name: "Move a card to another column",
  page: "triage-board",
  setting: (h) => h.scrollTo("it", h.page.locator("#card-tz")),
  async desk(h) {
    h.subject = h.page.locator("#card-tz");
    const from = (await h.page.locator("#card-tz .lf-grip").boundingBox())!;
    const to = (await h.page.locator("#col-defer").boundingBox())!;
    await h.drag(
      "the card's grip",
      [from.x + from.width / 2, from.y + from.height / 2],
      [to.x + 80, to.y + 90],
    );
  },
  async phone(h) {
    h.subject = h.page.locator("#card-tz");
    await h.press(
      "Defer from 2.4",
      h.page.locator('#card-tz .lf-board-destination[aria-label*="Defer"]'),
    );
  },
});

/* Around the page */

act({
  id: "close-all",
  name: "Close everything and get back to reading",
  page: "review-a-plan",
  async setting(h) {
    await h.press("Leaf's icon", icon(h));
    await h.press("a thread", h.panel(".lf-fp-thread").first());
  },
  async desk(h) {
    await h.press("Close", button(h, "Close thread card"));
  },
  async phone(h) {
    await h.press("Close", close(h));
  },
});
act({
  id: "tasks",
  name: "See what the agent still owes me",
  page: "ship-review",
  desk: (h) => h.key("g A"),
  async phone(h) {
    await h.press("Leaf's icon", icon(h));
    await h.press("Tasks", button(h, /^Tasks/, h.panel()));
  },
});
act({
  id: "thread-react",
  name: "Give a reply a thumbs-up",
  page: "review-a-plan",
  setting: async (h) => {
    if (h.phone) {
      await h.press("Leaf's icon", icon(h));
      await h.press("a thread", h.panel(".lf-fp-thread").first());
    } else await h.key("t");
  },
  desk: react,
  phone: react,
});
async function react(h: Hand) {
  await h.press(
    "Add reaction",
    h.page
      .getByRole("button", { name: "Add reaction" })
      .filter({ visible: true })
      .last(),
  );
  await h.press(
    "👍",
    h.page
      .getByRole("button", { name: /👍|thumbs|Looks good|Agree/i })
      .filter({ visible: true })
      .first(),
  );
}
act({
  id: "copy-draft",
  name: "Copy a draft's words",
  page: "release-notes",
  setting: (h) => h.scrollTo("it", h.page.locator("#rn-console")),
  desk: (h) =>
    h.press(
      "Copy draft",
      h.page.locator('#rn-console button[aria-label="Copy draft"]'),
    ),
  phone: (h) =>
    h.press(
      "Copy draft",
      h.page.locator('#rn-console button[aria-label="Copy draft"]'),
    ),
});
act({
  id: "find-thread",
  name: "Find an earlier conversation",
  page: "ship-review",
  async desk(h) {
    await h.key("o");
    await h.press(
      "its row",
      h.panel(".lf-fp-thread").filter({ hasText: "Shipping" }).first(),
    );
  },
  async phone(h) {
    await h.press("Leaf's icon", icon(h));
    await h.press(
      "its row",
      h.panel(".lf-fp-thread").filter({ hasText: "Shipping" }).first(),
    );
  },
});
act({
  id: "answer-list",
  name: "Look over everything that waits for me",
  page: "alert-review",
  desk: (h) => h.key("g Q"),
  async phone(h) {
    await h.press("Leaf's icon", icon(h));
    await h.press("Questions", button(h, /^Questions/, h.panel()));
  },
});
