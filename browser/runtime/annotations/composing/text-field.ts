/* The runtime's text field: a Markdown editor that presents itself as a textarea.
 *
 * Every comment field the runtime builds is a `leaf-text`. Inside a closed shadow root it
 * runs CodeMirror over the draft's exact source, and draws that source the way a sent
 * message will read: inline code in code type, emphasis and strong in their weights, a
 * link as a link, a heading in bold, a quote and a list item at the message's insets at
 * every level, an item under the message's own marker, a task item's box as the
 * message's disabled checkbox, a rule as the rule, a table as its grid, an entity as
 * the character it names, an inline or display formula as Temml MathML
 * (readings/formulas.js), a picture as the picture, drawn after its source while the
 * caret is in it, and a link that leaves the page with the mark a message draws after
 * one (base/links.js). A link's reference definition stays as typed (`DRAWN` in
 * field-editor-preview.js lists what is drawn).
 *
 * `libraries/markdown-editor/PRINCIPLES.md` says what the editor records, when it shows a
 * construct's source, what stays still as the caret moves, and where the keys take it.
 *
 * A field that edits a Markdown body where the page shows it, as a draft's does, is
 * marked `body`. It draws each heading at its level's size and a table in the table's
 * type, as the body's reading face does (prose-face.css), and a quote and a code block at
 * the theme's insets, as the body does (rendered.css).
 *
 * Every line of the source is a row, and every blank line a row of the words' height.
 * The maintainer chose this for how dependable it is: a line's height follows from its
 * own words. A body the field edits in place draws its blocks by the same rule: a line of
 * space for each source line it draws nothing for, such as a blank line or a link's
 * definition, which the field draws as a row of the words' height, a definition one row
 * tall until the caret comes to it, and touching where there is none (lib/markdown.js,
 * `data-lf-gap` and `data-lf-trail`; rendered.css). So the field has no gap to imitate
 * and no word moves as it opens (browser/AGENTS.md, "Editing something keeps it where
 * it stood and as it read"). The body's own rules
 * hold its spacing against the page's; a page rule on its blocks' type, such as
 * `h2 { font-size: 2rem }`, reaches the body and not the field, so the words move by
 * the difference as the field opens.
 *
 * Focus is the field's own, as a textarea's is. `focus()` puts the user in the words
 * with the caret where it stood, `blur()` takes them out, and a press anywhere in the
 * box's padding puts the caret at the nearest character. The root delegates focus, so a
 * focus that never meets the element's own `focus()` — the platform's, or a test
 * driver's from its isolated world — still lands in the words rather than on a host
 * that takes none; CodeMirror's scroller gives up its tab stop so that it is not the
 * node delegation picks.
 *
 * The root is closed because the field is one control, the way a native textarea is:
 * focus, the scope climb and every `focused() === box` comparison land on the host,
 * never on CodeMirror's content node. Outside, the host answers the textarea members the
 * runtime uses — `value`, the selection triple, `setSelectionRange`, `placeholder`,
 * `readOnly`, `name` — and brackets user edits with `lf-before-edit` and `input`.
 * The first announces the old layout before browser text input or an editor command
 * changes the words; the second announces the updated value and layout. A
 * write to `value` fires nothing, keeps the caret and selection where they stand in
 * the words it leaves as they were, and starts a new undo history, so undo never walks
 * back into a draft the runtime swapped out.
 * `edit(text)` replaces the words as external text input, such as dictation: it keeps
 * undo history and emits the same before-edit/input bracket as native typing.
 * That bracket bubbles across enclosing shadow stages, as a textarea's input does.
 * `lf-caret-move` says the user moved the caret or selection without editing, as an
 * arrow key does; a write to the selection triple fires nothing.
 * `putIn(files, point)` puts in the words of files dropped on it, for an owner that takes
 * the drop itself.
 * A box owner that takes pasted pictures intercepts paste in capture; otherwise the field pastes
 * the clipboard's text, including text carried beside a picture.
 * `naturalBlockSize` reads the field's intrinsic border-box block size in CSS pixels,
 * before the host's block size or its minimum and maximum constrain the writing room.
 *
 * The placeholder is a layer under the words, shown while the field is empty. It reads
 * the `placeholder` attribute, and a child in slot `placeholder` stands in its place when
 * a box wants more than one run of text there, such as a label and the key that sends.
 * The placeholder is drawn in the theme's muted ink (`--lf-muted`). A box that wants
 * another face for its words styles `::part(placeholder)`, which a child in slot
 * `placeholder` inherits. The words are hidden from assistive technology, which reads
 * them as the content node's `aria-placeholder`.
 * A child in slot `start` or `end` is a control of the box's own at the placeholder's
 * start or far end, such as clickable walk pips (`start`) or a press like Next question
 * (`end`): it stands beside `::part(placeholder)`, so a face a box gives the words
 * never reaches it. It stands while the field is empty, the words shorten beside it, it
 * stays in the accessibility tree beside the textbox rather than in it (below), and it
 * takes the pointer, so a press on it is its own and never a press on the field.
 * Rejected: the press among the slotted words, whose `aria-hidden` took it out of the
 * accessibility tree; and that press with the words it stands among hidden one by one,
 * which hid them from Leaf's reading of what the user sees too (dom/geometry.js,
 * `presented`), so the agent's status there never counted as seen.
 *
 * A connected field holding words draws them in its editor. An empty one builds its
 * editor when the user arrives in it (`#build`), since a page can show many empty
 * fields the user never writes in. A field removed and not put back in the same task
 * keeps its state and destroys its editor, which releases the listeners CodeMirror
 * holds on the window and document; reconnecting builds another. `:state(ready)` means
 * the connected field draws its words: in its editor, or as an empty line. A reading
 * surface being replaced can keep its words in flow until then, so measuring the
 * connecting field never collapses the scrollport before it has content.
 *
 * CodeMirror isn't part of the page's opening: it loads once the page has presented
 * (field-editor.js), well before a reader usually starts writing, so
 * arriving in a field still builds its editor in the same turn. A field that must build
 * sooner, holding words before then or with the user arriving in it, keeps a rendering
 * hold until CodeMirror arrives, draws its words plain in the empty line's place, and
 * keeps the user's focus there; what they type meanwhile lands natively in that place,
 * which the field reads back as its value, so the editor builds holding it. Rejected:
 * loading CodeMirror with the page, adding its bytes to those before the server's
 * state shows, for a capability most openings never use.
 *
 * The content node inside is the field's one textbox, where focus and assistive
 * technology land: it wears the host's `aria-label`, the placeholder as
 * `aria-placeholder`, and the host's description through `ariaDescribedByElements`, the one reference that reaches from
 * inside a shadow root to the page around it. The host is the group around that
 * textbox and the box's own press, and the control accessibility tooling addresses,
 * since nothing outside a closed root sees into it: it takes `role="group"` and a tab
 * stop unless the page gave it its own, and it carries the name, description and busy
 * state the page writes on it. Rejected: the host as a textbox too, which the browser
 * reads the way it reads any textbox that isn't a native one, its slotted words as its
 * value, hidden ones included, and its slotted press as content, so a screen reader
 * heard an empty box hold its placeholder and its press, beside a second textbox.
 *
 * A box whose Send action stands in the field's trailing corner sets
 * `--lf-field-end-room` to the room the action takes beyond the field's end padding.
 * The field keeps that room at the end of every line, so where its words wrap depends
 * only on the words and the box's width, never on which line Send stands beside or on
 * what follows the last word. A sent message that keeps the draft's wrapping keeps the
 * same room. Rejected: the room after the last words only, which ran
 * the lines above under Send's column but made the last line's wrapping turn on the
 * caret's surroundings: an inline spacer after the last word wrapped alone or carried
 * that word with it, so typing a space after a word could pull it back up a line,
 * and it needed separate modes under a finger and while the field scrolled.
 *
 * A box may instead give the words the whole line and set `--lf-field-corner` to the
 * square at the field's trailing foot its action stands in. The field then says
 * whether words in view, or its caret, reach that square (`:state(corner-taken)`), and
 * the box shows its action while the corner is free, and over the words only when
 * focus comes to it or the pointer rests on it. Wrapping still turns on nothing but the words; only the
 * action comes and goes. Under a mouse, Return sends when the action is hidden. A box
 * that stands a key before its action sets `--lf-field-key-corner` to the corner's
 * width with the key, read on the same row (`:state(key-corner-taken)`), so the key
 * gives way to the words as the action does.
 *
 * What the box keeps in view beside its words, such as the harness a new session starts
 * in, it gives the field as a child in the slot `foot`. That stands at the end of the
 * words' last row, and once the row reaches it, on a row of its own below
 * (`:state(foot-taken)`), so the words never cover it.
 *
 * `:state(words-focused)` says the words hold focus, which a press in the field's light
 * tree never turns on. Every stylesheet reads it, since the field's `:focus` inside a
 * `:has()` isn't followed in WebKit (browser/browser-support.md, "A focused field inside
 * `:has()` in WebKit"), and `:focus-within` takes in those presses.
 *
 * Leaf's key dispatcher owns submission and Escape. Return inserts a newline unless
 * its owner cancels `lf-edit-return` to reserve the press for submission. Android's
 * EditContext supplies no native insertion after CodeMirror handles the press, so this
 * editing route is explicit. Shift+Enter inserts one either way. Mod+Z and Mod+Shift+Z walk one history: the words' edits, and the steps an owner records
 * for what its draft holds beside them (`record`), such as an anchored comment box's drawing, each
 * taken back or redone in the order it was made.
 *
 * A key typed in the field stops at the host once the editor and Leaf's key dispatcher
 * have handled it, so the page's listeners never hear it bubble (base/field-keys.js).
 *
 * The host is the textarea's scrollport. CodeMirror's content-sized inner scroller
 * never clips the words; the page sizes the host. The field reveals the caret's whole
 * row, its leading as well as the caret, inside the host's padding, so typing on the
 * last line rests the words at their end with nothing more to scroll to. A native
 * textarea reveals only the caret and leaves its foot's padding, and in Chromium part
 * of the row, out of view. An edit's reveal does this before the view carries the
 * caret out through the page, and when the host's room changes the field reveals its
 * focused caret again under the new constraint: CodeMirror's edit reveal may have
 * preceded the owner's sizing pass, and its own resize observer watches the inner
 * scroller, whose natural height need not change with the host. The resize reveal
 * belongs to the host alone: resizing a focused field does not move a reading pane
 * the user scrolled away from it.
 */
