// What each page gives the recorder: the passage a comment stands on, the paragraph above
// it that a revision changes, and the one below it that another thread stands on.
export const PAGES = {
  "review-a-plan": { on: "plan-files", quote: "Either can fail", above: "plan-rows", near: "plan-comments", nearQuote: "Deleted user" },
  "incident-report": { on: "incident-timeline-summary", quote: "two hours", above: "incident-fix-1", near: "incident-fix-1", nearQuote: "already in review" },
  "payment-retry": { on: "retry-key-processor", quote: "could have caught the repeat", above: "retry-key-body", near: "retry-together-body", nearQuote: "sends the payment twice" },
  "how-it-works": { on: "keeps-comments", quote: "the paragraph is deleted too", above: "revisions-how", near: "keeps-drafts", nearQuote: "are saved as you type" },
  "feature-gallery": { on: "bg-share-guide", quote: "fresh browser profile", above: "bg-core-controls-guide", near: "bg-history-return-guide", nearQuote: "then use browser Back" },
  "lunch-chat": { on: "menu-sides", quote: "green beans", above: "menu-lamb", near: "menu-crumble", nearQuote: "cold custard" },
  "thread-panel-gallery": { on: "tpg-resolved", quote: "", above: "tpg-photo", near: "tpg-summary", nearQuote: "" },
};
const ADDED = " This sentence arrives with the new version, and it is long enough to take two more lines of the page, so that whatever stands below the paragraph is pushed down by that much.";
/** The source with one change a revision makes. */
export const revised = (html, { on, above, near }, how) => {
  const edit = (id, make) => {
    const from = html.search(new RegExp(`<[a-z0-9]+[^>]*\\sid="${id}"`));
    if (from < 0) throw new Error(`no ${id}`);
    const tag = html.slice(from + 1).match(/^[a-z0-9]+/)[0];
    const open = html.indexOf(">", from) + 1;
    const close = html.indexOf(`</${tag}>`, open);
    html = make(html.slice(0, from), html.slice(from, open), html.slice(open, close), `</${tag}>`, html.slice(close + tag.length + 3));
  };
  if (how === "above") edit(above, (a, open, words, close, z) => a + open + words.trimEnd() + ADDED + close + z);
  if (how === "near") edit(near, (a, open, words, close, z) => a + open + words.trimEnd() + " And one more sentence lands right after the first." + close + z);
  if (how === "rewrite") edit(on, (a, open, _w, close, z) => `${a}${open}The agent has rewritten this passage from its first word to its last, in the version that has just landed.${close}${z}`);
  if (how === "remove") edit(on, (a, _o, _w, _c, z) => a + z);
  return html;
};
