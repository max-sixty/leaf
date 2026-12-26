window.BENCHMARK_DATA = {
  "lastUpdate": 1798295729018,
  "repoUrl": "https://github.com/max-sixty/leaf",
  "entries": {
    "Bench at 64 sections": [
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "62cb54fc8b767e0b8759326593daee7d1f76202f",
          "message": "Say a Resolve's Undo and its key at the panel field's end, where Comment… c stands (#5613)\n\nAfter a Resolve, the panel's field now says *Resolved \"…\"* as its words\nand *Undo* `z` at its right end, in the same dim italic and key badge as\n*Comment…* `c`. The rule behind it: a box's right side holds the\nshortcut that matters most right now.\n\nBefore this change, the notice drew *Resolved \"…\" · Undo z* over the\nfield's start on a line of its own, and Undo was the only press in the\nrow with a face of its own: inked and semibold.\n\n- **The box owns its end press.** `enters`\n(`browser/runtime/composing/input.js`) can return a `BoxPress`, `{word,\nkeys, run}`, in place of a string. The box renders it into a new `end`\nslot of `leaf-text` (`text-field.js`), at the placeholder's far end, and\ntakes the press itself. Only the placeholder's words are hidden from\nassistive technology, so a screen reader finds the press as a button\nnamed Undo. The press is visible exactly when the field's words are, it\nfollows the field's text direction, and the words shorten before it.\nWhile the slot holds a press, the field raises the placeholder over the\nempty line so the press gets the pointer, and a press on it never\nfocuses the field. The element is built by the inline role, and its\n`data-lf-hint` variant gives it the empty field's face, without the\nhover wash (`control-faces.js`, `controls.css`).\n- **The panel hands the notice's press to the field.** `fieldReading`\n(`floating-panel.js`) returns it as `offer`. The page box and the thread\nreply box both pass it to `enters`. The overlay button, its anchor\npositioning and `rowNotice`'s passing branch are deleted, so the row's\nnotice is now only the chip for an older version.\n- **Errors wait while a notice's press stands.** An error the field\nwould say counts as unsaid until the notice passes, so it waits in the\nmenu's Errors list with the leaf's dot instead of going unshown.\n- **Keys:** `z` stays the keyboard route. The press has no tab stop,\nsince the first Tab retired the notice before it could reach the old\nbutton. Touch screens show *Undo* alone, as every box shows no keys\nthere.\n\nTests: the Undo notice tests read the field's words and its end, and\nread the press from Chromium's accessibility tree (`accessible_node` in\n`tests/render_harness.py`), since Playwright's role locator misses\n`aria-hidden` on a shadow ancestor of slotted content.\n`test_resolving`'s way-back route now clicks the field's press. The\nnarrow-box test now checks that the seat's longer label shortens at\nphone width, because the panel's *Comment…* fits there with both keys\nsince #5448.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-11-06T10:34:19Z",
          "url": "https://github.com/max-sixty/leaf/commit/62cb54fc8b767e0b8759326593daee7d1f76202f"
        },
        "date": 1793965354700,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1381.62,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 60.83,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 11.53,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 68.16,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 30.74,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.96,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 429.97,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 398.39,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 131.23,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 507.57,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 100.47,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 31.62,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 92.25,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 338.5,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 670.22,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 68.74,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 18.47,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 50.05,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 54.5,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 10.87,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 178.39,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 144.72,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 124.43,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 299.15,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 130.09,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 50.27,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 51.3,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 267.7,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 526.9,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 39.33,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 11.13,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 34.96,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 29.1,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.29,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 69.56,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 79.79,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 82.55,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 226.37,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 86.55,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 25.9,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 35.25,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 219.7,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 565.27,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 36.91,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 10.65,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 46.95,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 61.99,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 5.13,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 85.23,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 82.78,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 61.05,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 235,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 79.26,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 24.06,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 39.4,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 248,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 847.12,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 61.09,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 11.61,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 57.02,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 57.79,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 5.47,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 190.68,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 193.62,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 96.27,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 303.66,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 105.91,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 38.01,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 56.5,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 330.1,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "391c24622d06c03d62eeb1e8862fbf6e1fc81998",
          "message": "Draw the contents map inside its sidebar track (#5637)\n\nThe contents map in a document sidebar is now an ordinary block in its\ntrack, with its labels always shown, instead of a fixed 24px spine that\nrevealed labels over the body on hover. That deletes the overlay and the\npatches each side carried for it, and the sidebar's reserved width now\nholds the labels instead of standing blank (#5619). Approved direction:\n[#5619\n(comment)](https://github.com/max-sixty/leaf/issues/5619#issuecomment-6705043478).\n\n**Before** (`contents-map-keyboard`, 1440×900, focus on a map link): the\nlabels lie over the first words of the prose.\n\n\n![Before](https://github.com/user-attachments/assets/6f8dfbe7-3976-42e1-892e-35afa111b033)\n\n**After**: the same map in its own track. Nothing covers the prose, and\nthe column starts where it did.\n\n\n![After](https://github.com/user-attachments/assets/1539b02b-af76-4a06-8a51-842ff6dac939)\n\n**Removed**\n- `layouts.css`: the aside's `z-index` and the body's `isolation`, which\nexisted only so the revealed labels covered the body (#5117).\n- `toc.css`: the reveal machinery (`:hover` / `[data-lf-focus-within]` /\ngo-to widening, the press strip on the spine, `pointer-events` toggling,\nthe label fade) and the `lf-toc + :not(.lf-ui)` clearance rule with its\nrestyle-cost notes (#5309, #5363, #5370).\n- Render checks: `restsOverPage`, the resting-overlay exemption from the\nwidth floor and from the margin readings (#3109).\n\n**What users see change**\n- No quiet resting state: the labels always show, and pressing a label\nfollows it directly.\n- The map's height fits the stuck track at the document's end, so its\nstart stays in the window (about 700px at a 900px window, was 828). Once\nits sidebar ends, the map scrolls away with it, as any sticky block\ndoes.\n- A block after the map in the track now follows it below, where\nscrolling the track reaches it. Before, it stood at the track's top\nbeside the spine. `page-layout.md` and `page-authoring.md` now say this\nand suggest putting a status the reader should see at once at the top of\nthe body. No example or `docs/` page puts anything after the map.\n- Labels wrap at the track's width (~210px, was ~320px), so close\nsections pack together one label apart sooner.\n\n`--lf-sidebar-slot` stays. It still tells the map (margin) apart from\nthe open outline (beside); merging the two is a separate call.\n\n**Verification**: I ran these locally and they pass: the rewritten\njourney\n`test_a_margin_table_of_contents_maps_the_document_in_its_track`,\n`tests/browser/test_render_toc_disclosure.py`, the contents tests in\n`test_contents_and_glosses.py`, the go-to hints test, and the render\ngate on `sidebar-contents`. The npm-based gates (`pnpm run check`,\nprettier, eslint) have no `node_modules` in this sandbox, so they're\nleft to CI.\n\n<details><summary>Test changes</summary>\n\n- Rewritten to the in-track map: the margin-map journey (the reveal,\nhover and spine-width steps are gone; it now checks the map stays clear\nof the body, stays put while its track is stuck, and stays clear of the\npanel's room), the history, hidden-sidebar and crowded-map tests, the\n\"map only beside the body\" test, and the go-to hints test.\n- The status-line test now asserts the status follows the map and a\npress on it reaches it.\n- Deleted, since their subject is gone:\n`test_the_revealed_margin_map_covers_every_box_the_body_paints` and\n`test_the_gate_passes_a_contents_map_resting_as_its_spine`.\n- Stills: `contents-over-reading` is deleted, and\n`contents-spine-keyboard` is renamed `contents-map-keyboard`.\n\n</details>\n\nCloses #5619\n\n---------\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>\nCo-authored-by: Claude <noreply@anthropic.com>",
          "timestamp": "2026-11-07T10:19:59Z",
          "url": "https://github.com/max-sixty/leaf/commit/391c24622d06c03d62eeb1e8862fbf6e1fc81998"
        },
        "date": 1794051532463,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1120.78,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 47.85,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 10.29,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 48,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 26.02,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.33,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 309.25,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 309.14,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 93.55,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 346.5,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 95.84,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 28.52,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 50.75,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 300.5,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 607.8,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 52.39,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 15.93,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 40.64,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 47.35,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 8.9,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 140.87,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 128.36,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 91.47,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 291.51,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 117.79,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 43.95,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 37.45,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 206.5,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 469.64,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 28.48,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.14,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 32.24,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 28.14,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.75,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 58.69,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 63.48,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 58.33,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 212.7,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 77.34,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 20.76,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 37.35,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 185.8,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 496.86,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 28.51,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 9.48,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 39.88,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 55.08,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.1,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 72.64,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 72.26,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 52.96,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 195.86,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 78.54,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 19.44,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 31.7,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 206.7,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 642.47,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 53.7,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 10.18,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 45.96,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 55.81,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 4.32,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 98.94,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 115.38,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 70.76,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 315.65,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 91,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 25.89,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 48.8,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 233.3,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "f926f4fa77db74971e9445ea1b903788ddb7ebfb",
          "message": "test: let 24 preview, mark and chart waits take the suite's deadline (#5701)\n\nThe nightly journey `test_a_wait_takes_the_suites_deadline` has failed\nsince scheduled run\n[42365682113](https://github.com/max-sixty/leaf/actions/runs/42365682113).\nIt found 24 waits with literal 2 s or 3 s timeouts, added by #5617\n(`test_previews.py`, `test_charts.py`) and #5618\n(`test_render_anchors.py`). This PR drops each `timeout=` argument, so\nthose waits take the suite's default deadline (`SERVED_TIMEOUT_MS`,\nwhich `render_harness` sets). What each wait waits for doesn't change.\nThe literal values were sized to a fast machine, which is why the check\nrejects them.\n\nVerification on main `fcad5fa09`: the check fails before this change,\nlisting all 24 sites, and passes after it. The 19 browser tests that\nhold those waits pass under `--run-main` (42 cases).\n\nThe same check went red for the same reason on Nov 5, and #5455 fixed\nthat. It's a 2–6 s static scan of the test sources, but it lives in\n`tests/journeys/`, which only the scheduled run reaches. So a pull\nrequest that adds a literal deadline passes its own CI, and main finds\nout the next day. The durable fix is to run this check on every pull\nrequest; I'm filing that separately.\n\nRefs #4225 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-08T08:36:06Z",
          "url": "https://github.com/max-sixty/leaf/commit/f926f4fa77db74971e9445ea1b903788ddb7ebfb"
        },
        "date": 1794137996498,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1016.07,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 41.31,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 8.67,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 41.03,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 30.74,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 4.49,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 284.28,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 269.96,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 89.75,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 339.65,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 85.36,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 22.29,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 42.95,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 269.5,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 517.11,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 48.25,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 14.31,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 39.89,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 52.73,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 9.08,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 139.39,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 132.37,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 75.13,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 228.01,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 106.62,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 39.81,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 37.5,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 191.7,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 413.53,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 26.07,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 8.93,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 27.13,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 30.29,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.97,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 56.55,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 80.76,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 54.69,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 202.34,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 86.22,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 19.91,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 31.4,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 157.7,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 440.5,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 24.16,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 8.25,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 39.07,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 56.57,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.85,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 70.23,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 71.93,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 51.63,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 194.37,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 74.9,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 18.47,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 32.25,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 195.2,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 535.89,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 45.04,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 8.82,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 41.12,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 55.86,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 3.99,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 98.33,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 95.73,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 72.2,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 247.06,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 99.86,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 22.82,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 44.75,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 227.2,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "28c3b37f3bf20a062ec183766b77c1d01b239e1a",
          "message": "test: read the Firefox send flash only from frames that drew the settled card (#5749)\n\n`test_firefox_paints_the_author_and_words_in_the_same_send_flash` failed\nintermittently: 3 of 10 local runs on `main`, plus the scheduled run\nthat #5710 cites. Its frame filter let through screencast frames that\nsay nothing about the sent message's grounds. On a loaded runner, its\nfade-density check also failed on real fades. The assertion that the\nauthor's row and the words fade together is unchanged and still catches\na head that lags its words. Test-only; no product behavior changes.\n\n**Frames that were getting through**, from frames captured in failing\nlocal runs:\n\n- **Stale page content over the card.** Headless Firefox sometimes\ncomposites a band of earlier page content (here, the diff widget) over\nthe card. The existing check compares the card's right edge on both\nrows, but the band can cover the author's row and stop short of that\nedge, leaving the author's row reading the page's white `(255, 255,\n255)`. This is the frame in the failing [scheduled\nrun](https://github.com/max-sixty/leaf/actions/runs/42365682113): head\n`(255, 255, 255)`, words `(253, 249, 222)`, both edges `(250, 249,\n245)`.\n- **The card still growing.** In the first frame of the arrival, the\nreply field still covers the words. The words' sample, 3px above the\nmessage's foot, read a blend of field and highlight, e.g. head `(255,\n249, 199)` against words `(253, 251, 230)`.\n\n**The filter now:**\n\n- Samples the words at the middle of their row, beside the short\nsentence.\n- Reads a frame only when three things hold: the card's edge matches on\nboth rows; the author's row shows a colour the message's ground can take\n(its yellow, the card's paper, or a mix), which the page's white fails;\nand the reply field's top ring reads as it does in most of those frames,\nso the card has grown into place.\n- Takes that ring majority only over frames that already passed the\nfirst two checks, because under load the band frames can outnumber the\nrest.\n\n**Fade density.** The test required three distinct fade colours at least\n12 apart. On this PR's loaded CI runner it captured only two frames\ninside the fade. Locally, under five busy loops on four cores, it often\ncaptured two colours, or several within 8 of each other. The check\nexists to reject a discrete jump (no intermediate colour) and the\nconstant 0.5 pending blend (one colour plus JPEG jitter). It now\nrequires intermediate colours more than 6 apart, which still rules out\nboth.\n\n**Verification** (local Linux, `--run-nightly -n0`):\n\n- `main`: 3 of 10 runs failed.\n- This head: 10 of 10 pass idle and 12 of 12 under five busy loops.\nBefore the density change, the filter alone passed 50 of 50 idle and 8\nof 8 under two busy loops.\n- Injecting a head that stays 60% highlighted (`.lf-margin-preview\n.lf-msg-head { background: color-mix(in srgb, #fff8c5 60%, var(--paper))\n!important }`) still fails the head-against-words assertion.\n\nThe test came in with #1933, and its edge filter with #3100. The next\nscheduled `ci` run will settle the macOS lane.\n\nCloses #5710 — automated triage\n\n---------\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-09T10:24:09Z",
          "url": "https://github.com/max-sixty/leaf/commit/28c3b37f3bf20a062ec183766b77c1d01b239e1a"
        },
        "date": 1794224217844,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 862.42,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 39.62,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 6.72,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 31.94,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 25.24,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 4.53,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 232.96,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 209.04,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 74.67,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 268.88,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 83.11,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 25.3,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 45.35,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 246.5,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 478.55,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 44.38,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 13.63,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 30.36,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 43.73,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 7.85,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 109.81,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 112.84,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 68.99,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 222.26,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 102.27,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 36.63,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 37.1,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 153.1,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 364.35,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 24.74,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 8.3,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 28.12,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 30.12,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.24,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 54.38,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 65.58,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 55.62,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 190.12,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 75.58,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 21.15,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.3,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 146.2,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 395.35,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 23.7,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 8.67,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 34.92,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 48.7,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.33,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 61.33,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 63.5,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 51.37,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 181.86,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 60.45,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 18.5,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 31.8,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 164.8,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 472.27,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 38.21,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 6.73,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 34.42,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 46.81,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 3.24,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 82.08,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 86.25,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 72.72,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 199.54,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 72.2,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 21.91,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 52.15,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 197.7,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "e6756ad433b930c9cc8db95be485477b41723a61",
          "message": "test: keep the shift watch's input rendering open while its scroll's work is pending (#5795)\n\nThe shift watch closed a wheel's rendering before the wheel's own scroll\nhad finished drawing. That made\n`test_a_standing_preview_takes_its_place_again_as_what_holds_it_changes`\nfail intermittently, with the preview's word reported as moved without\ninput. The runtime was already doing the right thing. It re-places the\npreview in the frame where the scroll reaches the page, which\n`AGENTS.md` **Responsiveness** asks for.\n\n**Cause.** Chrome delivers a wheel's scroll to the main thread one frame\nafter the wheel event. If the loop read as settled on the watch's first\ntick after the wheel, the watch ended the rendering on its next tick and\nnever checked the loop again. In that same frame, the preview's scroll\nlistener had queued `decide` (`preview.js`, `nextRender`), which ran\njust after the watch's tick. So the paint that moved the preview's side\ncame after the credited window. This happened only on a slow CPU, where\nthe scroll and the decision fell into the closing tick's frame.\n\nTimeline from a failing copy at `--cpu-throttle 6`, in page\nmilliseconds:\n\n| ms | event |\n|---|---|\n| 34644 | wheel |\n| 34672 | scroll event; preview queues `decide` |\n| ~34811 | watch tick closes the wheel's rendering |\n| 34812 | the decision runs |\n| 35008 | the paint shows the move, uncredited |\n\n**Change.** The rendering now ends only if the loop still reads as\nsettled at the tick that would end it. Otherwise it continues until the\nloop settles, which is already how the watch treats work pending at the\nfirst reading. Preparation landings follow the same rule. Pages without\nthe Leaf runtime always read as settled, so nothing changes for them.\n\n**Verification.** I ran `uv run leaf-dev flake --cpu-throttle 6` on the\ntest at current `main`. Without the change, 14 of 18 copies fail with\nthe reported message. With it, 18 of 18 pass, and also 18 of 18 at\nthrottle 12. The 57 tests in `tests/browser/test_render_shift_watch.py`\nselected by `-k \"news or passive or settle or wheel or prepar or landing\nor completion or later\"` pass.\n\nCloses #5792 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-10T09:27:28Z",
          "url": "https://github.com/max-sixty/leaf/commit/e6756ad433b930c9cc8db95be485477b41723a61"
        },
        "date": 1794310946399,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1299.63,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 52.24,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 11.17,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 53.85,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 40.39,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.99,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 353.16,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 359.13,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 106.86,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 422.11,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 102.99,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 30.04,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 55.25,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 341.6,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 721.93,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 60.36,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 19.25,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 46.14,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 66.24,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 11.93,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 170.55,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 140.83,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 152.65,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 295.54,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 147.87,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 44.28,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 43.05,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 247.8,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 532.67,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 33.08,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 11.31,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 35.59,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 39.95,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.38,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 70.48,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 83.48,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 74.95,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 256.81,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 93.33,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 22.74,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.2,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 216.4,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 566.84,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 31.02,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 10.81,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 43.84,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 70.61,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 5.09,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 84.78,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 85.06,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 58.59,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 233.86,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 89.47,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 21.1,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 36,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 224.4,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 743.12,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 58.7,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 11.85,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 51.03,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 74.01,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 5.53,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 123.94,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 125.77,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 96.58,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 335.07,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 114.41,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 34.87,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 52,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 291.8,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "a52abb1bb667f068a6a358c899cc634b644215c7",
          "message": "fix: expect a margin card's reply box, not its ground, to move when a refused reply returns its room (#5831)\n\nThe refused-reply journey's `[margin]` case expected the wrong thing to\nmove. #5770 deliberately made a margin card hold its top through a send.\nSo when a refused reply's turn is removed, the head row stays put and\nthe reply box rises into the freed room, 101px here. Before #5770 the\ncard held its foot, and the whole card's ground moved down 80px. The\ntest's `carried_by_card` allowance still matched only\n`div.lf-box-ground.lf-margin-preview-ground`. The ground no longer\nshifts, so Chrome doesn't list it beside the move, and the allowance\nrefused the reply field's move.\n\nThis replaces the ground in the allowance with the reply box\n(`div.lf-thread-reply`), so the accepted set doesn't grow. A new\nassertion, for the margin case only, checks that the card's close button\nin the head row keeps its top. That is the behavior #5770 meant to\nprotect, and the reply-box prefix alone wouldn't catch it regressing.\n\nThe failure isn't Playwright 1.65's doing:\n\n- On current `main` the margin case fails the same way under Playwright\n1.64 (Chromium 156) as under 1.65.\n- `git bisect run` under 1.64, from `e6756ad43` (pass) to `ce2d27f9b`\n(fail), lands on 77ef6600f (#5770).\n- At `e6756ad43` under 1.65, the test failed only on Chromium 158's\n`position-visibility: anchors-visible` deprecation warning, which #5803\nfixed.\n\nVerification: all four `test_refused_reply_retains_its_live_foot` cases\npass locally on this branch under Playwright 1.65. The margin case\nfailed before this change. On the runtime just before #5770, the new\nhead assertion fails by 80px. Ruff check and format pass.\n\nCloses #5829 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-11T09:01:25Z",
          "url": "https://github.com/max-sixty/leaf/commit/a52abb1bb667f068a6a358c899cc634b644215c7"
        },
        "date": 1794397376472,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1037.87,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 42.8,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 9.56,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 26.81,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 32.47,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 4.84,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 289.1,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 270.12,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 89.88,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 296.92,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 129.39,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 81.94,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 21.55,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 61,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 235.6,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 107.3,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 536.17,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 48.04,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 13.93,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 35.25,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 51.07,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 8.76,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 132,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 118.3,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 71.53,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 229.55,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 122.43,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 127.61,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 46.02,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 42,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 205.9,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 86.3,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 426.88,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 27.96,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 9.33,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 24.24,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 30.91,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.96,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 58.07,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 66.06,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 51.87,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 213.5,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 85.22,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 72.43,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 19.83,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.9,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 170.3,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 72.8,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 456.67,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 26.31,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 9.33,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 40.88,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 56.15,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.55,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 74.09,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 72.39,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 52.02,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 197.84,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 104.51,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 71.94,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 19.59,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 32.1,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 185.7,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 108.6,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 568.01,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 45.32,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 8.97,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 22.02,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 55.56,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 4.1,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 98.8,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 118.37,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 68.82,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 236.81,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 103.73,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 94.56,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 31.28,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 46.1,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 229.7,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 101.4,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "e5559a2b614ee6a9b68a9b5f3475703b643cd61f",
          "message": "Find a selection's copies by string search, and search the page a part at a time (#5875)\n\nOn #4781's page (30 tabs, each a 4 MB text document, one comment), a\ntriple click on a line of the open document held the main thread 450–580\nms in Chromium and 0.9–1.5 s in Firefox, and a page search held it for\nthe whole search: 2.6–2.7 s in Chromium and 4–4.3 s in Firefox for a\nword the page doesn't hold, and for a common word typed a key at a time,\n6–11 s a key in Firefox and minutes in Chromium. Now a triple click\nholds it 185–270 ms in Chromium and 210–380 ms in Firefox, and each of\nthe search's own tasks reads at most one document: under 200 ms in\nChromium and under 380 ms in Firefox, for a word the page doesn't hold\nor a common word typed. Find returns the same matches in the same order,\na walk through them steps as main's does, and a stored anchor resolves\nor detaches as before.\n\nTwo costs on Find's path are not the search and stay, both on main too:\nopening the search field the first time restyles the whole page in\nFirefox (6 s here), and landing on a match in a closed tab reveals it\n(1.4 s in Chromium, 1.6–5 s in Firefox). See \"Left as it was\".\n\n## The triple click\n\nA selection's anchor is checked unique in its datum's words (root\n`AGENTS.md`, \"Validate once and share readings\"). Profiles in both\nengines showed most of the gesture was that check reading the 4 MB\ndocument again, several times:\n\n- **Finding the quote's copies.** One JavaScript pass of an automaton\nover every character, 85–125 ms over the document in either engine, once\nfor the word the double click selects and once for the line. A reading's\nletters (its characters less whitespace and edges) are now kept with it\n(`spell`), taken out by the platform's own replace and marked every 32\nletters, 15–30 ms once a reading. A few quotes are found in them by the\nplatform's string search, under 1 ms a quote; a batch of more than 32\nstill takes one automaton pass, so placing many comments stays linear in\nthe page and the quotes (`eachPlace`, which `findEach` uses too). Each\nplace is held to its quote's spaces where it stands in raw (`copyAt`),\nas before.\n- **Telling a common word's 17,000 copies apart.** `holds` read the\nwords around every copy. It now compares a side's letters outward\nthrough raw first and refutes at the first letter that differs,\nrecording that span as what it read, so the index still re-places a\nquote when a change there could complete its context. Only a copy whose\nletters all match has its words read.\n- **Checking each copy stands under the datum.** Two binary searches and\ntwo climbs of the tree per copy, 0.7 s in Firefox for the word. A copy\nin an element's own reading stands under it, unless a slot of the\nelement's own tree shows it words from outside.\n- **Asking again.** The comment button's placement, the command bar's\navailability, the response target and the remembered selection each\nasked for the anchor, so the check ran up to eight times a gesture.\n`findQuote` keeps its answer with the reading it answered for; a change\nmakes a new reading. It still asks the quote's copies first each time,\nsince that is what brings a quote the index has come to keep into it, so\na change to a quote first answered for a selection is heard once its\ndraft is placed.\n\nWhat a triple click still pays beyond its cost on the same page with 40\nKB documents (89–110 ms in Chromium, 74–99 ms in Firefox): the datum's\nindexed reading on its first capture (14 ms in Chromium, 30–50 ms in\nFirefox), its letters (15–30 ms), the list of the word's 17,000 copies,\nwhich anchor placement keeps for the draft's quote, and the garbage\nthose leave. In Firefox the three clicks run as two tasks; the second\nholds 120–250 ms on this branch and 180–230 ms on main.\n\n## Page search\n\n`pageMatches` (was `pageFind`) is a generator: it reads a part when the\nsearch reaches it, and yields null before each part and for each match\nthe page hides. The target picker takes matches 8 ms at a time, the\nfirst slice in the input's own task and each later one in a task of its\nown, so a search waits on at most one document's reading. Matches arrive\nin reading order, and the search lands where it did: the first match at\nor below the top of the window, else the first; after a page change,\nwhere it stood. Until it lands, the count slot shows an ellipsis; after,\nthe count grows where it stands. The status is busy (`aria-busy`) while\nthe search runs, so a screen reader says the count once, as it ends,\nrather than at each slice (\"Searching\" and \"Match 3 of 120 so far\" are\nits name meanwhile).\n\nMain searched once, as the query was typed (and again before a step\nafter the page changed), so a step after that took 20–48 ms. Here a step\nor a choice (Tab, Shift+Tab, Enter, `n`) waits only when its target\nhasn't arrived: it takes matches at once until the search has landed,\nwhere it stood if the page changed under it, and the match the step goes\nto has arrived, or the search has ended (`settle`). That matters most\nafter a match in a closed tab: bringing it into sight opens the tab,\nwhich changes the page, so the next step searches again from where it\nstood. A step back past the first match is the one step whose match\ncomes last, so while the search runs it stays put and says \"Searching\"\nrather than wait for all of it. Once Enter has closed the field, a\nsearch still finding stops at the first page change rather than start\nagain, and `n` searches again from there; only the open field searches\nagain where it stood after a change, as a reveal makes.\n\n## Measurements\n\n#4781's page, served by `leaf server run --lifetime temporary` with a\nthrowaway state home: main at b3387f111, the merge base, against this\nbranch, each arm a snapshot of its tree. One browser per engine and\nround, warmed 15 s; each gesture on a fresh load, 5 s after the\ncomment's mark stood and every document drew, with the page's view\nchecks stubbed in both arms. The longest task is the longest gap in a\nchain of zero timeouts, which only main-thread work holds back. Arms\nalternate within each round; load average 3–13. The branch arm is this\nPR before its last change, the busy status, which redraws the count each\nslice as the first push did. Chromium 156 headless and Firefox 157\nthrough Playwright. Milliseconds, one per round.\n\n| Longest task | Chromium, main | Chromium, branch | Firefox, main |\nFirefox, branch |\n|---|---|---|---|---|\n| Triple click, first gesture | 548, 575, 552 | 253, 270, 254 | 1,179,\n1,157, 1,112 | 376, 222, 332 |\n| Triple click, after a click | 448, 455, 446 | 185, 187, 192 | 1,022,\n1,474, 901 | 210, 210, 224 |\n| Find, a word nowhere on the page | 2,654, 2,731, 2,595 | 181, 196, 192\n| 4,116, 3,953, 4,318 | 323, 373, 321 |\n| Find, `heap` typed | not run | 98, 78, 100 | 11,144, 6,387, 6,702 |\n364, 219, 321 |\n\nEach Find opens and closes the search once before its window, so\nFirefox's first-open restyle stays out of it, then pastes or types its\nword. \"Nowhere\" reads every document; `heap` matches 530,000 times. In\nChromium the typed search is still running 12 s later: whether a match\nshows is read from its styles, and a match in a run of a text document\nthe browser hasn't drawn makes it style that run to answer, 26 ms a run\nhere, in 15,900 runs. The page stays live meanwhile; main's arm isn't\nrun, since `pageFind(\"widget asks\")` had not returned after 14 minutes.\nOn the first push, at load 12–30, a word in a closed tab held 4.1 s in\nChromium and 8.7–15 s in Firefox on main; on the branch its search tasks\nheld at most 206 ms and 349 ms, and the reveal on landing 1.4 s and\n4.3–5 s. Walking `FINDTOP`'s 30 matches, one a document, Tab goes 1 to 6\nin both engines, and `n` after Enter selects the next.\n\nSteps right after typing `heap` in Firefox, while the branch's search\nstill runs (main's has ended, since it searched as the key was typed):\neach key's time from its keydown to the next paint, by Event Timing,\nthree rounds per arm, alternating, load 13–31.\n\n| Keydown to next paint | Firefox, main | Firefox, branch |\n|---|---|---|\n| Longest key typing `heap` | 11,912, 10,752, 11,040 | 56, 88, 80 |\n| Tab | 48, 64, 72 | 32, 72, 48 |\n| Shift+Tab | 48, 48, 40 | 32, 56, 48 |\n| Shift+Tab from the first match | 5,696, 5,368, 6,400 | 32, 24, 24 |\n\nMain's wrap lands on the last of the 529,957 matches, in a closed tab,\nand reveals it; the branch's stays on the first and says \"Searching\".\n\nProfiles: Chromium through CDP's profiler, Firefox through the Gecko\nprofiler (`MOZ_PROFILER_STARTUP`), for each arm's triple click and\nsearch.\n\n## Left as it was\n\n- **Firefox's first open of the search field** restyles the whole page\nas focus enters it: 6.0 s here on main, 58 ms on the 40 KB page, 41 ms\nthe second time. In single runs, disabling the theme's sheet brought it\nto 0.9 s and deleting every `:has()` and focus rule only to 2.7 s, so I\ndidn't find the rule. #5844 fixed focus restyles in Chromium.\n- **Revealing a closed tab that holds a large document**, as landing on\na match there does: 1.4 s in Chromium, 0.9 s of it `claimPaintedRoots`\n(`keyboard/scopes.js`) walking every element of the revealed document;\n1.6–5 s in Firefox, mostly the tab's activation. A click on the tab pays\nthe same.\n- **A common word in Chromium** runs for minutes behind the page, as\nabove. Reading only the style of the box that skips a run (`skipper`)\nwould end it in seconds but find words CSS hides inside a run or closed\ntab the browser hasn't drawn; capping the count, as Firefox's find bar\ndoes at 1,000, would too. Either changes Find's results, so it's yours\nto choose. The text document's line-number counters make each run's\nforced style 26 ms rather than 4 ms.\n\n## Calls you may reverse\n\n- **32 quotes** as the line between string search and one automaton\npass. I kept the automaton so many comments on one large document stay\nlinear in the page and the quotes; one mechanism would drop either that\nor the 1 ms single-quote search.\n- **A step waits for its match, and a wrap back stays put.** A step past\nthe last match found takes matches at once until the next has arrived or\nthe search has ended, as main's search did up front; Shift+Tab from the\nfirst match while the search runs stays and says \"Searching\". Tab and\nEnter in the field before the first match has arrived do what they do\nwith no match, as on main for a query with none.\n- **The count slot's ellipsis** before the search lands, and the count\ngrowing under a busy status after. The slot is 7 characters wide, so a\nword wouldn't fit; a count over \"99 of 99\" was already cut by its\nellipsis on main.\n\n## Tests\n\n-\n`test_a_walk_through_search_matches_in_closed_tabs_reaches_each_in_turn`\n(both engines): Tab walks four matches in closed tabs and Shift+Tab back\none, with the page's clock run fast so each of the search's slices takes\none step; then Enter selects the match and `n` the next. It fails on the\nfirst push of this PR.\n-\n`test_a_step_back_past_the_first_search_match_stays_while_the_search_runs`\n(both engines): with the page's zero-delay timers held, so the search\nstands unfinished, Shift+Tab from the first match stays and says\n\"Searching\", and Tab goes on to the next. It fails on the second push.\n- `tests/runtime/passage-boundaries.test.mjs`, \"a quote first answered\nbefore the index kept it is heard when its words are redrawn\": fails\nwith the kept answer asked before the copies.\n- `tests/runtime/datum-quotes.test.mjs`: capturing a word a datum\nrepeats 2,000 times reads only the words beside the selected copy (fails\nwithout the letter check, reading every line), and a datum's quote\ncounts no copy among the words its slot shows from outside it (fails\nwithout the slot guard).\n-\n`test_a_search_finds_each_match_in_prose_and_every_part_in_reading_order`\nalso holds a search to reading no part ahead of the matches taken (fails\nwhen the search reads every part first).\n- The shared quote cases cover the letters and the letter check\n(reversing the letter order or dropping the spaces check fails them).\nBoth sides of the 32-quote line run in the existing tests: `findEach`'s\ncases, and 42 quotes in \"a line rewritten in a part changes only the\nquotes standing on it\".\n\nRan: `pnpm run test:runtime` (951 passed), `pnpm run check:browser`,\npre-commit on the changed files, and browser selections `-k \"search or\nfind or match\"` (62 passed) and `-k \"quote or capture or selection or\nselect or repeated or twice or datum or comment_on\"` (87 passed, 3\nfailed) over `test_render_anchors`, `test_render_semantic_selection`,\n`test_render_floating_panel`, `test_render_aim`, `test_reading_pieces`,\n`test_command_reference`, `test_render_diff_controls`,\n`test_render_gate`, `test_code_review` and `test_code_and_documents`.\nThe 3 failures fail the same with main's runtime files at the merge\nbase:\n`test_a_text_document_update_keeps_a_selection_it_carries_into_another_run[browser]`,\n`test_dense_selection_hints_stay_short_and_reach_an_atomic_visual` and\n`test_target_hints_name_only_addressable_elements_shown_by_a_disclosure`.\nNot run: the whole suite (CI), journeys, Safari.\n\n#5843 (open) adds the same `COLLAPSE_CHARS` export and builds the same\nclass of gaps, whitespace and edges, in `findText`'s pattern that this\nbuilds as `GAPS`. Whichever lands second should take the other's:\n`findText` can join its words with `GAPS.source`, or `GAPS` can move\nbeside `COLLAPSE` in `kernel-facts.js`.\n\nPart of #5194.",
          "timestamp": "2026-11-12T10:25:02Z",
          "url": "https://github.com/max-sixty/leaf/commit/e5559a2b614ee6a9b68a9b5f3475703b643cd61f"
        },
        "date": 1794483384450,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1234.32,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 42.42,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 9.29,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 37.72,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 40.31,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 6.28,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 299.59,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 314.59,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 60.5,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 138.13,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 172.51,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 88.59,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 75.18,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 24.59,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 59.15,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 177.7,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 78.3,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 517.3,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 48.13,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 13.41,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 37.6,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 45.13,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 8.29,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 111.31,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 108.38,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 66.09,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 265.89,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 110.63,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 111.04,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 49.06,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 38.5,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 176.9,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 75.5,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 390.31,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 26.49,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 8.9,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 22.03,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 29.61,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.81,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 62.2,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 53.75,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 50.91,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 180.9,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 68.74,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 55.69,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 19.96,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.3,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 153.5,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 61.6,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 425.96,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 24.35,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 8.64,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 34.4,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 51.69,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.64,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 83.4,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 67.01,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 50.9,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 196.48,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 94.22,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 55.1,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 17.65,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 32.15,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 173.8,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 95.5,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 563.86,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 46.63,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 9.11,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 18.64,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 53.93,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 3.9,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 94.51,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 100.31,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 56.85,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 207.2,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 100.21,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 86.27,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 27.66,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 43,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 193.1,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 96.5,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "a9e4d3e99e7e9963bf13316cf47a04b7b588619c",
          "message": "fix: decide a margin card's scrollbar gutter in its fit, outside the transcript's size delivery (#5934)\n\nA margin card's transcript holds a scrollbar gutter once its turns\noverflow (`data-lf-overflows` → `scrollbar-gutter: stable`,\n`annotation-chrome.css`), which narrows its content box. Only the reach\npass's paint decided that gutter (`paintContinuation` in\n`thread-preview.js`). That paint runs inside reach's own ResizeObserver\ndelivery for the transcript, so marking the gutter resized a box the\ndelivery had just reported, and Chromium raised `ResizeObserver loop\ncompleted with undelivered notifications`. The nightly journey\n`test_a_second_margin_reply_grows_below_the_first_line` hit this at\nteardown.\n\nBefore #5811, the card's fit scrolled a reader at the end to the new\nend, and that scroll ran the same paint in the placement's script,\nbefore the frame's layout. #5811 (intended: one keeper, `followEnd`, for\na reader at the transcript's end) removed that scroll, so the decision\nwaited for reach's delivery. This PR keeps #5811's design. The gutter\ndecision is now one function, and the card's fit (`measureThreadCard`)\ncalls it right after changing the card's room, before the frame's\nlayout. The paint still calls it for overflow that no fit answers. What\nthe gutter is and when it changes are unchanged.\n\n**Verification**\n- The journey errors on main `415cf1d6f` and passes three of three runs\nwith the change.\n- 33 card and margin-journey tests pass: scrollbar room, end-following,\nNew reply, ride and bounded draft (`-k \"scrollbar or\nfollows_its_last_turn or new_reply_once_its_picture or grows_below or\nbounded or end or ride\"` over `tests/browser/margin/test_card_reply.py`\nand `tests/journeys/test_render_margin.py`).\n- `pnpm run check:browser` and `pnpm run test:runtime` pass.\n\n<details><summary>How the delivery was traced</summary>\n\nI wrapped `ResizeObserver` and added a document `MutationObserver` in an\ninit script. On main, in the frame that errors, the order is:\n\n1. The card's `max-height` drops from 534px to 260px.\n2. reach's observer (`reach.js:419`) is delivered the transcript at\n413px wide.\n3. `data-lf-overflows` is set during that delivery.\n4. The next round reports the transcript at 403px, and the error fires.\n5. reach is delivered the 403px reading one frame late.\n\nAt #5811's parent, the same trace shows `data-lf-overflows` set right\nafter the `max-height` write, before any delivery in that frame.\n\n</details>\n\nOne path is left. If the gutter's answer changes when a turn grows\ninside a card already at its cap, with no new fit, the decision still\nlands in a size delivery. That path predates #5811, and nothing\ncurrently reports it.\n\nCloses #5933 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-13T09:31:31Z",
          "url": "https://github.com/max-sixty/leaf/commit/a9e4d3e99e7e9963bf13316cf47a04b7b588619c"
        },
        "date": 1794570429325,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1582.13,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 45.52,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 10.76,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 35.28,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 43.94,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 6.52,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 386.98,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 411.77,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 82.67,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 154.61,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 193.19,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 93.53,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 80.42,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 25.12,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 50.1,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 206.9,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 89,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 653.77,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 55.82,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 15.78,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 38.09,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 48.23,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 10.18,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 137.39,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 129.09,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 79.49,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 292.77,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 125.68,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 125.58,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 127.63,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 36.95,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 215.7,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 90.4,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 496.96,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 31.38,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.36,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 20.51,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 34.38,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.04,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 74.11,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 62.6,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 61.63,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 218.29,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 81.92,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 68.29,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 20.37,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.8,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 201.7,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 74.6,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 523.31,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 28.39,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 10.04,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 23.78,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 46.62,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.94,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 83.08,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 84.11,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 52.69,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 192.93,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 99.93,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 62.8,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 19.45,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 45.6,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 195.4,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 105.6,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 743.62,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 56.41,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 10.92,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 20.61,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 62.85,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 4.38,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 116.75,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 115.86,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 82.08,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 238.18,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 117.69,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 87.59,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 23.04,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 53.6,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 234.7,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 95.1,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "6cfc59a83cfc5fc83df47a8df22ebc35e58778e4",
          "message": "test: wait for the server's reading of a send before reading what only it decides (#5943)\n\n#5899 made `applyState` (`browser/runtime/state-application.js`) wait\nfor the frame a gesture owes before it adopts the server's reading, so\nthe gesture's own result paints first. So the send's answer, which\n`round_trip` and `sending` wait for, now lands a task before the page\nholds the server's thread or offers Undo. Six of the seven macOS\nfailures in #5941 read that state right after the trip: `readThreads()`\nthrough `open_panel_thread`, a package widget's thread id, or a `z`\npressed straight after a Resolve. They saw the tab's pending copy, and\nthe dropped `z` never retried. This PR makes them wait for the reading\nitself. It changes no product code. The harness already says delivery\ndoes not mean the page applied the returned state (`_Traffic` in\n`tests/render_harness.py`).\n\n- `open_panel_thread` waits until `readThreads()` holds the thread\ninstead of reading it once.\n- `test_one_field_starts_a_thread_takes_its_reply_and_settles_it` and\n`test_a_thread_s_keys_answer_in_its_view` undo the Resolve with the\nexisting `undo(page)`, which waits until the dispatcher would take `z`.\n-\n`test_package_thread_widgets_keep_local_filters_and_independent_subscriptions`\nwaits for the server's id before it names the panel view.\n\n**Verification.** On Linux, the failing state appears when `z` is\npressed right after the Resolve is acked. A probe did that 15 times per\narm. It failed 6 of 15 at #5899 (`c0ff621c1`), 5 of 15 on main, and 0 of\n30 at #5899's parent. In each failing run, a second `z` a second later\nsent the undo, so the page catches up; only the early press is lost. The\nsame probe using `undo(page)` passed 15 of 15. The six edited tests pass\nlocally. They passed on Linux before this change too, so the macOS\nevidence is the next scheduled run after merge. I couldn't make the old\none-shot `open_panel_thread` read fail on Linux, even with\n`--cpu-throttle 15`.\n\n**What this leaves.**\n`test_undo_waits_while_the_candidate_is_applying_then_reads_accepted_truth`\nalready uses `undo(page)`. On macOS its page ended at `#sug-thistle`, so\nthat `z` showed the suggestion rather than taking it. That's a different\nmechanism, and it stays open on #5941. If the next macOS run still shows\n`readThreads` without the server's thread after these waits, the reading\nnever got adopted, not just adopted late. The likely cause would be an\nowed frame that never paints, leaving `afterOwedFrame` unresolved.\n\nRefs #5941 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-14T08:43:43Z",
          "url": "https://github.com/max-sixty/leaf/commit/6cfc59a83cfc5fc83df47a8df22ebc35e58778e4"
        },
        "date": 1794656346475,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1097.63,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 37.3,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 7.86,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 31.91,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 33.28,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 4.69,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 264.82,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 244.52,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 54.24,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 100.61,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 136.28,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 72.89,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 63.97,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 21.64,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 35.75,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 146.5,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 77.1,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 476.46,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 44.03,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 13.73,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 28.85,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 36.44,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 7.84,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 102.85,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 109.7,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 56.61,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 236.22,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 100.63,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 97.22,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 39.26,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 31.7,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 163.3,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 84.8,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 361.72,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 23.75,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 8.19,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 21.4,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 26.01,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.6,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 49.19,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 48.75,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 47.05,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 157,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 61.98,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 51.5,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 17.21,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 31.6,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 157.1,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 75.2,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 386.7,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 23.5,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 7.5,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 18.35,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 32.42,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.68,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 69.86,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 67.48,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 57.53,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 162.35,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 73.49,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 55.03,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 18.25,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 31,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 140.8,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 73.1,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 514.41,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 43.8,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 8.42,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 17.65,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 46.76,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 3.26,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 84.54,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 84.04,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 55.2,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 181.7,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 86.12,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 67.2,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 20.08,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 36.15,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 182.9,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 77.7,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "f20c08b730013f354f568fb2cb794c58a119056e",
          "message": "Bench #4781's tabs of large documents, with the inputs that found its costs (#6033)\n\n`leaf-dev bench` now generates #4781's page, a side list of tabs each\nholding a large text document bound to its own source, and measures the\ninputs that found this week's costs on it by hand. The daily `bench` job\nruns it, so Tend's review sees these costs grow with the page.\n\n## The page\n\n`documents` holds the shown document, one more in a closed tab for each\neight of `n`, and one more again: 3 documents on the BASE page, so\n`reveal` has two closed tabs to open there, then 10, 18 and 34 at the\ndaily sizes 64, 128 and 256, about #4781's 30 tabs at the largest. Each\nsource is 2,048 lines of Python (16 of a listing's 128-row runs), the\nsame at every size. So a cost that grows with the documents a page holds\ngrows with `n` and shows in the exponent. A cost that grows with the\nlength of the one document opened stays level and shows only beside\nanother arm (`--base`).\n\nThe largest page holds 69,000 rows where #4781's held 2.9 million. That\nis enough for a walk of every panel on each tab switch (#5996) to fit an\nexponent in Chromium, and it keeps the daily run short (below). The text\nis Python rather than #4781's Markdown, because Python's syntax colour\npaints most words, and the colour a closed tab keeps is what `browse`\nreads.\n\nThe sources are set through the fixture's data companion\n(`page.data.json`, which `prepare_page` sets with `leaf data set`), so\neach arm builds the page with its own Leaf. `Collection` gains `data`\nfor it, which `server_paths.build` also sets in process.\n\n## The inputs\n\n| Input | What it does | Fix it watches |\n|---|---|---|\n| `data` | the agent's `leaf data set` changes the first line of the\nshown document's source; `painted` is the frame that draws the new line\n| #5992 |\n| `reveal` | a click opens the second tab, then the third, neither\nopened before | #5996 |\n| `search` | the first `/`, which opens page search | #5999 |\n| `matches` | type `value`, which every line holds, into page search,\nuntil the count is final | none yet |\n| `browse` | put away page search, open every closed tab, then turn the\nwheel a run's height down and up the last one's listing, 16 steps |\nclosed tabs keep their colour ranges (still on main; #6035) |\n\nThey run in that order, so `search` and `matches` read the page before\n`browse` has opened every tab, whose kept colour every later input would\nmeet. They need the page's own ids (`#docs #d0[source]`) and find the\nother tabs and documents by them. Each finds what it acts on through\n`page.evaluate`, never a locator, since a Playwright locator walks every\nelement of the page for each query. `holds`, which decides whether a\npage has what an input needs, now asks the document with `querySelector`\nfor the same reason. `painted.js` gains three facts: `shows` (an element\nis drawn and holds some words), `searching` (page search's field holds\nthe caret) and `searched` (its count is final). `BenchPage.written`\ntakes the file a command writes, here the source's file rather than the\nlog.\n\n## What the marks hold\n\n`held` now covers the requests and bytes any input causes, the size of\nthe answer to each of its POSTs (`<input> event KB`) included, besides\nthe CPU of an input the browser answers alone: root `AGENTS.md`,\n\"Responsiveness\", holds an input's work to what it changes. Without it,\n#5992's cost, every source sent to the tab after a write to one, fits\nexponent 1.08 with no mark, since an agent's write may grow with the\npage. An input whose result is the whole page is exempt, through a new\n`Input.whole`: `revision` and `stamp`, which carry the new document, and\n`matches`. A held count's noise floor is a quarter of its own reading on\nthe BASE page and at least one, where every count's was a fixed 10 KB or\none request.\n\nRe-judged under main's rules and this branch's, the nine daily reports\nof 11-06 to 11-14 differ in one reading: `asks` `comment event KB`, 4.9,\n8.1, 11.9 and 19.6 KB across the sizes in the six reports of 11-06 to\n11-11, now marked at 1.08. Those reports showed it with no mark; it\nreads level from 11-12 on. On this page's runs the only differences are\n`matches`, which `whole` lets grow, and `data KB` with #5992 reverted.\n\n## Evidence\n\nAll on this Mac (M5 Max, 18 cores, load average 3–21 from other\nsessions), `uv run leaf-dev bench documents --sizes 64,128,256 …`.\n\nCurrent main, Chromium, the daily job's command (`--rounds 2 --input\ndata --input reveal --input search --input matches --input browse`), 266\ns:\n\n```\n                            8         64        128        256   exponent\nelements               6435.0    20988.0    37620.0    70884.0         - \nload cpu ms             200.0      242.8      299.5      510.5      1.43 \ndata cpu ms              23.1       21.3       25.5       30.7         - \nreveal cpu ms            46.0       42.0       43.9       47.1         - \nsearch cpu ms            18.3       17.3       18.4       19.7         - \nmatches cpu ms          290.5      718.7     1271.1     2328.5      1.13 \nbrowse cpu ms            15.4       19.5       25.4       28.0      0.81!\ndata painted ms         133.5       99.9       68.6       99.5         - \ndata requests             1.0        1.0        1.0        1.0         - \ndata KB                  82.6       82.6       82.6       82.6         - \nreveal painted ms        37.2       33.5       34.8       36.1         - \nreveal requests           0.0        0.0        0.0        0.0         - \nreveal KB                 0.0        0.0        0.0        0.0         - \n```\n\nCurrent main, Firefox, the first commit's page and input order with\n`--browser firefox`:\n\n```\n                         8         64        128        256   exponent\nelements            4351.0    18904.0    35536.0    68800.0         - \nload cpu ms          344.8      521.9      557.5      917.8      0.85 \ndata cpu ms           40.6       56.2       43.4       52.0         - \nreveal cpu ms         73.5       78.3       65.0       71.7         - \nbrowse cpu ms         43.9       51.4       54.6       68.1         - \nsearch cpu ms         37.5       61.3       40.8       48.5     -0.56 \nmatches cpu ms        98.3      115.0      201.3      287.1      0.87 \n```\n\nWhat main shows, with a V8 profile of each growing input from\n`--profile`, which lists the functions whose time grew past the input's\nlimit from the smallest page to the largest:\n\n- **`browse`, 0.81 `!` in Chromium**, and 0.96 and 1.04 in two runs of\n`browse` alone. A closed tab keeps the colour ranges of the runs it last\nshowed (896 a tab here), and each run a step colours rebuilds highlights\nholding every opened tab's ranges. The profile names `unpaint` and\n`follow` (`lf-text-document.js`), 3 to 40–45 ms. This is the cost\n#5996's body left unmeasured, which #6035 removes: with its change,\nreview read `browse` level. Firefox grows too (44 to 68 ms), but under\nthe noise floor in one of two runs.\n- **`load cpu`**, 1.43 here and between 1.02 and 1.71 across seven runs\non main, above 1.5 in two. The profile names an anonymous function at\n`addressable-names.js:187`, `headingsIn`'s query of every heading under\nan element, growing from 1 to 126 ms (exponent 1.54). Read from the\ncode, not confirmed: each document's first draw may start a new page\nreading, whose heading queries walk the whole page again.\n- `matches` grows at 1.13 in Chromium and 0.87 in Firefox, within its\nlimit as a `whole` input. Chromium's 2.3 s at 34 documents against\nFirefox's 0.29 s is #5999's note that a match's visibility read styles\neach run it lies in.\n- `search`, `data` and `reveal` stay level in both engines. In the first\ncommit `search` ran after `browse` and grew with the tabs `browse` left\ncoloured (0.79 `!`); run before it, it reads 17 to 20 ms.\n\nEach fix reverted in the working tree (`git revert --no-commit`), with\n`--base HEAD` for main beside it. The #5992 and #5999 rows are from the\nfirst commit's page, which held one document fewer:\n\n- **#5992**, Chromium: `data KB` goes 164, 736, 1,398, 2,722 KB with the\nfix reverted, exponent 1.08 `!`; main reads 82.6 KB at every size.\n- **#5996**, Chromium, two rounds, this head's page and `reveal`:\n`reveal cpu` goes 48, 50, 63, 84 ms with the fix reverted, exponent 1.25\n`!`; main reads 48, 43, 51, 49 ms. On the first commit's page, whose\n`reveal` reopened the first tab for its second sample, the revert read\n1.77 `!`. In Firefox the revert raises `reveal cpu` to 210–290 ms at\nevery size from 60–90 ms, level rather than growing, since the Firefox\nhalf of #5996 (the fold rule) scaled with the opened document's length,\nwhich this page holds fixed.\n- **#5999**, Firefox, two rounds: `search cpu` goes 45, 83, 92, 165 ms\nwith the fix reverted, exponent 0.82 `!`; main reads 26, 30, 28, 24 ms.\n\n## CI time\n\nThe daily job measures `documents` in a step of its own after the\ndefault pages, with only these five inputs, since the `document` page's\ntext already grows under every other input. The step runs after a failed\none, and the readings to chart are collected once both have run, so one\npage's failure keeps the other's chart. Its table goes to\n`documents.txt` in the `bench-report` artifact, which Tend's benchmark\nreview (`.claude/skills/running-tend/SKILL.md`) now names beside the\nbrowser and server tables. The command took 266–284 s here. To scale it\nto the runner: the `rows` page with the daily job's arguments took 397 s\nhere and 7.5 minutes on the runner on 2026-11-14, a ratio of 1.13, while\nthe runner's load CPU is 2.2 times this Mac's. So the job should grow by\nbetween about 5 and 10.5 minutes, nearer the first, since most of a run\nis waiting rather than CPU.\n\n## Not verified\n\n- The runner's time for the new step, which the first daily run's step\ntimings will show.\n- Firefox on CI. The Firefox clock (`ContentClock`) reads macOS's thread\ntimes, so the daily job reads Chromium only, and a Firefox-only cost\nsuch as #5999's shows only in a local run.\n- WebKit.\n\nNo `dev/tests` smoke test: the bench has none, and each input ran here\nin both engines at four sizes.\n\n## Calls Max may reverse\n\n- `held` covering requests and bytes, with `Input.whole` to exempt a\nrevision and a search.\n- The CI step's input list, rather than every input on this page.\n- Python content, 2,048 lines a document and `2 + n/8` documents.\n- `browse`'s 16 steps, which over two runs fitted 0.96 and 1.04 where\nthree runs of 8 fitted 0.49 to 0.75.\n\nPart of #5194.",
          "timestamp": "2026-11-15T10:38:39Z",
          "url": "https://github.com/max-sixty/leaf/commit/f20c08b730013f354f568fb2cb794c58a119056e"
        },
        "date": 1794743867531,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "documents: load cpu",
            "value": 783.01,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 72.83,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 113.89,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 47.82,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 2165.13,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 47.61,
            "unit": "ms"
          },
          {
            "name": "asks: load cpu",
            "value": 1418.65,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 42.44,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 10.7,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 28.14,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 41.74,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.31,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.96,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 328.01,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 309.2,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 89.97,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 132.17,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 191.1,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 85.95,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 78.39,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 24.61,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 69.15,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 195.4,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 89.5,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 618.42,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 54.6,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 15.33,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 37.71,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 47.55,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 10.21,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.25,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 125.63,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 140.63,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 69.45,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 236.81,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 125.61,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 119.84,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 45.68,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 53.6,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 198.5,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 91.5,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 481.78,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 29.76,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.39,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 24.97,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 32.05,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.58,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.39,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 74.13,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 72.87,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 64.32,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 174.39,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 79.77,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 70.92,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 19.54,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.65,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 189.5,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 76.7,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 496.91,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 29.95,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 9.87,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 24.4,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 42.42,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 3.18,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.78,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 88.17,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 88.14,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 51.61,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 178.13,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 87.99,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 60.61,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 18.49,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 33.35,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 171.4,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 89.5,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 682.99,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 53.35,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 11.1,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 22.16,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 60.57,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 3.49,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 4.22,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 121.13,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 114.82,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 71.03,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 233.51,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 106.89,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 84.95,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 24.36,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 69.8,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 219.5,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 95,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "1740bb536f99b592c4f947a334a1a87f64b172cb",
          "message": "Name every widget by the markup it opens with, and retire x-name (#6088)\n\nCloses #5595\n\nEvery element Leaf names now takes its name from markup it opens with,\nas a section is named by its heading: a tab, a part, a board column, a\nsample, a pane, a text document, a worktree, a playground control,\nchoice and preset, a timeline run, lane and event, and a trace with its\nbookmarks. The registry's `x-name` key is gone, with the `label`\nattributes it pointed at, the `$attributes` entry that kept `label` as a\nname on every widget (`NAME_ATTRIBUTE`), and the `summary` attribute of\ntabs and parts.\n\n```html\n<lf-part id=\"part-readme\">\n  <header>\n    <strong><code>README.md</code></strong>\n    <p><span class=\"added\">+120</span> <span class=\"removed\">−45</span> lines</p>\n  </header>\n  <article class=\"layout-column\">…</article>\n</lf-part>\n```\n\nThe list of parts shows `README.md` in code type over the coloured\ndiffstat.\n\n## The rule and where it lives\n\nAn element's name is its leading title: a leading `<summary>`, heading\nor `<strong>`, looked for inside a leading `<header>` or `<hgroup>` too.\nThe rule already named sections, disclosures and titled members, and now\nnames widgets.\n\nA widget that draws, moves or hides its name takes it only where it\nopens the widget: the title, or the `<header>` or `<hgroup>` holding it,\nis the widget's first element. A quoted sample whose heading follows its\nfirst paragraph keeps the heading where it stands, and a tab whose\nheading follows a paragraph is unnamed, which `page check` refuses.\nWhere a name is only read, as a section's heading after an eyebrow or an\noption's title after its chips, it may follow those elements, as on\nmain: requiring it to open them too would have unnamed 41 options, 66\nsections and 39 list items in the corpus.\n\nEach runtime states the rule once:\n\n- **Browser**: `leading-title.js`. Packages get one reader,\n`openingTitle` (`portable-api.js`, and through it `widget-api.js`),\nwhich returns the name an element opens with as `{title, holder}`, or\nnull: the title naming it, and the holder, its first element, which is\nthat title or the `<header>` or `<hgroup>` around it. The board, tabs,\ntext document, worktree, playground, timeline and version diff read\nnames through it, and a widget draws, moves or hides the holder.\n`leadingTitle`, which reads past an eyebrow or an option's chips, stays\ninternal to the runtime. `addressable-names.js` reads the name's words\nas the author wrote them (`addressableName`) and copies a node's markup\nwithout ids or generated words for a surface that shows a name away from\nits element (`echoCopy`).\n- **Python**: `gesture_words.leading_title_node`, `leading_title` and\n`leading_title_holder`. `tests/name_cases.json` holds both runtimes to\nthe same names and the same holders.\n- **CSS**: one selector, `:first-child:is(summary, h1, h2, h3, h4, h5,\nh6, strong, header, hgroup)`, the holder `openingTitle` returns. CSS\ncan't see text, so it also matches a title that loose text precedes, as\n`strong:first-child` did on main.\n\n## How each widget shows its name\n\n- **Tab strip along a row** shows only each panel's name, so the panel\nkeeps its `<strong>` or `<header>` as the eyebrow over its first\nheading, in the reading theme's `.eyebrow` face, and the block under the\neyebrow takes the panel's top edge as the first block would. The tab's\ncopy is an echo (`says: \"echo\"`), so a comment on the name anchors in\nthe panel. A panel named by a heading keeps the heading as it is.\n- **Side list and a page's parts** show the name with the summary under\nit, so on screen the panel hides its name and the list's copy is the\npage speaking (`says: true`): page search finds the name in the list and\na comment on it anchors there. On paper the list is gone and each item\nprints under its name. A side list reserves a summary's line before\nupgrade from a panel's header, so a phone's row strip keeps its height\nwhen the module draws.\n- **Column, sample, pane, text document, worktree**: the authored name\nstands where the widget draws one. A text document's name heads its\nframe and names its figure. A worktree's `<strong>` stands in its row's\nroom from first paint, before the module slots it into the row. A pane's\nregion is named by its header's title unless its author gave it an\n`aria-label`.\n- **Playground control, choice and preset**: the name stays the\nelement's first child, hidden once the playground draws, and the view\ndraws a copy as the radio's label or on the preset's button. The\nplayground refuses a name holding a link, a control or a widget, which\nthe copy would nest inside that control. Its list of such tags and page\ncheck's are held together by `tests/nested_name_cases.json`, which both\nruntimes answer.\n- **Code block, chart, draft, diagram, diff**: a widget that draws its\nown content keeps the name it opens with over what it draws. The four\nlight-DOM modules put the holder back first when they replace their\nchildren, and `shadowStage`, the runtime's helper for a shadow-DOM\nwidget, keeps it in the light tree and slots it alone at the top of the\nstage, which covers the diff, the file tree and the file editor.\n- **Places that take only text** read `addressableName`: every tab's and\npane's `aria-label`, a thread card's heading, the timeline's chart\nlabels, the trace chooser and the board's announcements. Each panel is\nlabelled by its tab.\n\n## Checks\n\n- Under `x-content: members` and `data`, a widget may open with the\nelement its name stands in, a title or a `<header>` holding one, before\nits members or its `<pre>`. A `<header>` with no title names nothing and\nstays a stray member. Which widgets take a name is what their modules\nkeep: `page check --render` reports a name a module drew over\n(`dropped-name`), so a package's module that drops one hears it, with no\nper-widget key.\n- A revision that renames a tab, a part or a pane replaces the widget,\nas one that changed its `label` did: a members-patched widget's shell\nholds its own opening name and each member's whole.\n- `page check` refuses a view whose name doesn't open it\n(`unnamed-view`), and a link, control or widget in a view's header,\nwhich its tab, a control, copies (`interactive-name`). Another widget's\nname is drawn in place or read as words, so a question's heading or an\noption's title may link a pull request.\n- `x-says` is a list of attribute names, each said after the element's\nwords. Its `before` edge served only the column and sample labels this\nchange retires.\n\n## Evidence\n\n- **Corpus**: all 57 pages under `examples/`, `examples/developer/`,\n`docs/` and `tests/fixtures/pages/` build and pass `leaf page check`.\n- **Tests**: `pnpm run test:runtime` 992 passed; `pnpm run\ncheck:browser` clean; the touched model tests (959) pass; 191 browser\nand journey tests across the tab, document, workspace, playground,\nsample and version-diff files, the worktree rows, the pane names, the\nanchors selections, and the four tests CI failed on the first head pass.\n- **New tests**: a comment on a side list's name anchors on the list's\ncopy and survives a revision (fails on `says: \"echo\"`); an author's\n`aria-label` names a pane (fails when the header always wins); a quoted\nsample's heading after its first paragraph stays a heading (fails on the\nlenient selector); a tab whose heading follows a paragraph is refused; a\nplayground refuses a link in a preset's name; a code block, a draft and\na diff keep and show the name they open with; a revision that renames a\ntab reaches its strip and one that renames a pane its region (both\nfailed before); the render gate reports a widget that draws over its\nname; a removal that empties a nameless box stands in it, the version\ndiff's `gapIn`, which kept no test once a tab keeps its name.\n- **A stale journey**: `test_render_shift_watch.py`, which this branch\nedits and so CI runs, expected a message head to say \"just now\"; since\n#6097 a head says its clock time, so the journey now advances days\n(\"Yesterday 22:10\", \"13 Nov 22:10\") and still holds the thread in place.\n- **Probes**: a printed queue (`alert-review`) shows each item's header\nunder its group, where main printed the group and label together; a\nnamed text document's figure reads as `figure \"Reviewed\"`.\n- **Page search** on the root parts (`root-parts`): Workbench 4,\nEvidence 6, Plan 7, as on main.\n- **Stills** (`leaf-dev stills --authored` against main; Chromium and\nFirefox light, Chromium dark): the side list and the root parts are\npixel-identical to main. Both text documents' caption bars match main in\nboth schemes. A worktree's first paint differs only by its name standing\nin the row's room, which main leaves empty, with its body where main's\nis (Chromium only, since Firefox can't hold the runtime). The gallery's\npage of parts gains the `README.md` part, in code type over +120 −45.\nEach horizontal tab panel shows its name as the eyebrow over its first\nheading, in the face of a section's eyebrow under it: the root tabs, the\ngallery and a boxed set. A printed queue (`printed-queue`, new) prints\neach item's group, then its name and summary, where main printed the\ngroup and name on one line. A quoted sample whose heading follows its\nfirst paragraph keeps the heading where main does (`leaf-dev probe`\npair).\n- **Evals** (Claude Code, paired base): every head sample (8) wrote each\nname as markup and passed `page check`; base wrote `label` attributes.\nRubric results, head vs base: queue 1/1 vs 1/1; presets 2/3 vs 3/3;\nparts 0/4 vs 3/4, every head sample choosing a `layout-sidebar` with a\ncontents outline, which the rubric then refused and accepts since #6111.\n\n## Calls Max may reverse\n\n- **The eyebrow takes a `<strong>` or `<header>` name only**; a heading\nthat names a panel stays a heading.\n- **`x-says` became a list** rather than a map whose only value is\n`after`.\n- **A text document's caption bar keeps the figure's ground**: code's\nunder a source capture, the page's under a preview's tabs. Dropping the\nground made a source capture's caption paper where main's is white.\n- **A widget draws only a name that opens it, and only where a widget\ndraws its name**; reading a name stays as lenient as main's, past an\neyebrow or an option's chips.\n- **Only a view's name is required** (`unnamed-view`); columns,\ncontrols, choices and events may go unnamed.\n- **`lf-event` and `lf-trace-bookmark` declare `x-content: members` with\nno members** to hold only a name.\n\n## Adds\n\n- `openingTitle` in `portable-api.js`, returning `{title, holder}`;\n`addressableName` and `echoCopy` in `widget-api.js`, documented in\n`module-reading.md`.\n- `tests/nested_name_cases.json`, which the validator's `nested_in` and\nthe playground's `nestedIn` both answer.\n- The findings `unnamed-view` and `interactive-name`; the content-model\nrule that admits a leading name; the playground's refusal of a name\nholding a control.\n- `slot=\"lf-worktree-name\"` on a worktree's authored name, and\n`slot=\"lf-name\"` on the name of a widget `shadowStage` stages; the\n`parts-list` and `printed-queue` stills states.\n- The render finding `dropped-name` (`droppedNames`,\n`render-checks/words.js`).\n\n## Not verified\n\n- Page search finds a worktree's name and its branch separately, but no\nquery spanning both, which it did when both were the row's generated\nwords.\n- Option labels, board card titles and the quiet word's seat still read\n`:scope > strong`, a lookup that predates `x-name` and agrees with the\nrule wherever no text precedes the title.\n-\n`tests/journeys/margin/test_card_placement.py::test_the_shipped_long_thread_keeps_the_margin_and_its_height`\nfails here with a 320 px card where it asks for 379: #5991, on main,\nmade a card slim at 320 px until a message stands tall and left this\nassertion as it was. It fails without this branch's thread-card change\ntoo.",
          "timestamp": "2026-11-16T10:35:01Z",
          "url": "https://github.com/max-sixty/leaf/commit/1740bb536f99b592c4f947a334a1a87f64b172cb"
        },
        "date": 1794831010541,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "documents: load cpu",
            "value": 823.03,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 50.17,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 80.92,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 164.65,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 119.69,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 113.71,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 43.34,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 2014.06,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 39.6,
            "unit": "ms"
          },
          {
            "name": "asks: load cpu",
            "value": 1502.54,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 43.11,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 14.08,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 41.52,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 32.64,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.81,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 2.36,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 483.43,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 151.72,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 284.55,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 284.07,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 273.05,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 77.24,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 100.88,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 176.06,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 122.55,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 80.08,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 25.93,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 65.65,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 186.2,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 108.8,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 612.61,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 53.36,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 18.5,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 37.12,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 39.1,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 10.81,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.1,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 62.06,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 80.37,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 157.27,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 116.39,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 106.73,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 67.26,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 208.77,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 122.19,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 97.72,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 45.67,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 39.45,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 178.5,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 104.7,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 464.27,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 30.51,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 11.93,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 21.81,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 28.81,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.42,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.71,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 88.05,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 42.44,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 61.25,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 72.55,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 87.56,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 57.16,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 185.18,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 77.14,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 68.58,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 20.26,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 33.05,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 179.2,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 74.8,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 491.55,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 28.55,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 12.32,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 25.29,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 38.84,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 3.41,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 1.07,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 46.85,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 42.66,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 63.75,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 75.52,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 75.26,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 63.98,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 184.52,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 104.47,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 65.65,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 19.95,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 37.5,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 173.6,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 90.2,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 711.7,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 52.94,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 13.07,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 22.78,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 54.68,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 3.72,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 4.69,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 94.31,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 67.99,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 94.46,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 98.15,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 102.33,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 71.13,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 274.27,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 141.62,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 92.97,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 21.94,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 55.3,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 185.1,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 125.9,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "2aabb5436560c7427f26cf75acac3e8199080bc8",
          "message": "fix: restore a drag's passage when it is released over the floating panel (#6288)\n\nReleasing a drag over the floating panel's thread quote stored\neverything from the press to the page's end as the passage. The guard\nthat restores a drag's in-document range reads where the browser put the\nselection's far end (`leftThePage`). Over the layer's quote, Chrome\nleaves that end on the page's last words, which reads as still inside\nthe document. So the runaway range was both remembered as \"what the drag\nheld\" and kept at release. The press now records whether the hand last\nmoved over page words (`away`, set on `pointermove` with the same\n`pageWords` reading the press begins with). The remembered range stops\ngrowing once the hand leaves, and a release with the hand away restores\nit. ⌘A still never reaches this path.\n\n`test_a_drag_that_overshoots_the_layer_is_not_a_passage` fails on main\n(4384 characters stored against 684 covered) and passes with this\nchange. #6254 did not cause the failure; its CSS moved the panel's quote\n10px. Before that, the test's first leg already ended on the quote, so\nits `covered` reading was itself the 4434-character runaway, and the\nassertion passed without exercising the guard. With the panel's scroll\npadding forced to 0, the drag covers 8 characters and the release now\nrestores exactly that passage.\n\nThe test still doesn't drag sideways: the root's `scroll-padding-bottom`\nmakes Chromium autoscroll the page during the drag, so the in-document\nrange it restores spans paragraphs 9–16. That cause is a tradeoff\nagainst the panel's landing clearance, filed as #6287.\n\nRan the focused selection and drag tests in `test_render_anchors.py`,\n`controls/test_covering.py`, `test_render_aim.py`,\n`test_render_widgets.py`, `drafts/test_comment_targets.py`,\n`controls/test_press_away.py`, `test_render_reactions.py` and\n`test_render_formulas.py` (85 passed), plus `pnpm run test:runtime`\n(1007 passed) and `pnpm run check`.\n\nCloses #6286 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-17T10:04:54Z",
          "url": "https://github.com/max-sixty/leaf/commit/2aabb5436560c7427f26cf75acac3e8199080bc8"
        },
        "date": 1794916932248,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1024.72,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 34.23,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 10.88,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 22.19,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 24.53,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 4.6,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.43,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 4.02,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 221.86,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 85.6,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 180.17,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 138.91,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 133.94,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 55.28,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 74.78,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 129.34,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 79.41,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 53.45,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 21.71,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 54.5,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 160,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 88.6,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 494.39,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 46.76,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 16.81,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 31.99,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 34.72,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 8.45,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.12,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 8.89,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 49.87,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 59.11,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 101.88,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 82.6,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 70.3,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 61.85,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 184.91,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 110.46,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 98.25,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 40.88,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 44.2,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 336.73,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 35.75,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 172.7,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 84.1,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 377.33,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 24.67,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.47,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 17.19,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 23.33,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.31,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 3.32,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 6.82,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 61.93,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 28.58,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 42.4,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 63.74,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 49.23,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 49.84,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 148.66,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 61.85,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 47.25,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 18.19,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.4,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 143.9,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 71.7,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 390.55,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 23.19,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 11.01,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 22.69,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 30.68,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 3.26,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 1.11,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 5.02,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 38.33,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 28.61,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 47.38,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 52.84,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 54.25,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 50.53,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 155.47,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 68.62,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 50.91,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 22.03,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 48.7,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 159.1,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 78.3,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 517.92,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 41.43,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 10.08,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 19.43,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 40.38,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 4.35,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 4.73,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 7.52,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 79.03,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 45.69,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 71.03,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 81.43,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 85.96,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 52.8,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 189.09,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 77.33,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 91.25,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 26.11,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 48.3,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 165.6,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 91.4,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 623.77,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 37.05,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 13.43,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 33.64,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 89.93,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 56.71,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 90.23,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 90.78,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 92.18,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 36.22,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1472.42,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 31.91,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "8afbebff48f78a211546aca490166a15619bc76b",
          "message": "Say what holds now in hook, activity and fork docstrings, and drop fork eval keys nothing reads (#6360)\n\nComment, docstring and eval-data corrections from the nightly sweep, so\ntext in the tree says what holds now (root AGENTS.md, \"Where\ninstructions live\"). No behavior changes.\n\n`hooks.cmd_pages` keeps its two rules (a newer Leaf reads an older\nfollower's lane as no one's, and a follower whose module isn't this\nLeaf's keeps nothing back) and points at `activity.STARTING_GRACE`\ninstead of a 30 s hold that no longer exists. The dated incidents behind\nthem move to the commit message, as do the measurements that settled\n`STARTING_GRACE`.\n\nThe `summary_fork` header now states the decision and its reason without\ntelling its history. The `fork_eval` header and `evals/README.md` now\nname the summary fork, which the executor already runs\n(`evals/summary-fork`).\n\nStale references fixed: `events.summary_range` now points at\n`thread_context.summary_hint`, the `agent_state` header describes a\nthread's holder as `holding.holder` names it (main thread, line turn or\nworking fork, with whether that turn runs, closed or lapsed), and the\nworker cites `inference.CODEX_MODEL` instead of the nonexistent\n`thread_titles.CODEX_TITLE_MODEL`.\n\n`evals/workflows/fork_eval.yaml` loses the top-level `thread:` key on\nten line-fork cases. `fork_eval` takes the thread from KEEP's output,\nand a grep finds no reader of `scenario[\"thread\"]`.\n\nChecks run: ruff check and format on the touched Python, and\n`dev/tests/test_evals.py -k \"fork or case or catalog\"` (the fork replay\ncases and the catalog build), which passed.\n\n---------\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-18T08:44:24Z",
          "url": "https://github.com/max-sixty/leaf/commit/8afbebff48f78a211546aca490166a15619bc76b"
        },
        "date": 1795003742773,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1302.6,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 37.19,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 12.3,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 23.66,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 37.21,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 52.76,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.27,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 3.92,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 299.47,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 124.2,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 225.73,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 180.85,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 156.2,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 65.31,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 99.9,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 169.64,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 86.61,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 66.41,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 21.51,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 39.2,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 189.5,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 76.3,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 633.85,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 54.63,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 18.34,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 34.03,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 50.51,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 45.3,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 10.94,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.08,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 10.62,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 53.95,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 72.48,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 124.3,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 92.55,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 80.78,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 72.89,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 230.4,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 118.01,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 102.27,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 50.28,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 49.51,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 426.61,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 40.1,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 204,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 90.1,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 474.29,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 30.21,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 12.86,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 17.93,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 38.28,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 19.93,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.78,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.87,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 8.13,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 69.82,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 37.39,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 59.37,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 64.15,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 66.38,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 58.26,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 190.51,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 70.6,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 58.01,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 19.27,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.6,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 183.5,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 76.4,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 515.18,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 30.88,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 12.96,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 22.39,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 48.62,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 32.15,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 3.61,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.87,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 7.63,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 36.67,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 41.66,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 58.54,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 70.2,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 69.24,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 50.77,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 199.93,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 87.43,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 57.91,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 19.88,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 33.15,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 186,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 91.8,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 710,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 57.06,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 13.79,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 18.95,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 63.86,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 22.05,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 6.07,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 5.72,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 8.34,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 95.86,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 60.03,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 99.44,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 105.88,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 121.63,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 66.24,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 221.78,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 105.29,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 74.54,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 22.86,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 50.6,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 208.9,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 90.7,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 766.35,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 48.26,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 15.97,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 42.06,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 128.83,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 67.67,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 114.42,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 118.56,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 104.7,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 39.4,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1959.71,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 36.91,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "8512ab218640cdb7acf13797a83310debb56a3d4",
          "message": "fix: mark no line after a change that ends at the field's end (#6510)\n\nClearing a panel or comment field marked its only line as \"after the\nchange\", and that is what broke\n`test_an_explicit_target_does_not_overwrite_its_existing_draft` on\n`main`. #6476 added the mark (`data-lf-after`, `afterChange` in\n`field-editor.js`) so a removal's carry can split between the words\nbefore a removed line and the words after it. A change that ended at the\nfield's end still marked a line when that end fell at a line start. When\nthe field switches drafts, it clears and refills in a single task, so\nthe mark landed on the line and came off again. The write watch then\nfailed the test at teardown with `unchanged write: data-lf-after on\ndiv.cm-line.lf-face-p …\nleaf-text.lf-ui.lf-response-control.lf-fab-input` ([run\n44480242315](https://github.com/max-sixty/leaf/actions/runs/44480242315)).\nNo words follow a change that ends at the field's end, so the field now\nmarks no line there. Every other placement of the mark stays as #6476\nleft it.\n\nEvidence, run locally:\n\n- `test_an_explicit_target_does_not_overwrite_its_existing_draft` passes\non #6476's parent, errors at #6476 (`626ddc467`) and on `main`, and\npasses with this change.\n- #6476's own\n`test_a_line_removed_among_the_words_moves_only_what_layout_moved`\npasses in all six cases (panel, card and comment box, in Chromium and\nFirefox). The rest of `test_comment_targets.py` and `pnpm run\ntest:runtime` pass too.\n\nRefs #6418 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-19T10:01:27Z",
          "url": "https://github.com/max-sixty/leaf/commit/8512ab218640cdb7acf13797a83310debb56a3d4"
        },
        "date": 1795089586841,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 946.03,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 35.05,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 10.91,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 27.27,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 32.05,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 43.47,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 4.79,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.48,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 4.05,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 197.42,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 77.88,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 154.66,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 122.11,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 130.27,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 55.92,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 79.36,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 138.53,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 67.9,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 54.54,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 20.46,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 33.45,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 157.7,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 82.2,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 402.06,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 41.24,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 15.09,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 23.79,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 37.99,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 34.41,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 7.75,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.63,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 8.09,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 43.52,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 58.76,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 83.78,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 64.46,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 62.75,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 48.27,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 236.12,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 92.55,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 71.01,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 32.79,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 37.5,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 305.98,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 32.65,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 175.5,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 82.9,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 339.1,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 25.01,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.1,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 14.71,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 28.83,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 18.11,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.43,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.76,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 6.54,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 57.01,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 24.71,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 47.82,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 48.96,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 52.49,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 44.83,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 152.25,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 60.45,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 46.98,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 20.33,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 33.1,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 166.4,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 82.7,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 356.18,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 27.87,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 10.55,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 19.58,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 36.4,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 24.17,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 2.91,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.81,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 4.72,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 46.57,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 26.93,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 47.77,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 55.55,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 57.83,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 49.78,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 155.17,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 62.59,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 44.54,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 16.51,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 32.2,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 147,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 71.2,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 456.84,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 32.52,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 8.55,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 13.87,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 47.53,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 17.45,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 3.83,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 3.47,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 6.1,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 61.92,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 45.33,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 70.34,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 59.55,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 71.79,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 49.57,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 179.88,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 74.01,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 53.43,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 20.89,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 39.55,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 170.4,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 86.8,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 501.17,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 35.97,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 11.02,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 21.38,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 73.03,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 47.8,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 76.91,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 71.46,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 68.92,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 26.8,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1137.68,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 26.64,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "d714c2e603f1cf14e76f10153f30a4316c6024f8",
          "message": "Press the sent thread card's Resolve in place in the margin seats test (#6594)\n\n`test_a_pass_for_a_change_to_the_rows_seats_them_as_a_whole_pass_would`\nfails in two ways after a comment is sent from a selection. This PR\nremoves the more frequent one. `locator.click()` on the sent card's\nResolve makes Chromium scroll the document by about 444 px, even though\nResolve is already in view (y 844–872 in a 900 px window). The anchored\ncard follows that scroll a frame or two later. Playwright clicks the old\npoint, which by then is the page's heading or article, and that press\ndismisses the card. That matches the reported call log: \"article\nintercepts pointer events\", then \"element is inert\", then \"not visible\"\nuntil the timeout. The test now presses through `press_visible`\n(`tests/render_harness.py`), which exists for this Chromium behavior and\nclicks the control where it stands.\n\nUnder `leaf-dev suite flake <node> --cpu-throttle 8`, main failed 7/18\nand 5/16 copies with that signature. With this change, 3 of 18 copies\nstill fail, all at `press_visible`'s `to_be_in_viewport`, and none show\nthe scroll signature. Those three are the second failure mode, which\n#6591 keeps open. In some copies, the frame the comment box hands its\ncard at Send (`floating-response.js`, read from the field's\n`getBoundingClientRect()`) reads the box 297 px below where it paints,\nwith the same inline style, no running animation and the same `scrollY`.\nThe card adopts that offset (`comment-placement.js`, `initialHold`) and\nstands wholly below the window until a later scroll re-places it. That's\na runtime bug I haven't explained yet.\n\nThe issue's lead, `fitOpened` in #6557, is ruled out. Restoring its old\nunconditional `fitting = false` still failed 4/18.\n\nRefs #6591 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-20T08:54:59Z",
          "url": "https://github.com/max-sixty/leaf/commit/d714c2e603f1cf14e76f10153f30a4316c6024f8"
        },
        "date": 1795176235624,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1036.83,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 35.94,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 10.46,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 28.77,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 34.32,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 51.63,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 4.81,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.36,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 4,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 200.8,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 101.73,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 176.81,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 164.19,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 131.47,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 54.7,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 94.74,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 165.93,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 75.91,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 56.39,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 23.14,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 37.5,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 190.7,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 77.3,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 513.79,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 47.47,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 14.91,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 27.31,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 44.45,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 42.67,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 8.32,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.04,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 9,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 78.22,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 72.31,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 118.73,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 76.88,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 72.97,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 58.32,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 201.86,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 113.62,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 79.17,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 38.33,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 42.86,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 427.99,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 34.65,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 190.5,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 88.6,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 410.78,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 26.5,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.41,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 15.92,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 32,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 18.87,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.07,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.83,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 7.24,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 58.05,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 30.9,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 47.66,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 50.07,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 51.82,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 43.3,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 143.99,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 66.24,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 53.32,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 18.89,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.5,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 172.5,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 77.3,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 414.32,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 26.61,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 11.6,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 18.37,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 41,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 29.29,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 2.65,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.8,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 4.95,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 50.9,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 30.78,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 48.77,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 52.08,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 53.62,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 40.21,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 161.34,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 99.27,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 44.61,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 16.92,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 32.6,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 175.4,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 77.3,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 554.17,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 39.63,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 10.79,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 16.43,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 57.18,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 21.25,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 4.33,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 5.11,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 7.27,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 65.24,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 58.61,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 68.31,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 94.35,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 86.19,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 57.88,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 188.59,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 102.79,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 61.38,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 26.65,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 37.5,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 190.8,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 93.8,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 612.69,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 43.02,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 13.27,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 25.78,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 91.22,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 55,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 99.03,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 89.35,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 87.57,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 33.02,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1369.18,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 31.37,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "c72a8ad0319206a131c9ac549366a09224989090",
          "message": "test: read #6641's finding kinds in four browser tests (#6656)\n\n#6641 changed three things about findings without updating four browser\ntests outside the set it ran by node id. Those four failed in push run\n[44879949277](https://github.com/max-sixty/leaf/actions/runs/44879949277)\non `8faa6acf1`. This PR updates them to read the new finding kinds.\nProduct code is unchanged.\n\nThe three changes, all deliberate in #6641's audit:\n\n- A refusal's words now end with the guarantee it keeps.\n- `gate-failed` is now a not-read finding rather than a refusal: the\ngate counts as not run.\n- The new `ids-taken-by-events` check refuses an element id the log\nalready gives an event.\n\n| Test | What broke | Change |\n|---|---|---|\n| `test_browser_like_console_words_remain_console_diagnostics` |\n`str(problem)` now ends with \"(fails the check so that …)\" | compares\n`problem.said`, the console's words, which is what the test protects |\n| `test_an_async_reading_probe_is_refused_instead_of_awaited` |\n`.failures` keeps only refusing findings, so the probe's `gate-failed`\ndropped out | reads the unread findings and asserts the gate refused\nnothing; renamed `…_leaves_the_page_unread_instead_of_awaited` |\n| `test_a_rendering_turn_is_polled_from_the_driver` | same as above |\nsame as above |\n| `test_the_report_feed_reads_reports_by_typed_target` | the thread took\nthe widget's id `ag-wren` on purpose, so the test's later stamp was\nrefused | the thread is `c-wren`; a `{kind: 'thread', id: 'ag-wren'}`\ntarget still reads none of the widget's reports, and a bare id is still\nrefused |\n\nVerification: all four pass on the commit before #6641 (`67718fd12`).\nThey fail on `main` at `7abe4c3d9` with the same errors as the CI run,\nand pass on this branch.\n\nRefs #6655 — automated triage\n\nCo-authored-by: leaf-agent <leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-21T09:50:36Z",
          "url": "https://github.com/max-sixty/leaf/commit/c72a8ad0319206a131c9ac549366a09224989090"
        },
        "date": 1795262293747,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 915.51,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 34.44,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 8.92,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 28.22,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 29.98,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 45.8,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 3.66,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 0.99,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 2.71,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 162.76,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 103.17,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 154.73,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 119.22,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 126.37,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 51.91,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 87.34,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 133.58,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 75.93,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 56.36,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 19.13,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 31.05,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 152.7,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 79.3,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 466.28,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 45.15,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 13.09,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 24.93,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 39.49,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 39.04,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 6.69,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.82,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 7.61,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 79.78,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 66.5,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 111.38,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 68.35,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 66.24,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 51.43,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 176.33,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 164.81,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 71.8,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 32.05,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 39.93,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 352.43,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 34,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 184.7,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 74.3,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 367.15,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 24.67,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 9.07,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 15.23,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 30.09,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 18.56,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 1.97,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 3.21,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 6.74,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 57.9,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 29.54,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 56.39,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 47.35,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 48.87,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 40,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 172.14,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 59.65,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 48.39,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 16.38,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 31.05,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 161.7,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 61.7,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 376.05,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 23.88,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 10.43,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 16.99,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 37.21,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 27.25,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 2.65,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.74,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 5.14,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 48.32,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 30.04,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 47.04,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 48,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 50.61,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 44.61,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 143.95,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 67.05,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 45.03,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 15.93,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 31.45,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 147.2,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 75.6,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 480.16,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 34.49,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 9.46,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 16.08,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 49.76,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 20.29,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 3.54,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 4.03,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 7.02,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 57.92,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 57.42,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 77.69,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 72.49,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 71.93,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 48.84,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 171.24,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 91.05,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 56.37,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 19.06,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 34.5,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 164.9,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 90.7,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 542.14,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 41.6,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 10.27,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 20.41,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 84.84,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 50.58,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 86.87,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 70.91,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 76.02,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 31.54,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1150.03,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 27.66,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "d53e9994f4709e10feeee3fdb15b93b4e26cca10",
          "message": "fix: carry the comment box's frame through a saved-state handoff without the scroll lag (#6735)\n\nKeeps #6725's scroll compensation for Send, and stops the open comment\nbox from jumping when saved state moves what it's attached to. That jump\nturned `test_saved_widget_words_cannot_dismiss_an_unfinished_comment`\nred on main for three of its cases (`widget`, `revision`,\n`dragged-revision`) in [run\n44999105534](https://github.com/max-sixty/leaf/actions/runs/44999105534).\n\n#6725 added `floatingPlacement.lag()`, the comment box's client\nrectangle minus where its last placement stands it, measured from the\nanchor's box read now. `fabFrameAt` subtracts it so a Send in the task\nthat scrolled the page opens its card where the box paints. `fabFrameAt`\nhas a second caller, though: the handoff in `placeFab`, which adopts the\nseated editor's frame when saved state moves the box's attachment from\nquoted words to their subject. There the anchor moved because its\ncontent changed, not because of a scroll, so `lag()` counted that move\nas lag and the box jumped (247 px in the `widget` case) while the user\nwas writing.\n\n**The change** (net against `main`, one file): the frame computation now\ntakes the lag to subtract. `fabFrameAt`, which Send reads through the\nexported `frame`, still passes `lag()`. The handoff in `placeFab` passes\nzero and adopts the frame as its rectangles read, as it did before\n#6725. Both of #6725's behaviors and its regression test stay.\n\n**Verification** on the head `cf813f0fa`:\n- `test_saved_widget_words_cannot_dismiss_an_unfinished_comment` (all\nsix cases) and\n`test_a_send_in_the_task_that_scrolls_the_page_opens_the_card_where_the_box_stood`\npass: 7 passed.\n- With `fabFrameAt` also passing zero, the Send test fails with the card\n120 px off, which is the injected scroll. So the test still guards the\nSend path.\n- `pnpm run check:browser` passes.\n\nCloses #6591. The previous commit on this branch reopened it while the\nbranch reverted #6725; with #6725 kept, its second failure mode stays\nfixed.\n\nRefs #6734\n\n---------\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-22T10:23:11Z",
          "url": "https://github.com/max-sixty/leaf/commit/d53e9994f4709e10feeee3fdb15b93b4e26cca10"
        },
        "date": 1795348974502,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 992.19,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 36.4,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 11.92,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 21.23,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 34.71,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 51.85,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 4.65,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.31,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 3.92,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 209.57,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 94.85,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 183.19,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 136.74,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 123.76,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 54.25,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 98.58,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 147.98,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 88.24,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 97.99,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 29.15,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 38.45,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 160.2,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 78,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 480.15,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 46.69,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 16.07,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 28.93,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 46.67,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 42.67,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 7.95,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.91,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 8.77,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 75.52,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 71.77,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 128.67,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 71.07,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 69.69,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 58.33,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 195.31,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 119.86,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 114.27,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 45.1,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 46.11,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 391.59,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 38.65,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 210.5,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 93.2,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 376.24,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 25.67,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 11.97,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 14.87,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 35.21,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 18.97,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 1.95,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.66,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 7.13,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 67.2,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 34.03,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 50.14,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 50.69,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 55.67,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 38.75,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 147.55,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 70.43,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 86.99,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 23.63,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 31.9,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 160.9,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 81,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 394.22,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 25.22,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 11.78,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 17.15,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 41.92,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 26.5,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 2.46,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.58,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 4.81,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 41,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 26.38,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 50.05,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 48.52,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 52.1,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 44.42,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 148.83,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 77.7,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 88.53,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 22.36,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 32.9,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 157.8,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 89.2,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 534.68,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 40.7,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 11.82,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 16.5,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 58.43,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 21.32,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 4.74,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 4.24,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 7.06,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 63.01,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 60.44,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 73.95,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 91,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 83.19,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 50.82,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 197.55,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 103.81,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 106.26,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 27.6,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 36.75,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 186.8,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 97.6,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 618.59,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 42.11,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 13.09,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 25.9,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 89.9,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 54.38,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 96.81,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 87.45,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 83.02,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 33.09,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1314.67,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 28.97,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "c8ab9ec1df44f4bcb76df080159d478d04e67493",
          "message": "fix: strip the bootstrap's marks from failed requests' frames and order the missed stage after the page's reports (#6861)\n\nThe page-code reading (`src/leaf/render_gate/page_code.py`) reported two\nfacts in a form that depended on timing. On macOS runners both came out\nwrong often enough to fail\n`test_plain_check_reports_page_request_failures_but_ignores_optional_assets`,\nthe recovered-frame failure in #6767:\n\n- **A failed request's frame kept the bootstrap's marks.** A failure can\nreach the checker before the bootstrap's address rewrite does. When it\ndid, the image 404 named its frame\n`…/v1.html?t=test-page-key&_leaf-recovered`, with the host key the\nbootstrap strips from the address bar, and the render check's reading\ndisagreed with `run_page_code`'s. Each failure still takes its frame's\naddress when it arrives, as it did before, and `frame_address` now\nremoves the marks `bootstrap.js` removes and spells the query left as\nthe bootstrap's `URLSearchParams` does, so a marked and a rewritten\naddress read the same. Those marks are `ADDRESS_MARKS` in\n`render_checks.py`, and a test holds them to the bootstrap's list. Model\ntests cover a marked address, its rewritten spelling, and a navigation\nbetween two failures.\n- **The missed stage could come before the runtime's report.**\n`findings` appended `not-ready` before waiting for the runtime's report,\nand the report can reach the console during that wait, so the report\nsometimes followed the stage. The stage now joins the reports after the\nwait, which is the order the findings' docstring states. A wait that\nraises still leaves the stage in `reports` for `run_page_code`'s error\npath.\n\nVerified with `ci` dispatches of 54 copies of the test on the\n`test-macos` runner:\n\n- Current `main` failed 8 of 54, every one on the recovered frame ([run\n45127377819](https://github.com/max-sixty/leaf/actions/runs/45127377819)).\n- With only the frame change, 2 of 54 failed, both on the stage order\n([run\n45127381246](https://github.com/max-sixty/leaf/actions/runs/45127381246)).\n- This head passed 54 of 54 ([run\n45151463262](https://github.com/max-sixty/leaf/actions/runs/45151463262)).\n\nThe PR's `test` job fails only\n`test_every_skill_file_reads_in_one_command`, on\n`skills/leaf/references/module-input.md` at 30002 bytes; this diff\ndoesn't touch that file, `main`'s own push run fails the same way ([run\n45133210016](https://github.com/max-sixty/leaf/actions/runs/45133210016)),\nand #6826 fixes it. Locally, the test, its Firefox sibling,\n`tests/model/test_render_gate.py`, and the other `run_page_code` and\nrender-check page-code consumers pass.\n\n#6767 also tracks a Firefox wheel defect in `keepFoot` and the\nsmooth-revision-above Firefox case, which this leaves open.\n\nRefs #6767 — automated triage\n\n---------\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>\nCo-authored-by: Claude <noreply@anthropic.com>",
          "timestamp": "2026-11-23T10:09:05Z",
          "url": "https://github.com/max-sixty/leaf/commit/c8ab9ec1df44f4bcb76df080159d478d04e67493"
        },
        "date": 1795436024734,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1374.9,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 43.42,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 13.4,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 34.31,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 40.87,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 52.57,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 6.25,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 2.19,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 13.89,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 348.64,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 141.37,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 245.92,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 206.63,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 180.03,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 74.29,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 105.85,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 168.59,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 107.2,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 107.97,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 33.03,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 49.65,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 195.6,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 100.7,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 681.01,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 64.54,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 19.68,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 39.54,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 45.81,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 56.3,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 12.45,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.32,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 11.39,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 67.65,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 100.52,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 141.84,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 121.26,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 98.94,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 81.95,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 236.28,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 140.8,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 130.19,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 60.57,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 60.76,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 566.07,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 42.15,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 227,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 110.6,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 518.64,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 33.27,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 13.89,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 20.58,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 32.41,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 19.76,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.96,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 3.61,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 9.06,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 71.82,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 42.46,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 56.13,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 69.56,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 73.5,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 53.26,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 195.67,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 87.3,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 102.49,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 28.61,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 46,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 187.9,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 87.6,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 537.19,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 35.28,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 14.75,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 25.53,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 46.77,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 35.76,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 5.2,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.94,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 6.56,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 39.3,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 40.47,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 60.93,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 70.44,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 71.27,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 55.09,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 191.23,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 125.91,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 96.05,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 27.74,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 35.8,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 186.8,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 104.3,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 801.18,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 55.38,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 14.22,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 22.6,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 58.69,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 29.11,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 6.03,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 5.41,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 9.36,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 105.95,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 67.29,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 90.86,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 107.01,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 113.54,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 74.01,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 298.77,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 122.81,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 126.26,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 35.48,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 69,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 256.7,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 130.2,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 875,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 61.06,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 18.6,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 38.63,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 128.01,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 79.17,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 132.74,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 127.39,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 127.53,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 48.74,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 2028.3,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 43.16,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "e7d5808f3b0ce639888c4e1befa3a6cd3b34b6a1",
          "message": "Move el and rove into the library, and write Leaf's text field by its tag (#6998)\n\nOne step of the package-interface redesign (step six, group `lib-dom`):\nshared web code leaves the package API for the library, and a widget\nwrites Leaf's text field by its tag. `el` moves to `lib/elements.js` and\n`rove` to `lib/roving.js`, since neither reads anything of Leaf's. A\nwidget builds its text box as `offer(\"leaf-text\")`, the tag the options\npackage's CSS already writes, in place of the `TEXT_FIELD` constant; the\nruntime keeps the constant for its own readers. The package API goes\nfrom 112 names to 109.\n\nTo weigh:\n\n- **Left: the three child-list helpers.** `setChildren`, `setChildLists`\nand `setRenderedChildren` each place nodes through `move` (dom-move.js),\nwhich keeps focus in a moved node, and `setChildLists` also puts the\npage's selection back through dom-move.js. `move` stays Leaf's, so they\nstay with it; dom-children.js's header now says why it is not library\ncode.\n- **Pages.** A page's own widget importing `el` or `rove` from\n`widget-api.js` fails to load until its import changes; `page check\n--render` reports it.\n- **References.** They name the two library modules where a task needs\nthem; unscored, since no rule changed.\n\nRan `pnpm run check`, pre-commit, 13 browser tests and eight hold-still\ncases by node id, and `leaf-dev probe --base origin/main` on six pages\nin Chromium and Firefox, whose arms read the same.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-11-24T10:07:15Z",
          "url": "https://github.com/max-sixty/leaf/commit/e7d5808f3b0ce639888c4e1befa3a6cd3b34b6a1"
        },
        "date": 1795521737025,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 969.97,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 35.08,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 9.94,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 28.34,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 26.86,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 41.54,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.52,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 2.22,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 5.07,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 188.63,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 81.05,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 128.69,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 121.52,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 122.4,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 52.61,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 10.87,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 60.06,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 141.55,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 82.73,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 62.69,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 25.3,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 50.65,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 139.6,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 73.5,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 476.52,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 48.29,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 15.12,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 25.6,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 29.84,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 30.76,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 8.62,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.8,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 8.37,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 46.84,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 55.59,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 104.46,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 61.79,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 65.56,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 53.08,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 24.57,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 141.75,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 96.42,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 81.06,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 39.53,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 42.12,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 356.95,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 34.45,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 179,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 72,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 326.24,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 23.2,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 7.54,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 13.4,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 18.67,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 11.92,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.01,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 1.77,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 5.24,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 49.67,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 26.39,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 37.99,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 40.84,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 45.09,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 32.85,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 10.42,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 108.57,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 57.81,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 55.36,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 22.08,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.05,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 142.4,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 62.5,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 347.85,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 23.54,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 9.77,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 16.79,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 29.05,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 23.88,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 3.15,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.84,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 4.26,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 41.37,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 27.42,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 44.32,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 47.1,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 44.16,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 39.59,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 10.99,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 115.42,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 65.65,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 59.11,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 21.82,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 32.55,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 128.3,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 62.4,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 505.99,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 38.67,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 9.62,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 15.98,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 40.1,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 15.55,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 3.96,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 3.88,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 5.7,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 49.74,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 52.78,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 60.77,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 67.57,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 68.1,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 45.84,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 12.73,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 139.76,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 82.45,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 70.86,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 28.99,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 52.55,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 162.8,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 97.3,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 633.44,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 44.52,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 13.18,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 27.04,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 87.89,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 54.02,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 90.86,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 77.94,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 79.45,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 63.08,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1213.37,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 28.86,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "118f31f6d9e63078ceca107d716d080c1a505ef8",
          "message": "Copy a link to any thread message, and land a reply's link on that reply (#7159)\n\nEach message drawn in a thread now shows a Copy link control (the\n`copy-link` action's link symbol) beside Copy. It copies the page's\naddress naming that message, `?thread=<id>`, without the fragment the\naddress held, and opening the link opens the thread on that message: a\nreply's link now lands on the reply (part `message`) rather than where\nopening the thread lands, and a link naming a message drawn with no row\nof its own (a reaction's chip, a step of the agent's work) lands on its\nthread, as before. The opening message's link is the thread's. `y` in a\nthread presses the Copy link of the message the user is in, else of the\nopening message, from any control of the thread, the panel's Resolve on\nits head line included; `Mod+c` (Copy) now reaches the messages from\nthere too.\n\nTo weigh: with a pointer the control shows on hover or focus, as Copy\ndoes. Under a finger it always shows, beside the reaction or Edit, since\nthe address bar names only the thread; Copy stays hidden there. On a\n390px phone the panel's message head keeps about 170px to spare with\nboth controls, so they cut no words. On a margin card, the first\nmessage's head also holds the thread's controls, so while the pointer is\non that message the wider group covers the end of its time (`10:10 AM`\nshows `10:10 A`), by the head's existing rule that controls cover the\nwords' end. The link carries no access key, like a section's link; the\nmenu's link row stays the route that adds one. `y` was unused;\n`Mod+Shift+C` opens the inspector in Chrome and Firefox.\n\nMax asked for it (\"a link to things like threads, and a button that\ncould copy the link\"); a fresh-context review of the captures and a\nCodex review read it, and Codex's four findings are folded in.\n\nTests: new browser tests copy a reply's link and the thread's (`y` from\nthe panel's Resolve) and follow the reply's link to the reply, copy a\nreply's link under a finger, open a link naming a reaction or a progress\nstep on its thread, and open a link to a message a summary folds; the\ntabbed-thread arrival test now expects focus on the reply its URL names,\nand the Copy test's show-and-hide check no longer counts two controls.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-11-25T10:33:15Z",
          "url": "https://github.com/max-sixty/leaf/commit/118f31f6d9e63078ceca107d716d080c1a505ef8"
        },
        "date": 1795608008735,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 996.29,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 34.31,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 9.75,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 23.16,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 26.75,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 39.65,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 4.68,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 2.01,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 4.85,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 206.38,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 94.49,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 150.89,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 131.2,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 128.42,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 53.35,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 10.91,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 71.89,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 124.45,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 74.22,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 67.11,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 23.28,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 49.35,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 143.4,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 73.5,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 494.21,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 45.03,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 14.84,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 28.2,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 34.92,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 36.39,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 7.29,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.04,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 9,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 62.64,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 56.45,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 104.41,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 72.98,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 115.16,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 62.18,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 20.3,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 161.25,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 102.79,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 88.54,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 38.26,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 46.83,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 319.28,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 36.3,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 179.3,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 89.1,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 399.61,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 25.89,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.1,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 16.36,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 24.05,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 16.25,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.19,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.96,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 6.86,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 60.41,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 31.11,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 46.27,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 50.72,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 50.37,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 43.31,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 10.59,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 127.42,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 63.86,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 63.72,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 21.91,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 30.45,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 143.8,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 72.6,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 371.59,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 20.28,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 8.77,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 16.75,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 28.61,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 31.12,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 2.48,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.52,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 4.8,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 49.16,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 28.17,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 46.14,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 47.06,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 44.27,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 46.85,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 8.98,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 151.41,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 65.61,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 62.74,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 19.58,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 30.6,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 142.4,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 77.5,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 494.39,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 26.49,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 7.83,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 17.81,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 37.22,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 14.7,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 3.31,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 3.33,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 5.31,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 56.59,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 52.49,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 61.72,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 65.34,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 62.62,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 45.78,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 10.97,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 134.72,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 77.5,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 76.84,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 18.55,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 33.2,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 155.7,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 83.2,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 543.06,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 36.34,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 9.95,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 19.94,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 80.87,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 47.19,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 81.79,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 70.57,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 69.62,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 27.7,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1116.08,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 23.99,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "7836b3859d533958d3e85f45e2852e2e21f20960",
          "message": "Make a text field's host a group, so a screen reader hears an empty field as empty (#7267)\n\nA `leaf-text` host now takes `role=\"group\"`, and the node inside is the\nfield's one textbox. Chromium reads a textbox that isn't a native input\nby its slotted text, `aria-hidden` included, so a screen reader heard\nthe panel's empty reply box as a textbox holding \"Resolved “…” Next\nthread t\", with the Next thread button inside it and a second, empty\ntextbox inside that. Every rich hint did too: an idle margin Reply held\n\"Reply… ⏎ · New line ⇧⏎\". Now it hears a group holding the press as a\nbutton beside one empty textbox. `leaf-dev stills --base` shows no\nchange in Chromium, Firefox or WebKit.\n\nARIA allows `aria-multiline` only on a textbox, so the one-line\ndeclaration becomes Leaf's boolean `one-line`, and every reader,\n`module-input.md` included, moves to it.\n\nTo weigh: Playwright can't see into the closed root, so tests that found\na field by role textbox now call `text_field(scope, name)`, which finds\nthe `leaf-text` group by the same name and exactness. 82 locators\nchanged mechanically; 51 finding a page's own inputs stay.\n\nTests: focused browser tests (press, Undo, Next On Me, one-line options,\nrewritten locators); `pnpm run test:runtime`.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-11-26T10:45:17Z",
          "url": "https://github.com/max-sixty/leaf/commit/7836b3859d533958d3e85f45e2852e2e21f20960"
        },
        "date": 1795694670304,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1063.44,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 34.63,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 10.59,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 28.82,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 29.81,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 39.58,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 6.45,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.7,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 5.3,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 233.61,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 99.8,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 166.29,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 143.39,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 126.08,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 60.73,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 11.4,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 72.44,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 143.18,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 87.11,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 77.71,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 24.3,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 34.15,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 147.2,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 72.7,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 499.58,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 46.71,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 15.52,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 35.68,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 34.84,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 39.54,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 17.27,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.9,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 8.83,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 48.34,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 76.26,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 125.09,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 72.74,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 72.34,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 68.73,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 24.15,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 164.08,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 106.63,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 94.44,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 40.84,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 46.65,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 356.75,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 34.2,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 205.5,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 91.2,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 393.24,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 24.7,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.6,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 21.29,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 23.42,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 16.25,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.33,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.47,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 6.41,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 55.72,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 32.15,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 47.02,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 48.91,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 60.33,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 46.76,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 10.36,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 128.18,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 63.09,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 73.98,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 22.82,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.7,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 157.8,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 78.8,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 402.38,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 24.78,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 10.56,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 25.52,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 35.14,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 33.88,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.34,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.68,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 5.69,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 47.45,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 31.4,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 49.44,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 48.88,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 52.76,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 44.78,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 10.42,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 134.32,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 69.13,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 72.34,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 21.65,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 33.2,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 157.1,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 86.2,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 587.71,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 33.5,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 10.14,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 22.92,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 46.9,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 19.79,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 6.43,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 3.05,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 6.94,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 87.05,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 49.7,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 85.41,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 83.95,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 86.35,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 68.07,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 13.1,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 178.01,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 89.63,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 92.28,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 24.53,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 48.55,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 174.9,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 96.6,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 630.81,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 42.46,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 12.97,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 25.79,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 92.35,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 55.86,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 98.52,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 89.31,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 96.73,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 32.5,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1370.87,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 29.41,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "21c613f057621acc3e2cd6a47b1adf17540331df",
          "message": "fix: choose a comment's side again when its side runs out of room, and carry it from its subject's whole left edge (#7383)\n\nTwo browser tests about a comment box beside words that move sideways\nhave failed on `main` since #7363. This fixes both in `commentPlacement`\n(`comment-placement.js`) and keeps #7363's intent: a sideways scroll of\na box around the log still carries the comment box with its words, on\nthe side it already holds.\n\n**A held side is chosen again when it runs out of room.** #7363 keyed\nthe fresh side choice on the subject's width instead of its left and\nright edges, so motion the words share with their box no longer jumps\nthe box. It also stopped the choice when a transform carried the\nparagraph 600 px toward the right rail, which left the box `right-start`\non a side with no room. `choose` now also chooses afresh when the room\nbeside the subject on the held side no longer fits the least card width.\nThat is the test `commentSide` already chose the side by, now shared as\n`besideFits`. A sideways scroll that leaves room keeps the side, as\n#7363 intended.\n\n**The carried offset is measured from the subject's whole box.** #7363\nremoved the old edge key, so a box beside a part of a scrolled diagram\nis no longer placed afresh when the part's left edge slides under its\nscroller's edge. Its carried offset was measured from `clear.left`, the\nclipped edge, which stops moving once clipped, so the box lagged the\npart by 6 px. The offset is now measured from `extent.left`, the\nunclipped box, which moves with its content. Quoted passages still\nmeasure from their column. Both callers of `options` now pass `extent`.\n\nWhat a user sees differently from current `main`:\n- A comment box whose paragraph moves (by a transform) until the box no\nlonger fits on its side moves to the other side, as it did before #7363.\n- A box beside a partly scrolled-away diagram part follows the part\nexactly.\n\nNothing else should change. Every other placement keeps its side and\noffset.\n\nVerification:\n- On `main`,\n`test_render_aim.py::test_a_side_comment_rechooses_its_rail_after_horizontal_target_motion[inline]`\nand `[ancestor]`, and\n`test_render_reactions.py::test_a_visual_action_follows_its_own_scroller_even_when_the_target_is_gone`,\nall fail. On this branch all three pass.\n- `pnpm run test:runtime` passes 1176/1176, including #7363's runtime\ncases for a sideways scroll of the log and of a box around it.\n- `pnpm run check:framework` passes.\n- Focused browser placement tests pass, including #7363's right-to-left\nand padded-start cases and the side-keeping, rise and scroller-clip\ntests (12 tests).\n\nCloses #7380 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-27T10:50:26Z",
          "url": "https://github.com/max-sixty/leaf/commit/21c613f057621acc3e2cd6a47b1adf17540331df"
        },
        "date": 1795781201614,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 978.43,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 34.77,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 9.23,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 37.72,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 27.63,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 39.23,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 4.96,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.59,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 4.98,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 210.79,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 96.55,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 155.14,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 130.27,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 129.93,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 63.45,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 10.07,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 82.95,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 135.97,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 76.34,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 72.48,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 24.34,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 49.95,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 145.3,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 70.7,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 491.63,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 46.05,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 14.69,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 36.77,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 34.47,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 39.62,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 15.23,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.98,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 8.73,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 48.64,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 57.6,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 138.02,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 67.83,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 65.93,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 70.06,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 18.85,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 163.32,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 100.07,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 88.73,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 41.53,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 45.35,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 323.18,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 37.45,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 167,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 85.2,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 367.62,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 23.83,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 9.41,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 22.32,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 21.53,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 15.95,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.01,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.57,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 9.42,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 51.09,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 42.54,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 48.44,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 60.97,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 52.98,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 46.1,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 10,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 121.47,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 61.32,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 69.13,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 21.15,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 35.6,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 143.4,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 78.3,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 371.73,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 23.33,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 9.71,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 25.02,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 31.7,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 29.78,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 3.55,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.41,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 5.04,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 50.04,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 30.32,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 48.43,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 46.32,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 48.73,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 40.85,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 9.18,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 125.45,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 65.2,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 64.16,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 19.21,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 30.7,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 143.8,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 74.4,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 534.47,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 30.46,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 9.92,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 24.7,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 45.73,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 19.42,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 5.34,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.68,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 6.89,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 80.26,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 46.92,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 80.67,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 76.75,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 70.29,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 58.04,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 10.33,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 152.17,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 90.86,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 82.29,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 23.57,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 35.7,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 163.5,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 96,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 625.52,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 43.61,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 13.07,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 26.3,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 72.41,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 54.14,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 95.39,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 75.08,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 89.66,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 33.06,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1337.18,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 30.25,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "ad7b71b63b42c60bc373ab9b22fe52887ef73823",
          "message": "test: match the command reference's Search page and Select mode rows by a name that starts with their title (#7519)\n\n`test_slash_finds_page_text_without_a_target_kind` has failed on main\nsince #7491 (`e12a31745`). That change made each command reference row\ntake its accessible name from every word it shows (title, keys and\ndescription) so the rows pass axe-core's Label in Name rule, and the\nSearch page row is now named `Search page /`. The test still expected\nthe bare title, and #7491 updated the other tests that read row names\nbut missed this one. The test now matches a name that starts with the\ntitle, `^Search page\\b` and `^Select mode\\b`, as #7491 did for the rows\nit renamed. It still checks the key (`/`, `s`) and the missing\ndescription separately. No product behavior changes.\n\nVerification: on current main (`afb9b9df1`) the test fails with\n`unexpected value \"Search page /\"`. With this change it passes (`uv run\npytest\ntests/browser/test_render_semantic_selection.py::test_slash_finds_page_text_without_a_target_kind\n-n0`).\n\nRefs #7518 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-11-28T09:44:15Z",
          "url": "https://github.com/max-sixty/leaf/commit/ad7b71b63b42c60bc373ab9b22fe52887ef73823"
        },
        "date": 1795867438990,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1687.99,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 37.53,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 9.94,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 28.61,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 31.02,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 42.97,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 7.63,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 2.1,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 5.26,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 210.77,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 130.06,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 201.34,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 137.8,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 134.66,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 62.36,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 14.11,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 95.13,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 131.04,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 84.57,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 75.82,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 24.17,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 43.55,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 159.4,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 73.4,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 740.05,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 42.33,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 15.02,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 35.34,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 35.66,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 38.99,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 17.56,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.3,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 9.1,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 49.53,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 63.65,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 130.31,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 71.79,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 72.83,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 85.19,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 23.18,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 161.95,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 98.19,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 95.97,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 39.55,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 47.21,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 308.46,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 44.25,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 165.9,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 74.2,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 470.15,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 28.81,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.87,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 21.95,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 25.13,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 18.19,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.94,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.84,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 7.18,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 67.94,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 35.13,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 65.14,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 51.21,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 48.4,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 53.02,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 12.08,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 123.85,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 62.98,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 74.64,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 21.91,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 36.75,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 154.8,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 63.2,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 473.77,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 33.04,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 10.18,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 29.54,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 34.72,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 35.79,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.69,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.94,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 5.86,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 54.93,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 42.96,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 53.91,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 62.1,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 52.51,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 55.16,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 11.67,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 162.5,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 69.4,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 69.66,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 21.43,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 44.35,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 160.3,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 74.7,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 645.9,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 38.22,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 11.78,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 23.44,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 46.85,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 25.85,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 6.56,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 3.24,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 7.73,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 83.95,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 53.29,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 69.99,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 81.57,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 89.11,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 70.98,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 13.61,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 160.82,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 93.79,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 87.97,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 25.9,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 46.5,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 187.7,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 94.4,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 1510.79,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 50.55,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 13.46,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 27.72,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 76.22,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 62.6,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 103.22,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 84.8,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 102.9,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 35.2,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1284.94,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 30.79,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "ad2399e741904868aeff5a413377cf832b82f20a",
          "message": "Port lf-sample to Effect UI properties and events (#7598)\n\nPort `lf-sample` to `defineWidget`. An iframe Mount owns the child page,\nand Reset draws a fresh iframe. Page scripts assign thread and focus\nrequests, read `loadState`, and listen for load events. Assigned objects\npreserve identity so a fresh target can repeat a request. Gallery\nselections survive Reset, and the child sends its first height with\nreadiness so a jump owns the fit.\n\nThe census reads the sample’s page-script API from `live-samples.md`\nunder the widget that owns it. Same-task removal and reinsertion drops\nnative modality. One Return to page press recovers.\n\nAt eight samples both arms load Effect UI through Page Map at about 45\nms of main-thread time. Sample and adapter startup stacks added about 17\nsampled ms. Three interleaved key pairs stayed within 1.6 ms. The\nearlier 256-sample startup reading was 2,566 → 3,088 ms.\n\nChecked the census, browser build, runtime suite, inline cases, jump and\ngallery journeys, and Chromium and Firefox probes.\n\n> _This was written by Codex on behalf of max-sixty_",
          "timestamp": "2026-11-29T10:29:42Z",
          "url": "https://github.com/max-sixty/leaf/commit/ad2399e741904868aeff5a413377cf832b82f20a"
        },
        "date": 1795954221822,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1488.78,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 76.76,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 10.74,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 31.49,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 31.19,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 43.97,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 6.41,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.87,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 4.89,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 235.3,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 130.8,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 223.38,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 140.2,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 134.98,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 65.54,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 316.95,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 11.79,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 113.18,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 239.46,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 75.56,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 120,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 56.72,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 73.85,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 244,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 79.9,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 774.84,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 44.71,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 16.14,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 35.43,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 34.74,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 41.09,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 19.38,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.87,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 9.01,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 52.77,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 67.8,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 132.49,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 74.44,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 71.84,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 83.93,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 193.09,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 20.43,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 176.69,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 101.41,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 111.81,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 45.84,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 47.07,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 419.38,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 39.8,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 169,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 79.2,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 477.92,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 30.94,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 9.61,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 20.2,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 25.53,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 17.01,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.2,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.59,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 6.9,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 70.25,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 36.63,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 50.44,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 49.04,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 62.03,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 59.39,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 123.22,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 10.68,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 138.92,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 63.24,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 72.71,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 22.13,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.2,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 158,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 75,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 487.35,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 34.36,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 9.15,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 29.07,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 35.95,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 35.29,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.38,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.58,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 9.3,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 34.59,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 42.94,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 52.13,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 61.26,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 51.2,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 49.26,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 97.7,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 10.72,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 132.5,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 72.01,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 77.81,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 20.88,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 32.45,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 176.8,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 79.6,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 669.4,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 40.12,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 10.2,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 22.15,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 47.71,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 25.01,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 6.14,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.81,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 7.49,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 90.08,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 59.35,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 72.54,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 88.27,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 96.61,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 67.12,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 196.99,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 12.14,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 185.54,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 88.62,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 90.66,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 25.44,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 49.5,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 198.7,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 97.2,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 1672.56,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 53.39,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 14.32,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 30.43,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 76.4,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 62.96,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 107.04,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 87.37,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 114.66,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 35.88,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1386.15,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 34.16,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "4aed5f7502b4d4a6572d7684396d4927a435b132",
          "message": "Mount the runtime's chrome views through one helper, mountChrome (#7749)\n\nMounts every chrome view through one helper, `mountChrome` in\n`readings/effect-root.ts`. It mounts at once, reports a failing root,\nleaves an empty box and tells the owner (`onFailure`), keys each mount,\nand returns `{ root, close }`. `close` frees the container at once; a\nMount's slow cleanup finishes after.\n\nCut over:\n- the Page Map's mount;\n- the page search count's mount;\n- chip-seats' `mountChip`, so the hint chips and their afterimage call\n`mountChrome`;\n- the preview face (#7744), which hides its preview and remounts for the\nnext reading through `onFailure`.\n\n`mountRoot` stays for widgets, which provide services and own their\nscope. browser/AGENTS.md's \"Renderers\" line now names `mountChrome` for\nchrome.\n\nLines removed → added: page-map-dialog 13 → 4, target-picker 16 → 7,\nchip-seats 41 → 14, preview 29 → 23, effect-root 1 → 52 (the helper, its\ndoc and imports); 104 → 104 in all. The gain is one home for a chrome\nroot's lifetime and failure.\n\nMade easier: a chrome view mounts in one call, under a Node test of\ndraw, update, events, close, slow cleanup and failure.\n\nChecked: Node tests, focused preview, Page Map, Go-to and page-search\nbrowser tests, `check:browser`, `interface --base` (no name). Codex's\nfindings folded in.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-11-30T10:28:42Z",
          "url": "https://github.com/max-sixty/leaf/commit/4aed5f7502b4d4a6572d7684396d4927a435b132"
        },
        "date": 1796041363495,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1874.08,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 52.2,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 14.08,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 55.62,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 41.71,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 71.57,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 8.32,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 13.42,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 4.59,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 5.98,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 285.31,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 157.31,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 285.03,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 163.94,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 144.38,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 107.57,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 385.12,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 16.78,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 120.53,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 238.78,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 102.03,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 115.89,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 29.41,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 48.9,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 225.4,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 93.6,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 1037.85,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 56.15,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 20.98,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 48.87,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 48.23,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 54.36,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 23.84,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 48.83,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.59,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 11.76,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 72.18,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 98.32,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 151.39,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 97.96,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 99.66,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 108.41,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 262.39,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 27.92,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 232.26,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 138.1,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 123.7,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 55.76,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 62.55,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 497.06,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 49.3,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 234.6,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 115.9,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 655.13,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 40.91,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 13.21,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 26.37,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 33.67,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 21.9,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 4.44,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 12.37,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 3.67,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 11.96,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 77.48,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 47.42,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 63.47,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 63.93,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 68.52,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 81.07,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 163.44,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 15.28,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 188.84,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 82.04,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 100.6,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 25.98,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 31.5,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 213.3,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 93.5,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 670.57,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 43.65,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 12.96,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 37.75,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 48.92,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 49.43,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 5.89,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 8.38,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 1.05,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 7.18,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 54.6,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 40.76,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 64.77,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 66.7,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 69.96,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 76.71,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 145.26,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 14.3,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 194.44,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 88,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 99.54,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 24.69,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 44.8,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 238.4,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 89.1,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 862.67,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 51.32,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 13.79,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 28.28,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 65.82,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 25.47,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 7.89,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 17.87,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 3.68,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 9.3,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 115.57,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 86.43,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 93.91,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 116.6,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 104.72,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 84.21,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 246.4,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 15.94,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 249.14,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 118.93,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 114.7,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 28.6,
            "unit": "ms"
          },
          {
            "name": "threads: preview cpu",
            "value": 65.23,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 63.2,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 264.7,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 121.4,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 2171.88,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 59.89,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 16.58,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 32.84,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 98.78,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 76.16,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 138.24,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 106.74,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 142.17,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 44.07,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1824.29,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 42.72,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "f4d8341f02fe659952fb98479f7261cbdbb5928b",
          "message": "Replace retained location hooks with LocationKeeper list in version controller (#7948)\n\nReplaces `createVersionController`'s `RetainedLocation` /\n`ObligationLocation` generic parameters,\n`captureRetainedCurrentLocation` / `restoreRetainedCurrentLocation`\ncallbacks, and `leaf.js`'s `captureChrome` wrapper with a uniform\n`patchLocations: readonly LocationKeeper[]` list (`type LocationKeeper =\n() => ((intent: UserIntent) => unknown) | null`), wired via a small\n`keepLocation` helper in `browser/leaf.js`.\n\n`obligationCurrentLocation: string | null` stays in\n`captureEditingContinuity` because full-reload handoffs JSON-serialize\nit into `sessionStorage`, while `patchLocations` covers in-memory\nlive-patch continuity (floating-panel thread view and margin\ncard/entry). Each location keeper runs under `landContinuity` (isolating\nsync throws and async rejections without blocking `installed.land()` /\n`state-application.ts`'s `runSerialized` queue if a floating card defers\nplacement), and focus restorations in `floating-panel.js`,\n`margin-projection.js`, and `version.ts` now pass through\n`intent.handoff(...)` so sibling restorers sharing `currentIntent` never\ninvalidate each other. `margin-projection.js` also awaits\n`restoreCard`'s promise in both the entry-focus and card-focus branches.\n\nRequested by @max-sixty as part of the browser runtime canonicalization\nfollow-up; reviewed by an independent code reviewer (added\n`intent.handoff` wrapping across restorers, awaited `restoreCard` in\n`margin-projection.js`, and isolated keepers via `void\nlandContinuity(...)` after `restoreCarryScroll()`).\n\nVerified with `pnpm run check:browser`, `pnpm run test:runtime`\n(1,569/1,569), `pre-commit` (`oxfmt`, `eslint`, `dependency-cruiser`,\n`knip`), and revision continuity browser tests\n(`tests/browser/projection/test_live_versions.py`,\n`tests/browser/projection/test_revision_patches.py`,\n`tests/browser/drafts/test_revisions.py`,\n`tests/browser/startup/test_versions.py`,\n`tests/browser/test_revision_delivery.py`,\n`tests/browser/test_thread_response_continuity.py`).\n\n> _This was written by Antigravity on behalf of max-sixty_",
          "timestamp": "2026-12-01T10:50:29Z",
          "url": "https://github.com/max-sixty/leaf/commit/f4d8341f02fe659952fb98479f7261cbdbb5928b"
        },
        "date": 1796129682635,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1610.31,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 39.99,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 11.35,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 19.14,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 39.63,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 51.41,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 6.41,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 9.73,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 4.08,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 5.06,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 214.45,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 125.8,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 204.87,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 143.85,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 103.42,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 59.09,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 258.26,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 240.91,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 31.42,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 248.26,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 70.97,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 65.88,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 11.75,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 101.31,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 147.05,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 69.06,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 78.9,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 25.81,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 34.35,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 160.7,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 48.8,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 808.55,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 43.18,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 16.23,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 28.66,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 41.93,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 41.29,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 20.77,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 36.32,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.28,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 16.8,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 54.84,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 69.84,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 101.14,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 73.57,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 72.23,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 100.57,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 188.45,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 168.28,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 27.87,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 174.77,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 81.34,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 76.61,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 25.12,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 175.84,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 94.76,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 100.47,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 43.3,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 54.67,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 483.15,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 39.7,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 184.4,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 56.1,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 502.54,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 29.91,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.78,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 16.67,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 28.79,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 16.77,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 4.43,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 8.55,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 4.03,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 7.56,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 63.97,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 33.43,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 58.51,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 50.81,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 53.33,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 51.25,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 86.01,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 85.33,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 19.95,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 127.22,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 51.7,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 44.59,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 12.13,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 149.88,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 59.53,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 70.25,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 19.38,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 32.15,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 196.2,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 43.5,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 531.08,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 34.57,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 10.64,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 17.22,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 41.16,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 36.48,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 5.02,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 6.21,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 1.07,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 5.74,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 40.88,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 28.59,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 50.33,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 51.84,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 52.95,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 43.74,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 82.88,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 85.78,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 19.64,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 93.01,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 46.03,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 41.47,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 12.61,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 132.71,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 52.32,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 79.51,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 21.22,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 48.35,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 162.8,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 39.6,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 658.35,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 38.91,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 11.03,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 17.93,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 52.63,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 25.48,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 5.92,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 13.5,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.51,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 11.16,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 57.75,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 60.12,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 63.2,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 76.66,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 75.33,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 67.26,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 142.66,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 107.96,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 19.75,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 132.05,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 56.47,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 54.27,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 12.03,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 150.07,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 83.31,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 87.02,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 25.33,
            "unit": "ms"
          },
          {
            "name": "threads: preview cpu",
            "value": 50.21,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 58.3,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 194.7,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 69.4,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 1684.04,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 49.5,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 12.49,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 24.87,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 79.34,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 69.41,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 94.85,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 92.68,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 120.31,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 42.15,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1449.72,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 33.35,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "a71c8348f93276c55861e2685dd817fba0035465",
          "message": "refactor: rewrite editor through adoptNodes; tear a text field down at the next task (#8159)\n\nWho owns a draw's timing, the parts that don't depend on state.\n\n- `MessageBody` places an open rewrite's editor through `adoptNodes`\nrather than `setChildren`.\n- `text-field.ts` tears its editor down at the next task. A field an\nEffect UI flush puts back keeps its editor, as its header says.\n- The thread card's in-task move of the reply row stays. Without it, two\nbrowser tests lost focus and typed words. Its comment now gives that\nreason.\n- A region's `committed()` already settles after the Effect UI draws its\npaint starts. Its doc says so and a runtime test pins it.\n\nThe shared signal-paint batcher was dropped by the coordinator's call.\nThe composer and panel move onto Effect Atoms once #8162 lands.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-12-02T10:44:31Z",
          "url": "https://github.com/max-sixty/leaf/commit/a71c8348f93276c55861e2685dd817fba0035465"
        },
        "date": 1796216111114,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1335.72,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 37.73,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 11.2,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 17.01,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 32.32,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 37.57,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 7.86,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 8.27,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 4.18,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 4.14,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 162.45,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 96.59,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 161.67,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 119.33,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 97.36,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 54.97,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 189.76,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 212.16,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 25.69,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 219.1,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 49.96,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 47.21,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 10.13,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 24.05,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 82.58,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 115.57,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 65.7,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 62.5,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 24.13,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 45.3,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 134.9,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 45.1,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 614.41,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 43.2,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 13.17,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 32.33,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 32.85,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 35.2,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 15.8,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 28.98,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.97,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 14.97,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 44.05,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 66.53,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 69.29,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 68.8,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 69.45,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 63.22,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 136.91,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 111.8,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 27.42,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 149.82,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 60.75,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 58.33,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 21.18,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 36.32,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 232.8,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 86.23,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 98.58,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 41.09,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 47.16,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 456.31,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 32.3,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 156.2,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 52.4,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 454.5,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 28.47,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 11.03,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 15.24,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 25.8,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 18.34,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.99,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 8.25,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.93,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 7.35,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 55.89,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 28.71,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 55.53,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 52.24,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 45.41,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 38.54,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 61.67,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 77.96,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 17.96,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 87.9,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 38.25,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 35.52,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 12.79,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 23.21,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 117.98,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 58.57,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 64.53,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 19.46,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 31.6,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 130.3,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 47.9,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 525.65,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 29.45,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 11.06,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 22.63,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 36.82,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 30.54,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 6.01,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 6.19,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 1.2,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 5.58,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 44.34,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 26.96,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 46.24,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 55.98,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 53.25,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 48.67,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 71.72,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 78.43,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 20.32,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 85.82,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 42.18,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 39.58,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 14.22,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 24.04,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 136.9,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 57.6,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 67.73,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 26.67,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 43.2,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 150.7,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 44.1,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 643.83,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 35.7,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 10.42,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 16.82,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 41.64,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 18.59,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 6.38,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 12.52,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 3.41,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 6.78,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 53.67,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 53.17,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 57.71,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 71.81,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 78.13,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 68.72,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 100.96,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 93.31,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 17.43,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 105.12,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 41.06,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 37.89,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 13.32,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 34.24,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 126.14,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 65.67,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 76.51,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 22.99,
            "unit": "ms"
          },
          {
            "name": "threads: preview cpu",
            "value": 37.48,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 44.75,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 168.9,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 58.2,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 1555.24,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 47,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 13.34,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 24.15,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 69.87,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 63.6,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 87.17,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 77.02,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 107.66,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 34.31,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 2100.51,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 32.6,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "9335350c14b76147c47256ec8e63d13a960fbb4b",
          "message": "test: press PageDown in the document-height test only after the focus Tab moved has been drawn (#8333)\n\n`test_document_readings_share_one_height_keep_their_scroll_and_fit_their_text[markdown-default-height]`\ntimed out on macOS because a PageDown pressed into a panel just after\nTab moved focus there sometimes never scrolled it. The test now waits\nfor the page to settle (`rendered`) after each Tab, before pressing\nPageDown. On GitHub's macOS runner (`leaf-dev suite flake --workers 2\n--load 4`), 150 of 150 copies pass with the change ([run\n47078787084](https://github.com/max-sixty/leaf/actions/runs/47078787084)).\nOn main the test failed 1 of 24 copies run one at a time ([run\n47053271185](https://github.com/max-sixty/leaf/actions/runs/47053271185)),\nand 14 of 384 more with the probe below in place\n([1/48](https://github.com/max-sixty/leaf/actions/runs/47055541853),\n[4/96](https://github.com/max-sixty/leaf/actions/runs/47060351148),\n[5/120](https://github.com/max-sixty/leaf/actions/runs/47066002074),\n[4/120](https://github.com/max-sixty/leaf/actions/runs/47072007082)). At\nthat rate, about 5 of the 150 would have failed.\n\nThe drop happens in Chromium, not Leaf. A probe logged the key event,\nevery scroll and scrollend event, and every script scroll write (the\n`scrollTop` setter, `scrollTo`, `scroll`, `scrollBy`, `scrollIntoView`).\nIn every failing copy, the press reached the focused, overflowing panel\n(`scrollHeight` 2897, `clientHeight` 448) and nothing prevented it. No\nscript wrote a scroll. No `scroll` event fired, and a `scrollend`\narrived 200–400 ms later with `scrollTop` still 0. So Chromium started\nthe scroll and aborted it without moving. A mutation log showed one\nthing common to the failing presses: Leaf's focus paint had marked the\nnewly focused panel and its ring frame (`data-lf-focus-visible`,\n`data-lf-control-focus-visible`) about 20 ms before the press, and no\nframe had drawn those marks yet. Waiting for that frame is what the\nchange adds. The pass rate shows that this wait ends the drop. The probe\ndidn't establish which part of Chromium aborts the scroll.\n\nA user would have to press PageDown within about one frame of Tab on a\nstarved machine to hit this, and a second press scrolls normally. So the\ntest states the ordering instead of Leaf working around the browser, the\nsame way #7823 handled the related dropped PageDown step after a focus\nmove (`notes/browser-support.md`).\n\nPart of #6540, which tracks a scroll key that a focused scroller on a\nloaded machine sometimes drops. The probe above rules out that issue's\ncandidate cause in this case: `stopBrowserScroll` would have written a\nscroll, and no script did. What remains of it is that a plain page has\nnot reproduced the drop, and that the user-facing key still does nothing\nwhen pressed within a frame of the focus paint.\n\nThe other tests #7804 tracks are settled:\n- `alert-review`, `review-parts`, `[browser-m-PageDown-at once]` and the\noffscreen card `[up]` are fixed by #7822, #7921, #7823 and #7824.\n- The `review-a-plan` stale-keys sweep is fixed by #8116 and #8171, and\nit passed in the Dec 2 scheduled run.\n- `[panel-inactive-agent]` passed 8 of 8 copies on the macOS runner and\nin the Dec 1 and Dec 2 scheduled runs. It waits on a recurrence, which\nwould bring it back to triage.\n\nCloses #7804 — automated triage\n\nCo-authored-by: leaf-agent <leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-12-03T10:47:35Z",
          "url": "https://github.com/max-sixty/leaf/commit/9335350c14b76147c47256ec8e63d13a960fbb4b"
        },
        "date": 1796303028541,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 2033.27,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 44.93,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 13.31,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 27.08,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 49.94,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 74.12,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 8.34,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 14.95,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 2.71,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 5.18,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 285.11,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 160.43,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 262.95,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 144.9,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 140.53,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 73.84,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 302.47,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 348.78,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 35.42,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 292.09,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 73.3,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 61.96,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 14.52,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 45.09,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 124.83,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 166.69,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 79.68,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 97.67,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 33.42,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 42.45,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 176.5,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 58.7,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 958.67,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 53.74,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 20.33,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 33.66,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 49.15,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 48.83,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 20.32,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 43.76,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.14,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 10.49,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 60.46,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 83.92,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 117.33,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 86.74,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 86.08,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 109.33,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 217.93,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 178.65,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 34.99,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 205.61,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 91.77,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 76.35,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 25.52,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 47.18,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 191.14,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 107.86,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 125.49,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 51.06,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 54.91,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 728.23,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 36.3,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 202.1,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 59.4,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 632.24,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 33.25,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 14,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 19.68,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 34.43,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 25.52,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.97,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 9.8,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.2,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 8.4,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 77.12,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 36.67,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 61.24,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 58,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 57.23,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 62.99,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 86.01,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 103.9,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 21.33,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 123.62,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 53.07,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 47.53,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 15.34,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 28.87,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 163.73,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 67.05,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 93.87,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 25.9,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 38.75,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 184.6,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 48.8,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 617.77,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 33.16,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 12.27,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 24.04,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 52.74,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 47.23,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 5.39,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 9.05,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.64,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 6.1,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 40.86,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 34.7,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 53.69,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 62.41,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 61.41,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 62.7,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 66.94,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 87.05,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 20.8,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 105.92,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 51.28,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 45.9,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 12.41,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 24.99,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 149.54,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 65.55,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 81.51,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 22.03,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 41.2,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 189.2,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 53.3,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 840.95,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 42.24,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 13.22,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 21.05,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 65.1,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 25.12,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 8.4,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 17.17,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.32,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 8.41,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 88.62,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 59.61,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 80.68,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 95.27,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 94.81,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 79.02,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 153.67,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 122.77,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 22.09,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 143.33,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 53.09,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 50.15,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 14.24,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 40.99,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 173.2,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 88.98,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 105.73,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 28.84,
            "unit": "ms"
          },
          {
            "name": "threads: preview cpu",
            "value": 68.19,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 45.85,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 211.8,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 67.2,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 2082.04,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 55.89,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 14.5,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 29.75,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 90.72,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 79.35,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 122.4,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 128.17,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 173.64,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 36.06,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 3760.69,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 36.54,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "869f7787a0cb5b9d3f5dcb31ed1b8ed6d4c23eca",
          "message": "fix: hold a tween's first keyframe until Chrome starts it, so the panel's send motion doesn't flash its final height (#8435)\n\n`tweenMotion` now plays with `fill: \"backwards\"`, so a tween holds its\nfirst keyframe until its start time. Without fill, a frame that falls\nbefore the start draws the element at its destination. This is the cause\nof the macOS-only\n`test_sending_a_message_moves_every_part_one_way[panel-uncapped-browser]`\nfailure in #8193. The outline top read `[673, 596, 650.6, …]`: one frame\nat the final height, then back into the motion.\n\n**Cause.** A probe on the macOS runner ([run\n47298470521](https://github.com/max-sixty/leaf/actions/runs/47298470521),\n1 of 54 copies failed) logged each frame's reading of the card's\nanimations. The failing frame's timeline read 4707.5, and the send's\nheight animation read `running` with `startTime` 4708 and `currentTime`\n−0.5 ms. Chrome had resolved the start a fraction of a millisecond after\nthe frame that drew it. Nothing in Leaf cancelled or restarted the\nmotion in between. An animation in its before phase with `fill: \"none\"`\napplies no effect, so that frame drew the card at its natural, final\nheight. `playMotion` already fills `both`, so `tweenMotion` was the only\ngap. Backwards fill affects only the time before the start, so nothing\nstays filled once a tween ends.\n\n#8421, merged earlier, started the send motion when the reply's paint\ncommits instead of after the thread presentation. That closed a\ndifferent ordering, which forcing reproduces on Linux. Its own macOS\ndispatch still failed 2 of 54 copies, which is the gap this PR closes.\n\n**Verification.** The new `panel-late-start` case sets each animation's\nstart 100 ms after it begins, the condition the probe caught. On Linux\nit fails without this change with the macOS shape (`[673, 596, 673,\n650.5, …]`) and passes with it. These pass locally with the change:\n\n- all 10 cases of the send test\n- all of `test_floating_box_motion.py`, `test_render_floating_panel.py`\nand `margin/test_card_reply.py` (254 tests)\n\nOn the macOS runner the original case passed 54 of 54 copies on this\nhead ([run\n47305146166](https://github.com/max-sixty/leaf/actions/runs/47305146166)).\nWithout this change, on #8421's code, it failed 2 of 54, 3 of 54 and 1\nof 54 in three dispatches.\n\nRefs #8193 — automated triage\n\n---------\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-12-04T09:53:08Z",
          "url": "https://github.com/max-sixty/leaf/commit/869f7787a0cb5b9d3f5dcb31ed1b8ed6d4c23eca"
        },
        "date": 1796398313363,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1738.73,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 40.8,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 17.2,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 25.57,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 50.52,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 59.06,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 7.18,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 14.43,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 2.7,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 6.35,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 206.33,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 155.72,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 311.99,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 177.16,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 213.16,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 73.48,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 280.19,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 278.69,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 30.95,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 268.73,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 63.47,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 63.81,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 15.4,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 31.43,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 122.3,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 132.04,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 65.47,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 152.91,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 32.67,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 44.35,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 149.7,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 43,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 708.9,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 42.09,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 14.17,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 40.04,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 34.98,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 34.29,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 15.06,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 30.25,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.62,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 7.32,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 45.28,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 56.67,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 90.94,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 76.12,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 88.63,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 71.71,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 162.31,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 132.67,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 24.27,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 144.6,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 74,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 77.73,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 18.72,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 39.79,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 147.85,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 80.9,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 91.15,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 38.87,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 41.8,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 414.43,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 37.65,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 152.2,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 55.1,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 474.64,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 27.71,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 9.92,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 17.15,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 26.55,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 15.86,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.64,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 8.17,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 1.96,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 8.59,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 59.69,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 31.39,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 58.54,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 47.29,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 53.68,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 46.57,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 56.96,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 79.04,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 17.27,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 83.17,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 40.59,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 35.16,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 9.38,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 21.76,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 150.09,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 51.34,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 60.01,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 18,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 30.15,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 134.1,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 39.3,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 475.8,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 24.31,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 8.55,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 22.34,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 36.73,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 31.08,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.89,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 6.86,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.57,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 5.12,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 27.9,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 38.3,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 56.21,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 49.5,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 54.24,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 49.3,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 51.38,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 67.04,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 17.39,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 76.91,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 42.99,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 35.61,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 8.96,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 22.55,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 107.93,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 49.46,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 51.94,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 14.14,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 30.5,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 126.5,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 37.4,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 627.57,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 35.1,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 10.43,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 18.27,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 45.84,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 26.32,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 6.58,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 14.51,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.7,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 8.38,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 74.76,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 45.71,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 62.51,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 70.94,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 69.2,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 76.39,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 114.08,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 88.28,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 18.39,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 122.58,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 48.63,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 40.9,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 11.88,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 35.36,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 127.56,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 69.69,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 75.14,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 22.79,
            "unit": "ms"
          },
          {
            "name": "threads: preview cpu",
            "value": 44.34,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 44.65,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 148,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 57.1,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 1563.1,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 43.44,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 11.03,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 20.25,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 109.33,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 58.73,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 90.37,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 85.35,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 99.2,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 31.84,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 2203.12,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 26.9,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 9607.28,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 81.14,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 7.98,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.77,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 10597.82,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 128.52,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 4.36,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.1,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 2004.08,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 14.29,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 0.86,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "0a18dcad10d54484c62e29717cfa9e4f1c957d87",
          "message": "Find the thread the user is at from one filing of the threads by place (#8496)\n\nFinding the thread the user is at walked every thread, and each of its\nreaders on a keystroke, such as thread keys and key hints, walked again.\nThe threads with a discussion are now filed once by the element\nplacement put each at, in a `pageFiling`, which holds only Leaf's own\nstate. Each reading climbs from the user's place through the page as it\nstands and ranks, as before, within the nearest element's threads. So a\npress still reads moved nodes, row boxes and a chart's point live.\n\nSeat claims now name each seat's drawn node, so reading a seat's thread\nis a lookup rather than a query of every outlet. Folded in:\n`declareSide` and `fieldInput` read through `get`; the comment box's\noutlet and the clock are one state atom each; `boundFile().watch`\nbecomes a `run` field; an unused `destroy` is gone.\n\n`leaf-dev bench threads --read count`, base 1ad4737dfd, 32 → 256\nthreads:\n\n| | base | head |\n|---|---|---|\n| Tab blocks | 855K → 2.11M | 691K → 765K |\n| walk blocks | 300K → 802K | 232K → 242K |\n| `settle` calls per Tab, 256 | 26,177 | 97 |\n\n`asks document`, every input: no new marks.\n\nKeys answer sooner on pages with many threads. One press differs from\nmain: after an edit that makes a quoted passage appear twice, keys act\non the thread at the earlier place until placement next settles.\n\nTests: runtime suite, `pnpm run check` and 20 browser tests by node id\npass.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-12-05T10:23:52Z",
          "url": "https://github.com/max-sixty/leaf/commit/0a18dcad10d54484c62e29717cfa9e4f1c957d87"
        },
        "date": 1796484137055,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1782.19,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 39.15,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 10.09,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 43.47,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 39.88,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 40.67,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 6.36,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 12.82,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 3.21,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 5.98,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 203.56,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 141.25,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 167.56,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 184.75,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 220.76,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 69.69,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 261.32,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 302.52,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 35.89,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 252.21,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 63.07,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 49.95,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 10.2,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 30.89,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 132.06,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 156.82,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 71.57,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 88.05,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 38.96,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 42.55,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 157.1,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 49.1,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 720.18,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 42.89,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 12.47,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 24.49,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 35.79,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 33.07,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 15.91,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 30.46,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.92,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 15.64,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 41.28,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 73.09,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 84.25,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 86.51,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 90.78,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 85.34,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 137.22,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 134.65,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 26.96,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 139.99,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 61.06,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 51.08,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 15.18,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 34.92,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 161.56,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 90.28,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 94.07,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 42.17,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 35.34,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 457.16,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 42.2,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 160.2,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 56,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 447.62,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 24.94,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 7.41,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 14.81,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 25.5,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 15.97,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.47,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 6.56,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.33,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 6.61,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 45.27,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 30.47,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 46.58,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 48.04,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 56.49,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 43.41,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 52.99,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 70.12,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 17.86,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 77.07,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 35.52,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 27.68,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 8.19,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 19.62,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 178.11,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 58.36,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 68.64,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 20.42,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 34.35,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 143.2,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 44.1,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 491.08,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 27.74,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 8.4,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 16.4,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 39.22,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 29.22,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.62,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 6.19,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.93,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 6.16,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 48.43,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 28.6,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 47.13,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 54.04,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 58.35,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 57.31,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 58.95,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 86.26,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 18.34,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 79.83,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 36.94,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 30.58,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 10.02,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 21.32,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 179.39,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 56.77,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 71.96,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 24.06,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 29.1,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 151.3,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 42.1,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 653.14,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 36.92,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 9.59,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 24.11,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 45.45,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 17.86,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 6.74,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 14.06,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 3.19,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 7.48,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 54.45,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 46.41,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 64.88,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 80.31,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 81.01,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 61.41,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 119.09,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 95.31,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 19.83,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 112.23,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 41.95,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 34.81,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 11.17,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 34.93,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 152.25,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 82.59,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 94.72,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 33.82,
            "unit": "ms"
          },
          {
            "name": "threads: preview cpu",
            "value": 46.45,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 33.85,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 173.5,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 58.9,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 732.88,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 41.33,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 11.54,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 22.26,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 71.03,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 53.69,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 91.34,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 83.36,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 99.99,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 26.08,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1996.92,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 29.99,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 2836.42,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 73.07,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 6.74,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.35,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 1785.09,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 73.1,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 4.36,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.11,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1314.23,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 14.93,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 1.28,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "3b8c843c50763832a9aec7ffdfa04cc35e054441",
          "message": "test: expect a side comment near the window foot to hold its foot since #8559 (#8581)\n\n`test_a_side_comment_at_the_window_s_foot_rises_only_as_far_as_it_must`\nhas failed on every `ci` run on main since #8559 (`9fe15a087`), and this\nupdates it to the behavior #8559 introduced. The old assertion fails on\n`9fe15a087` and passes on its parent `12722ca15`; the updated test\npasses on current main.\n\n#8559 changed placement rule `size-grows-away`: a box standing clear of\nthe window's top or foot now keeps that edge where it stood when new\nlines would carry it past, and grows from the other edge. Its\ndescription names pasting several lines near an edge as a case the rule\ncovers, accepting that the box covers more of its subject until the user\nscrolls. This test pastes six lines into a side editor resting 80 px\nabove the window foot and still expected the box's foot to reach the\nwindow foot (892) before the box rose. With #8559 the foot stays at its\nresting 812 and the top rises.\n\nThe test (renamed\n`test_a_side_comment_near_the_window_s_foot_holds_its_foot_and_grows_up`)\nnow asserts:\n\n- the foot stays where the box rested;\n- the top rises;\n- the field has not scrolled yet;\n- the existing check still holds: once 80 lines fill the room, the field\nscrolls inside the frame and the frame stays above the window foot.\n\nThe behavior the test protects changes from \"grows down to the foot,\nthen rises\" to \"holds its foot and rises\", as #8559 intended. Nothing in\nthe runtime changes.\n\nRefs #8579 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-12-06T10:09:17Z",
          "url": "https://github.com/max-sixty/leaf/commit/3b8c843c50763832a9aec7ffdfa04cc35e054441"
        },
        "date": 1796571700049,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 2160.32,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 49.28,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 9.29,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 21.3,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 49.13,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 47.08,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 7.81,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 13.38,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 2.53,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 4.03,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 277.55,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 148.01,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 195.83,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 228.47,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 271.24,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 72.05,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 235.54,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 303.56,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 36.04,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 253.13,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 63.05,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 52.02,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 12.78,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 29.08,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 131.26,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 163.11,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 95.59,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 93.44,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 32.13,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 38,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 174.8,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 59.7,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 816.16,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 47.54,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 13.15,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 23.4,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 38.89,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 38.91,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 18.78,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 35.59,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.36,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 16.23,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 47.14,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 78.86,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 94.51,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 117.24,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 126.04,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 97.24,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 123.52,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 117.82,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 27.2,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 161.83,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 61.76,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 67.27,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 18.64,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 37.52,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 189.99,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 108.61,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 111.81,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 47.77,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 36.38,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 486.71,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 36.35,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 167.8,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 68.2,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 536.41,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 36.1,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 8.85,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 16.26,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 30.53,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 17.88,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.59,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 7.97,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.37,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 10.42,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 53.27,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 37.11,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 48.43,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 53.85,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 59.07,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 68.05,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 60.2,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 90.05,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 20.16,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 87.49,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 43.26,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 35.41,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 10.59,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 22.07,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 147.01,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 65.31,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 88.52,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 26.58,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 30.2,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 164.6,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 64,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 575.67,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 38.24,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 7.85,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 17.17,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 45.54,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 35.93,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.73,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 6.69,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.84,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 6.02,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 28.8,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 29.89,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 49.39,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 56,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 52.22,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 68.2,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 60.08,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 81.26,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 19.81,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 85.48,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 38.83,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 32.67,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 8.63,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 22.25,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 153.34,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 65.58,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 81.86,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 28.69,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 42.9,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 162.8,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 49.8,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 756.66,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 49.16,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 8.78,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 18.13,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 51.88,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 21.57,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 6.85,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 18.39,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.54,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 7.3,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 70.66,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 49.13,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 72.64,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 96.21,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 100.56,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 90.93,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 122.89,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 113.76,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 21.98,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 109.84,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 42.15,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 33.9,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 10.64,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 36.01,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 173.1,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 102.25,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 110.42,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 32.59,
            "unit": "ms"
          },
          {
            "name": "threads: preview cpu",
            "value": 48.92,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 50.3,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 216.3,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 97.4,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 867.79,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 44.59,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 13.35,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 31.23,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 72.4,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 91.83,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 103.45,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 132.88,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 124.47,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 26.77,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 2514.05,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 38.17,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 3120.06,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 72.97,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 5.74,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.86,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 2833.92,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 73.59,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 5.88,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.81,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1515.31,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 18,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 1.49,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "e6fc05b8096218626751338559e99c819a8e99d7",
          "message": "fix: open a side list's drawer when search reveals a name in a shut tab (#8710)\n\nSince #8629, searching for a name in a side list inside an unopened tab\nopened the tab but left the list's drawer shut. Revealing a seated view\nis now asynchronous: the tab shows only once its `Seat` draws again.\n`reveal()` (`browser/runtime/dom/widget-elements.ts`) kept walking the\nchain in the same task, and while the tab was still hidden the drawer\ndidn't count as a closed popover, so nothing opened it. `reveal()` now\nstops at a view it had to reveal, waits for\n`whenApplicationPresented()`, and then reveals the rest of the chain if\nthe reveal is still wanted. Waiting one microtask, or for\n`committedFor(holder)`, ended before the tab showed. Page search\n(`target-picker.ts`, `showMatch`) worked out which popover a step opened\nby comparing before and after a synchronous call. Without a further\nchange, Escape would no longer close a drawer that opens late.\n`scrollToRange` and `scrollToPassage` now return the reveal's `ready`\npromise, as `scrollToElement` already did. `showMatch` records the\npopover again once that promise settles, and a step counter stops it if\nthe user has moved on.\n\n`whenApplicationPresented()` waits for the whole page to finish\npresenting, not just the tab's draw. I found no narrower signal that\nresolved after the tab showed. On a busy page the drawer may open a\nlittle later than the tab.\n\nTwo other failures came from tests reading the structure #8629 replaced:\n-\n`test_obligations.py::test_the_walk_travels_to_an_obligation_a_page_left_boxless`\nused `#sug-refill > lf-old`. The slots now sit under the seat wrappers,\nso it uses a descendant selector.\n-\n`test_go_to.py::test_generated_hints_include_links_revealed_by_a_page_widget`\nwaited for a fragment URL. #8629 deliberately stopped `lf-toc` from\nwriting ids onto headings, so an unnamed section's row now scrolls to\nand focuses its heading without changing the URL. The test checks that\nthe heading is focused and in view.\n\nVerification: the three tests fail on `main` and pass on this branch.\nSeven related search-and-reveal tests in `test_contents_and_glosses.py`,\n`test_render_anchors.py` and `test_tabs.py` also pass.\n\nRefs #8692 — automated triage\n\n---------\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-12-07T10:37:20Z",
          "url": "https://github.com/max-sixty/leaf/commit/e6fc05b8096218626751338559e99c819a8e99d7"
        },
        "date": 1796656501958,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1324.27,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 37.67,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 7.7,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 16.55,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 37.53,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 41.8,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.97,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 10.3,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.35,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 3.22,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 194.79,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 109.05,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 140.02,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 180.71,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 178.11,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 58.48,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 194.55,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 176.43,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 19.39,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 215.8,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 57.43,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 57.28,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 11.42,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 25.2,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 112.56,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 154.98,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 75.18,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 86.12,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 36,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 48.5,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 156.7,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 55.6,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 607.77,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 36.1,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 12.19,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 18.8,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 30.7,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 37.88,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 15.27,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 27.7,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.39,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 14.05,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 34.84,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 60.48,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 73.16,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 81.62,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 109.88,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 69.33,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 107.53,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 101.39,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 23.9,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 152.23,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 47.93,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 43.82,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 14.59,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 41.84,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 145.87,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 85.07,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 99.91,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 40.89,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 30.89,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 415.3,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 36.2,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 134.8,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 53.5,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 378.59,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 21.16,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 6.74,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 13.1,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 22.72,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 12.38,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.07,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 6.4,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.72,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 7.49,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 41.53,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 25.7,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 39.38,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 40.97,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 51.19,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 37.92,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 49.54,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 77.29,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 16.72,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 73.48,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 29.56,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 26.69,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 7.75,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 18.88,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 121.46,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 55.21,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 68.39,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 19.31,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 36.1,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 129.5,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 53,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 406.29,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 22.54,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 6.46,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 14.73,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 34.57,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 29.85,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 3.03,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 4.5,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.33,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 7.6,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 24.42,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 23.3,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 38.95,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 42.21,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 46.59,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 39.75,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 45.98,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 72.86,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 16.64,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 68,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 31.42,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 25.09,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 7.65,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 18.57,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 108.83,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 50.9,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 74.85,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 18.68,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 35.2,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 127.6,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 45.3,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 531.13,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 34.32,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 6.85,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 15.94,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 37.54,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 14.81,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 4.47,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 11.52,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 1.69,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 6,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 63.68,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 36.29,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 66.72,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 64.99,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 68.35,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 57.61,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 98.39,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 91.66,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 19.47,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 97.18,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 36.13,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 28.32,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 8.76,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 30.76,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 150.42,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 78.49,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 84,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 26.4,
            "unit": "ms"
          },
          {
            "name": "threads: preview cpu",
            "value": 43.87,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 33.3,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 152.2,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 80.8,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 688.83,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 38.66,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 11.54,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 22.15,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 65.82,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 55.71,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 92.69,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 79.28,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 123.57,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 24.58,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 2030.58,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 34.11,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 1831.72,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 65.56,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 5.61,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.89,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 1518.7,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 67.82,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 4.69,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.28,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1346.36,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 15.65,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 1.33,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "feee77eb5f5962b17ca6b8ed89f46a79f20ff756",
          "message": "test: hold every widget module before reading the sidebar's pre-activation geometry (#8828)\n\n`test_native_sidebar_is_placed_before_widget_activation` was racy in its\nsetup. It held only `lf-worktree-diffs.js`, but `lf-worktree.js` loads\nseparately and draws the member `<lf-worktree>`. Most runs took the\n\"before\" reading after the member had drawn, so before and after\nmatched. A run that read first measured the authored fallback (`<p>`\nwith its margins, 168 px), which is 16 px taller than the drawn worktree\n(152 px), and failed. Locally the unchanged test failed in roughly one\nrun in four on current `main`.\n\nThe test now holds every widget module (`**/widgets/*.js`). It asserts\nthat the first reading is of the fallback and the second is of the drawn\nworktree. It then compares what the sidebar Layout places: each box's\nleft edge and width, and the tops of the route, column, prose and wide\nblock. A widget's drawn height is its own, so heights below the widget\nare no longer compared. Since #8629 moved the hold from `leaf.js` to the\none collection module, the test has not deterministically compared\nfallback height to drawn height anyway.\n\n**Verification.** The fixed test passed 12 of 12 local runs. With the\nhold narrowed back to `lf-worktree-diffs.js`, the new \"drew early\"\nassertion failed 3 of 3 runs, so it catches the race it guards against.\n\n**Not changed:** the drawn worktree is still 16 px shorter than its\nauthored fallback, so the content below it moves up 16 px when\n`lf-worktree.js` loads. Matching the fallback's height in\n`packages/diff/styles/worktrees.css` would remove that shift. That is a\ndesign question for the diff package, not something this test should\npin.\n\nCloses #8827 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-12-08T09:22:23Z",
          "url": "https://github.com/max-sixty/leaf/commit/feee77eb5f5962b17ca6b8ed89f46a79f20ff756"
        },
        "date": 1796743190774,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1515.33,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 38.08,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 8.43,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 21.03,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 43.39,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 46.62,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.8,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 11.01,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.61,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 3.5,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 204.87,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 125.88,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 197.21,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 123.13,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 114.64,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 65.62,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 216.7,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 190.36,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 23.33,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 224.91,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 54.09,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 59.85,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 11.69,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 17.21,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 121.67,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 149.65,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 72.72,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 89.05,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 31.1,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 31,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 170.2,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 58.3,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 721.68,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 41.67,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 11.82,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 22.26,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 37.91,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 41.62,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 15.35,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 31.38,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.24,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 16.52,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 41.27,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 72.69,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 80.39,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 75.79,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 76.67,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 94.84,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 112.22,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 120.86,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 34.1,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 136.6,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 71.1,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 48.25,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 16.44,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 23.54,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 167.2,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 97.42,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 114.12,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 48.54,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 34.06,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 475.63,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 41.5,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 172.4,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 74.7,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 467.5,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 27.34,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 9.15,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 16.13,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 30.21,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 16.67,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 4.32,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 8.39,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 3.7,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 8.99,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 48.13,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 29.55,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 45.98,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 41.79,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 46.28,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 53.24,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 55.74,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 85.43,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 20.16,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 88.02,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 35.68,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 32.21,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 11.69,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 16.79,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 146.61,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 68.36,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 83.12,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 25.33,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 33.25,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 154.3,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 46.6,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 500.66,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 27.67,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 8.29,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 16.04,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 38.42,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 35.06,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.15,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 5.81,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.94,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 9.81,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 30.28,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 28.46,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 46.07,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 52.78,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 46.21,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 52.81,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 56.37,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 89.69,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 19.69,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 74,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 34.02,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 30.28,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 9.01,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 15.88,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 145.41,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 61.85,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 83.45,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 21.92,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 40.95,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 149.4,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 45.9,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 606.38,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 39.4,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 7.72,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 17.19,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 44.99,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 18.91,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 5.11,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 16.11,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.16,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 5.92,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 69.44,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 41.6,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 66.84,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 71.37,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 75.28,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 75.31,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 107.89,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 104.27,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 21.26,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 114.42,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 39.22,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 35.96,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 11.59,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 26.76,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 181.29,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 91.48,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 102.48,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 32.9,
            "unit": "ms"
          },
          {
            "name": "threads: preview cpu",
            "value": 49.56,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 49.9,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 189.4,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 83,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 697.71,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 37.87,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 9.84,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 19.29,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 65.24,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 52.32,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 87.19,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 89.31,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 97.85,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 24.29,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1693.98,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 27.55,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 1871.97,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 63.21,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 4.54,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.2,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 1585.26,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 74.45,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 4.77,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.53,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1223.64,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 15.78,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 1.12,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "b78c91ea4fa0e258dcd1841b767aae107f0cb370",
          "message": "Retire regionPresenter, obligations stage, and Atom.batch stale-read workaround (#8943)\n\nRetires `regionPresenter`, `createPresentationPipeline`, the\n`\"obligations\"` document stage, `publicationClaims` /\n`documentPresenters`, and the `Atom.batch` stale-read workaround at\n`state/semantic-state.ts:181` (−150 emitted runtime JS lines).\n\nInstead of refreshing readings manually inside a custom publication\ndepth counter, one mounted `documentPassAtom` tracks\n`applicationState.atom` and every remaining `documentStage`\n(`projection:chrome`, `thread`, `annotations`). Effect's `Atom.batch`\nrebuilds stale readings to arbitrary depth during collection and\nnotifies `documentPassAtom` during commit, where dirty stages claim\ncoordinator tickets synchronously before `activePresentation` seals; if\na stage reading throws, `activePresentation` still seals before\nrethrowing. `records/obligations/view.ts` subscribes directly to\n`obligationsAtom` and `documentChangesAtom` and drops the\n`\"obligations\"` stage and `syncObligations` alias. `createDocumentPass`\nreplaces `createPresentationPipeline` and records an explicit `Works\naround Effect:` entry for its double-microtask deferral\n(`base/presentation.ts:291`), so the Effect ledger stays at 13 entries\n(trading the `Atom.batch` stale-read workaround for the external-pass\nflush-ordering workaround, which orders against Effect UI flushes queued\nin the same synchronous turn as the claim and goes away once the\nremaining three `documentStage`s move into Effect UI).\n\nThis removes the custom publication-depth plumbing, makes reactive state\nchanges work without manual `registry.refresh` rules, and prepares for\nconsolidating chrome roots and retiring the remaining document stages.\nRequested as Track B2 of the Effect UI move; reviewed across harnesses\nby Claude Code (`ffb3fe9c`) and updated after Tend review.\n\nChecks: `pnpm run check` (1,943 runtime tests, 97 worker tests), `uv run\npre-commit run --all-files`, 110 focused browser tests\n(`test_render_application_boundary.py`, `test_render_outbox.py`,\n`test_on_panel.py`, `test_render_words_watch.py`), and `leaf-dev bench\nthreads --input open --input resolve --input reply --sizes 32,64,128\n--base` (0 new `!`, 0 raised exponents).\n\n> _This was written by Antigravity on behalf of max-sixty_",
          "timestamp": "2026-12-09T10:31:43Z",
          "url": "https://github.com/max-sixty/leaf/commit/b78c91ea4fa0e258dcd1841b767aae107f0cb370"
        },
        "date": 1796829962403,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1556.85,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 34.32,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 7.46,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 32.45,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 39.99,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 44.86,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.21,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 14.8,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.56,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 3.14,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 198.71,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 125.92,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 194.21,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 119.97,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 114.4,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 69.35,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 218.2,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 211.25,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 22.02,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 221.56,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 54.32,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 60.42,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 11.71,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 19.26,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 122.04,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 154.28,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 78.17,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 90.25,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 34.55,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 48.35,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 151,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 75,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 716.43,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 40.37,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 12.35,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 22.71,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 35.94,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 41.7,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 17.18,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 32.48,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.36,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 16.74,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 42.58,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 72.91,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 81.95,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 78.1,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 71.96,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 103.95,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 122.12,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 114.99,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 27.13,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 146.32,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 52.88,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 47.13,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 17.66,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 30.67,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 157.39,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 93.03,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 112.1,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 52.15,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 36.25,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 402.41,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 42.05,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 154.7,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 58.9,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 493.39,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 27.82,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.3,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 16.42,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 30.29,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 21.05,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.52,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 8.33,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.77,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 7.14,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 48.49,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 30.71,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 47.27,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 47.82,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 45.28,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 51.3,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 54.65,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 89.25,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 21.13,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 81.21,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 37.43,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 34.59,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 11.99,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 18.19,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 142.56,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 62.76,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 89.11,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 32.22,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 29.45,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 145.1,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 53.4,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 499.41,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 27.09,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 7.77,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 16.14,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 40.67,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 35.7,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.32,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 5.96,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.93,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 6.02,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 30.23,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 28.25,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 46.13,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 49.16,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 46.31,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 44.77,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 57.1,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 84.98,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 20.6,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 81.6,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 34.06,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 32.56,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 11.23,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 16.8,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 133.19,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 70.91,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 87.11,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 28.08,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 41.7,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 137.5,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 49.2,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 610.26,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 37.37,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 7.98,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 16.96,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 45.71,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 18.81,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 5.5,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 15.16,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.74,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 6.79,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 69.46,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 42.83,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 63.84,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 79.7,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 86.03,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 72.23,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 114.39,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 98.12,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 24.68,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 108.62,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 37.03,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 40.04,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 11.83,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 26.59,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 170.95,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 95.67,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 110.65,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 39.53,
            "unit": "ms"
          },
          {
            "name": "threads: preview cpu",
            "value": 48.77,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 43.85,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 183.1,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 83.7,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 743.24,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 40.1,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 11.67,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 27.63,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 65.37,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 84.27,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 88.16,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 90.47,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 97.68,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 24.84,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1914.97,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 28.93,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 1953.28,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 62.71,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 4.65,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.46,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 1657.43,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 72.09,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 4.93,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.72,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1253.7,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 15.72,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 1.47,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "3a69f7510a7192da0faf519d81d8603c537e7b01",
          "message": "Deliver every <link> href that names a page file at the revision's address (#9186)\n\nA page that preloads one of its own files, such as `<link rel=\"preload\"\nhref=\"/page/fonts/x.woff2\" as=\"font\" crossorigin>`, got a 404 for it:\ndelivery re-addressed stylesheet and icon links to the revision's URL\nbut left every other `<link>` at its authored address, which the server\nroot doesn't answer. `leaf page check --render` then failed on console\nerrors. Now `attribute_references` reads a `<link>`'s `href` whatever\nrelation it declares, so capture and delivery treat preload,\nmodulepreload, prefetch, icon and stylesheet links by one rule. The\nseparate stylesheet branch in `rebase_document` goes, and capture's\nstylesheet loop keeps only its check that the sheet is a CSS file of the\npage's own.\n\nTo weigh: a link naming a missing page file, or a root path outside the\npage (`<link rel=\"alternate\" href=\"/feed.xml\">`), is now refused at\n`page check`, as an `<img src>` to that path already was. External links\n(`preconnect`, `canonical` to another origin) stand as written. `<a\nhref>`, `<object data>` and `<iframe src>` naming a page file are still\ndelivered as written; they aren't link elements and this change leaves\nthem alone.\n\nFound while porting a plain-HTML dashboard with self-hosted fonts to a\nLeaf page. Tests:\n`test_captured_document_entries_resolve_at_every_public_address` now\ncovers preload, modulepreload and icon links (fails on main); the\ndelivery, module, export, markup and server-route tests pass, and so\ndoes `pnpm run check`. The repro page's render check goes from two 404\nconsole errors to none.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-12-11T10:29:11Z",
          "url": "https://github.com/max-sixty/leaf/commit/3a69f7510a7192da0faf519d81d8603c537e7b01"
        },
        "date": 1796990322463,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "documents: load cpu",
            "value": 819.05,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 44.23,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 12.57,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 25.23,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 69.06,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 60.61,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 94.48,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 96.75,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 115.25,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 24.88,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1680.48,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 29.61,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 2230.16,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 73.45,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 5.97,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 3.67,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 1960.31,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 71.05,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 5.3,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.53,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1323.57,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 17.37,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 1.55,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "8165ac5722fad5dce361a5b173b4168de0b6caa4",
          "message": "Keep only the failed-load fallback outside Effect UI, and write the 12 Dec choice into the plan (#9324)\n\n\"Kept outside Effect UI\" in `notes/effect-ui-transition.md` now holds\nonly the failed-load fallback (`prepaint.ts`, `bootstrap.ts`). What\nmoved where:\n\n- **The boot scripts' running-app half** moves inside:\n- Storage becomes a `KeyValueStore` per store. The first item that moves\na reader of a store provides it.\n- Root attributes go to `HtmlHead` and a `beforeCommit` Mount. The first\nitem that moves a writer mounts the document root with the head on, each\nwriter goes with a named item, and the registry goes with item 13.\n  - Input tracking becomes a scoped input Layer (items 7 and 13).\n  - The sample bridge's work after startup goes to item 10.\n- **The maintainer's 12 Dec choice**, that Leaf serves what its views\ndraw and keeps the custom-element promise, is recorded in the section.\nEach removal goes to the item that owns its code:\n  - Copy and spoken-word discovery: items 11, 14 and 15.\n  - The `showModal`/`showPopover` wrappers: item 2.\n  - The dressing pass after head scripts: item 12.\n  - `::part` repair: item 11.\n  - Reach's watch over script markup: item 14.\n\n`pending-task` stays as a root Layer, and item 12 has the live sample\nhold its first fit from its own Mount.\n- **Dispatch-time facts and revision matching** come off the list as\nordinary Effect UI use. The ideal's \"Browser APIs\" bullet names a native\nlistener in a Mount for the composed path, and `Renderer.onFlush` for\nreading a box before a draw, in place of `HtmlCommand.measure`. The\npress record goes to item 7, the release-click claim to item 10, and\nrevision activation's atom reads to item 13.\n- **Census.** These entries are reclassified, with no code deleted:\n- `KEPT` drops `document-inputs.ts`'s `changed`, `changedGroups`,\n`secrets` and `entered`, which only modules read and item 13 retires. It\nalso drops `worn`, which #9321 deleted.\n- `NAMED` names the dressing pass itself (`upgradeWidgets.scope`) in\nplace of `dressCode`, which page scripts now call.\n- **`close-requests.ts`.** The comment now says that shipping Safari has\nno CloseWatcher, though Playwright's WebKit does.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-12-12T10:43:30Z",
          "url": "https://github.com/max-sixty/leaf/commit/8165ac5722fad5dce361a5b173b4168de0b6caa4"
        },
        "date": 1797090080727,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1970.69,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 52.9,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 14.65,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 25.69,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 49.64,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 60.61,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 7.12,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 15.69,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 2.35,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 4.44,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 260.84,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 155.7,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 203.28,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 148.96,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 145.68,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 92.07,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 274.33,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 194.21,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 11.64,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 305.75,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 69.74,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 75.72,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 13.96,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 25.63,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 137.51,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 202.44,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 104.57,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 138.93,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 40.6,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 52.2,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 267.3,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 87,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 870.05,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 49.38,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 14.29,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 40.08,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 42.86,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 40.55,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 19.99,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 39.36,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.19,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 9.28,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 57.67,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 67.96,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 106.63,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 94.61,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 91.27,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 98.4,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 156.9,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 113.56,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 18.71,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 194.35,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 67.27,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 59.73,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 21.04,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 29.3,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 215.67,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 119.23,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 148.59,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 60.7,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 44.09,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 540.78,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 52.1,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 222.1,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 85.8,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 627.89,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 33.13,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.95,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 20.05,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 36.05,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 20.77,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.69,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 12.5,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.42,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 7.05,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 60.76,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 37.33,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 58.02,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 57.05,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 52.43,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 68.85,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 77.27,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 71.43,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 10.71,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 115.51,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 43.53,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 37.91,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 11.85,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 21.63,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 183.34,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 84.13,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 110.92,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 32.55,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 36.3,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 204.7,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 65.7,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 648.07,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 34.26,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 9.76,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 20.46,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 40.91,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 19.83,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.52,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 6.78,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 1.82,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 6.39,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 34.83,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 34.01,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 60.83,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 65.38,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 64.06,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 67.36,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 78.33,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 62.71,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 9.61,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 94.22,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 42.66,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 39.53,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 10.88,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 19.5,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 172.6,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 82.62,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 120.86,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 33.17,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 31.05,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 191.6,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 62.7,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 801.72,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 56.39,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 9.74,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 20.24,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 56.26,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 22.41,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 8.54,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 15.65,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.95,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 7.51,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 85.3,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 70.75,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 79.47,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 99.43,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 132.77,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 91.3,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 202.25,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 80.48,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 10.03,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 132.83,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 47.29,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 42.07,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 13.65,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 32.88,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 225.55,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 125.28,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 142.61,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 42.1,
            "unit": "ms"
          },
          {
            "name": "threads: preview cpu",
            "value": 59.22,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 54.3,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 260.7,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 117.3,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 983.23,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 51.35,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 12.79,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 31.68,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 80.84,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 63.65,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 112.35,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 115.25,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 118.78,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 30.05,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1975.7,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 34.08,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 2620.04,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 71.32,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 6.27,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.75,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 2266.34,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 85.42,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 5.46,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.93,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1594.58,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 14.94,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 0.82,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "551544b03f625dd2cf1a65c77ae2c7033d9d1c7c",
          "message": "fix: stop opening a tab from restyling every panel in its set (#9465)\n\nOpening a tab in a side list restyled every panel in the set, and\nloading the set restyled every panel once per child it drew. The cause\nwas one rule in `packages/default/styles/tabs.css`:\n`lf-tabs[data-lf-views]:not(:has(> .lf-error)) > lf-tab::before`.\nChromium re-checks a `:has()` that sits above the rule's subject for\nevery element the rule governs, on each insertion or removal of a child\nof the set. #8773 removed the seat wrapper, so the strip, tab bar and\npanels became direct children of `lf-tabs`. From then on, every child\nthe set draws invalidates that `:has()` across all its panels.\n\nThe rule now tests `:not([data-lf-failed])`. The seat sets that\nattribute on the host whenever it shows the set's `.lf-error` box:\nstatus `failed` is set exactly when a failure view or a failure beside\nthe drawing stands (`browser/runtime/host/widget-seat.ts`, `seatStatus`\nand `seatMarks`). So a set whose module failed still shows each panel\nunder its name. The comment beside the rule says why it doesn't use\n`:has()`.\n\nVerification:\n\n- `leaf-dev bench documents --input reveal --read count --rounds 2`,\nbeside `main`:\n\n  | Reading | 32 | 64 | 128 | 256 | exponent |\n  |---|---|---|---|---|---|\n  | `reveal styles`, main | 1,425 | 1,465 | 1,545 | 1,704 | 1.00! |\n  | `reveal styles`, this PR | 1,351 | 1,351 | 1,351 | 1,351 | flat |\n  | `load styles`, main | 8,765 | 8,989 | 9,629 | 11,680 | 1.60! |\n  | `load styles`, this PR | 8,593 | 8,620 | 8,677 | 8,790 | 1.03 |\n\n`load passes` also drops at every size (115 → 81 at 256), though it\nkeeps a mark, as on `main`; #8491 tracks that one.\n- A bisect of the 12-07 → 12-08 range with the same count lands on #8773\n(`52bb15f0a`); its parent `b3b46e61a` is flat.\n- `test_a_tab_set_whose_module_could_not_load_shows_every_panel` covers\nthe failed set: it fails on \"the second panel stands without its name\"\nwhen the guard is removed, and passes with the new attribute.\n`tests/browser/widgets/test_tabs.py` and the registry-failure test in\n`test_render_initial_delivery.py` pass.\n\nThe issue's other marks are already gone on `main`. Prose and rows `aim\nblocks` have read flat since the 12-10 scheduled run (head\n`eab4ba9eed`), and #8940 fixed the document-page `aim` growth.\n\nCloses #8935 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-12-13T10:44:35Z",
          "url": "https://github.com/max-sixty/leaf/commit/551544b03f625dd2cf1a65c77ae2c7033d9d1c7c"
        },
        "date": 1797174539858,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1100.35,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 50.87,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 7.84,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 18.7,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 30.35,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 36.76,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.17,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 8.99,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.7,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 2.09,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 81.17,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 110.42,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 106.16,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 110.26,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 106.39,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 45.73,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 168.66,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 129.11,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 9.36,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 180.23,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 50.27,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 51.67,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 11.87,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 17.16,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 97.21,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 131.7,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 71.38,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 60.72,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 24.75,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 47.4,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 147.7,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 71.3,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 624.55,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 36.67,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 10.52,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 29.03,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 37.06,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 23.33,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 28.04,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 46.95,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.28,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 7.63,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 69.08,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 52.18,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 92.09,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 95.98,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 99.07,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 67.68,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 112.36,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 77.07,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 15.13,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 145.72,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 58.81,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 51.63,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 17.33,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 19.97,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 156.83,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 91.9,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 77.89,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 37.36,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 33.23,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 413.63,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 31,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 139.2,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 63.1,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 453.05,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 22.86,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 6.64,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 14.38,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 20.01,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 10.29,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.44,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 5.57,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 1.76,
            "unit": "ms"
          },
          {
            "name": "prose: write cpu",
            "value": 3.27,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 5.69,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 46.69,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 25.92,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 44.81,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 40.18,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 45,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 36.86,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 55.85,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 48.02,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 7.54,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 74.22,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 31.78,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 26.11,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 8.87,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 14.3,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 114.72,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 60.42,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 54.68,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 16.87,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 29.75,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 137.9,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 58.5,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 431.61,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 23.12,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 5.7,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 14.46,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 19.74,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 8.96,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 3.1,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 4.12,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 2.04,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 7.59,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 24.67,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 24.94,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 42.11,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 45.35,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 43.98,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 38.39,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 55.42,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 61.5,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 7.28,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 86.1,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 28.54,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 26.23,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 8.33,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 12.98,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 111.28,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 59.01,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 46.93,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 13.76,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 29.5,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 125.4,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 43.9,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 585.85,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 39.58,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 6.79,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 15.14,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 32.4,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 10.02,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 5.05,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 12.11,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.11,
            "unit": "ms"
          },
          {
            "name": "threads: write cpu",
            "value": 2.84,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 6.01,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 61.44,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 36.49,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 61.22,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 72.26,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 91.8,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 46.49,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 138.34,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 59.42,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 7.98,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 94.19,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 33.04,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 30.11,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 9.41,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 25.14,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 145.8,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 91.82,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 80.93,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 28.56,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 35.75,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 169.9,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 86.6,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 713.24,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 38.96,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 10.78,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 25.23,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 66.34,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 48.15,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 79.01,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 161.06,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 86.81,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 26.93,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1097.64,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 31.25,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 1625.42,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 68,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 5.93,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.34,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 1447.19,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 89.33,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 3.64,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 1.38,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 907.52,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 24.67,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 1.05,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "bdf1b725bdcd40f9db5e8dc41ffe2d6effceda80",
          "message": "plan: key owners' Command layers from their instances, Enter in ? on a chosen row, item 13's comparison after item 10 (#9598)\n\nThe plan's item 2 now says how a moved key owner's Command reaches its\ninstance. The owner's create function returns the Command's layer, built\nwith `X.toLayer(fn)` from that instance, and `application.ts` provides\nit. A Command that also needs a service builds its layer with an Effect\nthat captures the service. Before, the plan had `PageNavigation` carry\nthe page's walks. A fresh review of #9596 (undo) preferred building the\nlayer from the instance for all three keyboard steps in review (#9594,\n#9595, #9596): a service field adds a forwarding step and a\n`provideMerge`, and Effect UI's guides don't ask for either.\n`Command.Service.toLayer` takes a function directly.\n\nItem 2 also records the `?` order while owners move. The moved owners'\nrows list first until the last owner leaves the adapter. Enter in `?`\nruns only a row the user chose, or the first match for words they typed.\nSo `?` then Enter can no longer run whichever row happens to list first,\nwhich with #9596 would have been Undo.\n\nItem 13 now says its version comparison waits for item 10, which draws\nthe picker under the document’s root: today the picker draws under the\nfloating panel’s own root, where it can’t issue a Command the document’s\nroot owns.\n\nItem 15’s list of behaviour Mounts now counts the trace’s review\ngestures (#9565) and the table of contents (#9579) as done.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-12-14T10:14:44Z",
          "url": "https://github.com/max-sixty/leaf/commit/bdf1b725bdcd40f9db5e8dc41ffe2d6effceda80"
        },
        "date": 1797261462038,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1321.78,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 51.98,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 7.23,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 21.61,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 30.55,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 49.05,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 4.11,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 13.86,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.58,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 1.76,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 114.59,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 115.33,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 139.81,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 120.85,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 120.74,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 50.85,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 192.67,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 132.56,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 9.93,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 206.36,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 52.74,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 59.84,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 11.4,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 23.61,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 91.57,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 166.26,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 83.26,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 65.25,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 35.09,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 54.1,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 196.7,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 72.1,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 680.32,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 40.08,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 9.65,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 32.53,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 42.12,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 24.93,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 28.31,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 49.06,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.24,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 8.52,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 43.88,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 55.69,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 87.36,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 95.28,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 95.97,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 86.99,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 123.27,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 98.38,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 15.41,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 133.61,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 52.64,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 50.12,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 15.49,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 21.12,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 176.49,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 99.83,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 88.98,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 44.21,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 37.47,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 522.06,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 41.3,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 174.4,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 66.8,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 482.69,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 25.8,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 5.65,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 15.44,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 21.14,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 7.88,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 1.97,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 5.88,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 3.16,
            "unit": "ms"
          },
          {
            "name": "prose: write cpu",
            "value": 2.15,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 7.5,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 46.91,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 30.84,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 43.33,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 40.47,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 41.43,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 42.25,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 55.14,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 60.26,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 6.96,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 80.74,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 34.18,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 30.69,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 8.04,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 14.25,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 135.24,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 71.62,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 56.69,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 16.96,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 40.85,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 157.9,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 59.2,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 530.37,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 29.11,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 7.41,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 17.14,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 24.47,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 10.93,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 3.56,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 5.31,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 1.35,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 8.46,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 29.88,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 29.94,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 62.37,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 49.37,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 43.13,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 40.11,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 59.61,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 55.74,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 8.77,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 89.91,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 36.68,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 31.01,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 9.44,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 15.48,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 136.94,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 68.38,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 52.59,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 21.07,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 41.7,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 158.2,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 74.3,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 665.99,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 45.08,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 7.05,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 18.11,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 41.01,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 12.11,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 5.89,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 13.6,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.71,
            "unit": "ms"
          },
          {
            "name": "threads: write cpu",
            "value": 3.42,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 6.38,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 71.34,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 44.95,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 65.85,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 88.45,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 98.2,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 64.26,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 173.47,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 70.3,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 8.85,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 116.57,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 41.69,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 35.38,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 9.43,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 28.09,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 174.2,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 106.36,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 85.01,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 28.48,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 55,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 204.6,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 100.3,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 816.23,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 42.61,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 10.88,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 19.68,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 80.27,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 55.48,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 79.96,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 146.3,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 87.16,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 28.11,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1304.01,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 36.95,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 1882.62,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 76.63,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 6.07,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.27,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 1643.2,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 109.29,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 5.75,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.94,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1093.59,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 27.01,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 3.03,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "26261d3ab86f60046bd759d3e44406eaacb6f3c9",
          "message": "Take Go-to down on any key it has no use for, heard on the document (#9722)\n\nEvery key is Go-to's while it stands, and one it has no use for takes it\ndown (`go-to-sequence.ts` header). Since #9661, Leaf hears keys on the\ndocument, and a surface that stands over the page and claims every key\nheard a key it binds no row for only through its miss row, and only a\nprinted one. So F2, an arrow, PageDown or ⌘C left Go-to standing. The\ndaily journey `test_a_thread_walk_card_leaves_and_returns_with_its_anchor`\ncaught it with F2.\n\nThe miss row now hears every key no row of its scope binds, except a\nmodifier alone and a key the focused control answers itself, such as\nEnter on a link. The keyboard's taking listener hears a printed key,\nwhich runs nothing else, as before. The native listener hears any other\nkey, which keeps the browser's answer, and its press names no binding.\n`KeyListener` still decides every key from the one reading. With Go-to\nopen, on the page or in Leaf's chrome:\n\n- F2 closes Go-to and leaves the page where it is.\n- ↓ closes Go-to and scrolls the page, as it does with Go-to closed.\n- ⌘C closes Go-to and copies.\n- `;` closes Go-to and says \"No g ; shortcut here\", as before.\n\nThe margin's and a reply's reactions put themselves away on such a key,\nas on a printed one. The target picker's hints stay, as they do on a\nprinted miss, and say nothing for a key that isn't printed.\n\nA call the maintainer may reverse: Leaf's own command for such a key\nruns on its next press, not this one. ↓ on a row of Threads closes Go-to\nand walks no row, and the next ↓ walks. Before #9661, Leaf closed Go-to\nand heard the key a second time, so ↓ walked at once. A second hearing\nreads Go-to's keys until the view that reports them redraws, a microtask\nlater, and Playwright's Firefox runs no microtasks between a key's\nlisteners (probed with two listeners on a plain page). That is why\n`test_a_key_go_to_leaves_unanswered_closes_it_and_walks_threads` failed\nin Firefox from #9606 until #9661 replaced it (#9664). One hearing gives\nthe same result in every engine.\n\nBehavior changes from main:\n- ↓ under Go-to closes it, where #9661 left it standing while the page\n  scrolled. ⌘Z and PageDown close it and keep the browser's answer.\n- While a surface with a miss row stands, a page's listener in bubble\n  no longer hears a key that isn't printed, other than a modifier or the\n  focused control's own press. It already heard no printed key there.\n\nTests: `test_a_key_go_to_has_no_use_for_takes_it_down` (page focus;\nChromium, Firefox) and `..._over_threads` (a row of Threads; Chromium,\nFirefox, WebKit) replace the two tests #9661 wrote for Go-to standing\nunder an arrow. Both fail on main in every engine and pass here, as does\nthe journey. The runtime test from #9379 that held ⌘L and F2 to be no\nmiss now holds that each closes Go-to unprevented and shows no notice,\nand that a lone Shift leaves Go-to standing.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-12-15T10:46:51Z",
          "url": "https://github.com/max-sixty/leaf/commit/26261d3ab86f60046bd759d3e44406eaacb6f3c9"
        },
        "date": 1797349841883,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1865.04,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 66.54,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 9.27,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 26.39,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 43.84,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 65.76,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 6.97,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 14.83,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 2.55,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 2.37,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 181.72,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 168.01,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 250.69,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 162.65,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 175.84,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 81.57,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 278.83,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 197.96,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 9.1,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 306.57,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 69.64,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 70.79,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 14.55,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 26.07,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 148.02,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 223.43,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 121.28,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 112,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 32.84,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 82.7,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 294.3,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 115.6,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 938.22,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 47.17,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 13.79,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 30.38,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 55.69,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 29.48,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 31.76,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 62.94,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 2.73,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 9.36,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 56.09,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 91.68,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 110.17,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 152.79,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 119.34,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 88.8,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 155.09,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 103.44,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 15.41,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 177.49,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 65.56,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 62.57,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 19.66,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 24.65,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 216.33,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 121.34,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 109.94,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 51.37,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 43.85,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 678.54,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 51.1,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 217.5,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 83.1,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 708.23,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 32.26,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 8.95,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 20.64,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 32.92,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 13.04,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.36,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 11.43,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.14,
            "unit": "ms"
          },
          {
            "name": "prose: write cpu",
            "value": 2.06,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 8.38,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 84.07,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 39.56,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 78.61,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 53.8,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 53.39,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 63.49,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 83.07,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 83.08,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 8.69,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 104.07,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 41.75,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 36.29,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 10.28,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 16.44,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 170.23,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 87.35,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 76.94,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 26.27,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 46.1,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 200.5,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 67.9,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 711.7,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 36.67,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 8.72,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 20.57,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 34.21,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 13.91,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.56,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 8.64,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.79,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 6.95,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 39.66,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 38.2,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 63.97,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 66.43,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 57.32,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 57.88,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 77.52,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 79.72,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 7.75,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 100.52,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 42.13,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 37.75,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 10.72,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 15.55,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 174.61,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 84.47,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 77.28,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 26.97,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 48.55,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 198.6,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 67.8,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 931.54,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 62.6,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 9.15,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 20.92,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 54.73,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 14.13,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 8.24,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 17.9,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.8,
            "unit": "ms"
          },
          {
            "name": "threads: write cpu",
            "value": 2.27,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 9.6,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 98.71,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 67.09,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 88.25,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 119.69,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 122.57,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 92.35,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 229.1,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 102.38,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 8.05,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 162.68,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 47.11,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 40.69,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 10.95,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 31.36,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 250.85,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 147.2,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 119.24,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 32.96,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 62.2,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 291.9,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 139.2,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 1112.09,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 60.07,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 14.26,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 26.24,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 112.44,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 68.54,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 104.95,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 201.37,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 123.57,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 31.53,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 2587.61,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 48.14,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 2777.03,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 99.26,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 7.11,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 3.11,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 2430.79,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 152.25,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 6.77,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.14,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1568.02,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 39.51,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 3.7,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "8021505e9ede2b1a83b2f7158034a2a7b65ec119",
          "message": "Preserve and style echoed inline markup via canonical Inline readings (#9813)\n\nPreserve and style echoed inline markup (`<code>`, `<em>`, `<strong>`,\n`<kbd>`, `<sub>`, `<sup>`, `<code class=\"language-math\">` formulas, and\nother safe HTML phrasing tags) across Leaf chrome, tooltips, and bundled\nwidgets by unifying display readings onto one canonical `Inline` type,\none shared CSS face, and one stateless Temml formula engine.\n\nPreviously, echoed words lost inline formatting whenever Leaf showed\nthem away from where the author wrote them (for example, a\n`<figcaption>` containing `<code>page check --render</code>` opened in\nthe image lightbox, or a heading/option containing `<code\nclass=\"language-math\">x^2</code>`): display readers flattened DOM,\n`Source`, and Markdown into plain strings, `code-face.css` stopped at\n`.lf-chrome` and `[data-lf-gen]` widgets, and Temml typesetting lived\ninside `readings/formulas.ts` where `lib/inline.ts` could not reach it.\n\n### Key changes\n\n- **Shared inline CSS face (`browser/styles/components/inline-face.css`,\n`control-face.css`, `src/leaf/source/layer.py`)**: split inline `code`,\n`samp`, and `kbd` rules into `inline-face.css` (excluding typeset\n`code:where(:not([data-lf-formula]))` so shadow trees stay unstyled like\ndocument `WRAPPING`), composed onto `DRAWN_TEXT` and `.lf-phrasing` in\n`layer.py` and into `PAGE_SCOPE` in `build/styles.mjs` (rebuilding\n`reading-faces.css` and `ui-faces.css`). Scoped `sub`/`sup`\n`line-height: 0` to `:where(.lf-phrasing :is(sub, sup))` in\n`control-face.css` so authored page prose keeps its own line height.\n- **Canonical `Inline` representation and formula engine\n(`browser/runtime/lib/inline.ts`, `lib/formulas.ts`,\n`lib/base-layer.ts`, `readings/formulas.ts`)**: `Inline` is a plain\n`string` when unformatted or a frozen non-empty `readonly InlineNode[]`\ncarrying safe phrasing tags (with tag-aware `safeInlineAttrs` retaining\nonly `dir`, `lang`, and `class=\"language-math\"` on `<code>`). Split\nstateless lazy Temml loading (`loadFormulas`, never rejecting),\nfont/wrapping setup, `formulaElement`, and `typesetFormula` into\n`lib/formulas.ts` (mirroring `lib/syntax-tokens.ts` +\n`readings/syntax.ts`; `readings/formulas.ts` keeps page dressing and\n`LayerClient` error reporting; `field-editor-preview.ts` imports from\n`lib/formulas.ts`). `drawInline` renders echoed `<code\nclass=\"language-math\">` with the same canonical element and\n`typesetFormula` pass (keyed by sibling index, `.prop(\"textContent\",\nlatex)`, `PendingTaskEvent` during cold load, no duplicate error\nreports), while `excerptInline` keeps formulas atomic and\n`inlineOfSegments`/`excerptInlineOf` drop `language-math` on partial\nslices.\n- **Unified Leaf readers (`browser/runtime/readings/passages.ts`,\n`addressable-names.ts`, `records/thread/messages.ts`)**: one\n`sourceInlineOf` walker handles both `named` (matching DOM and Python\nedge spacing) and `sourceInline` (preserving phrasing adjacency).\n`Naming` carries `{ by, inline }` so plain names project `inlineText`\nwithout double-walking. `openingLine` uses one `openingInlineFrom`\nwalker over `textNodesUnder(..., \"says\")` + `inlineOfSegments` for both\ninertly parsed Markdown messages and authored HTML `sourceBox` messages.\n- **Upgraded display and package APIs (`widget-api.ts`,\n`effect-widget.ts`)**: `nameOf`, `anchorLabel`, `named`, `answerWords`,\n`readObligations().work.*.detail`, `OfferAnswers`/`DrawnRow` choice\n`title`/`description`, and `sourceInline` (beside `sourceText`) return\n`Inline`, while `says` and `sourceText` remain `string`. Migrated chrome\nsurfaces and bundled widgets (`lf-toc`, `lf-gloss`, `lf-options`,\n`lf-activity`, `lf-tabs`, `lf-draft`, `dial`, `lf-deck`,\n`lf-playground`, `lf-my-work`, `lf-agent-work`, `lf-work-plan`) to\nrender through `drawInline` and read `inlineText` only at plain-text\nsinks.\n- **Circumspect formula authoring eval\n(`evals/formulas-display-as-math/case.yaml`)**: adds a route-agnostic\nquantitative reference-card authoring eval graded by `draw_failures.py`\nand a visual `agent-rubric` over desktop and phone screenshots.\n\n### Trade-offs and reviews\n\n- **Maintainer and cross-model reviews**: Max approved upgrading the\npublic display APIs to `Inline`, restoring echoed LaTeX formulas through\nthe canonical `lib/formulas.ts` engine, keeping native `<math>` MathML\ncapture out of `Inline` (authored `<math>` renders natively on the page,\nwith 0 of 726 local page families using `<math>` in naming elements),\nand adding the circumspect formula eval. Both Opus and Astra\nindependently reviewed the public `Inline` API, the `lib/formulas.ts`\ndesign, and the final commits.\n\n### Verification\n\n`pnpm run check` (2,068 runtime tests + 98 worker tests), 25/25\n`pre-commit` hooks (including `effect-census`), model and eval tests\n(`test_interact_layer.py`, `dev/tests/test_evals.py`), Chromium browser\nsuites (`tests/browser/test_render_formulas.py` covering authored +\nechoed formulas and `x^2 → y^3 → hello` live revisions, plus\n`tests/browser/controls/test_previews.py` asserting inline-code parity\nacross 13 surfaces in `reading` and `ui` themes), and a 1-sample live\nrun of `formulas-display-as-math` (`claude-code/head`, 4/4 assertions\npassing).\n\n> _This was written by Antigravity on behalf of max-sixty_",
          "timestamp": "2026-12-16T10:41:14Z",
          "url": "https://github.com/max-sixty/leaf/commit/8021505e9ede2b1a83b2f7158034a2a7b65ec119"
        },
        "date": 1797435375616,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1487.25,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 54.27,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 9.07,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 23.97,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 36.59,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 58.26,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 6.32,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 12.98,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 3.58,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 2.41,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 147.82,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 129.68,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 174.44,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 138.81,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 145.39,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 108.57,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 252.69,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 159.63,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 10.07,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 270.88,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 56.92,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 69.44,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 15.44,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 19.86,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 109.56,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 188.45,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 112.47,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 82.68,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 31.43,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 66.9,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 205.7,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 87.3,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 766.02,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 39.93,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 14.81,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 26.09,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 48.89,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 26.38,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 26.49,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 50.75,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.2,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 9.43,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 64.57,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 62.4,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 114.94,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 107.84,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 99.43,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 134.68,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 171.73,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 99.73,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 14.99,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 156.46,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 61.03,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 65.12,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 21.93,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 23.12,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 214.45,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 104.63,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 101.58,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 60.25,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 37.61,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 581.39,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 49.7,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 188.4,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 76.2,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 657.04,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 31.44,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 9.43,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 21.55,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 32.23,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 13.11,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 4.44,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 9.84,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 4.88,
            "unit": "ms"
          },
          {
            "name": "prose: write cpu",
            "value": 3.66,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 10.64,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 63.76,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 42.31,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 57.62,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 55.89,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 51.6,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 108.66,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 111.48,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 74.45,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 9.56,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 98.7,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 42.24,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 38,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 11.74,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 16.88,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 173.9,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 82.34,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 79.81,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 26.58,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 45.6,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 169.7,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 59.7,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 582.33,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 33.25,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 7.81,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 21,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 30.26,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 13.01,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.08,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 8.56,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.71,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 6.12,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 33.95,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 31.87,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 56.76,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 53.84,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 49.65,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 92.15,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 90.04,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 70.54,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 8.65,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 90.46,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 38.11,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 34.73,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 12.02,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 15.88,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 158.89,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 73.94,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 65.72,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 24.34,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 49.5,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 193.4,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 64.9,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 799.27,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 51.95,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 9.94,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 22.65,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 52.63,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 14.69,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 7.88,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 17.34,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 3.6,
            "unit": "ms"
          },
          {
            "name": "threads: write cpu",
            "value": 3.67,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 13.69,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 66.09,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 52.32,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 75.4,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 87.73,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 99.51,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 117.92,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 247.18,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 82.84,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 9.12,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 148.69,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 42.22,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 38.74,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 14.97,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 19.42,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 253.42,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 122.89,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 91.92,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 33.34,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 48.1,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 261.2,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 100.2,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 868.1,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 55.13,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 13.31,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 21.09,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 71.76,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 59.06,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 82.63,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 161.65,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 95.21,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 25.86,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1862.99,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 40.56,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 2100.06,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 86.01,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 6.43,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.76,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 1871.62,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 124.04,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 5.89,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 1.82,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1299.47,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 32.58,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 3.4,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "00aa654ecb4b0d3ef013a4590c361f78b068f70b",
          "message": "feat(diff): collapse blank gutter column on one-sided files (#9985)\n\nCollapse the unused second line-number column in `lf-diff` when a parsed\nfile carries lines on only one side, reclaiming 24.4 px on 2-digit files\nand 32.5 px on 3-digit files so newly added and deleted files wrap less.\n\n`Rendering` now carries `columns` (`1 | 2`), derived from\n`file.deletionLines.length > 0 && file.additionLines.length > 0`. When\n`columns` is `1`, `gutter()` emits one line-number span and\n`--lf-diff-gutter` computes `calc(1 * (digits + 1)ch + ...)`.\n`.lf-diff-line-number` switches from `repeat(2, var(--lf-diff-digits))`\nto `grid-auto-flow: column; grid-auto-columns: var(--lf-diff-digits)`\nwith no new custom property, attribute, or public package-interface\nchange. All downstream offsets (markers, hanging indent,\n`--lf-diff-code-at`, notes, separators, and thread outlets) follow\n`--lf-diff-gutter`.\n\n**What a reader sees differently:** added and deleted files show a\nsingle line-number column instead of a blank pair beside the `+`/`-`\nmarker. Unhydrated `-U0` insert-only or delete-only diffs on a modified\nfile (where `file.type === \"change\"` and the other side has zero lines,\nso no gap can expand) also render in one column; standard modified files\nand hydrated `-U0` diffs that can expand stay two-column, and live\nupdates (including late hydration) transition between one and two\ncolumns.\n\n**Review & checks:** Requested as part of the UI hill-climbing campaign\n(`patch-review` wrapped lines in newly added `test_uploader.py`).\nIndependently reviewed with a `/make-parsimonious` pass by a fresh\nAntigravity reviewer instead of the external harness preferred by\n`/review`, per the user's instruction to spend Antigravity tokens first\n(0 production cuts; browser tests trimmed from +248 to +124 net lines\nand folded into `test_a_diff_gutter_numbers_each_file_in_its_own_column`\nwith a live 1-to-2-column toggle, confirmed by the same reviewer).\nVerified via `wt lint`, `pnpm run check`, `leaf-dev probe --base` (−24.4\npx / −32.5 px), `tests/runtime/lf-diff-story.test.mjs` (22/22), and the\ntargeted `tests/browser/widgets/test_diffs.py` browser tests (including\n1/2/1 toggle, hydration expansion, and non-commentable thread-message\ndiffs), plus cross-engine verification that the 2-column whitespace text\nnode creates no third grid track.\n\n> _This was written by Antigravity on behalf of max-sixty_",
          "timestamp": "2026-12-17T10:47:19Z",
          "url": "https://github.com/max-sixty/leaf/commit/00aa654ecb4b0d3ef013a4590c361f78b068f70b"
        },
        "date": 1797507554259,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks in Firefox: load cpu",
            "value": 2393.62,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 95.8,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 7.12,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 3.35,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 2183.6,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 112.03,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 5.57,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.44,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1367.36,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 32.15,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 1.94,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "0c61940995a350cab8932e052548c29bfd4da808",
          "message": "Unify off-rail pin placement, add ThreadMark, and keep status markers rail-only (#10149)\n\nCloses #9906. Closes #10018.\n\nReplaces the sticky-bar stopgap and heading-row slide workarounds with\none off-rail pin seating rule, unifies widget thread buttons into\n`<ThreadMark />`, and restricts status-only margin rows (`On Me`,\n`Queued`, `Delivered`, `Stale`, `Working`) to the open desktop right\nrail. Also addresses the remaining phone margin-marker defects noted in\n#10055 (CSS `::marker` bullet overlap, 44 px touch pin collision, and\noff-rail corner alignment). #7863 (anchored comment boxes) stays in the\nbacklog for a separate pass.\n\n### Key files and approach\n\n- **Off-rail pin placement**\n(`browser/runtime/annotations/annotation-overlay/pin-seating.ts`,\n`margin-placement.ts`, `margin-layout.ts`,\n`browser/runtime/dom/geometry.ts`, `annotation-theme.css`,\n`surfaces.css`): Deletes the scroll-dependent sticky-box stopgap and\n`TODO` in `pin-seating.ts`, replacing it with a scroll-invariant\nvertical-sticky check (reserving the opening header's natural flow slot\nwhen a top-sticky bar opens a shared holder above the target, while\nleaving horizontally-sticky cells untouched) alongside declared\n`headerInset` / `footerInset`. Bounds `asideOf` horizontal slides to\n`Math.max(span.left, bounds.left)` with explicit `outsideLeft` for left\ngutters, fixing #10018's 913 px jump and removing the strict `xfail` on\n`test_trace_comments_restore_an_exact_image_and_duplicate_named_element`.\nAdds private `framedTopInset` and touch-reach allowance in `alignedWith`\nso pins stay inside bordered frames and center beside corner controls on\ndesktop and phone. Covers outside CSS `::marker` bullets via\n`markerReach`, widens the 26 px face / 44 px touch-reach rule to every\n`.lf-margin-entry`, and checks `body` overflow plus `--lf-full-height`\nin `documentScrolls` to prevent workspace footer overflow.\n- **Unified `<ThreadMark />`** (`browser/runtime/threads.ts`,\n`records/thread/outlets.ts`, `application.ts`, `margin-projection.ts`,\n`packages/default/widgets/lf-group.ts`, `shot-component.ts`, deletes\n`comment-mark.ts`): Exports `ThreadMark` (`{ role?, class? }`) so\nwidgets with a Comment control carry the widget's thread badge,\nunread/draft/turn state, and card toggle directly instead of spawning a\nduplicate margin row. Anchors single-question `<lf-group>` workflow\nreceipts on the group via `questionPlace` (`annotation-inventory.ts`),\nmatching `On Me`.\n- **Rail-only status rows** (`browser/runtime/features/margin-model.ts`,\n`margin-projection.ts`, `margin-layout.ts`,\n`skills/leaf/references/page-layout.md`,\n`examples/developer/feature-gallery.html`): `railOnlyRow` marks rows\ncarrying only `on-me`, `sent`, `pickup`, `waiting`, or `activity` status\nitems; `margin-layout.ts` withholds them whenever a row falls back to\n`place === \"pin\"` (phone, narrow panes, workspaces, wide cards), leaving\noff-rail pins to interactive rows (threads, drafts, suggestions,\nchanges, and package contributions) while the floating panel, option\nstate, and deck strips carry question and delivery status.\n\n### Decisions to weigh\n\nMax approved all three product and interface calls on the review page:\nnarrowing this pass to margin markers (#7863 deferred), adding\n`<ThreadMark />` with `{ role?, class? }` only (an independent\ncross-harness review confirmed no smaller public interface covers the\nwidget need without exposing a marker-kind taxonomy and trimmed ~390\nlines before final checks), and restricting status-only rows to the open\ndesktop right rail. Updated tests reflect the three intentional behavior\nchanges: single-question `<lf-group>` receipts anchor on the group,\n`ThreadMark` widgets own their threads without a duplicate margin row,\nand status-only rows stay withheld off-rail.\n\n### Verification\n\n`wt lint`, `pnpm run check` (hooks, tools, framework, browser build\ncheck, 2,100+ runtime tests, 99 worker tests), `uv run leaf-dev\nplacement pins --base` (0 unaccepted faults across 32 desktop and phone\ncases; new `nested-list-marker` fails on base and passes on head),\n`leaf-dev bench asks threads decks --sizes 16,32,64 --read count --base`\n(0 newly over-limit growth readings), and targeted Playwright margin,\nstatus, anchor, navigation, and trace suites all pass.\n\n> _This was written by Antigravity on behalf of @max-sixty_",
          "timestamp": "2026-12-18T10:50:02Z",
          "url": "https://github.com/max-sixty/leaf/commit/0c61940995a350cab8932e052548c29bfd4da808"
        },
        "date": 1797607893859,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1653.94,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 55.82,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 10.3,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 26.04,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 39.26,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 56.26,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.84,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 9.06,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.9,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 2.74,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 164.13,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 148.19,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 167.56,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 152.47,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 117.24,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 111.64,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 250.22,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 187.51,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 9.81,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 230.59,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 42.95,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 41.89,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 15.24,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 19.38,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 133.69,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 196.31,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 107.53,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 86.87,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 32.47,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 76.55,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 233.9,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 79.5,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 693.66,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 39.46,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 12.99,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 38.9,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 35.81,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 25.09,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 26.89,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 53.13,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.31,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 9.22,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 53.57,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 60.17,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 74.16,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 108.25,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 94.3,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 135.15,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 145.65,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 76.21,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 16.18,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 163.11,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 50.05,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 47.15,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 19.43,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 22.87,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 280.87,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 107.64,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 105.86,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 45.96,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 40.4,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 473.99,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 49.7,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 181.7,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 75.6,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 545.94,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 29.2,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 8.55,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 22.11,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 28.26,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 12.28,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.12,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 9.04,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.6,
            "unit": "ms"
          },
          {
            "name": "prose: write cpu",
            "value": 3.3,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 3.35,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 57.9,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 34.15,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 48.6,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 45.05,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 40.13,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 98.65,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 91.47,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 70.77,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 8.99,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 96.69,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 39.4,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 32.71,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 12.77,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 16.7,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 210.82,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 81.08,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 70.06,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 21.6,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 45.35,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 189.5,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 66.1,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 553.8,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 33.46,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 9.41,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 29.05,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 28.73,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 13.21,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 3.96,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 6.14,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 1.38,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 9.63,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 39.99,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 38.06,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 59.03,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 48.73,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 37.58,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 98.07,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 95.38,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 59.67,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 8.63,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 96.28,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 35.98,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 31.22,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 12.93,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 17.66,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 177.58,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 85.65,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 64.68,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 21.63,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 49.95,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 200.3,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 66.4,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 760.68,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 49.59,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 9.54,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 29.85,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 29.94,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 14.58,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 6.56,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 17.18,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 3.27,
            "unit": "ms"
          },
          {
            "name": "threads: write cpu",
            "value": 3.4,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 3.34,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 65.97,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 52.71,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 65.06,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 87.19,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 88.55,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 110.55,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 237.38,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 81.25,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 9.14,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 117.83,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 37.18,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 32.73,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 12.96,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 20.03,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 212.09,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 105.97,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 87.92,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 31.08,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 54.35,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 303.3,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 99.8,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 842.95,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 48.32,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 12.59,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 21.54,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 70.28,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 44.53,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 70.55,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 147.1,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 93.78,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 28.53,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1924.2,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 40.85,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 2313.21,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 106.46,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 5.68,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.68,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 2099.81,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 123.74,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 6.07,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 1.86,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1296.77,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 32.49,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 3.86,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "4988ffee39b6ea66b320bb2d6d0143b8e59c5ba1",
          "message": "Add explicit intervention and shared CompactActivity schema (#10309)\n\nReplace page-level `activity.next_actor`, page-level `reason:\n\"terminal\"`, and `state: \"done\"` with an explicit `intervention` field\n(`\"terminal\" | \"nudge\" | \"reclaim\" | null`) and a Python-owned headline\n(`\"running\" | \"stalled\" | \"waiting\" | \"idle\"`, with `later`-only plans\nreading `\"idle\"`). Share this reading whole as `$defs.CompactActivity`\nacross served `Activity`, `LivePage` (`PAGE_LISTING` bumped to\n`since=3`), generated `browser/types/contract.d.ts`, and\n`hooks/claude-code.ts`.\n\n`CompactActivity` is a four-branch discriminated union on `state`,\nremoving unreachable branches in `packages/fleet/widgets/model.ts`\n(`state === \"done\"`, `strandedAway`, and `running` with `presence ===\n\"gone\"`) while updating Fleet's `waitsOnlyOnReader` and\n`packages/fleet/scripts/order.py` onto `state === \"idle\"` and\n`intervention` (so `later`-only pages group with idle sessions waiting\non the user). In `hooks/claude-code.ts`, `intervention === \"reclaim\"`\nnow takes the warning tone (matching the Leaf icon) while keeping the\nband's existing words. Also updates\n`dev/leaf_dev/commands/journey/_journey.py`'s Escape check to expect\n`\"idle\"`.\n\nRequested by max-sixty; design audited by Codex and branch reviewed with\nparsimony cuts by Claude Code (1,364 real `canonical_activity` readings\nvalidated against `$defs.Activity`). Verified with `wt lint`, `pnpm run\ncheck`,\n`tests/model/{test_activity,test_wait,test_model_folds,test_fleet_order}.py`,\n`tests/browser/test_fleet.py`,\n`tests/process/test_interact_claude_code_module.py`,\n`tests/process/test_interact_server.py`, and\n`dev/tests/process/test_website_server.py`.\n\n> _This was written by Antigravity on behalf of max-sixty_",
          "timestamp": "2026-12-19T10:35:22Z",
          "url": "https://github.com/max-sixty/leaf/commit/4988ffee39b6ea66b320bb2d6d0143b8e59c5ba1"
        },
        "date": 1797687969163,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1753.8,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 60.4,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 11.05,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 29.55,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 41.52,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 59.27,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.1,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 23.38,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.95,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 2.91,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 173.6,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 151.72,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 164.74,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 116.05,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 117.66,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 114.59,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 274.59,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 191.79,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 11.31,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 235.91,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 45.74,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 45.48,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 15,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 23.56,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 138.62,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 180.2,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 100.64,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 84.89,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 29.74,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 68.7,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 231.8,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 97.7,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 774.86,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 43.01,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 12.05,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 29.36,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 37.41,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 20.12,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 24.57,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 51.82,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.87,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 15.3,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 68.41,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 54.95,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 93.42,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 92.18,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 92.63,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 133.39,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 132.84,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 75.72,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 16.88,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 141.24,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 82.34,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 55.01,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 20.99,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 26.28,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 192.57,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 114.32,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 94.41,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 42.47,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 43.23,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 405.66,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 56.4,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 188.6,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 83.7,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 855.14,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 52.37,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 10.72,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 18.67,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 67.85,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 43.95,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 65.04,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 122,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 86.45,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 31.8,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1671.27,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 38.57,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 2306.87,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 114.43,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 6.9,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.41,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 2144.23,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 129.47,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 5.21,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 3.53,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1253.43,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 28.34,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 3.26,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "a5983967edcee97c264478c303cb99e4a9e59859",
          "message": "Settle words an input method composes on a blank draft line (#10425)\n\nWords an input method composes on the blank line between two paragraphs\nof a draft no longer join the paragraph below: composing `x` there now\ngives `Alpha.\\n\\nx\\n\\nBravo.`, as typing it does, where before it gave\n`Alpha.\\n\\nx\\nBravo.`. The new test\n`test_words_composed_on_a_blank_line_keep_the_block_gap` composes `x`\nthere; it fails on `main` and passes with the change in Chromium and\nFirefox, and its run trips neither page watch in either engine.\n\nThe settling filter in `field-editor-settling.ts` passes\n`input.type.compose` transactions through untouched, so a running\ncomposition isn't disturbed, and nothing settled the composed words\nafterwards. With this change, `composed` in that module records the\nstate where the composition began and the changes it made, and settles\nthem with the same `settled` the typed path uses, as their own undo\nstep, once the content element's `compositionend` fires. How the\nsettling goes in depends on when CodeMirror takes in the last composed\nwords:\n\n- **Firefox** takes them in after `compositionend`. The settling joins\nthat last composed transaction, the way the typed path's filter does, so\nthe field never reports the unsettled words. With the settling as a\nseparate dispatch, the field reported `Alpha.\\n\\nx\\nBravo.` first and\nthen changed it with no input of its own, which `tests/words_watch.js`\nreports.\n- **Chromium** has already taken them in before the end, so the settling\nis dispatched in a microtask after `compositionend`.\n\nDisabling either path fails the test in that path's engine and leaves it\npassing in the other.\n\n**Test harness.** `tests/write_watch.js` gets one `EXPECTED` entry:\nwhile a composition runs (through the task that ends it), a text write\nin a CodeMirror line isn't reported as unchanged. Chromium's own commit\nof a composition writes the composed text node again with the same\nwords, between the commit's `beforeinput` and `input`. With every\ntext-node setter instrumented, no script makes that write, and it\nhappens in a bare CodeMirror view with no Leaf code. A real input\nmethod's commit makes the same write. Without the entry the test fails\non `main` as well.\n\n**Not covered: Android (EditContext).** There composition events fire on\nthe `EditContext`, not on `contentDOM`, so this handler never runs and\nthe words stay as composed. Covering it needs a listener that follows\n`text-field.ts` detaching and reattaching `content.editContext`, and a\ndevice or emulator to check it. Until then #10148 stays open for that\npath.\n\nRefs #10148 — automated triage\n\n---------\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>\nCo-authored-by: leaf-agent <leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-12-20T10:37:23Z",
          "url": "https://github.com/max-sixty/leaf/commit/a5983967edcee97c264478c303cb99e4a9e59859"
        },
        "date": 1797782033052,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 2043.51,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 84.03,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 13.46,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 31.6,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 50.76,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 72.14,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 5.73,
            "unit": "ms"
          },
          {
            "name": "asks: hint-scroll cpu",
            "value": 33.98,
            "unit": "ms"
          },
          {
            "name": "asks: pick-scroll cpu",
            "value": 74.58,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 9.92,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.57,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 1.64,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 199.66,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 159.82,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 186.37,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 141.4,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 167.51,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 128.17,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 313.48,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 197.6,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 11.54,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 255.71,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 48.77,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 45.86,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 21.9,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 24.76,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 148.34,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 236.13,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 117.95,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 58.4,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 28.23,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 93.7,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 273,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 128.3,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 898.9,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 45.05,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 16.63,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 44.21,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 37.45,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 21.35,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 30.99,
            "unit": "ms"
          },
          {
            "name": "document: hint-scroll cpu",
            "value": 36.76,
            "unit": "ms"
          },
          {
            "name": "document: pick-scroll cpu",
            "value": 33.65,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 68.38,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.87,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 10.22,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 55.83,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 64.32,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 80.59,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 122.01,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 136.8,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 149.89,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 159.62,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 99.88,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 17.48,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 133.64,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 55.37,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 46.81,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 29.34,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 30.7,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 243.16,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 131.51,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 69.48,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 37.11,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 40.43,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 491.48,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 65.6,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 233,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 117.2,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 670.84,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 29.96,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.85,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 26.54,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 32.41,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 12.41,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.87,
            "unit": "ms"
          },
          {
            "name": "prose: hint-scroll cpu",
            "value": 18.92,
            "unit": "ms"
          },
          {
            "name": "prose: pick-scroll cpu",
            "value": 25.69,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 10.2,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.58,
            "unit": "ms"
          },
          {
            "name": "prose: write cpu",
            "value": 1.46,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 2.84,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 82.09,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 38.82,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 55.77,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 49.64,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 51.57,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 114.68,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 109.43,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 68.87,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 10.08,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 98.98,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 37.43,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 39.45,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 14.55,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 19.13,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 185.72,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 80.16,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 49.09,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 19.5,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 63.7,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 220.9,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 108.2,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 690.64,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 30.35,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 11.55,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 28.06,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 31.86,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 12.34,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 3.89,
            "unit": "ms"
          },
          {
            "name": "rows: hint-scroll cpu",
            "value": 5.97,
            "unit": "ms"
          },
          {
            "name": "rows: pick-scroll cpu",
            "value": 5.46,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 6.76,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 2.61,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 10.68,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 44.09,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 40.57,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 61.62,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 61.07,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 48.96,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 109.32,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 104.07,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 73.15,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 10.07,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 100.15,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 35.58,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 31.65,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 14.83,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 18.52,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 240.87,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 78.56,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 51.13,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 19.45,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 63.9,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 234.1,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 122,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 931.34,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 55.81,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 12.46,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 26.66,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 33.03,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 13.51,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 8.83,
            "unit": "ms"
          },
          {
            "name": "threads: hint-scroll cpu",
            "value": 35.11,
            "unit": "ms"
          },
          {
            "name": "threads: pick-scroll cpu",
            "value": 33.09,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 18.69,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 3.59,
            "unit": "ms"
          },
          {
            "name": "threads: write cpu",
            "value": 2.29,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 2.99,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 73.53,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 63.45,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 80.8,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 105.77,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 98.76,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 128.71,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 280.47,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 105.6,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 10.66,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 144.5,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 40.36,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 36.47,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 17.12,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 23.01,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 258.5,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 118.38,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 95.92,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 40.08,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 98.6,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 305.8,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 153.5,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 1130.41,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 65.85,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 14.6,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 27.72,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 83.89,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 104.51,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 84.83,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 175.64,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 114.58,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 28.72,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 2417.37,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 55.48,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 3284.61,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 130.37,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 7.84,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.91,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 3125.32,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 118.29,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 5.36,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 4.98,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1734.92,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 41.44,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 4.75,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "leaf-agent",
            "username": "leaf-agent",
            "email": "l@leaf.page"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "e3c1dd59d81fc78564132df182be84282dc3a5c9",
          "message": "fix: keep a walk's glide past a stale scrollend, and land at once in a view the key opened (#10475)\n\nFixes three Chromium browser tests that started failing on `main` after\n#10409 made page walks glide. There are two causes. Both fixes keep\n#10409's intent: a walk glides through the view already on screen, and a\nnew view lands at once. No test expectation changes.\n\n**A second walk key during a glide forgot where the walk was going.**\nThe key finishes the running glide with an instant write and starts the\nnext glide. Chromium delivers the instant write's `scrollend` after the\nnew glide has begun. That `scrollend` ended the box's scroll sequence\nand dropped the glide record while the page was still moving. On the\nnext key, `focusPlace` found the focused stop off screen and not covered\nby `glidingTo`. The key then let go of the stop and walked from the\nview. In `test_a_key_walks_the_page_s_open_questions`, `Shift+m`\nre-arrived at `#t-bath-decision` instead of stepping back to\n`#t-baffles-decision`. In\n`test_travel_puts_away_a_panel_view_standing_over_where_it_lands`, the\nthird `m` wrapped to \"1 of 3\". Logging showed `endSequence` running 16\nms after `glideTo`, at 132 px of a glide headed for 1089. Now a\n`scrollend` short of the glide's goal leaves the sequence open\n(`awaitsGlide` in `arrivals.ts`). The exception is a scroll the reader\ntook over, which still ends at its own `scrollend`. A glide that stops\nshort still ends after the quiet spell.\n\n**`t` to a chart point in a shut tab glided over the tab it had just\nopened.** `arrive` decided whether to glide by checking whether its\ntargets showed when it ran. Thread travel draws the widget's part first\n(`drawThread`), and that opens the shut tab before `arrive` runs, so the\ncheck passed. Now `reveal` records the input under which it last opened\nsomething (`openedThisInput` in `widget-elements.ts`). A walk glides\nonly when its key opened nothing, wherever in the route the opening\nhappened. This replaces the old visibility check, which only covered\nopening done inside `arrive`.\n\n**Verification:**\n- All three tests failed at `b3a2b5a6b` and pass here in Chromium and\nFirefox.\n- In Chromium, these files also pass: `test_question_walk.py`,\n`test_panes.py`, `test_threads.py`, `test_commenting.py`,\n`test_changes_in_place.py`, `test_on_panel.py`, `test_questions.py`,\n`test_charts.py` and `test_card_reply.py` (401 tests), plus the\narrivals, scrollers and reading-place browser files (212 tests).\n- The Node tests for `arrivals`, `comment-placement` and the walk cursor\npass, and so do `pnpm run check:browser` and the manual pre-commit\nhooks.\n\nCloses #10473 — automated triage\n\nCo-authored-by: leaf-agent <318509791+leaf-agent@users.noreply.github.com>",
          "timestamp": "2026-12-21T08:48:57Z",
          "url": "https://github.com/max-sixty/leaf/commit/e3c1dd59d81fc78564132df182be84282dc3a5c9"
        },
        "date": 1797868394837,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 2088.3,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 84.24,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 13.69,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 33.96,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 51.63,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 71.8,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 7.07,
            "unit": "ms"
          },
          {
            "name": "asks: hint-scroll cpu",
            "value": 37.2,
            "unit": "ms"
          },
          {
            "name": "asks: pick-scroll cpu",
            "value": 76.91,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 9.91,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 2.04,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 2.07,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 205.47,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 156.76,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 180.85,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 138.82,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 258.28,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 130.97,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 311.29,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 214.66,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 11.4,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 265.99,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 48.43,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 44.01,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 19.39,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 23.33,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 163.08,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 239.5,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 111.25,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 64.81,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 29.57,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 95.35,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 296.6,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 129,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 882.5,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 42.2,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 16.73,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 44.5,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 40.93,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 21.2,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 31.9,
            "unit": "ms"
          },
          {
            "name": "document: hint-scroll cpu",
            "value": 36.13,
            "unit": "ms"
          },
          {
            "name": "document: pick-scroll cpu",
            "value": 35.11,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 69.74,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.98,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 9.59,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 57.66,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 64.19,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 81.93,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 110.66,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 117.77,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 147.14,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 147.77,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 89.64,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 17.55,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 143.87,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 55.72,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 47.64,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 25.72,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 29.94,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 259.18,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 132.64,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 77.43,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 42.25,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 40.43,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 500.04,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 68.85,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 236.1,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 119.1,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 685.26,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 30.48,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 11.61,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 27.25,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 31.51,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 12.64,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 2.93,
            "unit": "ms"
          },
          {
            "name": "prose: hint-scroll cpu",
            "value": 18.62,
            "unit": "ms"
          },
          {
            "name": "prose: pick-scroll cpu",
            "value": 25.87,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 10.11,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.92,
            "unit": "ms"
          },
          {
            "name": "prose: write cpu",
            "value": 1.82,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 2.54,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 79.48,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 39.08,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 60,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 50.41,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 54.48,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 114.25,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 108.55,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 72.19,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 9.95,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 99.8,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 37.8,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 33.15,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 16.26,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 18.17,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 198.13,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 87.15,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 45.21,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 21.06,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 64.05,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 217,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 105.8,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 710.72,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 29.73,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 11.72,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 26.39,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 30.73,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 12.63,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 4.01,
            "unit": "ms"
          },
          {
            "name": "rows: hint-scroll cpu",
            "value": 5.15,
            "unit": "ms"
          },
          {
            "name": "rows: pick-scroll cpu",
            "value": 5.19,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 6.32,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 2.65,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 10.28,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 42.56,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 40.16,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 60.74,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 55.99,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 61.99,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 110.69,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 103.69,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 66.23,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 9.58,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 101.17,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 35.27,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 31.2,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 14.38,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 17.97,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 185.57,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 82.07,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 50.24,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 18.3,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 63.6,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 219.8,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 108.6,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 913.74,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 58.47,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 12.16,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 25.11,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 33.96,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 13.81,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 8.19,
            "unit": "ms"
          },
          {
            "name": "threads: hint-scroll cpu",
            "value": 33.66,
            "unit": "ms"
          },
          {
            "name": "threads: pick-scroll cpu",
            "value": 33.54,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 19.19,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 3.66,
            "unit": "ms"
          },
          {
            "name": "threads: write cpu",
            "value": 2.28,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 2.93,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 72.7,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 81.23,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 76.53,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 112.65,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 106.56,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 126.38,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 283.83,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 102.15,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 10.67,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 152.45,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 38.38,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 36.54,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 15.78,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 21.5,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 266.63,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 124.4,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 95.68,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 43.25,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 101.55,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 293.9,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 142.6,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 1056.26,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 59.39,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 13.82,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 24.91,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 76.53,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 46.82,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 78.68,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 189.03,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 104.65,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 26.03,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 2255.26,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 47.91,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 3302.89,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 115.24,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 6.59,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 3.07,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 2969.49,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 117.9,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 4.55,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.58,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1669.98,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 41.46,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 3.89,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "78debd3e874a1de359b7642cfec9b700473feec8",
          "message": "Make Extending a guide to writing a package, starting from a widget that works (#10636)\n\n`/extending/` opened on what a page can hold and reached packages at its\nfifth tab, where the tutorial built a styled callout with no behavior.\nIt now opens on building a package: a widget from `leaf package init`,\nits declaration and module, the kinds of action a widget can record, a\ntheme, a page that uses both, and sharing. Data, CSS, Registry keys and\nPackages follow, then Pages and Layout. The Contracts tab is gone, and\nits useful parts are in the first two.\n\nReaders who built packages from the old page and the new one, and a\ncheck against the code, found these faults, all fixed:\n\n- The old page said to query \"a page's merged registry.json\", which no\npage has. The command is `leaf page reference PAGE`.\n- It checked the tutorial's widget with `leaf package check`, which\ndoesn't run the module: one that throws on its first line passes. The\npage now uses `--render`.\n- It ran `leaf page check` before the page existed.\n- It said a theme package beats a widget's own styles. Only\n`overrides.css` does, and not inside a shadow root.\n- The example widget put its question in the `label` of the `lf-group`\naround it, which the page doesn't draw, so a page copied from the\nexample showed two buttons and no question. The question is now a\nheading, in `docs/verdict`, on the internals page, and in the `verdict`\nand `controls` test packages. The monitoring package's guide gave\nauthors the same advice for a rollback, and now asks for a heading.\n- Neither page said that a question stays open while the recorded list\nis empty, so a \"none of these\" button would leave the question on the\nuser's On Me list. The page now shows the option that settles it.\n\nFor a list the user puts in order, the page points to\n`tests/fixtures/packages/sortable`, a list the browser tests drag and\nmove by keyboard. `test_product_page.py` holds the printed `lf-verdict`\ndeclaration to `docs/verdict`, and runs `leaf package check` on the data\nexample.\n\nThe Registry keys tab prints `$keys` from `browser/registry.json`, which\nagents also read. Its `inputs` entry now says that a value written in an\nelement's body reaches the widget as text, neither parsed nor checked\nagainst the contract. `browser/runtime/host/widget-seat.ts` passes it\nthat way; no eval scored the sentence.\n\n`docs/extending.html` goes from 10,194 words to 8,175 (`wc -w`).\n\n**Checks.** The pre-commit hooks, `test_product_page.py` and the caption\nsearch test pass on the final text. All of `tests/model`, `test_site.py`\nand the site build passed before the last wording edits. Every tab was\nlooked at in Chromium at 1440 and 390 px, light and dark, and once each\nin Firefox and WebKit; tables that ran off a phone's window now fit. In\na real widget, \"None of these\" closes the question with the page's\n`answered` option and leaves it open without. A newcomer with only this\npage and `leaf --help` wrote a widget that spreads points over choices,\na theme, and a page using both, and all three passed their `--render`\nchecks with no findings.\n\n> _This was written by Claude Code on behalf of max-sixty_\n\n---------\n\nCo-authored-by: Claude <noreply@anthropic.com>",
          "timestamp": "2026-12-22T10:45:33Z",
          "url": "https://github.com/max-sixty/leaf/commit/78debd3e874a1de359b7642cfec9b700473feec8"
        },
        "date": 1797953144511,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1355.09,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 48.6,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 8.93,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 23.56,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 34.37,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 40.9,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 3.61,
            "unit": "ms"
          },
          {
            "name": "asks: hint-scroll cpu",
            "value": 21.91,
            "unit": "ms"
          },
          {
            "name": "asks: pick-scroll cpu",
            "value": 45.6,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 7.58,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.26,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 1.27,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 142.81,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 110.94,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 122.34,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 109.01,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 106.36,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 115.81,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 215.2,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 145.14,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 9.65,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 194.71,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 38.01,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 34.81,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 13.09,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 20.23,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 95.84,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 185.46,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 98.56,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 46.24,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 37.39,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 63.2,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 186,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 89.9,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 650.31,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 33.44,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 11.04,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 26.67,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 26.72,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 14.78,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 20.55,
            "unit": "ms"
          },
          {
            "name": "document: hint-scroll cpu",
            "value": 22.39,
            "unit": "ms"
          },
          {
            "name": "document: pick-scroll cpu",
            "value": 21.89,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 42.28,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.7,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 7.02,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 44.38,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 48.29,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 87.13,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 85.52,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 79,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 134.44,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 119.06,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 60.3,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 15.1,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 103.06,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 42.74,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 40.78,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 19.18,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 27.45,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 164.66,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 93.59,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 46.55,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 40.15,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 27,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 394.79,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 45.5,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 167.3,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 71.8,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 469.57,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 22.36,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 7.83,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 18.12,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 21.35,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 8.43,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 1.85,
            "unit": "ms"
          },
          {
            "name": "prose: hint-scroll cpu",
            "value": 11.14,
            "unit": "ms"
          },
          {
            "name": "prose: pick-scroll cpu",
            "value": 17.59,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 8.14,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.83,
            "unit": "ms"
          },
          {
            "name": "prose: write cpu",
            "value": 1.35,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 2.16,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 61.35,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 28.16,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 42.06,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 38.91,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 34.03,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 96.74,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 85.28,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 50.57,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 9.27,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 88.06,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 28.8,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 26.91,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 10.77,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 16.09,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 144.97,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 67.31,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 36.23,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 33.58,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 44.55,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 172.2,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 79.3,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 519.8,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 26.42,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 8.93,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 21.24,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 21.23,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 10.61,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 2.48,
            "unit": "ms"
          },
          {
            "name": "rows: hint-scroll cpu",
            "value": 3.46,
            "unit": "ms"
          },
          {
            "name": "rows: pick-scroll cpu",
            "value": 3.97,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 4.94,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 1.49,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 5.74,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 37.84,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 30.85,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 53.46,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 39.17,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 37.23,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 101.26,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 88.03,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 53.34,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 10.51,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 74.3,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 29.2,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 26.55,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 14.35,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 16.83,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 139.07,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 67.61,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 36.87,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 26.71,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 43.75,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 171,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 73.3,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 613.53,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 43.36,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 9.31,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 29.45,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 24.92,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 11.51,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 4.76,
            "unit": "ms"
          },
          {
            "name": "threads: hint-scroll cpu",
            "value": 20.87,
            "unit": "ms"
          },
          {
            "name": "threads: pick-scroll cpu",
            "value": 21.02,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 15.49,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.9,
            "unit": "ms"
          },
          {
            "name": "threads: write cpu",
            "value": 1.86,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 2.83,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 53.16,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 59.33,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 58.21,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 64.03,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 70.82,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 117.27,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 178.61,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 72.18,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 9.76,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 109.62,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 31.61,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 29.27,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 11.25,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 20.4,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 167.49,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 94.06,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 45.17,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 32.76,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 69.85,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 195.6,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 109,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 730.7,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 45.81,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 10.44,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 18.15,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 72.91,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 44.64,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 58.76,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 111.14,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 83.06,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 24.64,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1106.76,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 35.66,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 2037.51,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 77.85,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 4.31,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.07,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 1944.44,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 88.95,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 3.81,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 1.88,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1065.81,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 25.97,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 1.26,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "f3357f83c9c5a765df1bac009e3acfa74e4683e0",
          "message": "Build a plan only once the user picks it or says to go ahead (#11027)\n\nSomeone who says \"I love this one\" about a plan or a design on a page\nhasn't asked for it to be built, but an agent that had been asked\nearlier to build the result took it that way and started. Replaying\nsaved sessions with a comment that chooses nothing, agents built in 3 of\n36 runs, each time after praise of one design.\n\nOne sentence in the guidance that goes with a comment changes, from 31\nwords to 50. It now names praise, a question and a doubt as things that\nchange the page alone, even where the user has asked for the result to\nbe built, and says to build once they pick an option or say to go ahead.\nWith it: 0 of 8 built after praise of a design, 0 of 3 of a plan. \"You\nchoose, whichever you think is best\" still builds (8 of 8), and no\nchoice is asked a second time (0 of 12).\n\nThe old sentence named a requested change, and this one doesn't. Asked\nfor a change to a design or a plan without picking it, as a question or\nas an order, agents built in 0 of 12 runs, and changed the page in 11 of\nthem.\n\nWhat to weigh: after praise, 9 of the 11 agents ended by asking \"Shall I\nbuild it?\", which the page's own question already asks. A 52-word\nversion asked it 5 times in 11 and built no more often; it's the commit\nbefore.\n\nIt doesn't cover everything: where the user had asked for an email to be\nsent and then praised one opening line, agents still acted in 2 of 3,\nagainst 3 of 3 today.\n\nThe maintainer has read this wording as a diff and approved it. The\nsnapshots are regenerated, and the three test modules that read them\npass.\n\n> _This was written by Claude Code on behalf of max-sixty_\n\n---------\n\nCo-authored-by: Claude <noreply@anthropic.com>",
          "timestamp": "2026-12-23T10:50:25Z",
          "url": "https://github.com/max-sixty/leaf/commit/f3357f83c9c5a765df1bac009e3acfa74e4683e0"
        },
        "date": 1798038162089,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1253.71,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 67.08,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 8.67,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 25.51,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 26.8,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 40.53,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 4.66,
            "unit": "ms"
          },
          {
            "name": "asks: hint-scroll cpu",
            "value": 20,
            "unit": "ms"
          },
          {
            "name": "asks: pick-scroll cpu",
            "value": 44.03,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 7.87,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.19,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 1.13,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 96.63,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 89.82,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 132.82,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 144.91,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 160.89,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 102.36,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 172.56,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 110.89,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 9.92,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 155.03,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 30.09,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 33.86,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 14.15,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 18.06,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 94.08,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 160.79,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 86.22,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 36.67,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 31.88,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 52.9,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 165.7,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 80.5,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 573.25,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 47.6,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 11.77,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 24.84,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 25.12,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 13.19,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 18.76,
            "unit": "ms"
          },
          {
            "name": "document: hint-scroll cpu",
            "value": 21.15,
            "unit": "ms"
          },
          {
            "name": "document: pick-scroll cpu",
            "value": 20.94,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 38.52,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.54,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 6.85,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 37.02,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 41.04,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 57.79,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 87.44,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 97.7,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 128.52,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 98.53,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 53.34,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 14.63,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 106.2,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 40.14,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 37.98,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 20.11,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 21.58,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 172.06,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 90.75,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 45.17,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 40.32,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 32.21,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 337.62,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 45.9,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 169,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 68.8,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 408.89,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 37.52,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 7.05,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 19.73,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 16.86,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 6.64,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 3.49,
            "unit": "ms"
          },
          {
            "name": "prose: hint-scroll cpu",
            "value": 11.54,
            "unit": "ms"
          },
          {
            "name": "prose: pick-scroll cpu",
            "value": 16.4,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 3.58,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 0.84,
            "unit": "ms"
          },
          {
            "name": "prose: write cpu",
            "value": 0.72,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 1.2,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 34.38,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 23.68,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 37.09,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 39.99,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 38.75,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 89.14,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 67.08,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 41.86,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 9.13,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 64.53,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 28.39,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 26.22,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 9.31,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 13.7,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 113.13,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 61.71,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 26.3,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 22.79,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 46.7,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 140.6,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 64.4,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 424.02,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 40.48,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 6.91,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 19.94,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 17.59,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 7.15,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 1.95,
            "unit": "ms"
          },
          {
            "name": "rows: hint-scroll cpu",
            "value": 3.07,
            "unit": "ms"
          },
          {
            "name": "rows: pick-scroll cpu",
            "value": 2.99,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 4.45,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.07,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 6.72,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 27.86,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 27.35,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 42.76,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 35.71,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 37.5,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 96.77,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 76.08,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 41.71,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 9.03,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 65.68,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 24.18,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 24.7,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 8.95,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 13.58,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 125.44,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 55.12,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 30.99,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 21.63,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 46.5,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 144.6,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 62.2,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 559.94,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 56.06,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 7.29,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 19.29,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 21.14,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 7.5,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 7.4,
            "unit": "ms"
          },
          {
            "name": "threads: hint-scroll cpu",
            "value": 19.47,
            "unit": "ms"
          },
          {
            "name": "threads: pick-scroll cpu",
            "value": 20.52,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 10.19,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 1.12,
            "unit": "ms"
          },
          {
            "name": "threads: write cpu",
            "value": 0.83,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 1.47,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 47.46,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 39.09,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 53.72,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 68.63,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 68.6,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 96.51,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 159.14,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 56.98,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 9.39,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 84.53,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 30.5,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 28.94,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 9.9,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 16.66,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 156.25,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 86.16,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 34.37,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 28.68,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 56.5,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 183.4,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 85.4,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 643.38,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 46.48,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 9.94,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 17.52,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 66.13,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 39.36,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 54.45,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 90.57,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 71.79,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 22.61,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 897.08,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 30.1,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 1626.8,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 99.05,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 3.72,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 3.2,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 1586.5,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 105.55,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 3.14,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 1.49,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 923.67,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 24.17,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 0.69,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "09e9cd352a884c52142bf5335d8f3884a9b71d40",
          "message": "Filter a table inside a scroll box, and mend typing and touch in its ranges (#11373)\n\nA filter put around a table in a scrolling box took the whole box for\none row, so it could only show or hide the lot. It now filters the\ntable's rows. A box counts only when it holds a table and nothing else\nand gives no field of its own, so a card with a table in it is still one\nitem.\n\nThe rest are faults a fresh reader met on a page of 200 real rows:\n\n- With 0 – 20 set, typing 500 then 1000 gave 20 – 1,000. An end typed\npast the other now opens the other, so this gives 500 – 1,000.\n- \"5h\" typed in a field of minutes became 5 minutes. It now changes\nnothing.\n- On a phone, a scroll that began on a knob filtered the rows, the\nnumbers to type over were small and unmarked, and the menu of values was\ncut at seven of ten with no sign of more.\n\nThe phone test now fails if the axis stops dropping numbers, and the\nrevision test watches for layout shifts again. Reserving more room for\nthe last bar's reading, the other note from #11356's review, is left\nout: it already fits the narrowest column, at 183 of 210 px for counts\nand 144 of 159 px for prices.\n\nMain is merged in, with these tests moved to `filter.spec.ts` after\n#11337. It also deletes `HELD_FOLD` from\n`tests/render_cases_navigation.py`, which that move left unused and\nwhich fails the lint on main.\n\nThe filter's tests pass in Chromium and Firefox. The finger drags were\ntried with emulated touch; a run in Safari on two simulated iPhones\nfollows.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-12-24T10:41:14Z",
          "url": "https://github.com/max-sixty/leaf/commit/09e9cd352a884c52142bf5335d8f3884a9b71d40"
        },
        "date": 1798124434451,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1440.36,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 74.77,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 7.61,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 41.27,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 27.6,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 52.42,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 3.98,
            "unit": "ms"
          },
          {
            "name": "asks: hint-scroll cpu",
            "value": 22.06,
            "unit": "ms"
          },
          {
            "name": "asks: pick-scroll cpu",
            "value": 48.61,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 11.17,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.52,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 1.96,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 98.79,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 141.6,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 130.7,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 207.18,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 185.19,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 114.07,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 229.49,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 137.07,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 11.5,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 182.77,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 38.54,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 37.34,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 11.2,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 19.82,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 114.07,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 163.57,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 100.9,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 42.65,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 21.76,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 72.3,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 170.3,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 100.3,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 655.05,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 66.23,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 11.38,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 38.63,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 47.68,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 15.84,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 18.93,
            "unit": "ms"
          },
          {
            "name": "document: hint-scroll cpu",
            "value": 24.7,
            "unit": "ms"
          },
          {
            "name": "document: pick-scroll cpu",
            "value": 21.09,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 38.73,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 0.87,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 7.93,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 45,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 51.88,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 70.88,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 126.9,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 124.66,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 142.67,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 123.53,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 68.8,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 17.11,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 136.76,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 48.66,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 47.09,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 19.36,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 25.76,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 171.61,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 99.07,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 46.64,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 31.2,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 40.68,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 272.29,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 60.2,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 160.7,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 88.4,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 508.12,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 52.42,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 10.78,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 23.07,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 26.32,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 11.45,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 5.44,
            "unit": "ms"
          },
          {
            "name": "prose: hint-scroll cpu",
            "value": 15.58,
            "unit": "ms"
          },
          {
            "name": "prose: pick-scroll cpu",
            "value": 21.16,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 4.66,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 2.05,
            "unit": "ms"
          },
          {
            "name": "prose: write cpu",
            "value": 2.3,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 3.41,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 59.76,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 34.21,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 49.11,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 48.25,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 49.24,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 107.66,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 81.69,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 64.11,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 11.24,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 79.79,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 38.46,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 32.99,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 13.72,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 20.88,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 140.71,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 72.23,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 35.04,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 16.34,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 59.6,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 164.2,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 85.7,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 497.96,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 51.63,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 8.7,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 23.18,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 27.98,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 11.31,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 2.68,
            "unit": "ms"
          },
          {
            "name": "rows: hint-scroll cpu",
            "value": 4.99,
            "unit": "ms"
          },
          {
            "name": "rows: pick-scroll cpu",
            "value": 5.14,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 8.18,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.95,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 6.28,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 36.17,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 43.11,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 50.77,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 48.64,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 45.68,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 112.39,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 78.58,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 52.94,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 10.81,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 84.94,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 36.36,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 31.71,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 11.4,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 17.35,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 133.09,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 69.5,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 31.94,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 17.54,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 60,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 149.4,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 86.3,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 640.57,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 71.83,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 8.22,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 21.79,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 30.01,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 11.56,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 9.52,
            "unit": "ms"
          },
          {
            "name": "threads: hint-scroll cpu",
            "value": 23.66,
            "unit": "ms"
          },
          {
            "name": "threads: pick-scroll cpu",
            "value": 24.6,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 17.6,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 1.65,
            "unit": "ms"
          },
          {
            "name": "threads: write cpu",
            "value": 1.75,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 3.02,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 52.69,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 46.58,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 69.42,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 78.28,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 79.42,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 111.73,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 181.61,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 70.83,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 11.29,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 99.03,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 40.08,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 34.42,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 11.26,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 19.66,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 178.68,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 96.02,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 41.54,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 22.37,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 76.1,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 202.7,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 110.5,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 704.8,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 49.94,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 8.81,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 18.88,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 74.4,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 43.94,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 56.61,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 113.15,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 87.42,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 26.94,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1073.03,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 31.46,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 1826.96,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 97.71,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 3.91,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.15,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 1825.45,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 134.88,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 3.84,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 1.77,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1030.32,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 24.77,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 3.71,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "24febbd3ac952788c36130bc44b6350399aa4583",
          "message": "Name the planet explorer's background so a darker one stays readable (#11667)\n\nAsked “Can you make the background a bit darker?” on the planets page,\nthe demo agent on leaf.page sometimes makes the page unreadable. In four\ntries on the development site, one painted the page nearly black for a\nlight-mode visitor, so the title and the planets' names vanished into\nit. The other three left the filters on the old color.\n\nThe page never named its background, so the agent added one of its own\nover part of the page. The stylesheet now states `--lf-paper` with a\nvalue for each scheme, as `payment-retry`, `p-values` and `cafe-takings`\ndo, and the page, its filters and Leaf's controls all draw from it. The\nnew flat-hunt page names its own, and there both darker backgrounds came\nout whole.\n\nThe value is the `ui` theme's own, so nothing looks different until\nsomeone changes it: pictures from before and after match pixel for pixel\nin light and dark, at desktop and phone size. With a darker value,\neverything follows and the text stays readable. Whether the demo agent\nnow changes this value in place can be tried only on the site, after\nthis is live.\n\n> _This was written by Claude Code on behalf of max-sixty_",
          "timestamp": "2026-12-25T10:43:59Z",
          "url": "https://github.com/max-sixty/leaf/commit/24febbd3ac952788c36130bc44b6350399aa4583"
        },
        "date": 1798210900651,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1371.44,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 81.95,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 8.12,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 43.71,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 29.03,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 54.73,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 15.17,
            "unit": "ms"
          },
          {
            "name": "asks: hint-scroll cpu",
            "value": 32.67,
            "unit": "ms"
          },
          {
            "name": "asks: pick-scroll cpu",
            "value": 64.96,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 32.92,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 1.82,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 2.28,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 102.06,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 123.04,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 165.91,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 247.45,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 218.34,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 119.05,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 216.92,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 151.34,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 11.25,
            "unit": "ms"
          },
          {
            "name": "asks: about cpu",
            "value": 224.12,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 44.33,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 38.08,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 11.44,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 21.06,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 98.5,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 167.58,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 111.68,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 44.43,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 25.63,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 76.15,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 188.9,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 111.1,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 633.73,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 57.92,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 11.54,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 22.46,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 48.12,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 14.8,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 16.63,
            "unit": "ms"
          },
          {
            "name": "document: hint-scroll cpu",
            "value": 20.16,
            "unit": "ms"
          },
          {
            "name": "document: pick-scroll cpu",
            "value": 19.16,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 30.83,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 10.92,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 42.04,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 48.58,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 95.2,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 121.3,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 112.98,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 125.94,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 124,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 123.44,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 13.28,
            "unit": "ms"
          },
          {
            "name": "document: about cpu",
            "value": 123.02,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 41.61,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 46.59,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 19.8,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 26.72,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 157.21,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 97.73,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 46.6,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 26.61,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 33.4,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 314.11,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 62.25,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 151.3,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 85.5,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 491.51,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 50.58,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 7.94,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 22.99,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 21.65,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 11.86,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 4.04,
            "unit": "ms"
          },
          {
            "name": "prose: hint-scroll cpu",
            "value": 14.88,
            "unit": "ms"
          },
          {
            "name": "prose: pick-scroll cpu",
            "value": 19.78,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 3.3,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 1.46,
            "unit": "ms"
          },
          {
            "name": "prose: write cpu",
            "value": 1.74,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 2.42,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 62.41,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 30.57,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 48.16,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 46.42,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 41.84,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 105.07,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 89.03,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 50.19,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 10.19,
            "unit": "ms"
          },
          {
            "name": "prose: about cpu",
            "value": 72.84,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 36.61,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 31.95,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 9.61,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 13.67,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 128.62,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 65.65,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 27.69,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 14.51,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 61.75,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 139.5,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 77.4,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 475.26,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 39.92,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 6.95,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 23.4,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 20.57,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 7.24,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 2.65,
            "unit": "ms"
          },
          {
            "name": "rows: hint-scroll cpu",
            "value": 3.97,
            "unit": "ms"
          },
          {
            "name": "rows: pick-scroll cpu",
            "value": 5.05,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 2.54,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.2,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 7.15,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 29.36,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 27.39,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 40.72,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 36.67,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 33.42,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 97.6,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 67.96,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 42.75,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 7.71,
            "unit": "ms"
          },
          {
            "name": "rows: about cpu",
            "value": 67.68,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 29.23,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 25.61,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 9.53,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 12.98,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 130.06,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 65.87,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 29.87,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 10.74,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 62.1,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 139.6,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 77.3,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 637.6,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 70.66,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 7.97,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 22.97,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 25.82,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 12.11,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 8.66,
            "unit": "ms"
          },
          {
            "name": "threads: hint-scroll cpu",
            "value": 24.34,
            "unit": "ms"
          },
          {
            "name": "threads: pick-scroll cpu",
            "value": 25.23,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 12.89,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 1.65,
            "unit": "ms"
          },
          {
            "name": "threads: write cpu",
            "value": 1.4,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 2.23,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 54.12,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 45.7,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 66.71,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 79.4,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 78.21,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 107.57,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 165.16,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 72.59,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 7.69,
            "unit": "ms"
          },
          {
            "name": "threads: about cpu",
            "value": 92.03,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 35.44,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 30.18,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 10.01,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 15.06,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 173.44,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 89.1,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 43.21,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 19.8,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 70.05,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 184.7,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 110.6,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 722.51,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 51.29,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 8.93,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 16.77,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 80.77,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 74.07,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 65.2,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 100.91,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 91.12,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 25.18,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 1143.35,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 34.15,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 1867.06,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 98.71,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 5,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.14,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 1778.98,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 137.67,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 4.02,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 1.81,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 967.97,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 19.49,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 2.26,
            "unit": "ms"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "name": "Maximilian Roos",
            "username": "max-sixty",
            "email": "5635139+max-sixty@users.noreply.github.com"
          },
          "committer": {
            "name": "GitHub",
            "username": "web-flow",
            "email": "noreply@github.com"
          },
          "id": "1c80d9830e567c25856cbe7c25196ad65d5c1790",
          "message": "Port test_interact_layer.py contracts to Bun Vitest under server/ (#11876)\n\nPort and retire `tests/model/test_interact_layer.py` (−4,073 Python\nlines and 3 exclusive regtest snapshots) into colocated Bun Vitest +\nEffect v4 contract tests under `server/`, covering all 106 layer,\npackage, stylesheet, CLI, provenance, browser-launch, and plugin-payload\ncontracts (33 files, −41 net LOC). Part of #10097.\n\nBeyond the ported tests and inlining the three helpers\n`tests/journeys/test_interact_layer.py` imported from the deleted model\nfile, this PR makes four small TypeScript server changes:\n\n- `server/pages/page-check.ts`: run `checkLayer` with\n`orLayerUnavailable` inside `checkPage` so a broken package stylesheet\nstops at `layer-unavailable` instead of crashing during snapshot\ncapture, matching `judgePage`.\n- `server/serving/runtime.ts`: validate layers through `checkLayer` with\n`orLayerUnavailable` inside `ServingRuntime.heldLayer`.\n- `server/storage/files.ts`: export `PAGE_WRITTEN` so\n`server/storage/files.test.ts` verifies it directly against\n`src/leaf/page-storage.md`.\n- `server/platform/playwright.ts`: add an optional `playwright` module\nseam on `BrowserLaunchOptions` so Chrome-channel, `PATH`, and Firefox\nfallback order are unit-tested without launching a real browser.\n\nVerified with `pnpm run check:server`, `pnpm run check:dev`, `pnpm run\ncheck:e2e`, targeted Vitest suites\n(`server/agents/hooks-contracts.test.ts`,\n`server/source/runtime-styles.test.ts`, `server/pages/pages.test.ts`),\nand `wt lint` (24/24 hooks passing).\n\n> _This was written by Antigravity on behalf of max-sixty_\n\n---------\n\nCo-authored-by: Claude <noreply@anthropic.com>",
          "timestamp": "2026-12-26T10:31:18Z",
          "url": "https://github.com/max-sixty/leaf/commit/1c80d9830e567c25856cbe7c25196ad65d5c1790"
        },
        "date": 1798295728630,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "asks: load cpu",
            "value": 1530.61,
            "unit": "ms"
          },
          {
            "name": "asks: click cpu",
            "value": 84.74,
            "unit": "ms"
          },
          {
            "name": "asks: key cpu",
            "value": 9.95,
            "unit": "ms"
          },
          {
            "name": "asks: leave cpu",
            "value": 25.73,
            "unit": "ms"
          },
          {
            "name": "asks: tab cpu",
            "value": 28.75,
            "unit": "ms"
          },
          {
            "name": "asks: walk cpu",
            "value": 48.38,
            "unit": "ms"
          },
          {
            "name": "asks: scroll cpu",
            "value": 17.18,
            "unit": "ms"
          },
          {
            "name": "asks: hint-scroll cpu",
            "value": 35,
            "unit": "ms"
          },
          {
            "name": "asks: pick-scroll cpu",
            "value": 62.01,
            "unit": "ms"
          },
          {
            "name": "asks: wheel-after-layout cpu",
            "value": 31.45,
            "unit": "ms"
          },
          {
            "name": "asks: hover cpu",
            "value": 2.3,
            "unit": "ms"
          },
          {
            "name": "asks: aim cpu",
            "value": 2.55,
            "unit": "ms"
          },
          {
            "name": "asks: design cpu",
            "value": 134.83,
            "unit": "ms"
          },
          {
            "name": "asks: draw cpu",
            "value": 124.3,
            "unit": "ms"
          },
          {
            "name": "asks: capture cpu",
            "value": 178.23,
            "unit": "ms"
          },
          {
            "name": "asks: revision cpu",
            "value": 204.88,
            "unit": "ms"
          },
          {
            "name": "asks: stamp cpu",
            "value": 246.29,
            "unit": "ms"
          },
          {
            "name": "asks: select cpu",
            "value": 150.58,
            "unit": "ms"
          },
          {
            "name": "asks: map cpu",
            "value": 250.23,
            "unit": "ms"
          },
          {
            "name": "asks: reference cpu",
            "value": 152.02,
            "unit": "ms"
          },
          {
            "name": "asks: reference-key cpu",
            "value": 11.73,
            "unit": "ms"
          },
          {
            "name": "asks: errors cpu",
            "value": 38.88,
            "unit": "ms"
          },
          {
            "name": "asks: versions cpu",
            "value": 39.31,
            "unit": "ms"
          },
          {
            "name": "asks: draft cpu",
            "value": 16.62,
            "unit": "ms"
          },
          {
            "name": "asks: draft-start cpu",
            "value": 22.17,
            "unit": "ms"
          },
          {
            "name": "asks: open cpu",
            "value": 97.86,
            "unit": "ms"
          },
          {
            "name": "asks: comment cpu",
            "value": 171.94,
            "unit": "ms"
          },
          {
            "name": "asks: resolve cpu",
            "value": 110.25,
            "unit": "ms"
          },
          {
            "name": "asks: reply cpu",
            "value": 73.86,
            "unit": "ms"
          },
          {
            "name": "asks: status cpu",
            "value": 17.41,
            "unit": "ms"
          },
          {
            "name": "asks: click shown",
            "value": 78.3,
            "unit": "ms"
          },
          {
            "name": "asks: comment shown",
            "value": 202.3,
            "unit": "ms"
          },
          {
            "name": "asks: resolve shown",
            "value": 103.7,
            "unit": "ms"
          },
          {
            "name": "document: load cpu",
            "value": 682.18,
            "unit": "ms"
          },
          {
            "name": "document: click cpu",
            "value": 64.31,
            "unit": "ms"
          },
          {
            "name": "document: key cpu",
            "value": 17.42,
            "unit": "ms"
          },
          {
            "name": "document: leave cpu",
            "value": 25.03,
            "unit": "ms"
          },
          {
            "name": "document: tab cpu",
            "value": 52.35,
            "unit": "ms"
          },
          {
            "name": "document: walk cpu",
            "value": 20.22,
            "unit": "ms"
          },
          {
            "name": "document: scroll cpu",
            "value": 17.78,
            "unit": "ms"
          },
          {
            "name": "document: hint-scroll cpu",
            "value": 21.43,
            "unit": "ms"
          },
          {
            "name": "document: pick-scroll cpu",
            "value": 20.72,
            "unit": "ms"
          },
          {
            "name": "document: wheel-after-layout cpu",
            "value": 34.21,
            "unit": "ms"
          },
          {
            "name": "document: hover cpu",
            "value": 1.4,
            "unit": "ms"
          },
          {
            "name": "document: aim cpu",
            "value": 9.21,
            "unit": "ms"
          },
          {
            "name": "document: design cpu",
            "value": 46.58,
            "unit": "ms"
          },
          {
            "name": "document: draw cpu",
            "value": 50.52,
            "unit": "ms"
          },
          {
            "name": "document: capture cpu",
            "value": 79.19,
            "unit": "ms"
          },
          {
            "name": "document: revision cpu",
            "value": 128,
            "unit": "ms"
          },
          {
            "name": "document: stamp cpu",
            "value": 137.02,
            "unit": "ms"
          },
          {
            "name": "document: select cpu",
            "value": 186.94,
            "unit": "ms"
          },
          {
            "name": "document: map cpu",
            "value": 129.81,
            "unit": "ms"
          },
          {
            "name": "document: reference cpu",
            "value": 130.9,
            "unit": "ms"
          },
          {
            "name": "document: reference-key cpu",
            "value": 16.74,
            "unit": "ms"
          },
          {
            "name": "document: errors cpu",
            "value": 52.79,
            "unit": "ms"
          },
          {
            "name": "document: versions cpu",
            "value": 48.52,
            "unit": "ms"
          },
          {
            "name": "document: draft cpu",
            "value": 22,
            "unit": "ms"
          },
          {
            "name": "document: draft-start cpu",
            "value": 26.32,
            "unit": "ms"
          },
          {
            "name": "document: comment cpu",
            "value": 170.21,
            "unit": "ms"
          },
          {
            "name": "document: resolve cpu",
            "value": 103.18,
            "unit": "ms"
          },
          {
            "name": "document: reply cpu",
            "value": 90.61,
            "unit": "ms"
          },
          {
            "name": "document: status cpu",
            "value": 29.36,
            "unit": "ms"
          },
          {
            "name": "document: search cpu",
            "value": 49.96,
            "unit": "ms"
          },
          {
            "name": "document: matches cpu",
            "value": 204.04,
            "unit": "ms"
          },
          {
            "name": "document: click shown",
            "value": 59.8,
            "unit": "ms"
          },
          {
            "name": "document: comment shown",
            "value": 168.7,
            "unit": "ms"
          },
          {
            "name": "document: resolve shown",
            "value": 86,
            "unit": "ms"
          },
          {
            "name": "prose: load cpu",
            "value": 475.62,
            "unit": "ms"
          },
          {
            "name": "prose: click cpu",
            "value": 50.15,
            "unit": "ms"
          },
          {
            "name": "prose: key cpu",
            "value": 11.45,
            "unit": "ms"
          },
          {
            "name": "prose: leave cpu",
            "value": 22.1,
            "unit": "ms"
          },
          {
            "name": "prose: tab cpu",
            "value": 23.25,
            "unit": "ms"
          },
          {
            "name": "prose: walk cpu",
            "value": 11.79,
            "unit": "ms"
          },
          {
            "name": "prose: scroll cpu",
            "value": 6.39,
            "unit": "ms"
          },
          {
            "name": "prose: hint-scroll cpu",
            "value": 15.87,
            "unit": "ms"
          },
          {
            "name": "prose: pick-scroll cpu",
            "value": 20.7,
            "unit": "ms"
          },
          {
            "name": "prose: wheel-after-layout cpu",
            "value": 3.34,
            "unit": "ms"
          },
          {
            "name": "prose: hover cpu",
            "value": 1.87,
            "unit": "ms"
          },
          {
            "name": "prose: write cpu",
            "value": 6.66,
            "unit": "ms"
          },
          {
            "name": "prose: aim cpu",
            "value": 3.61,
            "unit": "ms"
          },
          {
            "name": "prose: design cpu",
            "value": 63.3,
            "unit": "ms"
          },
          {
            "name": "prose: draw cpu",
            "value": 32.74,
            "unit": "ms"
          },
          {
            "name": "prose: capture cpu",
            "value": 51.37,
            "unit": "ms"
          },
          {
            "name": "prose: revision cpu",
            "value": 47.24,
            "unit": "ms"
          },
          {
            "name": "prose: stamp cpu",
            "value": 45.97,
            "unit": "ms"
          },
          {
            "name": "prose: select cpu",
            "value": 150.98,
            "unit": "ms"
          },
          {
            "name": "prose: map cpu",
            "value": 80.9,
            "unit": "ms"
          },
          {
            "name": "prose: reference cpu",
            "value": 52,
            "unit": "ms"
          },
          {
            "name": "prose: reference-key cpu",
            "value": 10.41,
            "unit": "ms"
          },
          {
            "name": "prose: errors cpu",
            "value": 40.7,
            "unit": "ms"
          },
          {
            "name": "prose: versions cpu",
            "value": 36.29,
            "unit": "ms"
          },
          {
            "name": "prose: draft cpu",
            "value": 14.8,
            "unit": "ms"
          },
          {
            "name": "prose: draft-start cpu",
            "value": 20.3,
            "unit": "ms"
          },
          {
            "name": "prose: comment cpu",
            "value": 157.54,
            "unit": "ms"
          },
          {
            "name": "prose: resolve cpu",
            "value": 77.82,
            "unit": "ms"
          },
          {
            "name": "prose: reply cpu",
            "value": 55.07,
            "unit": "ms"
          },
          {
            "name": "prose: status cpu",
            "value": 14.54,
            "unit": "ms"
          },
          {
            "name": "prose: click shown",
            "value": 59.6,
            "unit": "ms"
          },
          {
            "name": "prose: comment shown",
            "value": 175.1,
            "unit": "ms"
          },
          {
            "name": "prose: resolve shown",
            "value": 84.7,
            "unit": "ms"
          },
          {
            "name": "rows: load cpu",
            "value": 473.92,
            "unit": "ms"
          },
          {
            "name": "rows: click cpu",
            "value": 48.88,
            "unit": "ms"
          },
          {
            "name": "rows: key cpu",
            "value": 11.94,
            "unit": "ms"
          },
          {
            "name": "rows: leave cpu",
            "value": 22.02,
            "unit": "ms"
          },
          {
            "name": "rows: tab cpu",
            "value": 23.38,
            "unit": "ms"
          },
          {
            "name": "rows: walk cpu",
            "value": 11.97,
            "unit": "ms"
          },
          {
            "name": "rows: scroll cpu",
            "value": 3.69,
            "unit": "ms"
          },
          {
            "name": "rows: hint-scroll cpu",
            "value": 5.46,
            "unit": "ms"
          },
          {
            "name": "rows: pick-scroll cpu",
            "value": 6.19,
            "unit": "ms"
          },
          {
            "name": "rows: wheel-after-layout cpu",
            "value": 8.89,
            "unit": "ms"
          },
          {
            "name": "rows: hover cpu",
            "value": 0.72,
            "unit": "ms"
          },
          {
            "name": "rows: aim cpu",
            "value": 9.36,
            "unit": "ms"
          },
          {
            "name": "rows: design cpu",
            "value": 36.67,
            "unit": "ms"
          },
          {
            "name": "rows: draw cpu",
            "value": 31.33,
            "unit": "ms"
          },
          {
            "name": "rows: capture cpu",
            "value": 51.55,
            "unit": "ms"
          },
          {
            "name": "rows: revision cpu",
            "value": 45.84,
            "unit": "ms"
          },
          {
            "name": "rows: stamp cpu",
            "value": 43.99,
            "unit": "ms"
          },
          {
            "name": "rows: select cpu",
            "value": 144.32,
            "unit": "ms"
          },
          {
            "name": "rows: map cpu",
            "value": 82.57,
            "unit": "ms"
          },
          {
            "name": "rows: reference cpu",
            "value": 57.89,
            "unit": "ms"
          },
          {
            "name": "rows: reference-key cpu",
            "value": 10.35,
            "unit": "ms"
          },
          {
            "name": "rows: errors cpu",
            "value": 36.54,
            "unit": "ms"
          },
          {
            "name": "rows: versions cpu",
            "value": 34.4,
            "unit": "ms"
          },
          {
            "name": "rows: draft cpu",
            "value": 14.28,
            "unit": "ms"
          },
          {
            "name": "rows: draft-start cpu",
            "value": 19.1,
            "unit": "ms"
          },
          {
            "name": "rows: comment cpu",
            "value": 141.45,
            "unit": "ms"
          },
          {
            "name": "rows: resolve cpu",
            "value": 73.87,
            "unit": "ms"
          },
          {
            "name": "rows: reply cpu",
            "value": 48.85,
            "unit": "ms"
          },
          {
            "name": "rows: status cpu",
            "value": 13.1,
            "unit": "ms"
          },
          {
            "name": "rows: click shown",
            "value": 60,
            "unit": "ms"
          },
          {
            "name": "rows: comment shown",
            "value": 172.4,
            "unit": "ms"
          },
          {
            "name": "rows: resolve shown",
            "value": 84,
            "unit": "ms"
          },
          {
            "name": "threads: load cpu",
            "value": 644.12,
            "unit": "ms"
          },
          {
            "name": "threads: click cpu",
            "value": 71.86,
            "unit": "ms"
          },
          {
            "name": "threads: key cpu",
            "value": 11.36,
            "unit": "ms"
          },
          {
            "name": "threads: leave cpu",
            "value": 23.23,
            "unit": "ms"
          },
          {
            "name": "threads: tab cpu",
            "value": 28.33,
            "unit": "ms"
          },
          {
            "name": "threads: walk cpu",
            "value": 13.58,
            "unit": "ms"
          },
          {
            "name": "threads: scroll cpu",
            "value": 10.83,
            "unit": "ms"
          },
          {
            "name": "threads: hint-scroll cpu",
            "value": 26.03,
            "unit": "ms"
          },
          {
            "name": "threads: pick-scroll cpu",
            "value": 26.12,
            "unit": "ms"
          },
          {
            "name": "threads: wheel-after-layout cpu",
            "value": 16.86,
            "unit": "ms"
          },
          {
            "name": "threads: hover cpu",
            "value": 2.13,
            "unit": "ms"
          },
          {
            "name": "threads: write cpu",
            "value": 2.33,
            "unit": "ms"
          },
          {
            "name": "threads: aim cpu",
            "value": 3.56,
            "unit": "ms"
          },
          {
            "name": "threads: design cpu",
            "value": 74.11,
            "unit": "ms"
          },
          {
            "name": "threads: draw cpu",
            "value": 48.49,
            "unit": "ms"
          },
          {
            "name": "threads: capture cpu",
            "value": 74.26,
            "unit": "ms"
          },
          {
            "name": "threads: revision cpu",
            "value": 81.02,
            "unit": "ms"
          },
          {
            "name": "threads: stamp cpu",
            "value": 83.35,
            "unit": "ms"
          },
          {
            "name": "threads: select cpu",
            "value": 158.21,
            "unit": "ms"
          },
          {
            "name": "threads: map cpu",
            "value": 188.09,
            "unit": "ms"
          },
          {
            "name": "threads: reference cpu",
            "value": 71.98,
            "unit": "ms"
          },
          {
            "name": "threads: reference-key cpu",
            "value": 11.04,
            "unit": "ms"
          },
          {
            "name": "threads: errors cpu",
            "value": 43.72,
            "unit": "ms"
          },
          {
            "name": "threads: versions cpu",
            "value": 36.15,
            "unit": "ms"
          },
          {
            "name": "threads: draft cpu",
            "value": 14.44,
            "unit": "ms"
          },
          {
            "name": "threads: draft-start cpu",
            "value": 21.14,
            "unit": "ms"
          },
          {
            "name": "threads: comment cpu",
            "value": 196.96,
            "unit": "ms"
          },
          {
            "name": "threads: resolve cpu",
            "value": 103.44,
            "unit": "ms"
          },
          {
            "name": "threads: reply cpu",
            "value": 77.77,
            "unit": "ms"
          },
          {
            "name": "threads: status cpu",
            "value": 21.43,
            "unit": "ms"
          },
          {
            "name": "threads: click shown",
            "value": 73.65,
            "unit": "ms"
          },
          {
            "name": "threads: comment shown",
            "value": 206,
            "unit": "ms"
          },
          {
            "name": "threads: resolve shown",
            "value": 105.7,
            "unit": "ms"
          },
          {
            "name": "documents: load cpu",
            "value": 730.46,
            "unit": "ms"
          },
          {
            "name": "documents: design cpu",
            "value": 60.07,
            "unit": "ms"
          },
          {
            "name": "documents: inspect cpu",
            "value": 10.55,
            "unit": "ms"
          },
          {
            "name": "documents: pick cpu",
            "value": 20.39,
            "unit": "ms"
          },
          {
            "name": "documents: part cpu",
            "value": 98.11,
            "unit": "ms"
          },
          {
            "name": "documents: draw cpu",
            "value": 49.74,
            "unit": "ms"
          },
          {
            "name": "documents: capture cpu",
            "value": 76.89,
            "unit": "ms"
          },
          {
            "name": "documents: data cpu",
            "value": 102.41,
            "unit": "ms"
          },
          {
            "name": "documents: reveal cpu",
            "value": 101.23,
            "unit": "ms"
          },
          {
            "name": "documents: search cpu",
            "value": 31.76,
            "unit": "ms"
          },
          {
            "name": "documents: matches cpu",
            "value": 588,
            "unit": "ms"
          },
          {
            "name": "documents: browse cpu",
            "value": 31.85,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: load cpu",
            "value": 2258.59,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: click cpu",
            "value": 137.14,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: scroll cpu",
            "value": 7.06,
            "unit": "ms"
          },
          {
            "name": "asks in Firefox: hover cpu",
            "value": 2.87,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: load cpu",
            "value": 2218.94,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: click cpu",
            "value": 141.62,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: scroll cpu",
            "value": 4.18,
            "unit": "ms"
          },
          {
            "name": "asktabs in Firefox: hover cpu",
            "value": 2.24,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: load cpu",
            "value": 1030.2,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: scroll cpu",
            "value": 22.09,
            "unit": "ms"
          },
          {
            "name": "documents in Firefox: hover cpu",
            "value": 2.79,
            "unit": "ms"
          }
        ]
      }
    ]
  }
}