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
later merge or fix that changes a first screen; `uv run leaf-dev site demo` does the
same for the README's recording and the site's card.

## Fixtures and the corpus

`developer/feature-gallery.html` is the one home of synthetic scenarios for core
features, so a change that adds or materially changes one updates its scenario there:
it names the real control or gesture, seeds the state it needs and says what result to
inspect. An optional package's scenarios go on a page of their own, and full-page
regression journeys that don't belong in the showcase under `tests/fixtures/pages/`.

The corpus (`dev/leaf_dev/corpus.py`) composes all of these, and the suite fails when a
widget, idiom, declared attribute or enum value of the shipped vocabulary appears on no
corpus page. Where a content shape changes what a user sees, a page shows it too. A
shape in the corpus has been rendered, not reviewed: when a sweep finds a defect, an
absent shape needs a fixture, and a present one a look or a `/ui-sweep` pass.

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
- `<stem>.data.json`: each page-owned data source's value (`example_data.py`);
- `<stem>.files/` and `<stem>.files.json`: the files the page's editors edit, as their
  project lays them out, and the path each binding the markup names. Every builder
  copies them into the page directory, so each preview, test and leaf.page visitor
  edits its own copy.

`page_fixtures.prepare_page` builds the page directory, and a running plain preview's
slot (`.tmp/previews/<slot>`) is the one to give `leaf page check`. Seed an anchor with
`leaf thread create --quote` against the file, since a hand-written
`{section, quote, suffix}` detaches silently when its sentence changes. A widget that
shows live time, such as an `lf-activity` row, needs a seed so the corpus sweeps see
it, and a fixture with its own timestamps to pin what it says.

## Media

Images a page shows live under `examples/media/` in `max-sixty/leaf-assets`, named by
content; every builder copies them in, and `uv run leaf-dev site media FILE...` adds
one. Draw a before/after pair rather than capturing it: both images at one height and
twice the width the shot gets, in the palette of the pairs already published. A mock's
generator stays in scratch; one whose images show Leaf itself, such as
`leaf-dev site demo`, is tracked, since a change to Leaf can make them stale.
