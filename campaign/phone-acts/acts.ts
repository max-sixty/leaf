import type { ServedPage } from "../../tests/e2e/harness/serve.ts";
import type { Hand } from "./hand.ts";

export interface Act {
  id: string;
  name: string;
  page: string;
  at?: string;
  agent?: false;
  before?: (served: ServedPage) => Promise<unknown>;
  /** What stands before the act begins, which costs it nothing. */
  setting?: (hand: Hand) => Promise<unknown>;
  desk: (hand: Hand) => Promise<unknown>;
  phone: (hand: Hand) => Promise<unknown>;
}
export const ACTS: Act[] = [];
ACTS.push({
  id: "comment-words",
  name: "Comment on some words",
  page: "review-a-plan",
  async desk(h) {
    h.subject = h.page.locator("main p").nth(2);
    await h.select("main p >> nth=2", "billing and backups");
    await h.key("c");
    await h.type("Which ones?");
    await h.key("Enter");
  },
  async phone(h) {
    h.subject = h.page.locator("main p").nth(2);
    await h.select("main p >> nth=2", "billing and backups");
    await h.press("Comment on “…”", h.page.locator(".lf-fp-field leaf-text").first());
    await h.type("Which ones?");
  },
});
