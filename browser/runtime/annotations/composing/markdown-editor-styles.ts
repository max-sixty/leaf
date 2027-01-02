/* The styles the Markdown editor's drawing takes (markdown-editor.js), as the text of a
 * sheet, since the text field loads its own styles before the editor. They read the `--lf-`
 * tokens, which a Leaf page sets, and the npm package its own
 * (libraries/markdown-editor/style.css).
 */

export const markdownStyles = `
  /* WebKit takes an empty line's \`<br>\` out before it puts the first letter typed there
     in, and lays the page out between the two. A line that gave up its height then would
     scroll what stands beside the field, such as the thread it answers. */
  .cm-line { padding-inline: 0; min-height: 1lh; }
  /* A space after a line's last word hangs past its end, as in a textarea and in the
     sent message (prose-face.css, \`.lf-msg-text > p\`), rather than taking room on the
     line and carrying the word to the next one, as CodeMirror's \`break-spaces\`
     does. */
  .cm-content.cm-lineWrapping { white-space: pre-wrap; }
  /* CodeMirror's caret stops beside a widget hang from the text's top, which stands
     above a line set tighter than its type, as a heading's is, and would make that
     line taller than the heading it draws. The field's caret is the platform's. The
     stop is CodeMirror's internal image (\`cm-widgetBuffer\`, 1em tall in 6.44.2), so
     recheck this rule when CodeMirror changes it. */
  .cm-widgetBuffer { vertical-align: top; }
  /* A draft wears the sent message's faces, or where it stands in place, the reading
     face its body wears (\`documentStyles\`). Strong,
     emphasis and strikethrough are the elements themselves, which the platform dresses
     here as it does in the message; the rest read the theme's tokens, since its element
     rules stop at this root. A heading is bold, as the platform draws one, at the size
     of the words around it. A block is drawn line by line, so a code block's frame is
     each line's sides, closed above its first line and below its last, and each code
     line hangs the rows it wraps onto from its indent, as the sent
     block's lines do, by the same rule (marks.css, \`[data-lf-pre-line]\`).
     Syntax that holds its room while the caret is away, as a rule's or a code fence's
     line does, is there unseen and unspoken. Its glyphs go unfilled while its color
     stays the words', because the caret can stand at the end of unseen text, as just
     past a new item's marker, and the browser draws it in that text's color. */
  .lf-md-mark { color: var(--lf-muted); }
  .lf-md-unseen { -webkit-text-fill-color: transparent; }
  code { font-family: var(--lf-mono); font-size: var(--lf-code-inline-size);
    background: var(--lf-chip); border-radius: var(--lf-r-s);
    padding: 1px 5px; box-decoration-break: slice; }
  .lf-md-heading { font-weight: bold; }
  .lf-md-h1 { letter-spacing: -0.014em; }
  .lf-md-h2 { letter-spacing: -0.008em; }
  .lf-md-link { color: var(--lf-accent); text-decoration: underline var(--lf-link-underline);
    text-underline-offset: var(--lf-link-underline-offset); }
  /* A quote and a list item are boxes around their lines (field-editor-preview.js, \`box\`), as
     the message's blockquote and li are, so their words stand and wrap where the
     message's do at every level of nesting: a quote is inset at both ends, as a
     blockquote is. An item stands one list inset in, under the platform's own list
     marker, as in the message, so it is the same bullet or number at the same place: the inset is the item's margin, as it is its list's padding in the message,
     since the platform draws the marker outside the item's border. */
  .lf-md-quote { border-inline-start: var(--lf-quote-rule); font-style: var(--lf-quote-style);
    font-synthesis-style: none; padding-inline: var(--lf-quote-inset); color: var(--lf-muted); }
  .lf-md-item { margin-inline-start: var(--lf-list-inset); }
  /* The source's markers that open a line stand in the insets before its words, each as
     wide as its container's rule and inset, so each stands beside the rule it draws,
     unseen while the caret is away, and revealing a quote's moves no word: their run takes no
     room, and stands back from the words by its own width. Every item of the run keeps
     its width, an inline mark too, such as the bold of words broken across the line
     before, which wraps the markers it covers and would otherwise shrink to its widest
     marker and stack the rest on rows of their own. */
  .lf-md-markers { display: inline-flex; inline-size: 0; justify-content: flex-end; }
  .lf-md-markers > * { flex: none; }
  .lf-md-marker { display: inline-flex; justify-content: flex-end;
    white-space: pre; box-sizing: content-box; }
  .lf-md-item-marker { inline-size: var(--lf-list-inset); }
  .lf-md-indent-marker { display: block; }
  .lf-md-quote-marker { inline-size: var(--lf-quote-inset);
    border-inline-start: var(--lf-quote-rule); border-inline-start-color: transparent; }
  .lf-md-listed { display: list-item; }
  .lf-md-listed::marker { line-height: 0; }
  .lf-md-disc { list-style-type: disc; }
  .lf-md-circle { list-style-type: circle; }
  .lf-md-square { list-style-type: square; }
  .lf-md-number { list-style-type: decimal; }
  .lf-md-code-block { direction: ltr; color-scheme: var(--lf-code-scheme, inherit); font-family: var(--lf-mono);
    font-size: var(--lf-code-size);
    line-height: var(--lf-code-line); color: var(--lf-ink); background: var(--lf-card);
    text-indent: min(calc(var(--lf-code-hang) * 1ch), 100%) hanging;
    font-variant-ligatures: none; border-inline: 1px solid var(--lf-rule);
    padding-inline: var(--lf-pre-inset); }
  .lf-md-code-first { border-block-start: 1px solid var(--lf-rule);
    border-start-start-radius: var(--lf-r); border-start-end-radius: var(--lf-r); }
  .cm-line.lf-md-code-last { border-block-end: 1px solid var(--lf-rule);
    border-end-start-radius: var(--lf-r); border-end-end-radius: var(--lf-r); }
  /* A picture fits the field as media fits its container in a message, centered on its
     line (prose-face.css), and the mark after a link that leaves the page is Leaf's
     own (surfaces.css). A display formula matches the body's typeset \`<pre>\`
     (readings/formulas.js, code-face.css) so opening a draft holding a math fence
     moves nothing. */
  .lf-md-picture { max-width: 100%; height: auto; vertical-align: middle; }
  .lf-md-formula-block { display: block; border: 1px solid transparent;
    padding: var(--lf-code-line) var(--lf-pre-inset)
      calc(var(--lf-code-line) - var(--lf-text-scroll-clearance));
    white-space: normal; overflow: auto hidden; contain: inline-size; }
  .lf-md-formula-block::after { content: ""; float: inline-start; inline-size: 100%;
    block-size: var(--lf-text-scroll-clearance); }
  .lf-md-formula-block > * { display: block; }
  /* A table's rows and cells are laid out as a table's (field-editor-preview.js,
     \`decorate\`), and set and ruled as the sent table's are (prose-face.css, \`th, td\`), so
     its columns share out a width too narrow for them as the sent ones do. The head's lower
     padding is the delimiter row's line, so the two stand as high as the sent head.
     A row's source stands in a first cell of no width, and its words run over the row's
     other cells, as wide as the room around the table. Those cells stand unseen and keep
     the row's place. A drawn row begins with an empty cell, so its words start in the same
     column. Where even wrapping can't fit the columns, the room scrolls sideways, and a
     row's source stays in view in it. */
  .lf-md-table-room { container-type: inline-size; overflow: auto hidden; }
  .lf-md-table { display: table; border-collapse: collapse;
    font-family: var(--lf-sans); font-style: normal; font-variant-numeric: tabular-nums; }
  /* Each row draws the line above it as well as the one below, and the two collapse into
     one. WebKit takes the line above from the cell there, and the \`| --- |\` row has only
     its first, so the row under it would stand a pixel taller while its source shows. */
  .lf-md-table-row { display: table-row; line-height: 1.5;
    border-block: 1px solid var(--lf-rule); }
  .lf-md-table-row:not(.lf-md-shows-source, .lf-md-table-rule)::before { content: "";
    display: table-cell; }
  .lf-md-cell { display: table-cell; vertical-align: top; padding: 8px var(--lf-cell-inset);
    overflow-wrap: normal; word-break: normal; }
  .lf-md-cell:first-child { padding-inline-start: var(--lf-table-edge); }
  .lf-md-table-row:not(.lf-md-table-short) .lf-md-cell:nth-last-child(1 of .lf-md-cell) {
    padding-inline-end: var(--lf-table-edge); }
  :is(.lf-md-cell, .lf-md-row-source) code { padding: 0; background: none; font-size: 0.9em;
    overflow-wrap: anywhere; }
  .lf-md-align-right { text-align: end; }
  .lf-md-align-center { text-align: center; }
  .lf-md-pipe { display: inline-flex; inline-size: 0; white-space: pre;
    justify-content: flex-end; }
  .lf-md-row-room { display: table-cell; vertical-align: top; position: sticky;
    inset-inline-start: 0; }
  .lf-md-row-source { display: block; padding-block: 8px;
    inline-size: 100cqi; margin-inline-end: -100cqi; }
  .lf-md-drawn-cells { display: contents; visibility: hidden; }
  .lf-md-table-head { font-size: var(--lf-text-label); color: var(--lf-muted);
    font-weight: 600; border: 0; }
  .lf-md-table-head :is(.lf-md-cell, .lf-md-row-source) { padding-block-end: 0; }
  .lf-md-table-rule { border-block-start: 0; white-space: pre;
    font-size: var(--lf-text-label); line-height: 8px; }
  .lf-md-table-rule .lf-md-row-source { padding-block: 0; overflow: clip; }
  .lf-md-table-rule.lf-md-shows-source { white-space: pre-wrap; overflow-wrap: anywhere; }
  /* A line of words the body draws as space stands one row tall, cut at the field's
     edge, until the caret comes to it (field-editor-preview.js, \`decorate\`). */
  .cm-line.lf-md-one-row { white-space: pre; contain: inline-size; }
  /* A rule's line is the sent hr, a line tall with its stroke through the middle
     (prose-face.css, \`.lf-msg-body hr\`), its source on that line under the caret, so
     reaching it moves nothing (browser/AGENTS.md, "The page holds still under the
     user's aim"). */
  .lf-md-rule {
    background: linear-gradient(var(--lf-rule), var(--lf-rule)) center / 100% 1px no-repeat; }
  /* A press on a task's box reaches the line, which puts the caret in its brackets, as a
     press on any drawn source does; Chromium's disabled box would take it and do
     nothing. */
  .task-list-item-checkbox { pointer-events: none; }
  /* A fence's line is a line of the code box, the sent pre's padding of one code line
     (code-face.css, \`.lf-msg-body pre\`), and an end where no fence line stands, as
     where a fence's container or the draft ends it and at both ends of an indented
     block, takes that padding on the code's own line instead. */
  .cm-line.lf-md-code-pad-start { padding-block-start: var(--lf-code-line); }
  .cm-line.lf-md-code-pad-end { padding-block-end: var(--lf-code-line); }
  /* Its padding and bottom border undrawn, their room kept. */
  .lf-md-code-unclosed { clip-path: inset(0 0 calc(var(--lf-code-line) + 1px)); }
`;

/** Headings at their levels' sizes and tables at theirs, for a draft drawn as a document
 * rather than as a message. */
export const documentStyles = `
  .lf-md-h1 { font-size: var(--lf-text-2xl); line-height: 1.16; }
  .lf-md-h2 { font-size: var(--lf-text-xl); line-height: 1.25; }
  .lf-md-h3 { font-size: var(--lf-text-lg); line-height: 1.3; }
  .lf-md-h5 { font-size: 0.83em; }
  .lf-md-h6 { font-size: 0.67em; }
  .lf-md-table { font-size: var(--lf-text-sm); }
`;
