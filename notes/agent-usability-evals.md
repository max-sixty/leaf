# Agent usability evals

Where Leaf pages stood against plain HTML in October 2026, and what was tried and not
kept.
`evals/README.md` owns running evals; `/hill-climb-ui` owns the improvement loop. Each
finding names when it ran; re-measure before building on one. The commits that acted
on each study hold its runs.

## Leaf against plain HTML, 2026-10-24

At the end of an overnight `/hill-climb-ui` campaign (Opus 5.5 authors, Sol judges,
1600×1000, two fresh samples per task), pair judges preferred Leaf for dashboard,
document and queue, and HTML for configuration, latency review and patch review. The
HTML dashboard, queue and document controls each had a decision route that recorded
nothing or lost a decision. HTML's remaining advantages as the judges named them:
aligned rows and summary links on configuration pages, a chart beside all its rows
where Leaf used separate views, and code at 13.5px beside the decision where Leaf set
it at 12px elsewhere. Codex authors (Sol 6.1) already wrote working-density pages, so
instruction changes aimed at Opus moved nothing there.

## Tried and not kept

- A 24em measure for a wide page's title: no visible change on 55–60 character titles.
- Laying a page out by how its reader uses its parts: 4 of 10 judgments against base,
  0 of 4 against HTML.
- Asking for a configuration's items as aligned rows: authors already wrote rows; base
  won 4 of 4.
- A `page-authoring.md` sentence that a revision adding a part makes a page of parts:
  Claude Code's gain was sampling, and it split status pages that fit a sidebar. Codex
  authors kept the existing Layout when a revision added a document unless an
  instruction named that case (4 of 4 with the sentence, 0 of 4 without).
