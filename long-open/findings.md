# What a page keeps while it stays open

Measured on 28 December 2026 on `main` at 9ba6126, in Chromium on a Linux cloud machine.
The runs are still going; the table holds those that have finished.

## How it was measured

Each row is one page holding one widget (its `registry.json` example, or a small page
where it needs data) between a heading and a paragraph, or one page from `examples/`. The
page was opened, left to settle and read through DevTools after repeated forced
collections. One act was then repeated 200 times, each finished before the next, with
readings at 10, 50, 100 and 200.

- **Heap** is `Runtime.getHeapUsage`'s `usedSize`. The first readings are left out of the
  growth, since a page's first few acts load modules and compile code.
- **Listeners and nodes** are `Memory.getDOMCounters`, whose node count includes detached
  ones. **Fibers** are counted with `Runtime.queryObjects` on Effect's fiber prototype,
  as `ResizeObserver`, `MutationObserver`, `IntersectionObserver` and `AbortController`
  were on theirs.
- **Its own** is the growth from 100 to 200 less what the same act keeps on the page with
  no widget. **A day** is that for 300 acts.
- Effect's query cache keeps an answer nothing uses for five minutes, and 200 acts take
  one to two, so an answer in it reads as growth here. Where that is the holder, the run
  was repeated with the page's clock moved on ten minutes, and the row says so.

