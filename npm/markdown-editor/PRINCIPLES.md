# The editor's principles

What a person writing in the editor can count on. Each principle is a rule, the exceptions
to it with the reason for each, and the test that holds it. An exception that isn't listed
is a bug. Before you list a new one, ask whether the design that needs it is wrong.

## 1. The document is what was typed

The editor draws over the source and never rewrites it. A key changes the source as it
would in a plain text box.

Exceptions:

- **Return in a list or quote** keeps the next line in it, with a marker or an indent. On a
  line that holds only a marker, it ends the list or quote. Nearly everyone who starts a
  list wants the next item.
- **Cmd+] and Cmd+[** (Ctrl on other platforms) add and take two spaces at the start of
  each selected line, as in a code editor, so Tab leaves the field from a list too.
- **A paste** of several lines into a list or quote stays in it. A formatted one is written
  as the Markdown that draws it, since the text alone loses its links and lists.

Test: the "Record" rule in `tests/runtime/field-editor.test.mjs`.

## 2. The draft reads as it will be sent

The parser that draws the finished text reads the draft. Each word stands where the
finished text puts it, in the same type, except on a line that shows its source (3).

Exceptions:

- **A blank line** is a row as tall as a line of words, so each Return shows a line.
- **A table too wide for the field** shares its width among its columns as a grid does, so
  its cells can wrap at other words.

Test: "a draft edits where it reads" in `tests/e2e/browser/drafts/draft-editing.spec.ts`.

## 3. Source shows where the caret is

A construct shows its source while the caret touches it or a selection takes in only part
of it. The rest is drawn. Bold, code, a link, a formula, a picture and a row of a table
are each one construct. So are the characters that open a line, such as a bullet's `-`, a
number, a quote's `>` or a heading's `#`: the caret in an item's words leaves its bullet
drawn.

Exceptions:

- **While the mouse button is down**, no source shows or hides, so the words stay under the
  pointer until it is released.
- **The spaces that lead a line in a list or quote** show only with the line's marker. The
  finished text drops them, and showing them would move the line's words each time the
  caret came to it.

Tests: "a row of a table shows its source while the caret is in it" and "a heading shows
its hashes only while the caret is in them" in
`tests/e2e/browser/drafts/editor-principles.spec.ts`.

## 4. The caret moves no line but its own

Words make room for source on the line the caret comes to, and close up on the line it
leaves. Every other line stays where it is.

Exceptions, where the source takes more rows than what it replaces, or fewer:

- **Source that wraps** onto another row, such as a link's long address or a link's
  definition, moves the lines below it down.
- **A picture** stays below its source while the source shows.
- **A display formula** gives its place to the lines of its source.

Test: "the caret moves no line but its own" in
`tests/e2e/browser/drafts/editor-principles.spec.ts`.

## 5. Arrow keys walk the source

Left and Right move by one character, and Up and Down by one row. Each stops at everything
the source holds, such as a table's `| --- |` row and the lines of a formula. Home goes to
a line's first words, and from there to its start, where the line's marker shows. End goes
to the end of the row.

Exceptions:

- **The spaces that never show** (3) take a press each, and the caret stands still.
- **End in a table's row** goes to the last cell's words, and from there past the closing
  `|`, since words typed after it are outside the table.

Test: "arrow keys stop at every line and every character" in
`tests/e2e/browser/drafts/editor-principles.spec.ts`.

## 6. The caret goes where it is put

A press puts the caret beside the character under the pointer, on the side the pointer is
nearer. It selects nothing unless the pointer is dragged past the middle of a character,
as in a plain text box. A second press selects the word the first one was in. The next
letter typed stands where the caret was drawn.

Exceptions:

- **A quote's `>`** stands in the margin beside the quote's rule, so a press on it goes to
  the line's first words.

Test: `tests/e2e/journeys/drafts/draft-fuzz.spec.ts`, which presses as a hand does, moving
a little before it lets go.

## 7. One Undo takes back one act

Undo gives back the words and the selection as they were before the last act. A run of
typing is one act, and so is a paste, or a Return with the marker it writes.

No exceptions.

Test: the "Undo" rule in `tests/runtime/field-editor.test.mjs`.
