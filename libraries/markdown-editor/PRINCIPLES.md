# The editor's principles

These are the editor's promises to the person writing in it. An exception is a case where
a promise isn't kept, with the reason. A case that breaks a promise and isn't listed is a
bug. Before you add an exception, ask whether the design that needs it is wrong.

## 1. The text is exactly what you typed

The editor changes how the text looks, and never the text. A key changes the text as it
would in a plain text box.

For example, `**bold**` is drawn in bold, and Backspace after it takes one `*`, leaving
`**bold*`.

Exceptions:

- **Return in a list or a quote** starts the next line with a bullet, the next number or a
  `>`, because nearly everyone who starts a list wants another item. On an empty item or
  an empty line of one, Return ends the list. It leaves an empty line below the list,
  because Markdown reads words right under a list or a quote as part of it.
- **Cmd+Backspace on a Mac** deletes back to the first word of a list item, a quote or a
  heading, and keeps its `-`, `>` or `#`. Pressed again, it deletes those too.
- **Pasting several lines** into a list or a quote keeps them all in it.
- **Pasting formatted text** writes the Markdown for it, because plain text would lose its
  links and lists.

Test: the "Record" rule in `tests/runtime/field-editor.test.mjs`.

## 2. What you see is what will be sent

While you write, each word is in the same place, and looks the same, as in the sent
message.

Exceptions:

- **The line that shows its Markdown** (principle 3).
- **A right-aligned column in a table too wide for the box** wraps, so you can see all of
  its words. The sent table scrolls sideways instead.
- **Two lines that the sent message joins** stay on two rows while you edit, so the caret
  has a row for each line you typed. This happens to code in a sentence that runs over a
  line break, and to a `-` whose words are on the line below it.
- **A line you have only begun**, such as a `-` or a `- *`, looks like the line it is
  becoming while the caret is on it. Markdown gives those first keys other meanings: a `-`
  under a line of words makes that line a heading. Move the caret to another line and it
  looks as it will be sent.

Test: "a draft edits where it reads" in `tests/e2e/browser/drafts/draft-editing.spec.ts`.

## 3. Markdown shows where the caret is

Put the caret in a bold word, some code, a link, a formula, a picture or a row of a table,
or right beside one, and its Markdown shows. Move away and it hides. Selecting only part of
one shows it too.

A code block shows both its lines of backticks. Until you type the second, the box has no
bottom edge.

The `-`, number, `>` or `#` that starts a line, or the four spaces that make a line code,
are separate from the words after them. They show only when the caret is at them.

```text
Caret in a word:        • read the do▏cs
Caret in a link:        • read [the do▏cs](https://example.com)
Caret at the start:     ▏- read the docs
```

When you click, the Markdown shows or hides as you let go of the mouse button, so the words
stay still under the pointer while it is down.

No exceptions.

Tests: "a row of a table shows its source while the caret is in it", "a code block shows
both its fences while the caret is in it" and "a heading shows its hashes only while the
caret is in them" in
`tests/e2e/browser/drafts/editor-principles.spec.ts`.

## 4. Moving the caret never moves another line

Showing Markdown can push words along on the caret's own line. Every other line stays
still.

Exceptions, where the Markdown takes more lines than what it replaces, or fewer:

- **Markdown that wraps onto another line**, such as a link's long address, pushes the lines
  below it down.
- **A picture** stays visible below its Markdown.
- **A formula on lines of its own** is replaced by the lines of its Markdown.
- **A line you have only begun**, such as a `-` under a line of words, can restyle the words
  above it as the caret comes or goes (principle 2).

Test: "the caret moves no line but its own" in
`tests/e2e/browser/drafts/editor-principles.spec.ts`.

## 5. The arrow keys go through everything

Left and Right move one character. Up and Down move one line on screen. They stop at all of
the Markdown, such as a table's `| --- |` row or each line of a formula.

Home and End go to the start and the end of the row the caret is on. On a line's first row,
Home stops at the first word, and pressed again, goes to the very start.

```text
Before:        • hello wo▏rld
Home:          • ▏hello world
Home again:    ▏- hello world
```

Exceptions:

- **End in a table's row** goes to the end of the last cell's words, `| a | b▏ |`. Pressed
  again, it goes past the closing `|`. Words typed after that `|` are outside the table.

Test: "arrow keys stop at every line and every character" in
`tests/e2e/browser/drafts/editor-principles.spec.ts`.

## 6. The caret goes where you click

The caret lands beside the character you clicked, on the nearer side. A click selects
nothing unless you drag past the middle of a character, as in a plain text box. A double
click selects the word you clicked. The next letter you type appears where the caret was.

Exceptions:

- **A quote's `>`** stands in the margin, beside the quote's line. A click there goes to the
  line's first word.
- **An empty line right under a list or a quote** takes what you type into it, because
  Markdown reads those words as part of it. The first letter appears in line with the
  words above it, right of where the caret was. So does a letter typed right after a `-`
  there, in place of the space that would begin a new item.

Test: `tests/e2e/journeys/drafts/draft-fuzz.spec.ts`, which clicks as a hand does, moving a
little before it lets go.

## 7. One undo takes back one thing you did

Undo puts back the words and the selection as they were. A run of typing counts as one
thing. So does a paste, or a Return with the bullet it adds.

No exceptions.

Test: the "Undo" rule in `tests/runtime/field-editor.test.mjs`.

## 8. You can always write below a block

Whatever a draft ends in, Return leads to an empty line below it. In a code block, type the
closing backticks first.

No exceptions.

Test: the "Leave" rule in `tests/runtime/field-editor.test.mjs`.

## Shortcuts

These keys are additions to a plain text box.

- **Cmd+] and Cmd+[** (Ctrl on other systems) indent and unindent the selected lines by two
  spaces. Tab goes to the next control on the page.