import { scrollIntoView } from "../../readings/landing-scroll.js";
import { moveScrollerBy } from "../../dom/scrolling.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { afterPresentation } from "../../readings/presentation.js";
import { differing } from "../../shared/text-alignment.js";
import { holdRendering } from "../../base/rendering.js";
import { sizeObserver } from "../../lib/frame-pass.js";
import { setAttrIfChanged } from "../../lib/dom-diff.js";
import { contentsRects } from "../../lib/shown-box.js";
import { keepFieldKeys } from "../../base/field-keys.js";
import { fieldMoved } from "../../dom/focus-targets.js";
import { holdPage } from "../../dom/on-screen-keyboard.js";
import { marksSheet } from "../../base/stylesheets.js";
import { clamp, overlapsAcross } from "../../lib/rect.js";
import type { Box } from "../../base/box.js";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { FieldConfiguration } from "./field-editor.js";

const sheet = new CSSStyleSheet();
sheet.replaceSync(`
  /* The caret is drawn in the ink of the words it stands in, unless a rule on the
     field gives it another color, as one on a textarea does. A screenshot's style
     hides it that way where the browser can't hold its blink
     (dev/ts/lib/browser.ts, \`takeScreenshot\`). */
  :host { display: grid; grid-template-columns: minmax(0, 1fr); cursor: text; caret-color: currentColor; }
  /* CodeMirror's provider places its defaults in lf-base. This control owns the
     unlayered editor face: the host supplies type and color, caret color included,
     and these are the only internal padding declarations before Markdown's explicit
     insets below. */
  .cm-editor { font: inherit; color: inherit; background-color: transparent; }
  .cm-editor.cm-focused { outline: none; }
  .cm-scroller { font-family: inherit; line-height: inherit; overflow: visible; }
  .cm-content { padding: 0; caret-color: inherit; min-height: 1lh; }
  /* An empty field draws no editor until the user arrives in it (#build). This box
     holds the empty line's place, as tall as the editor's line, and takes the focus
     that builds the editor; while the editor loads, it holds the words, wrapped as
     the editor wraps them. */
  .lf-field-rest { box-sizing: border-box; width: 100%; align-self: start;
    min-height: 1lh; margin: 0; padding: 0; border: 0; outline: none;
    background: transparent; color: inherit; font: inherit; line-height: inherit;
    letter-spacing: inherit; white-space: pre-wrap; overflow-wrap: break-word;
    resize: none; overflow: hidden; field-sizing: content; }
  /* WebKit takes an empty line's \`<br>\` out before it puts the first letter typed there
     in, and lays the page out between the two. A line that gave up its height then would
     scroll what stands beside the field, such as the thread it answers. */
  .cm-line { padding-inline: 0; min-height: 1lh; }
  /* A space after a line's last word hangs past its end, as in a textarea and in the
     sent message (prose-face.css, \`.lf-msg-text > p\`), rather than taking room on the
     line and carrying the word to the next one, as CodeMirror's \`break-spaces\`
     does. */
  .cm-editor .cm-content.cm-lineWrapping { white-space: pre-wrap; }
  /* CodeMirror's caret stops beside a widget hang from the text's top, which stands
     above a line set tighter than its type, as a heading's is, and would make that
     line taller than the heading it draws. The field's caret is the platform's. The
     stop is CodeMirror's internal image (\`cm-widgetBuffer\`, 1em tall in 6.44.2), so
     recheck this rule when CodeMirror changes it. */
  .cm-widgetBuffer { vertical-align: top; }
  /* The placeholder is a layer under the words, as a textarea's is, never content in
     the line: a widget in an empty line is what the platform would draw the caret
     against. Both layers share one grid cell, inside the host's padding. */
  .lf-field { display: grid; }
  .lf-field > * { grid-area: 1 / 1; min-width: 0; }
  /* Words that can't wrap, as a wide table's, are cut at the field's edge. Firefox paints
     a caret past that edge after a full line and the space typed after it, which hangs
     (above), where the other engines draw it inside the line, so the cut leaves room for
     a space and the caret (browser/browser-support.md, "A caret after a full line in
     Firefox"). With more room than a comment box keeps at its lines' end, 7px in a
     message's rewrite, a wide table would scroll the box sideways. */
  .lf-field { overflow: clip; overflow-clip-margin: 6px; }
  /* The placeholder is one line that never widens the box — a comment box sizes to the
     words — and shortens with an ellipsis where the box is narrow, so it reads the same
     height whether it shows the plain words or a keyed hint. */
  .lf-field-placeholder { pointer-events: none; display: flex; align-items: baseline;
    block-size: 1lh; contain: inline-size; color: var(--lf-muted); }
  .lf-field-placeholder-words { flex: 1 1 auto; min-width: 0; white-space: nowrap; }
  .lf-field-placeholder-words, .lf-field-placeholder-plain { overflow-x: clip;
    text-overflow: ellipsis; }
  .lf-field-placeholder-plain { display: block; }
  :host(:not(:state(placeholder-shown))) .lf-field-placeholder,
  .lf-field:has(> .lf-field-rest[placeholder]:not(:placeholder-shown))
    > .lf-field-placeholder { display: none; }
  .lf-field-rest::placeholder { color: transparent; }
  /* The box's own controls at the placeholder's start or end take the pointer where they
     read, so while one stands the placeholder stands over the empty line; the rest of it
     passes the pointer on to the line beneath, as any placeholder does. A box offers one
     only while its field is empty and the caret is elsewhere (records/comment-field.js),
     so it stands over no caret. */
  .lf-field-start::slotted(*),
  .lf-field-end::slotted(*) { flex: none; pointer-events: auto; }
  :host(:state(slot-held)) .lf-field-placeholder { z-index: 1; }
  :host(:state(slot-held)) .lf-field { overflow: visible; }
  /* What the box keeps beside its words, as quiet as the placeholder, stands over the end
     of their last row until the row reaches it. */
  :host(:state(foot-held)) .lf-field-foot { display: flex; grid-row: 2; justify-self: end;
    max-inline-size: 100%; position: relative; block-size: 1lh; margin-block-start: -1lh;
    color: var(--lf-muted); }
  :host(:state(foot-taken)) .lf-field-foot { margin-block-start: 0; }
  /* The trailing action's room, on every line. */
  .lf-field { padding-inline-end: var(--lf-field-end-room); }
  /* A draft wears the sent message's faces, or where it stands in place, the reading
     face its body wears (below). Strong,
     emphasis and strikethrough are the elements themselves, which the platform dresses
     here as it does in the message; the rest read the theme's tokens, since its element
     rules stop at this root. A heading is bold, as the platform draws one, at the size
     of the words around it. A block is drawn line by line, so a code block's frame is
     each line's sides, closed above its first line and below its last, and each code
     line hangs the rows it wraps onto from its indent, as the sent
     block's lines do (marks.css, \`[data-lf-pre-line]\`).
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
  /* In a field editing a body, a heading stands at its level's size and a table at the
     table's, as the body draws them (prose-face.css, \`h1\`, \`table\`). A message's
     heading is bold at its words' size. */
  :host([body]) {
    & .lf-md-h1 { font-size: var(--lf-text-2xl); line-height: 1.16; letter-spacing: -0.014em; }
    & .lf-md-h2 { font-size: var(--lf-text-xl); line-height: 1.25; letter-spacing: -0.008em; }
    & .lf-md-h3 { font-size: var(--lf-text-lg); line-height: 1.3; }
    & .lf-md-h5 { font-size: 0.83em; }
    & .lf-md-h6 { font-size: 0.67em; }
    & .lf-md-table { font-size: var(--lf-text-sm); }
  }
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
     column. */
  .lf-md-table-room { container-type: inline-size; }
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
     where a fence's container or the draft ends it, where code shares its opening line
     and at both ends of an indented block, takes that padding on the code's own line
     instead. */
  .cm-line.lf-md-code-pad-start { padding-block-start: var(--lf-code-line); }
  .cm-line.lf-md-code-pad-end { padding-block-end: var(--lf-code-line); }
`);

