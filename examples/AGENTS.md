# The examples

Each top-level HTML file here is both a complete user page and an integration fixture,
and the website publishes it with the same layer. The active cards in
`docs/examples.html` decide which pages the catalog lists, in what groups and order.

## Catalog pages

A catalog page is a real user task, such as a board, a short proposal or a draft, that
shows one distinct Leaf capability on the first visit; exhaustive coverage belongs in
the feature gallery and the package pages. Its unique `<title>` and
`<meta name="description">` make its link card and catalog caption, and it writes its
own sentences around the gestures it shares with other pages
(`skills/leaf/references/authoring-evidence.md`, "Interactive and visual evidence").

When a change adds or removes an example or changes its first screen, run
`uv run --frozen leaf-dev site previews` once the examples are ready, and again after a
later merge or fix that changes a first screen.

## Fixtures and the corpus

`developer/feature-gallery.html` is the one home of synthetic scenarios for core
features, so a change that adds or materially changes one updates its scenario there:
it names the real control or gesture, seeds the state it needs and says what result to
inspect. An optional package's scenarios go on a page of their own, and full-page
regression journeys that don't belong in the showcase under `tests/fixtures/pages/`.

The suite fails when a widget, idiom, declared attribute or enum value of the shipped
vocabulary appears on none of these pages. Where a content shape changes what a user
sees, a page shows it too. The corpus (`dev/ts/lib/corpus.ts`) composes them all on one
page, but for those that need a document of their own (`wholeDocument`), such as a page
that selects `ui` alone and draws the whole window.

## Companions

An example's markup is its current version. Beside it may sit:

- `<stem>.layer.json`: its package selection where it differs from the directory's
  `layer.json`, as operational examples select `ui` rather than `reading`;
- `<stem>.page/`: its own declarations, modules or styles, copied to the page's `page/`;
- `versions/<stem>.vN.html`: earlier versions, in filename order;
- `<stem>.jsonl`: seeded events for what markup can't describe, such as a thread, a
  decision or a widget in a message. The page admits each through the append door, so
  write it as its writer would send it, without what admission derives, such as an
  action's `meaning`;
- `<stem>.data.json`: each page-owned data source's value (`dev/ts/lib/fixtures.ts`);
- `<stem>.files/` and `<stem>.files.json`: the files the page's editors edit, laid out
  like their project, and a map from each binding id named in the markup to its path
  under `<stem>.files/`. Every builder copies them into the page directory, so each
  preview, test and leaf.page visitor edits its own copy.

## Media

Images a page shows live under `examples/media/` in `max-sixty/leaf-assets`, named by
content; every builder copies them in, and `uv run leaf-dev site media FILE...` adds
one. Draw a before/after pair rather than capturing it: both images at one height and
twice the width the shot gets, in the palette of the pairs already published.

A page's typefaces, each beside its licence, and any other file of its own too large for
the tree live at their path in `<stem>.page/` there too, and every builder adds them to
the ones here. Data of more than about 400 KB lives under `examples/data/`, and the
page's `.data.json` names it as an `asset` capture. Publish either with
`cloneAssets` and `publishAssets` (`dev/ts/lib/leaf-assets.ts`).