| On the page | Act | Heap at 0 → 200 (MB) | kB an act, 50–100 | kB an act, 100–200 | Its own (kB) | Listeners / nodes / fibers an act | A day (MB) | What holds it |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `activity` | save beside it | 16.5 → 19.7 | 4.5 | 5.0 | +1.4 | 0 / 0 / 0 | +0.4 |  |
| `board` | save beside it | 17.2 → 20.0 | 1.5 | 4.7 | +1.0 | 0 / 0 / 0 | +0.3 |  |
| `chart` | save beside it | 18.1 → 20.9 | 2.8 | 4.5 | +0.9 | 0 / 0 / 0 | +0.3 |  |
| `code` | save beside it | 18.2 → 21.0 | 3.3 | 3.8 | +0.1 | 0 / 0 / 0 | +0.0 |  |
| `deck` | save beside it | 19.2 → 22.2 | 2.4 | 4.8 | +1.2 | 0 / 0 / 0 | +0.3 |  |
| `diagram` | save beside it | 17.3 → 20.3 | 3.7 | 5.2 | +1.5 | 0 / 0 / 0 | +0.5 |  |
| `dial` | save beside it | 16.4 → 19.6 | 3.0 | 5.3 | +1.6 | 0 / 0 / 0 | +0.5 |  |
| `draft` | save beside it | 16.5 → 19.8 | 3.2 | 5.0 | +1.3 | 0 / 0 / 0 | +0.4 |  |
| `alert-review` (page) | save beside it | 25.7 → 29.3 | 3.2 | 4.7 | +1.1 | 0 / 0 / 0 | +0.3 |  |
| `catch-up` (page) | save beside it | 24.9 → 28.2 | 3.2 | 5.3 | +1.7 | 0 / 0 / 0 | +0.5 |  |
| `code-comparison` (page) | save beside it | 23.1 → 26.4 | 2.8 | 5.1 | +1.5 | 0 / 0 / 0 | +0.4 |  |
| `deploy-config` (page) | save beside it | 21.1 → 24.3 | 3.3 | 4.5 | +0.9 | 0 / 0 / 0 | +0.3 |  |
| `edit-a-draft` (page) | save beside it | 23.0 → 26.5 | 4.1 | 4.7 | +1.1 | 0 / 0 / 0 | +0.3 |  |
| `heat-loss` (page) | save beside it | 20.1 → 23.4 | 1.9 | 4.8 | +1.2 | 0 / 0 / 0 | +0.4 |  |
| `ideas-to-implement` (page) | save beside it | 17.8 → 21.2 | 2.4 | 4.9 | +1.2 | 0 / 0 / 0 | +0.4 |  |
| `incident-report` (page) | save beside it | 20.3 → 23.7 | 3.4 | 5.4 | +1.7 | 0 / 0 / 0 | +0.5 |  |
| `live-progress` (page) | save beside it | 21.1 → 24.6 | 2.3 | 5.1 | +1.5 | 0 / 0 / 0 | +0.4 |  |
| `lost-update` (page) | save beside it | 16.9 → 20.1 | 2.7 | 4.7 | +1.0 | 0 / 0 / 0 | +0.3 |  |
| `motion-playground` (page) | save beside it | 18.2 → 22.3 | 6.1 | 9.0 | +5.3 | 0 / 2306 / -0.03 | +1.6 |  |
| `motion` (page) | save beside it | 22.3 → 25.2 | 2.6 | 5.0 | +1.3 | 0 / 0 / 0 | +0.4 |  |
| `orders-store` (page) | save beside it | 24.1 → 27.5 | 3.3 | 4.7 | +1.1 | 0 / 0 / 0 | +0.3 |  |
| `pr-walkthrough` (page) | save beside it | 28.9 → 32.3 | 1.7 | 6.3 | +2.6 | 0 / 0 / 0 | +0.8 |  |
| `release-notes` (page) | save beside it | 21.4 → 24.5 | 2.9 | 4.8 | +1.2 | 0 / 0 / 0 | +0.4 |  |
| `review-parts` (page) | save beside it | 24.6 → 27.9 | 2.5 | 5.1 | +1.5 | 0 / 0 / 0 | +0.4 |  |
| `filter` | save beside it | 16.5 → 19.5 | 3.7 | 3.6 | -0.1 | 0 / 0 / 0 | -0.0 |  |
| `gloss` | save beside it | 16.1 → 19.1 | 2.7 | 4.8 | +1.1 | 0 / 0 / 0 | +0.3 |  |
| `group` | save beside it | 16.1 → 19.3 | 3.9 | 4.9 | +1.3 | 0 / 0 / 0 | +0.4 |  |
| no widget | save beside it | 15.6 → 18.7 | 4.2 | 3.7 | — | 0 / 0 / 0 | — | Chromium's own store of scripts and its list of the page's requests; no object of Leaf's |
| `options-settled` | save beside it | 16.7 → 19.7 | 2.2 | 4.5 | +0.8 | 0 / 0 / 0 | +0.2 |  |
| `options` | save beside it | 17.8 → 21.1 | 2.4 | 4.7 | +1.1 | 0 / 0 / 0 | +0.3 |  |
| `sample` | save beside it | 16.7 → 19.8 | 3.2 | 5.1 | +1.4 | 0 / 0 / 0 | +0.4 |  |
| `shot` | save beside it | 17.1 → 20.0 | 2.4 | 4.6 | +0.9 | 0 / 0 / 0 | +0.3 |  |
| `tabs-side` | save beside it | 19.3 → 22.6 | 3.6 | 5.0 | +1.4 | 0 / 0 / 0 | +0.4 |  |
| `tabs` | save beside it | 16.6 → 19.6 | 3.6 | 4.6 | +0.9 | 0 / 0 / 0 | +0.3 |  |
| `text-document` | save beside it | 17.9 → 21.2 | 3.1 | 5.8 | +2.1 | 0 / 0 / 0 | +0.6 |  |
| `toc` | save beside it | 16.5 → 19.7 | 3.3 | 4.5 | +0.9 | 0 / 0 / 0 | +0.3 |  |
| `activity` | save its own content | 16.5 → 19.6 | 4.7 | 4.4 | +0.6 | 0 / 0 / 0 | +0.2 |  |
| `agent-work` | save its own content | 16.0 → 19.1 | 4.3 | 3.9 | +0.1 | 0 / 0 / 0 | +0.0 |  |
| `board` | save its own content | 17.2 → 20.7 | 2.8 | 6.1 | +2.2 | 0 / 0 / 0 | +0.7 |  |
| `call-diff` | save its own content | 44.3 → 48.0 | 3.5 | -2.0 | -5.9 | 0 / 0 / 0.03 | -1.8 |  |
| `chart` | save its own content | 18.1 → 22.8 | 5.6 | 7.1 | +3.3 | 0 / 0.04 / 0 | +1.0 |  |
| `code` | save its own content | 18.2 → 23.1 | 7.1 | 11.0 | +7.1 | 0 / 0 / 1 | +2.1 | Effect's query cache, one answer a save (`ColorCode`); all gone once the clock moved on ten minutes |
| `deck` | save its own content | 18.9 → 22.4 | 3.9 | 5.0 | +1.2 | 0 / 0 / 0 | +0.4 |  |
| `diagram` | save its own content | 17.3 → 21.9 | 4.0 | 6.8 | +2.9 | 0 / 0 / 0 | +0.9 |  |
| `dial` | save its own content | 16.4 → 20.3 | 4.2 | 5.3 | +1.5 | 0 / 0 / 0 | +0.4 |  |
| `diff` | save its own content | 19.6 → 24.3 | 4.9 | 7.6 | +3.8 | 0 / 0 / 0 | +1.1 |  |
| `draft` | save its own content | 16.5 → 20.4 | 2.7 | 5.2 | +1.4 | 0 / 0 / 0 | +0.4 |  |
| `file-editor` | save its own content | 19.8 → 22.7 | 3.3 | 5.0 | +1.2 | 0 / 0 / 0 | +0.4 |  |
| `file-tree` | save its own content | 17.2 → 20.9 | 4.5 | 6.1 | +2.2 | 0 / 0 / 0 | +0.7 |  |
| `filter` | save its own content | 16.5 → 20.1 | 4.7 | 4.0 | +0.2 | 0 / 0 / 0 | +0.1 |  |
| `gloss` | save its own content | 16.1 → 19.5 | 3.0 | 5.4 | +1.5 | 0 / 0 / 0 | +0.5 |  |
| `group` | save its own content | 16.1 → 19.7 | 3.2 | 5.7 | +1.8 | 0 / 0 / 0 | +0.6 |  |
| `inbox` | save its own content | 17.1 → 20.5 | 2.7 | 5.8 | +2.0 | 0 / 0 / 0 | +0.6 |  |
| `metric` | save its own content | 16.7 → 19.9 | 4.1 | 5.3 | +1.4 | 0 / 0 / 0 | +0.4 |  |
| `motion` | save its own content | 16.3 → 19.7 | 3.7 | 4.5 | +0.7 | 0 / 0 / 0 | +0.2 |  |
| `my-work` | save its own content | 17.9 → 21.7 | 2.6 | 6.3 | +2.5 | 0 / 0 / 0 | +0.7 |  |
| no widget | save its own content | 15.6 → 18.7 | 3.0 | 3.8 | — | 0 / 0 / 0 | — | the same |
| `options-settled` | save its own content | 16.7 → 20.4 | 3.9 | 5.6 | +1.8 | 0 / 0 / 0 | +0.5 |  |
| `options` | save its own content | 17.8 → 21.5 | 2.1 | 5.5 | +1.6 | 0 / 0 / 0 | +0.5 |  |
| `prose-diff` | save its own content | 16.5 → 20.1 | 3.4 | 5.3 | +1.5 | 0 / 0 / 0 | +0.4 |  |
| `sample` | save its own content | 16.7 → 20.3 | 3.6 | 5.4 | +1.6 | 0 / 0 / 0 | +0.5 |  |
| `shot` | save its own content | 17.1 → 20.7 | 3.5 | 5.0 | +1.1 | 0 / 0 / 0 | +0.3 |  |
| `table` | save its own content | 17.5 → 21.4 | 2.6 | 6.4 | +2.5 | 0 / 0 / 0 | +0.8 |  |
| `tabs-side` | save its own content | 19.5 → 23.2 | 3.9 | 6.2 | +2.3 | 0 / 0 / 0 | +0.7 |  |
| `tabs` | save its own content | 16.6 → 20.0 | 3.9 | 5.1 | +1.2 | 0 / 0 / 0 | +0.4 |  |
| `text-document` | save its own content | 17.9 → 22.4 | 3.4 | 7.4 | +3.6 | 0 / 0 / 0 | +1.1 |  |
| `timeline` | save its own content | 16.6 → 20.6 | 3.0 | 6.0 | +2.1 | 0 / 0 / 0 | +0.6 |  |
| `toc` | save its own content | 16.5 → 19.8 | 2.9 | 4.5 | +0.6 | 0 / 0 / 0 | +0.2 |  |
| `trace-compare` | save its own content | 18.4 → 22.1 | 4.6 | 5.5 | +1.7 | 0 / 0 / 0 | +0.5 |  |
| `trace` | save its own content | 17.1 → 21.1 | 3.5 | 6.2 | +2.4 | 0 / 0 / 0 | +0.7 |  |
| `work-plan` | save its own content | 16.0 → 19.2 | 3.2 | 5.5 | +1.7 | 0 / 0 / 0 | +0.5 |  |
| `worktree-diffs` | save its own content | 20.7 → 25.5 | 4.2 | 8.0 | +4.2 | 0 / 0 / 0 | +1.3 |  |
| `call-diff` | its data changes | 44.1 → 46.7 | -11.4 | 3.9 | +0.3 | 0 / 0 / 0 | +0.1 |  |
| `diff` | its data changes | 19.5 → 22.1 | 2.8 | 4.0 | +0.4 | 0 / 0 / 0 | +0.1 |  |
| `file-editor` | its data changes | 19.8 → 21.8 | 2.3 | 3.8 | +0.1 | 0 / 0 / 0 | +0.0 |  |
| `file-tree` | its data changes | 17.2 → 19.0 | 2.0 | 3.2 | -0.5 | 0 / 0 / 0 | -0.1 |  |
| `metric` | its data changes | 16.7 → 17.9 | 0.9 | 2.8 | -0.9 | 0 / 0 / 0 | -0.3 |  |
| `prose-diff` | its data changes | 16.5 → 18.4 | 1.5 | 3.4 | -0.2 | 0 / 0 / 0 | -0.1 |  |
| `text-document` | its data changes | 18.0 → 20.3 | 1.2 | 4.2 | +0.5 | 0 / 0 / 0 | +0.2 |  |
| `trace-compare` | its data changes | 18.2 → 20.2 | 1.8 | 4.6 | +1.0 | 0 / 0 / 0 | +0.3 |  |
| `trace` | its data changes | 17.1 → 19.6 | 2.6 | 5.3 | +1.7 | 0 / 0 / 0 | +0.5 |  |
| `activity` | open and shut | 16.5 → 22.2 | 5.1 | 8.0 | +6.9 | 0 / 0 / 0 | +2.1 |  |
| `board` | open and shut | 17.2 → 21.5 | 3.7 | 5.7 | +4.6 | 0 / 0 / 0 | +1.4 |  |
| `call-diff` | open and shut | 44.2 → 50.1 | 3.9 | -1.6 | -2.7 | 0 / 0 / 0 | -0.8 |  |
| `chart` | open and shut | 18.1 → 19.7 | 2.1 | 3.0 | +1.9 | 0 / 0 / 0 | +0.6 |  |
| `code` | open and shut | 18.2 → 23.6 | 4.0 | 6.0 | +4.9 | 0 / 0 / 0 | +1.5 |  |
| `deck` | open and shut | 19.1 → 24.9 | 6.9 | 5.6 | +4.5 | 0 / 0 / 0 | +1.4 |  |
| `dial` | open and shut | 16.4 → 21.7 | 1.3 | 6.8 | +5.7 | 0 / 0 / 0 | +1.7 |  |
| `diff` | open and shut | 19.6 → 24.3 | 4.6 | 5.3 | +4.2 | 0 / 0 / 0 | +1.2 |  |
| `draft` | open and shut | 16.5 → 24.1 | 1.2 | 6.7 | +5.6 | 0 / 0 / 0 | +1.7 |  |
| `file-editor` | open and shut | 19.8 → 24.7 | 3.5 | 5.3 | +4.2 | 0 / 0 / 0 | +1.3 |  |
| `file-tree` | open and shut | 17.2 → 21.4 | 3.4 | 5.4 | +4.3 | 0 / 0 / 0 | +1.3 |  |
| `filter` | open and shut | 16.5 → 20.5 | 3.4 | 5.2 | +4.1 | 0 / 0 / 0 | +1.2 |  |
| `gloss` | open and shut | 16.1 → 18.9 | 2.0 | 3.6 | +2.5 | 0 / 0 / 0 | +0.8 |  |
| `my-work` | open and shut | 18.1 → 24.2 | 4.2 | 7.2 | +6.1 | 0 / 0 / 0 | +1.8 |  |
| no widget | open and shut | 15.6 → 17.4 | 1.1 | 1.1 | — | 0 / 0 / 0 | — | nothing |
| `options-settled` | open and shut | 16.7 → 21.9 | 5.2 | 6.6 | +5.5 | 0 / 0 / 0 | +1.7 |  |
| `shot` | open and shut | 17.1 → 21.6 | 2.5 | 5.0 | +3.9 | 0 / 0 / 0 | +1.2 |  |
| `tabs-side` | open and shut | 19.2 → 25.4 | 3.9 | 8.0 | +6.9 | 0 / 0 / 0 | +2.1 |  |
| `tabs` | open and shut | 16.6 → 22.6 | 4.1 | 6.0 | +4.9 | 0 / 0 / 0 | +1.5 | nothing: a heap snapshot after 100 more holds no new object, so this is V8's own bookkeeping |
| `text-document` | open and shut | 17.9 → 24.6 | 3.4 | 5.9 | +4.8 | 0 / 0 / 0 | +1.4 |  |
| `timeline` | open and shut | 16.6 → 22.1 | 3.3 | 5.9 | +4.8 | 0 / 0 / 0 | +1.4 |  |
| `toc` | open and shut | 16.5 → 22.6 | 2.2 | 6.3 | +5.2 | 0 / 0 / 0 | +1.6 |  |
| `trace-compare` | open and shut | 18.2 → 23.6 | 1.8 | 6.5 | +5.4 | 0 / 0 / 0 | +1.6 |  |
| `trace` | open and shut | 17.1 → 22.7 | 2.8 | 6.6 | +5.5 | 0 / 0 / 0 | +1.6 |  |
| `worktree-diffs` | open and shut | 20.7 → 24.9 | 3.5 | 6.6 | +5.5 | 0 / 0 / 0 | +1.7 |  |
| `diff` | thread opened, answered, resolved | 19.6 → 39.6 | 39.3 | 49.7 | -2.0 | 0 / 0 / 0 | -0.6 |  |
| no widget | thread opened, answered, resolved | 15.6 → 36.1 | 36.6 | 51.7 | — | 0 / 0 / 0 | — |  |
| `tabs` | thread opened, answered, resolved | 16.6 → 36.6 | 37.5 | 51.9 | +0.2 | 0 / 0 / 0 | +0.1 |  |