type FieldEditor = typeof import("./field-editor.js");

/** The words, selection and undo history a field holds, as data another field takes up
 *  (`LeafText.held`, `adopt`): a draft before the field has built its editor, else the
 *  editor's state and how far the field was scrolled through its words. */
type FieldHeld =
  | { readonly kind: "draft"; readonly text: string; readonly draft: Draft }
  | {
      readonly kind: "state";
      readonly text: string;
      readonly state: EditorState;
      readonly scrolled: number;
      readonly module: FieldEditor;
    };

// The words a file holds, or null where it isn't text. As in CodeMirror, two control
// characters together tell a file that isn't; the type a browser gives doesn't, since it
// comes from the system's other programs, so a CSV file can arrive as a spreadsheet. A PDF
// or RTF file can be printable throughout, and its words aren't what it reads as. A folder
// can't be read.
const wordsOf = (file: File) =>
  new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const text = reader.result as string;
      const wordless =
        /[^\P{Cc}\t-\r\x7f-\x9f]{2}/u.test(text) || /^(?:%PDF-|\{\\rtf)/.test(text);
      resolve(wordless ? null : text);
    };
    reader.readAsText(file);
  });

// The field's editor (field-editor.js), once CodeMirror under it has loaded. It loads as
// soon as the page has presented, as an arrival the page answers for, so a field the
// user arrives in builds its editor in the turn that brings them, as it did when
// CodeMirror loaded with the page; a field that must draw before then asks for it
// sooner.
let editor: FieldEditor | null = null;
let loading: Promise<FieldEditor> | null = null;
const loadEditor = () =>
  (loading ??= import("./field-editor.js")).then((loaded) => (editor = loaded));
afterPresentation(loadEditor);

// A field's words before it has an editor: the source, the selection, and the steps an
// owner recorded in its history (`record`), which the editor's history takes up as it
// builds.
// `base` is the words the history starts from, which a `value` write sets and the
// user's typing doesn't.
// A draft's words, caret and steps in a draft of its own, which a field may go on
// changing while another holds the first.
const copyDraft = (draft: Draft) =>
  Object.assign(new Draft(draft.text), {
    base: draft.base,
    anchor: draft.anchor,
    head: draft.head,
    steps: [...draft.steps],
  });

class Draft {
  declare text: string;
  declare base: string;
  declare anchor: number;
  declare head: number;

  steps: [(host: HTMLElement) => void, (host: HTMLElement) => void][] = [];
  constructor(text: string) {
    this.text = this.base = text;
    this.anchor = this.head = text.length;
  }
}

/** For its tag (`runtime-globals.ts`). */
export type LeafTextElement = LeafText;

type FieldView = InstanceType<FieldEditor["LeafEditorView"]>;

/** The event with which a field says it is about to take an edit of its own, from the
 *  field, bubbling and composed. */
export const BEFORE_EDIT = "lf-before-edit" satisfies keyof DocumentEventMap;

