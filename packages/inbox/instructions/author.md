Select `inbox` for a page that triages open questions across this machine's live Leaf pages one decision at a time. Its `<lf-inbox>` widget flattens every live page's open questions into individual rows—splitting multi-question pages into separate items—and frames the selected decision inside its own page with `?focus=<target>` so native widgets, scripts, drafts, and `⌘Z` undo work unchanged.

Start or reuse a persistent Decision Inbox page on any machine with Leaf installed:

```bash
leaf package run inbox start.py
```

Pass `--port PORT`, `--host NAME`, `--page DIR`, or `--layout queue|split` to match your setup. The script creates a page under `${XDG_STATE_HOME:-~/.local/state}/leaf/pages/inbox` when none exists and serves it with `leaf server start --lifetime persistent`.

## Markup

Place `<lf-inbox id="inbox"></lf-inbox>` inside `<main class="layout-workspace">` with `--package ui --package inbox`:

```html
<lf-inbox id="inbox" layout="queue">
  <lf-leaf-icon></lf-leaf-icon>
</lf-inbox>
```

- `layout="queue"` (default) opens on a full-width queue and steps into one focused decision; `layout="split"` keeps the queue beside the active decision on wide viewports and collapses into Queue on narrow viewports.
- Include an optional `<lf-leaf-icon>` child to seat the Leaf icon in the top-left header bar.
- Snoozed items are recorded with the `snooze` (`unsent: true`) verb and automatically resurface if the underlying question's id or prompt changes.
