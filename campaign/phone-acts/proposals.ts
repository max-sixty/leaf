/** The five proposals, each drawn on the phone beside the same moment today by editing the
 *  page's own styles or markup in the browser. `bun campaign/phone-acts/proposals.ts [ID…]`
 *  writes `.tmp/phone-acts/proposals/<id>.png`, and prints what each measures. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import pw from "playwright/test";
import { startLeafHost } from "../../tests/e2e/harness/leaf-host.ts";
import {
  createPageTemplateCache,
  createServeFixture,
} from "../../tests/e2e/harness/serve.ts";
import { createIsolatedSession } from "../../tests/e2e/harness/session.ts";
import { type Hand, openHand } from "./hand.ts";

interface Proposal {
  page: string;
  /** Bring the page to the moment, as an act would. */
  moment(h: Hand, proposed: boolean): Promise<void>;
  /** Whether `proposed/<id>.js` makes the change as the page loads; else `edit` does, at
   *  the moment. */
  scripted?: true;
  edit?: (h: Hand) => Promise<unknown>;
  /** What to say of the page at the moment. */
  says?: (h: Hand) => Promise<unknown>;
}

const offer = (h: Hand) => h.page.locator(".lf-fp-field leaf-text").first();
/** Have the field at the foot say `words`, and offer `press` at its end, worn as the
 *  page's Next question is. */
const says = (h: Hand, words: string, press: string) =>
  h.page.evaluate(
    ([words, press]) => {
      const box = document.querySelector(".lf-fp-field leaf-text")!;
      box.querySelector(".lf-compose-placeholder-words")!.textContent = words!;
      const worn =
        box.querySelector(".lf-compose-press") ?? (window as any).__press;
      worn.querySelector(".lf-compose-press-word").textContent = press!;
      box.append(worn);
    },
    [words, press],
  );
const PROPOSALS: Record<string, Proposal> = {
  contents: {
    page: "pr-walkthrough",
    scripted: true,
    async moment(h) {
      await h.scrollTo("the diff", h.page.locator("#pr-key-hunk"));
    },
    says: (h) =>
      h.page.evaluate(() => {
        const toc = document.querySelector("lf-toc")!;
        const box = toc.getBoundingClientRect();
        return {
          top: box.top,
          height: box.height,
          parent: toc.parentElement!.tagName,
        };
      }),
  },
  draft: {
    page: "edit-a-draft",
    scripted: true,
    async moment(h) {
      await h.scrollTo("it", h.page.locator("#ed-opening p").first());
    },
    says: (h) =>
      h.page.evaluate(() => {
        const at = (s: string) =>
          document.querySelector(s)!.getBoundingClientRect();
        return {
          tools: at("#ed-opening .lf-draft-tools").toJSON(),
          draft: at("#ed-opening").toJSON(),
        };
      }),
  },
  sent: {
    page: "review-a-plan",
    async moment(h) {
      await h.scrollTo("it", h.page.locator("#plan-files"));
      await h.select("#plan-files", "halfway");
      await h.press("Comment on “…”", offer(h));
      await h.type("Can it fail once?");
      await h.press(
        "Send",
        h.page.locator(".lf-compose-submit:visible").first(),
      );
      await h.settle(900);
      await h.scroll("on", 400);
    },
    async edit(h) {
      await h.press("Close", h.panel(".lf-fp-close:visible").first());
      await h.settle(600);
      await says(h, "“Can it fail once?” sent", "Open");
    },
  },
  whole: {
    page: "review-a-plan",
    async moment(h) {
      await h.scrollTo("it", h.page.locator("#plan-result"));
      await h.select("#plan-result", "notebooks");
    },
    edit: (h) => says(h, "Comment on “notebooks”", "Whole paragraph"),
  },
  diff: {
    page: "pr-walkthrough",
    async moment(h, proposed) {
      if (proposed)
        await h.page.evaluate(() => {
          for (const diff of document.querySelectorAll("lf-diff"))
            diff.setAttribute("overflow", "wrap");
        });
      await h.scrollTo("the diff", h.page.locator("#pr-key-hunk"));
    },
    says: (h) =>
      h.page.evaluate(() => {
        const code = document.querySelector(
          "#pr-key-hunk code[data-code]",
        ) as HTMLElement;
        return {
          height: code.clientHeight,
          shown: code.clientWidth,
          wide: code.scrollWidth,
        };
      }),
  },
};

const want = process.argv.slice(2);
const out = path.resolve(".tmp/phone-acts/proposals");
fs.mkdirSync(out, { recursive: true });
const own = createIsolatedSession();
const host = startLeafHost(own.env);
const serve = createServeFixture(
  own.dir,
  own.env,
  createPageTemplateCache(host, own),
  host,
);
const browser = await pw.chromium.launch();
try {
  for (const [id, proposal] of Object.entries(PROPOSALS)) {
    if (want.length && !want.includes(id)) continue;
    const shots: string[] = [];
    for (const proposed of [false, true]) {
      const served = await serve.authored(proposal.page);
      await served.claimForCodex().catch(() => {});
      const h = await openHand(
        browser,
        "chromium",
        "phone",
        served,
        out,
        "",
        proposed && proposal.scripted ? id : undefined,
      );
      await h.page.evaluate(() => {
        (window as any).__press = document
          .querySelector(".lf-compose-press")
          ?.cloneNode(true);
      });
      await proposal.moment(h, proposed);
      if (proposed) await proposal.edit?.(h);
      await h.settle(600);
      console.log(
        id,
        proposed ? "proposed" : "today",
        JSON.stringify(await proposal.says?.(h)),
      );
      const shot = path.join(
        out,
        `${id}-${proposed ? "proposed" : "today"}.png`,
      );
      await h.page.screenshot({ path: shot });
      shots.push(shot);
      await h.page.context().close();
    }
    execFileSync("python3", [
      "campaign/phone-acts/pair.py",
      path.join(out, `${id}.png`),
      ...shots,
    ]);
  }
} finally {
  await browser.close();
  await serve.stopAll();
  host.dispose();
  own.cleanup();
}
