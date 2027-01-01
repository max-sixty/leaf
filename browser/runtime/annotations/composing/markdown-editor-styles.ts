/* The styles the Markdown editor's drawing takes (markdown-editor.js), as the text of a
 * sheet, since the text field loads its own styles before the editor. They read the `--lf-`
 * tokens, which a Leaf page sets, and the npm package its own (npm/markdown-editor/style.css).
 */

export const markdownStyles = `
  .cm-line { padding-inline: 0; }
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
  .lf-md-link { color: var(--lf-accent); text-decoration: underline var(--lf-link-underline);
    text-underline-offset: var(--lf-link-underline-offset); }
  /* A quote and a list item are boxes around their lines (field-editor-preview.js, \`box\`), as
     the message's blockquote and li are, so their words stand and wrap where the
     message's do at every level of nesting: a quote is inset at both ends, as a
     blockquote is. An item stands one list inset in, under the platform's own list
     marker, as in the message, so it is the same bullet or number at the same place: the inset is the item's margin, as it is its list's padding in the message,
     since the platform draws the marker outside the item's border. */
  .lf-md-quote { border-inline-start: var(--lf-quote-rule); font-style: var(--lf-quote-style);
    padding-inline: var(--lf-quote-inset); color: var(--lf-muted); }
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
  /* A table is a grid around its rows (field-editor-preview.js, \`decorate\`), each row a line
     taking the grid's columns and each cell one of its items, so a column is as wide as
     its widest cell and the table only as wide as its columns, set and ruled as the
     sent table's cells are (prose-face.css, \`th, td\`), a name in one breaking where it
     must as there. The head's lower padding is the delimiter row's line, its rule that
     line's border, so the two stand as high as the sent head; once shown, the
     delimiter's source stands for the rule in the same room, so showing it moves
     nothing, and it asks for no width, so it widens no column, running on past the
     table where it is longer, until the caret is on it. A \`|\` takes no room: the one
     opening a cell hangs into the padding before its words, the one closing the row
     after them. A grid's columns share out a width too narrow for them otherwise than a
     table's do, so a table that must wrap its cells, as on a phone, wraps them at other
     words than the sent one. Rejected: rows and cells displayed as a table's, which
     matched the sent columns but not yet its rows' heights, and can't take the padding
     under its last row. */
  .lf-md-table { display: grid; grid-template-columns: repeat(var(--lf-table-columns), auto);
    justify-content: start; font-family: var(--lf-sans); font-style: normal;
    font-variant-numeric: tabular-nums; }
  .cm-line.lf-md-table-row { display: grid; grid-template-columns: subgrid;
    grid-column: 1 / -1; line-height: 1.5; }
  .lf-md-cell { padding: 8px var(--lf-cell-inset); overflow-wrap: normal; word-break: normal;
    border-block-end: 1px solid var(--lf-rule); }
  .lf-md-cell:first-child { padding-inline-start: var(--lf-table-edge); }
  .lf-md-table-row:not(.lf-md-table-short) > .lf-md-cell:nth-last-child(1 of .lf-md-cell) {
    padding-inline-end: var(--lf-table-edge); }
  /* A row short of cells carries its rule on across the columns it lacks, above the
     room a last row keeps under it. */
  .cm-line.lf-md-table-short {
    background: linear-gradient(var(--lf-rule), var(--lf-rule)) 0 100% / 100% 1px
      no-repeat content-box; }
  .lf-md-cell code { padding: 0; background: none; font-size: 0.9em;
    overflow-wrap: anywhere; }
  .lf-md-align-right { text-align: end; }
  .lf-md-align-center { text-align: center; }
  .lf-md-pipe { display: inline-flex; inline-size: 0; white-space: pre; }
  .lf-md-pipe-open { justify-content: flex-end; }
  .cm-line.lf-md-table-head { font-size: var(--lf-text-label); color: var(--lf-muted);
    font-weight: 600; }
  .lf-md-table-head .lf-md-cell { padding-block-end: 0; border: 0; }
  .cm-line.lf-md-table-rule { display: block; contain: inline-size; white-space: pre;
    font-size: var(--lf-text-label); line-height: 8px;
    padding-inline: var(--lf-table-edge); border-block-end: 1px solid var(--lf-rule); }
  .cm-line.lf-md-table-rule.lf-md-shown { border-block-end-color: transparent; }
  .cm-line.lf-md-table-rule.lf-md-editing { line-height: normal; white-space: pre-wrap;
    overflow-wrap: anywhere; }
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
     where a fence's container or the draft ends it, where code shares its opening line
     and at both ends of an indented block, takes that padding on the code's own line
     instead. */
  .cm-line.lf-md-code-pad-start { padding-block-start: var(--lf-code-line); }
  .cm-line.lf-md-code-pad-end { padding-block-end: var(--lf-code-line); }
`;

/** Headings at their levels' sizes and tables at theirs, for a draft drawn as a document
 * rather than as a message. */
export const documentStyles = `
  .lf-md-h1 { font-size: var(--lf-text-2xl); line-height: 1.16; letter-spacing: -0.014em; }
  .lf-md-h2 { font-size: var(--lf-text-xl); line-height: 1.25; letter-spacing: -0.008em; }
  .lf-md-h3 { font-size: var(--lf-text-lg); line-height: 1.3; }
  .lf-md-h5 { font-size: 0.83em; }
  .lf-md-h6 { font-size: 0.67em; }
  .lf-md-table { font-size: var(--lf-text-sm); }
`;
