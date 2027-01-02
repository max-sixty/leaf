# Copies of a page

`leaf page export <page> -o <file>` bundles the page into one standalone HTML file. It
does not follow the live page, records no new answers, and cannot export a page with a
live sample.

- **Default export**: carries no script, locks interactive controls, and expands every tab
  and deck card sequentially so everything reads in one scroll.
- **`--runtime`** (~5 MB): when the reader should operate client-side controls (such as
  plain HTML controls or playgrounds) in a real browser, add `--runtime` rather than
  writing a separate file; Leaf's own choices stay locked.
- **iPhone preview caveat**: iOS file previews block scripts without triggering
  `<noscript>` or `@media (scripting: none)`, drop widgets and images, and prompt on
  in-page links. Use plain checkboxes for checklists and keep script-driven elements such
  as counts `hidden` until script reveals them.
- **When `$ARGUMENTS` asks for `--export`**: finish checks (`SKILL.md`, "Check and
  review"), export into the project's user-files location, and return the `file://` URL
  without starting a server or waiting. Exporting a live page does not end its session.
- **Privacy**: exports strip all conversation records—threads, attachments, tasks, plan,
  and version notes—but keep everything in page markup and bound data, so remove private
  context before sharing.