class LeafText extends HTMLElement {
  // The field's one model. Until the field has first built an editor it is a Draft;
  // building the editor hands it to the view that edits it from then on (`#build`),
  // and an editor destroyed as the field leaves the page hands back its state, undo
  // history included.
  #content:
    | { kind: "draft"; draft: Draft }
    | {
        kind: "state";
        state: EditorState;
        module: FieldEditor;
      }
    | { kind: "view"; view: FieldView; module: FieldEditor } = {
    kind: "draft",
    draft: new Draft(""),
  };
  get #view() {
    return this.#content.kind === "view" ? this.#content.view : null;
  }
  // The empty line's place while the field has no editor, and the node focus lands on
  // there, whichever route brought it. While the editor loads, it holds the words, plain,
  // and takes what the user types (`#typeAtRest`).
  #rest = document.createElement("textarea");
  // The rendering hold of a field waiting for its editor to load (`#build`).
  #waiting: (() => void) | null = null;
  // Whether an input method is composing in the empty line's place. The words it
  // holds are unfinished until it ends, so they join the draft, and the editor builds,
  // only then.
  #composing = false;
  // Whether the last Return typed in the empty line's place held Shift: a textarea's
  // Return and Shift+Return are both a line break to `beforeinput` (`#typeAtRest`).
  #shiftedReturn = false;
  // Whether the transactions being dispatched carry an edit whose bracket a DOM
  // `beforeinput` already opened (`#hooks`' `typed`).
  #bracketed = false;
  #root;
  // The field's custom states, held: WebKit lets the set go, and `states` then reads as
  // a new, empty set while the host still matches the old one's states
  // (browser/browser-support.md, "A custom state set's own contents in WebKit").
  #states = this.attachInternals().states;
  #placeholderLayer = document.createElement("div");
  #placeholderText = document.createTextNode("");
  #start = document.createElement("slot");
  #end = document.createElement("slot");
  #foot = document.createElement("slot");
  #frame = document.createElement("div");
  #readOnly = false;
  // Scrolls in the delivery itself, which comes before the frame paints: a measure asked
  // of the editor here runs in the next frame, and a box closing over the field would
  // draw one frame with the caret's row cut off.
  #sizes = sizeObserver(() => {
    const content = this.#content;
    if (content.kind !== "view" || !content.view.hasFocus) return;
    const { module, view } = content;
    moveScrollerBy(this, this.#rowTravel(module, view, view.state.selection.main.head));
  });

  // How far the host scrolls to show the row holding `pos` whole, its leading as well
  // as the caret, inside the host's padding (see the header). The words wrap, so the
  // host scrolls only down and up.
  #rowTravel(module: FieldEditor, view: EditorView, pos: number) {
    const { destination, rectangle: caret } = module.LeafEditorView.caretAt(view, pos);
    const node =
      destination instanceof Range ? destination.startContainer : destination;
    const row =
      (node instanceof Element ? node : node.parentElement)?.closest(".cm-line") ??
      this;
    const { scaleY } = view;
    const leading =
      Math.max(
        0,
        (parseFloat(getComputedStyle(row).lineHeight) * scaleY -
          (caret.bottom - caret.top)) /
          2,
      ) || 0;
    const style = getComputedStyle(this);
    const box = this.getBoundingClientRect();
    const top = box.top + (this.clientTop + parseFloat(style.paddingTop)) * scaleY;
    // client dimensions round fractional CSS sizes. Keep the bottom on the actual box,
    // inset by its native border and scrollbar.
    const bottom =
      box.bottom -
      (this.offsetHeight -
        this.clientTop -
        this.clientHeight +
        parseFloat(style.paddingBottom)) *
        scaleY;
    const travel =
      (Math.min(0, caret.top - leading - top) +
        Math.max(0, caret.bottom + leading - bottom)) /
      scaleY;
    // Native scroll offsets quantize a fractional correction. Round away from zero so
    // a row just beyond an edge actually enters.
    return travel < 0 ? Math.floor(travel) : Math.ceil(travel);
  }

  // Whether the host's words overflow it (`overflows`), and which edges they run
  // past (`more-above`, `more-below`), read again as the host scrolls, so an owner can
  // show there is more without a scrollbar. The host stops at the page's height limit
  // while words grow inside it, so the reading watches the editor's content too, in the
  // editor's read/write phase. A scroll timeline could fade the edges in CSS, but this
  // reading runs on each scroll anyway for `corner-taken`, so the timeline would add two
  // registered properties and their keyframes and save no work.
  #overflow = sizeObserver(() => this.#measureOverflow());
  // How far the field was last scrolled, which a field out of the page no longer says.
  #scrolled = 0;

  #measureOverflow() {
    const content = this.#content;
    if (content.kind !== "view") return;
    content.view.requestMeasure({
      key: this.#overflow,
      // Words, not the host's padding, run past an edge.
      read: (view) => {
        const style = getComputedStyle(this);
        return {
          scrolls: this.scrollHeight > this.clientHeight,
          above: this.scrollTop > Number.parseFloat(style.paddingTop) + 1,
          below:
            this.scrollTop + this.clientHeight <
            this.scrollHeight - Number.parseFloat(style.paddingBottom) - 1,
          ...this.#cornerTaken(content.module, view, style),
        };
      },
      write: (reading) => {
        const states: readonly (readonly [string, boolean])[] = [
          ["overflows", reading.scrolls],
          ["more-above", reading.scrolls && reading.above],
          ["more-below", reading.scrolls && reading.below],
          ["corner-taken", reading.corner],
          ["key-corner-taken", reading.keyCorner],
          ["foot-taken", reading.foot],
        ];
        for (const [state, on] of states) {
          // Adding a state already set restyles all the same, on every scrolled frame.
          if (this.#states.has(state) === on) continue;
          if (on) this.#states.add(state);
          else this.#states.delete(state);
        }
      },
    });
  }

  // Whether words in view, or the caret, reach the square `--lf-field-corner` wide at
  // the host's trailing foot, where a box stands its action over the words. The action
  // stands beside one row, the one across the square's middle, counted at its line
  // height. Rejected: every row whose line box touches the square, since the action
  // is taller than a row, so a row above that ran to the edge hid it beside a short
  // last row, and a new empty line brought it back.
  //
  // The key a box stands before its action is read on the same row, across the wider
  // `--lf-field-key-corner`, which holds the square. What stands in `foot` is read on the
  // words' own last row, wherever that stands, so its own row below changes nothing read.
  #cornerTaken(module: FieldEditor, view: EditorView, style: CSSStyleDeclaration) {
    const size = Number.parseFloat(style.getPropertyValue("--lf-field-corner"));
    const wide = Math.max(
      size,
      Number.parseFloat(style.getPropertyValue("--lf-field-key-corner")) || 0,
    );
    const { scaleX, scaleY } = view;
    const box = this.getBoundingClientRect();
    const rtl = style.direction === "rtl";
    // The span `width` wide in from the field's trailing edge.
    const span = (width: number) =>
      rtl
        ? { left: box.left, right: box.left + width * scaleX }
        : { left: box.right - width * scaleX, right: box.right };
    const [corner = false, keyCorner = false] =
      size > 0
        ? this.#rowReaches(module, view, box.bottom - (size * scaleY) / 2, [
            span(size),
            span(wide),
          ])
        : [];
    return { corner, keyCorner, foot: this.#footTaken(module, view) };
  }

  // Half a row clear of it, so the words stop short of what stands there.
  #footTaken(module: FieldEditor, view: EditorView) {
    if (!this.#foot.assignedElements().length) return false;
    const foot = this.#foot.getBoundingClientRect();
    const clear = foot.height / 2;
    const middle = view.contentDOM.getBoundingClientRect().bottom - clear;
    const span = { left: foot.left - clear, right: foot.right + clear };
    return this.#rowReaches(module, view, middle, [span]).some(Boolean);
  }

  // Whether the words or the caret on the row across `middle` reach each of `spans`.
  #rowReaches(
    module: FieldEditor,
    view: EditorView,
    middle: number,
    spans: readonly Pick<Box, "left" | "right">[],
  ) {
    const reached = spans.map(() => false);
    const reach = (rect: Box, leading: number) => {
      if (rect.top - leading > middle || rect.bottom + leading <= middle) return;
      spans.forEach((span, at) => (reached[at] ||= overlapsAcross(rect, span)));
    };
    // A quote's or a list item's box holds its lines and is as wide as the field, so the
    // lines are read wherever they stand.
    for (const line of view.contentDOM.querySelectorAll(
      ".cm-line, .lf-md-formula-block",
    )) {
      const block = line.getBoundingClientRect();
      if (block.bottom <= middle || block.top > middle) continue;
      const height = Number.parseFloat(getComputedStyle(line).lineHeight) * view.scaleY;
      for (const rect of contentsRects(line)) {
        reach(rect, Math.max(0, (height - rect.height) / 2) || 0);
        if (reached.every(Boolean)) return reached;
      }
    }
    if (!view.hasFocus) return reached;
    const { rectangle: caret } = module.LeafEditorView.caretAt(
      view,
      view.state.selection.main.head,
    );
    const { left: x, top: y, bottom: foot } = caret;
    reach({ left: x, right: x + 1, top: y, bottom: foot }, 0);
    return reached;
  }

  static observedAttributes = ["aria-label", "aria-describedby", "placeholder"];

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: "closed", delegatesFocus: true });
    this.#frame.className = "lf-field";
    this.#placeholderLayer.className = "lf-field-placeholder";
    const words = document.createElement("span");
    words.className = "lf-field-placeholder-words";
    words.setAttribute("part", "placeholder");
    words.setAttribute("aria-hidden", "true");
    const hint = document.createElement("slot");
    hint.name = "placeholder";
    // `dir="auto"` reads no words through a slot, so the plain words have a box in it.
    const plain = document.createElement("span");
    plain.className = "lf-field-placeholder-plain";
    plain.dir = "auto";
    plain.append(this.#placeholderText);
    hint.append(plain);
    words.append(hint);
    this.#start.name = "start";
    this.#start.className = "lf-field-start";
    this.#end.name = "end";
    this.#end.className = "lf-field-end";
    const syncSlots = () => {
      if (this.#start.assignedElements().length || this.#end.assignedElements().length)
        this.#states.add("slot-held");
      else this.#states.delete("slot-held");
    };
    this.#start.addEventListener("slotchange", syncSlots);
    this.#end.addEventListener("slotchange", syncSlots);
    this.#placeholderLayer.append(this.#start, words, this.#end);
    this.#rest.className = "lf-field-rest";
    this.#rest.rows = 1;
    // In `focusin`, never `focus`: Chromium, Firefox and WebKit send no `focusin` for
    // a node that passes focus on in its own `focus` handler, and the move inside the
    // closed root reaches nothing outside it, so the page would never hear the field
    // take focus.
    this.#rest.addEventListener("focusin", () => this.#build());
    for (const type of ["beforeinput", "input", "compositionstart", "compositionend"])
      this.#rest.addEventListener(type, (event) => this.#typeAtRest(event));
    this.#rest.addEventListener("keydown", (event) => {
      if (event.key === "Enter") this.#shiftedReturn = event.shiftKey;
    });
    // However the focus came: a call, a press, or Safari's own as a finger lands.
    this.#frame.addEventListener("focusin", (event) => {
      if (!this.#frame.contains(event.relatedTarget as Node | null))
        holdPage(this, this.#view?.contentDOM ?? this.#rest);
    });
    for (const type of ["focusin", "focusout"])
      this.#frame.addEventListener(type, () => this.#readFocus());
    this.#frame.append(this.#placeholderLayer, this.#rest);
    this.#foot.name = "foot";
    this.#foot.className = "lf-field-foot";
    this.#foot.addEventListener("slotchange", () => {
      if (this.#foot.assignedElements().length) this.#states.add("foot-held");
      else this.#states.delete("foot-held");
      this.#measureOverflow();
    });
    this.#root.append(this.#frame, this.#foot);
    this.#dressRest();
    this.addEventListener("mousedown", (event) => this.#pressPadding(event));
    // Words dragged in drop where the editor will take them.
    this.addEventListener("dragenter", () => {
      if (!this.#view) this.#build();
    });
    this.addEventListener(
      "scroll",
      () => {
        this.#scrolled = this.scrollTop;
        this.#measureOverflow();
      },
      { passive: true },
    );
    // DOM input changes the words before CodeMirror reads them, so its bracket opens
    // at `beforeinput`. Under EditContext the editor changes the words itself, and a
    // `beforeinput` may or may not come first (Chromium 160 sends one), so the
    // editor's transactions open the bracket, as they do for commands.
    this.#root.addEventListener(
      "beforeinput",
      () => {
        if (!this.#view?.contentDOM.editContext) this.#beforeEdit();
      },
      { capture: true },
    );
    // The content node's own input events would reach the host too, retargeted, and
    // announce every edit twice. The host's is the one the page hears.
    for (const type of ["input", "beforeinput"])
      this.#root.addEventListener(type, (event) => event.stopPropagation());
    keepFieldKeys(this);
  }

  // What the user types before the editor has loaded lands natively in the empty line's
  // place, and the draft takes it from there, words and caret, so the editor builds
  // holding it: read again after each input, as the page's own `input`, and after an
  // input method finishes. Return asks its owner first, as in the editor, whether it
  // may make a new line; Shift+Return, a line break, does.
  #typeAtRest(event: Event) {
    if (this.#content.kind !== "draft") return;
    if (event.type === "compositionstart") {
      this.#composing = true;
      return;
    }
    if (event instanceof InputEvent && event.type === "beforeinput") {
      if (event.inputType !== "insertLineBreak") return;
      if (!this.#shiftedReturn && !this.#returned()) event.preventDefault();
      return;
    }
    if (event.type === "compositionend") this.#composing = false;
    else if (this.#composing || (event instanceof InputEvent && event.isComposing))
      return;
    this.#readRest(this.#content.draft);
    this.#paintEmpty();
    this.#emit("input");
    if (event.type === "compositionend" && editor) this.#build();
  }

  // Takes the words and caret of the empty line's place into the draft.
  #readRest(draft: Draft) {
    const { value, selectionStart, selectionEnd, selectionDirection } = this.#rest;
    const backward = selectionDirection === "backward";
    Object.assign(draft, {
      text: value,
      anchor: backward ? selectionEnd : selectionStart,
      head: backward ? selectionStart : selectionEnd,
    });
  }

  // The words a field without an editor shows, plain, in the empty line's place, and,
  // while the user is in it, the draft's caret there.
  #paintRest() {
    if (this.#composing) return;
    const text = this.#view ? "" : this.#text;
    if (this.#rest.value !== text) this.#rest.value = text;
    if (this.#view || this.#root.activeElement !== this.#rest) return;
    const { anchor, head } = this.#range;
    const [start, end] = anchor <= head ? [anchor, head] : [head, anchor];
    const direction = anchor <= head ? "forward" : "backward";
    const rest = this.#rest;
    if (
      rest.selectionStart !== start ||
      rest.selectionEnd !== end ||
      rest.selectionDirection !== direction
    )
      rest.setSelectionRange(start, end, direction);
  }

  #returned() {
    return this.dispatchEvent(new Event("lf-edit-return", { cancelable: true }));
  }

  // The hooks the editor's state calls (`fieldState`).
  #hooks(module: FieldEditor): FieldConfiguration {
    return {
      readOnly: this.#readOnly,
      attributes: this.#contentAttributes(),
      returned: () => this.#returned(),
      // The caret counts toward the corner only while it shows.
      focused: () => this.#measureOverflow(),
      revealed: (view, pos) => moveScrollerBy(this, this.#rowTravel(module, view, pos)),
      typed: (insert) => {
        this.#bracketed = !this.#view?.contentDOM.editContext;
        try {
          insert();
        } finally {
          this.#bracketed = false;
        }
      },
    };
  }

  // The root's active element is one of its own, never a press slotted into it.
  #readFocus() {
    if (this.#root.activeElement) this.#states.add("words-focused");
    else this.#states.delete("words-focused");
  }

  // The field's model as it stands: the editor's state, the state a destroyed editor
  // left, or the draft.
  get #state() {
    const content = this.#content;
    return content.kind === "view"
      ? content.view.state
      : content.kind === "state"
        ? content.state
        : content.draft;
  }
  get #text() {
    const state = this.#state;
    return state instanceof Draft ? state.text : state.doc.toString();
  }
  get #length() {
    const state = this.#state;
    return state instanceof Draft ? state.text.length : state.doc.length;
  }
  // The selection as the user left it: a key that only moves the caret in the empty
  // line's place fires no input, so its draft learns the move here, as `held` does.
  // `#range` must not read it, since `#paintRest` paints the draft's caret from it.
  get #selection() {
    const content = this.#content;
    if (content.kind === "draft" && this.#root.activeElement === this.#rest)
      this.#readRest(content.draft);
    return this.#range;
  }
  // The selection's `anchor` and `head`.
  get #range() {
    const state = this.#state;
    return state instanceof Draft ? state : state.selection.main;
  }

  /** Applies a change to the editor, to the state a destroyed editor left, or, before
   * the field has an editor, to its draft (`draft`). `spec` reads the editor module. */
  #change(
    spec: (module: FieldEditor) => TransactionSpec,
    draft: (draft: Draft) => unknown = () => {},
  ) {
    const content = this.#content;
    if (content.kind === "view") content.view.dispatch(spec(content.module));
    else if (content.kind === "draft") draft(content.draft);
    else
      this.#content = {
        ...content,
        state: content.state.update(spec(content.module)).state,
      };
  }

  attributeChangedCallback(name: string) {
    if (name === "placeholder") this.#placeholderText.data = this.placeholder;
    if (name === "aria-describedby") return this.#describe();
    this.#dressRest();
    this.#change((module) => module.contentAttributes(this.#contentAttributes()));
  }

  // A move by `moveBefore` keeps the editor and its focus but collapses the native
  // selection in it, which CodeMirror would read back as a caret at the start. With this
  // callback the move is no disconnection, and the view puts its caret back as it lands.
  connectedMoveCallback() {
    this.#view?.placeSelection();
  }

  connectedCallback() {
    // A field put back within the task keeps its view (`disconnectedCallback`); the
    // hold that returns the user restores the caret.
    if (this.#view) return;
    if (!this.hasAttribute("role")) this.setAttribute("role", "group");
    // A tab stop, as a textarea is: delegation already stops Tab in the words, and a
    // host reading -1 is one every stop-counting walk would miss.
    if (!this.hasAttribute("tabindex")) this.tabIndex = 0;
    this.#root.adoptedStyleSheets = [sheet, marksSheet];
    if (this.#length) this.#build();
    else this.#describe();
    this.#paintEmpty();
    this.#states.add("ready");
  }

  // Until the field has an editor, its empty line's place stands in for the editor's
  // content node to assistive technology, so the tree reads the same before and after
  // the editor builds. CodeMirror's node is a multiline textbox, read-only while the
  // field is, and it wears the field's name, hint and description (`#describe`). This
  // place, a textarea, is the same, and a tab stop where the editor's node is.
  #dressRest() {
    const wanted = this.#contentAttributes();
    for (const name of ["aria-label", "aria-placeholder"])
      if (!(name in wanted)) this.#rest.removeAttribute(name);
    for (const [name, value] of Object.entries(wanted))
      setAttrIfChanged(this.#rest, name, value);
    if (this.#rest.readOnly !== this.#readOnly) this.#rest.readOnly = this.#readOnly;
  }

  // A connected field draws its words in an editor, and an empty one builds its editor
  // only when the user arrives in it, by its own `focus()`, a press, or native focus by
  // any route, which lands on the empty line's place, or when words are written into
  // it. Building on arrival hands focus to the words in the same task, so the first key
  // the user types lands in them. A page holding many fields, such as one under each
  // list of options, builds none of them to show itself.
  //
  // Before the editor module has loaded, the field holds a rendering hold and builds
  // the moment it arrives, showing its words plain in the empty line's place until then,
  // with the user's focus there, so what they type meanwhile is the editor's first words
  // (`#typeAtRest`).
  #build() {
    if (this.#content.kind === "view") return;
    if (!editor) {
      this.#paintRest();
      if (this.#waiting) return;
      const release = holdRendering();
      this.#waiting = release;
      // The hold covers the load. An input method still composing as it lands holds
      // the build until it ends, which waits on the user rather than on the page.
      void loadEditor()
        .then(() => this.isConnected && this.#build())
        .finally(() => {
          release();
          this.#waiting = null;
        });
      return;
    }
    // An input method composing in the empty line's place builds the editor as it
    // ends (`#typeAtRest`).
    if (this.#composing) return;
    if (this.#content.kind === "draft" && this.#root.activeElement === this.#rest)
      this.#readRest(this.#content.draft);
    const module = editor;
    const view = new module.LeafEditorView({
      root: this.#root,
      parent: this.#frame,
      state:
        this.#content.kind === "draft"
          ? module.fieldState(this.#content.draft, this.#hooks(module))
          : this.#content.state,
      // Dispatched word changes are the user's. The value setter updates the view
      // directly and silently; an owner's `record` changes no words.
      dispatchTransactions: (transactions, view) => {
        const edited = transactions.some((tr) => tr.docChanged);
        if (edited && !this.#bracketed) this.#beforeEdit();
        const before = view.state.selection;
        view.update(transactions);
        if (!edited && !view.state.selection.eq(before)) fieldMoved(this);
        module.runOwnerSteps(transactions, this);
        this.#paintEmpty();
        this.#measureOverflow();
        if (edited) this.#emit("input");
        else if (transactions.some((tr) => tr.isUserEvent("select")))
          this.dispatchEvent(new Event("lf-caret-move", { bubbles: true }));
      },
    });
    this.#content = { kind: "view", view, module };
    this.#sizes.observe(this);
    this.#overflow.observe(this);
    // The host can keep the same height when a long draft shrinks. Watch the words'
    // box too: its height changes even when the scroller's viewport does not.
    this.#overflow.observe(view.contentDOM);
    // And what stands in its foot, whose words can change with no change of theirs.
    this.#overflow.observe(this.#foot);
    // The scroller is focusable only so a press on it keeps focus in the editor, and
    // the field's scroller never scrolls; left focusable it is the node the root
    // delegates focus to, which holds no caret.
    view.scrollDOM.removeAttribute("tabindex");
    this.#describe();
    // Focus that landed on the empty line's place moves on into the words, in that
    // place's `focusin`, which goes on to reach the page as the field's.
    if (this.#root.activeElement === this.#rest) {
      view.contentDOM.focus({ preventScroll: true });
      view.placeSelection();
    }
    this.#rest.hidden = true;
    this.#paintRest();
    this.#measureOverflow();
  }

  #emit(type: string) {
    this.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
  }

  #beforeEdit() {
    this.#emit(BEFORE_EDIT);
  }

  // A field put back anywhere in the task that took it out keeps its editor, as one an
  // Effect UI draw places in its flush, a microtask after the draw that took it away.
  disconnectedCallback() {
    // Firefox and WebKit send no `focusout` as focus goes with a removed node.
    this.#readFocus();
    setTimeout(() => {
      if (this.isConnected) return;
      this.#states.delete("ready");
      this.#states.delete("corner-taken");
      this.#states.delete("key-corner-taken");
      this.#states.delete("foot-taken");
      const content = this.#content;
      if (content.kind !== "view") return;
      this.#content = {
        kind: "state",
        state: content.view.state,
        module: content.module,
      };
      this.#sizes.disconnect();
      this.#overflow.disconnect();
      content.view.destroy();
      this.#rest.hidden = false;
    });
  }

  #describe() {
    if (!this.isConnected) return;
    const content = this.#view?.contentDOM ?? this.#rest;
    const described = this.ariaDescribedByElements ?? [];
    const current = content.ariaDescribedByElements ?? [];
    if (
      described.length !== current.length ||
      described.some((element, at) => element !== current[at])
    )
      content.ariaDescribedByElements = described;
  }

  // The editor adapter places its recorded caret without native scrolling. The
  // field reveals itself separately when its caller requests ordinary focus. While
  // the editor loads, the user stands in the empty line's place.
  focus(options?: FocusOptions) {
    if (!this.isConnected) return;
    this.#build();
    if (this.#view) this.#view.focus();
    else this.#rest.focus({ preventScroll: true });
    if (this.#root.activeElement !== (this.#view?.contentDOM ?? this.#rest)) return;
    if (!options?.preventScroll) scrollIntoView(this, { block: "nearest" });
  }

  blur() {
    (this.#view?.contentDOM ?? this.#rest).blur();
  }

  // A press on the box outside the editor's own area — its padding — lands in the words
  // at the nearest character, the way a textarea's does. Presses inside the editor are
  // CodeMirror's to place.
  #pressPadding(event: MouseEvent) {
    // A press on a slotted control, at the placeholder's start or end or the field's foot,
    // is that control's.
    // The slots live in a closed root, so the event's path seen from the host leaves them
    // out; the slotted controls themselves are the host's children.
    const target = event.target as Node;
    const onSlot = [this.#start, this.#end, this.#foot].some((slot) =>
      slot.assignedElements().some((control) => control.contains(target)),
    );
    if (event.button !== 0 || onSlot) return;
    if (!this.#view) {
      // The field is empty, so wherever the press lands the caret stands at its start.
      // Another button's press focuses the empty line's place natively, which builds the
      // editor before the press's own action, such as a context menu's, reads its target.
      event.preventDefault();
      this.focus({ preventScroll: true });
      return;
    }
    const area = this.#view.scrollDOM.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    if (x >= area.left && x < area.right && y >= area.top && y < area.bottom) return;
    event.preventDefault();
    const at = this.#view.posAtCoords(
      {
        x: clamp(x, area.left, area.right - 1),
        y: clamp(y, area.top, area.bottom - 1),
      },
      false,
    );
    this.#view.focus();
    this.#view.dispatch({ selection: { anchor: at } });
  }

  #contentAttributes() {
    const attributes: Record<string, string> = {
      dir: "auto",
      spellcheck: "true",
      autocorrect: "on",
      autocapitalize: "sentences",
      "aria-multiline": "true",
    };
    if (this.placeholder) attributes["aria-placeholder"] = this.placeholder;
    const label = this.getAttribute("aria-label");
    if (label !== null) attributes["aria-label"] = label;
    return attributes;
  }

  #paintEmpty() {
    if (this.#length) this.#states.delete("placeholder-shown");
    else this.#states.add("placeholder-shown");
  }

  get value(): string {
    return this.#text;
  }

  edit(text: string) {
    text = String(text).replace(/\r\n?/g, "\n");
    if (text === this.value) return;
    if (!this.#view && this.isConnected) this.#build();
    this.#change(
      () => ({
        changes: { from: 0, to: this.#length, insert: text },
        selection: { anchor: text.length },
        userEvent: "input.dictation",
      }),
      (draft) => {
        if (this.isConnected) this.#beforeEdit();
        draft.text = text;
        draft.anchor = draft.head = text.length;
        if (!this.isConnected) return;
        this.#paintRest();
        this.#paintEmpty();
        this.#emit("input");
      },
    );
  }

  /** Puts the words of `files`, dropped at a point of the window, in where they were
   *  dropped, as one step of undo, and resolves with the files it put nothing in for. */
  async putIn(
    files: readonly File[],
    { clientX: x, clientY: y }: Pick<MouseEvent, "clientX" | "clientY">,
  ): Promise<File[]> {
    const read = await Promise.all(files.map(wordsOf));
    if (!this.#view) {
      await loadEditor();
      if (this.isConnected) this.#build();
    }
    const view = this.#view;
    if (!view || this.#readOnly) return [...files];
    const words = read.filter((text) => text !== null).join("\n");
    if (words) {
      const at = view.posAtCoords({ x, y }, false);
      const changes = view.state.changes({ from: at, insert: words });
      view.dispatch({
        changes,
        selection: { anchor: changes.mapPos(at, -1), head: changes.mapPos(at, 1) },
        userEvent: "input.drop",
      });
    }
    return files.filter((_file, index) => read[index] === null);
  }

  // Records a change the owner has just made outside the words as a step of the words'
  // history, standing alone: taking the step back calls `undo`, redoing it calls `redo`.
  record(undo: (host: HTMLElement) => void, redo: (host: HTMLElement) => void) {
    this.#change(
      (module) => module.record(undo, redo),
      (draft) => draft.steps.push([undo, redo]),
    );
  }

  // Forgets the history and keeps the words, the caret and the editor's DOM, for a box
  // that takes up a draft as it stands.
  restartHistory() {
    this.#change(
      (module) => module.forgetHistory,
      (draft) => Object.assign(draft, { steps: [], base: draft.text }),
    );
    this.#change((module) => module.startHistory());
  }

  /** The words, selection and undo history this field holds, as data (`FieldHeld`). */
  get held(): FieldHeld {
    const content = this.#content;
    if (content.kind === "draft") {
      if (this.#root.activeElement === this.#rest) this.#readRest(content.draft);
      return {
        kind: "draft",
        text: content.draft.text,
        draft: copyDraft(content.draft),
      };
    }
    const state = content.kind === "view" ? content.view.state : content.state;
    return {
      kind: "state",
      text: state.doc.toString(),
      state,
      scrolled: this.#scrolled,
      module: content.module,
    };
  }

  /** Take up the words, selection and undo history another field held (`held`),
   *  rebinding its editor's hooks to this host. */
  adopt(held: FieldHeld) {
    const next =
      held.kind === "draft"
        ? { kind: "draft" as const, draft: copyDraft(held.draft) }
        : {
            kind: "state" as const,
            state: held.state.update(held.module.rebind(this.#hooks(held.module)))
              .state,
            module: held.module,
          };
    if (this.#content.kind === "view") {
      const { module, view } = this.#content;
      view.setState(
        next.kind === "draft"
          ? module.fieldState(next.draft, this.#hooks(module))
          : next.state,
      );
      if (view.hasFocus) view.placeSelection();
    } else {
      this.#content = next;
      const hasWords =
        next.kind === "draft" ? next.draft.text.length : next.state.doc.length;
      if (this.isConnected && (hasWords || this.#root.activeElement === this.#rest))
        this.#build();
    }
    this.#paintRest();
    this.#paintEmpty();
    if (held.kind === "state") moveScrollerBy(this, held.scrolled - this.scrollTop);
    this.#measureOverflow();
    fieldMoved(this);
  }

  get naturalBlockSize() {
    const host = getComputedStyle(this);
    const content = this.#view ? this.#view.contentDOM : this.#rest;
    return (
      parseFloat(getComputedStyle(content).blockSize) +
      parseFloat(host.paddingBlockStart) +
      parseFloat(host.paddingBlockEnd) +
      parseFloat(host.borderBlockStartWidth) +
      parseFloat(host.borderBlockEndWidth)
    );
  }

  /** As a textarea's, a missing value writes no words: a widget may seed the box from
   * a draft that doesn't exist yet (extending-verbs.md). The
   * words come in as the one change that tells them from the box's (`differing`), so
   * the caret and selection keep their place in the words around it, as another tab's
   * words arriving in a box the user is writing in must leave them. The next key types
   * beside the words that came in, never over them: words added at a selection's edge
   * stay outside it, and a selection whose words the change reaches stands as its
   * caret. A caret inside the change, or where words are only added, stands after what
   * came in, as at the end of a whole new draft. An input method's composition goes on
   * through words added at the end of the draft, CodeMirror mapping it and its caret,
   * since setting the selection would end it and leave the words it had composed beside
   * its next ones. Any other change ends it, keeping the words it had composed. */
  set value(text: string | null | undefined) {
    text = String(text ?? "").replace(/\r\n?/g, "\n");
    if (text === this.value) return;
    this.#load(text, null);
  }

  /** Puts `words` ahead of the words the box holds, as a refusal gives back its words
   * ahead of those the user wrote since (records/draft-delivery.js, `giveBackWords`).
   * The change is known rather than inferred (`differing`), so the caret and a
   * selection keep their place in the user's words even where both begin alike, and
   * the history keeps its steps, mapped past the words, so ⌘Z still takes back what
   * the user typed. */
  putAhead(words: string) {
    words = String(words).replace(/\r\n?/g, "\n");
    if (words) this.#load(words + this.value, words);
  }

  // Loads `text` into the box: the words it held with `ahead` put before them, where
  // that is the change, the history keeping its steps; else the one change `differing`
  // tells, the history starting afresh.
  #load(text: string, ahead: string | null) {
    if (!this.#view && this.isConnected) this.#build();
    const storage = this.#content;
    if (storage.kind !== "view") {
      this.#content = { kind: "draft", draft: new Draft(text) };
      fieldMoved(this);
      if (!this.isConnected) return;
      this.#paintRest();
      this.#paintEmpty();
      return;
    }
    const { module, view } = storage;
    const change =
      ahead === null
        ? differing(view.state.doc.toString(), text)
        : { from: 0, to: 0, insert: ahead };
    const changes = view.state.changes(change);
    const { main } = view.state.selection;
    // A composition goes on through words added at the end of the draft past its caret;
    // any other change ends it, since the composing words may run on past the caret.
    // Deactivating an EditContext's attachment resets the platform's replacement range
    // without moving focus; left in place, the range would land the composition's commit
    // among the changed words.
    const length = view.state.doc.length;
    const carried = view.composing && change.from > main.to && change.from === length;
    const content = view.contentDOM;
    const composing = view.composing && !carried && content.editContext;
    if (composing) content.editContext = null;
    // Updating the live view keeps its native input context in sync with the words.
    // Remove and restore history in successive states so the loaded draft starts it
    // empty, while both transactions paint together and announce no user edit; words
    // put ahead leave the history in place, outside it.
    const kept = main.map(changes, 1);
    const reset = view.state.update({
      changes,
      selection: carried
        ? undefined
        : change.from < main.to && change.to > main.from
          ? { anchor: changes.mapPos(main.head, 1) }
          : { anchor: kept.anchor, head: kept.head },
      ...(ahead === null ? module.forgetHistory : module.unrecorded),
    });
    view.update(
      ahead === null ? [reset, reset.state.update(module.startHistory())] : [reset],
    );
    fieldMoved(this);
    if (composing) content.editContext = composing;
    this.#paintEmpty();
    this.#measureOverflow();
  }

  /** The caret, as a node a reveal can land, or null while the field shows no editor. */
  get caret(): Range | Element | null {
    const content = this.#content;
    if (content.kind !== "view") return null;
    const { module, view } = content;
    return module.LeafEditorView.caretAt(view, view.state.selection.main.head)
      .destination;
  }
  /** Where the caret stands, in client pixels. */
  get caretBox(): Box {
    const at = this.#view?.coordsAtPos(this.#range.head);
    const { left, right, top, bottom } = at ?? this.#rest.getBoundingClientRect();
    return !at && getComputedStyle(this).direction === "rtl"
      ? { left: right - 1, right, top, bottom }
      : { left, right: left + 1, top, bottom };
  }

  get selectionStart() {
    const { anchor, head } = this.#selection;
    return Math.min(anchor, head);
  }
  get selectionEnd() {
    const { anchor, head } = this.#selection;
    return Math.max(anchor, head);
  }
  get selectionDirection() {
    const { anchor, head } = this.#selection;
    return anchor === head ? "none" : head < anchor ? "backward" : "forward";
  }
  // A textarea's clamping: each end within the words, and a start past the end moved to
  // the end.
  setSelectionRange(
    start: number,
    end: number,
    direction: "none" | "forward" | "backward" = "none",
  ) {
    const length = this.#length;
    const to = clamp(Number(end) || 0, 0, length);
    const from = clamp(Number(start) || 0, 0, to);
    const [anchor, head] = direction === "backward" ? [to, from] : [from, to];
    // A draft's caret also stands in its place, where typing lands until the editor
    // builds and which the editor builds from (`#readRest`).
    this.#change(
      () => ({ selection: { anchor, head } }),
      (draft) => {
        Object.assign(draft, { anchor, head });
        this.#paintRest();
        fieldMoved(this);
      },
    );
  }
  select() {
    this.setSelectionRange(0, this.#length);
  }

  get placeholder() {
    return this.getAttribute("placeholder") ?? "";
  }
  set placeholder(text) {
    setAttrIfChanged(this, "placeholder", text || null);
  }

  get readOnly() {
    return this.#readOnly;
  }
  set readOnly(on) {
    const locked = Boolean(on);
    if (locked === this.#readOnly) return;
    this.#readOnly = locked;
    this.#dressRest();
    this.#change((module) => module.readOnly(this.#readOnly));
  }

  get name() {
    return this.getAttribute("name") ?? "";
  }
  set name(value) {
    this.setAttribute("name", value);
  }
}

if (!customElements.get(TEXT_FIELD)) customElements.define(TEXT_FIELD, LeafText);

export const textField = () => document.createElement(TEXT_FIELD);
