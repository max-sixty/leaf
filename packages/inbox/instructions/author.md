Select `inbox` for a page that triages open questions across this machine's live Leaf pages one decision at a time. Its `<lf-inbox>` widget flattens every live page's open questions into individual rows—splitting multi-question pages into separate items—and frames the selected decision inside its own page with `?focus=<target>` so native widgets, scripts, drafts, and `⌘Z` undo work unchanged.

Start or reuse a persistent Decision Inbox page on any machine with Leaf installed:

```bash
leaf package run inbox start.ts
```

Pass `--port PORT`, `--host NAME`, `--page DIR`, or `--layout queue|split` to match your setup. The script creates a page under `${XDG_STATE_HOME:-~/.local/state}/leaf/pages/inbox` when none exists and serves it with `leaf server start --lifetime persistent`.

It reads only pages a server has up, and says how many it didn't read. When the user asks
you to check those, read `questions` in `leaf page state <page>` for each page that
`leaf page list` gives no `user_url`, and run `leaf server start <page>` on each that has any.

## Markup

Place `<lf-inbox id="inbox"></lf-inbox>` inside `<main class="layout-workspace">` with `--package ui --package inbox`:

```html
<lf-inbox id="inbox" layout="queue">
  <lf-icon></lf-icon>
</lf-inbox>
```

- `layout="queue"` (default) opens on a full-width queue and steps into one focused decision; `layout="split"` keeps the queue beside the active decision on wide viewports and shows one at a time on narrow viewports.
- Include an optional `<lf-icon>` child to seat the icon in the top-left header bar.
- A park is saved without waking you, and the item automatically resurfaces if the underlying question's id or prompt changes.
