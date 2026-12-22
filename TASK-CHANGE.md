# What is left for the playground, as of 09:50 PT

This replaces the earlier list. The exported copy, #10719's edits, the three examples and the shadow sliders are done as of `dcec47caf6`. Good work.

1. **Merge `origin/main`.** #10707 (typed words that aren't lost) landed at 09:45 PT as `03fd1a2897`, and your branch carries an earlier version of it, so eleven files conflict. For `browser/runtime/features/version-continuity.*`, `records/carry.*` and `records/typed-words.*`, take `main`'s version whole. In `packages/playground/` and the playground tests keep your form playground, and make it keep `main`'s contract: what the page reads to decide whether a field's words were sent, `propertyNames` in the verb's `detail`, no `data-lf-carry`, and Scene settings that stay through a reload (#10727). Read #10707's description and its tests in `tests/browser/widgets/test_playgrounds.py` first. Each test there that a form playground can meet has to pass on yours; where one can't apply, say which and why.
2. **#10753** (a slider handle for touch in today's shadow example) lands at about 10:05 PT. You already have your own; keep yours, delete the widget, and compare the two at 390 px with touch.
3. **`examples/p-values.page/styles.css`**: `#quiz button` turns Leaf's Undo, which stands outside the form after a send, into a solid green block. Make both rules `#quiz form > button…`. Look at Undo after a send in every example with a form playground, light and dark, and fix the same fault wherever it shows. Add no mechanism to protect Undo from page styles.
4. **`examples/shadow-scale.html`**: the selected card and the selected layer each wear a blue bar down their left edge (`.ws-layer-text`, `border-left`). The maintainer wants no coloured left bars anywhere. Show the selection with the row's ground or its frame instead, readable in light, dark and forced colours.
5. Push a commit whose subject is "playground code settled", by about 10:45 PT if you can. Then the whole of the playground, options, drafts and export tests in Chromium and Firefox, and the lint.

Delete this file in your last commit.
