# Page behavior

The `script` entry of `leaf page reference` covers an ordinary page script. This file
covers scripts that draw asynchronously, take keys, use shadow DOM or replace Leaf's
comment marks.

A script can be inline, under `page/` as `/page/…`, or at an external `http(s)://` URL,
which works online only. Leaf runs each once, in document order, after it has drawn the
page, so `document.write` does nothing, an inline `onload` can fire before the function it
calls is defined, and a script that waits for `DOMContentLoaded` or `load` checks
`document.readyState` first.

Content- and style-only revisions update the open page in place. When you change a file
under `page/`, it shows wherever your markup names it, and each `<iframe>` loads again whose
page names it, itself or through the files it names. A preview that loads again starts over,
without what the reader typed in it, and any other keeps its words and scroll. A file whose
name a preview's script puts together, as in `` `row-${n}.svg` ``, stays old there until the
preview's own HTML changes. A picture your page's script drew stays old until the script asks
for it by another URL, such as one with a new query. Data it fetched stays old until it
fetches again.
A change to the registry or to any JavaScript file under `page/`, a preview's included,
reloads the page, which clears script variables but keeps reading position, drafts, focus,
and the state of each `<details>` and form control, hidden inputs included, that keeps its
`id` in your markup, or, inside a widget that records its form, its `name`. That state is
back before your script runs, so keep what the reader sets in those elements and draw from
them. Fill a form's fields as the script starts, not on `lf-page-interface`, which would write
over the user's settings at each revision.

- **Custom elements.** `customElements.define` with a hyphenated tag that doesn't start with
  `lf-` keeps a part's code together, and Leaf leaves what is inside it alone. When it draws
  asynchronously, dispatch a `PendingTaskEvent` (`pending-task`), so readiness and a static
  export wait for it. Where its promise rejects, Leaf shows why in the element until its next
  drawing.
- **Shadow roots.** Leaf opens each declared root (`<template shadowrootmode>`), whatever mode
  the template names, so that it can draw the root and keep the words typed in it. A script
  finds the root at `host.shadowRoot`.
- **Keys.** Leaf listens after the page's elements, so `preventDefault()` on the focused
  element, or on `body`, blocks Leaf's binding, while a listener on `document` or `window`
  hears only the keys Leaf leaves. Leaf leaves letters and digits to focused inputs,
  `select`, ARIA menu, tree, listbox and combobox roles, and `role="application"`.
- **Floating boxes.** Import Floating UI from `/vendor/floating-ui.esm.js`.
- **Widgets.** Leave what a Leaf widget draws to the widget. Work with it through its
  attributes, Invoker Commands (`commandfor`/`command`), and its declared `inputs` and
  `outputs`, rather than undocumented properties or synthetic events. A `data-lf-*`
  attribute its instructions don't name can change without notice.
- **Your own comment layout.** `data-annotations="page"` on `body` turns off the markers and
  threads Leaf draws over the page. Mount `PrimaryReader` and draw `ThreadPart`
  (`extending-leaf.md`, "Threads, visual parts, and margin contributions") to show the
  conversations yourself. Comments, On Me, Undo and live revisions still work.

Replacing `document.body.innerHTML` deletes Leaf's panel until a reload.

A part that records the user's answer or follows a data source is a page widget, at
`page/widgets/<tag>.js` with its declaration in `page/registry.json` (`extending-leaf.md`,
"Widget components and lifecycle").
