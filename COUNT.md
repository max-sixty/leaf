# Where a finger can't comment on selected words

Measured on `0a86de8fd` (this branch's base), Chromium, touch, 390 x 844, a first
visit with nothing stored, up to six passages spread down each page.

12 of the 28 examples show no offer, on every one of the 68 passages tried. All
24 other pages (16 examples, all 8 pages in `docs/`, the home page included) offer
every passage (144 of 144).

| Page                                    | Passages with no offer | Layout it names    | Offer shows after tapping the icon    | Linked from          |
| --------------------------------------- | ---------------------- | ------------------ | ------------------------------------- | -------------------- |
| `examples/alert-review.html`            | 5 of 5                 | `layout-workspace` | yes, under On Me, which the tap opens | -                    |
| `examples/code-comparison.html`         | 6 of 6                 | `layout-workspace` | yes, under On Me, which the tap opens | -                    |
| `examples/data-explorer.html`           | 5 of 5                 | no Layout named    | yes, in the unfolded bar              | home page            |
| `examples/deploy-config.html`           | 6 of 6                 | `layout-workspace` | yes, in the unfolded bar              | -                    |
| `examples/live-progress.html`           | 6 of 6                 | no Layout named    | yes, under On Me, which the tap opens | home page            |
| `examples/motion-playground.html`       | 6 of 6                 | no Layout named    | yes, under On Me, which the tap opens | -                    |
| `examples/notification-playground.html` | 6 of 6                 | `layout-workspace` | yes, under On Me, which the tap opens | home page and README |
| `examples/orders-store.html`            | 6 of 6                 | no Layout named    | yes, under On Me, which the tap opens | -                    |
| `examples/rust-sort.html`               | 6 of 6                 | `layout-workspace` | yes, in the unfolded bar              | -                    |
| `examples/shadow-scale.html`            | 4 of 4                 | `layout-workspace` | yes, under On Me, which the tap opens | -                    |
| `examples/triage-board.html`            | 6 of 6                 | no Layout named    | yes, in the unfolded bar              | -                    |
| `examples/wt-merge.html`                | 6 of 6                 | `layout-workspace` | yes, in the unfolded bar              | README               |

The home page and the README also link `examples/pr-walkthrough.html`, which offers
(the home page links data-explorer, notification-playground, live-progress and
pr-walkthrough; the README links notification-playground, wt-merge and pr-walkthrough).
`docs/examples.html`, the gallery, links all 28.

**Why the bar starts folded.** The page's Layout alone: `chromeRest`'s default in
`browser/runtime/state/storage.ts` is the row only where the page is a
`layout-column`, else the icon. No page asks for the fold, nothing was stored from an
earlier visit, and the width plays no part. A visitor who folds the bar by hand on any
other page then meets the same fault there, since the choice is kept.

**Since** `55b554242` (#8376, 3 December 2026) for the six `layout-workspace` pages,
which it folded by default, and `c311fbbc4` (#9888, 16 December 2026) for the six that
name no Layout, which it folded too. Read from the history, not re-run on it.

**How the words were selected.** By script. Neither a held touch
(`Input.dispatchTouchEvent`) nor a synthesized long tap (`Input.synthesizeTapGesture`)
selects words in headless Chromium on Linux.
