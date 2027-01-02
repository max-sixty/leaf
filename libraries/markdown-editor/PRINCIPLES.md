# The editor's principles

These say how the editor works where another editor might reasonably work differently. An
exception is a case where a principle isn't kept, with the reason. A case that breaks a
principle and isn't listed is a bug. Before you add an exception, ask whether the design
that needs it is wrong.

They use these words:

- **Text** is every character in the box. Some of it is words and the rest is syntax.
- **Words** are the characters a reader will see.
- **Syntax** is the Markdown characters a reader won't: the `**` around a bold word, the
  `-` before a list item, a link's address, the characters that write a formula.
- **Formatting** is what the syntax draws: bold, a bullet, a table's grid, a picture, a
  formula set as mathematics.
- **A line** ends where you press Return. A long one takes several **rows** on screen.

## 1. Editing works as in a plain text box

Typing, deleting, moving the caret, selecting and undoing all do what they would in a
plain text box that held the same text, and treat syntax like any other characters. So the
text is exactly what you typed, the arrow keys stop at every line and every character of
the syntax, and you can always write below a list, a table or a closed code block.

For example, `**bold**` is drawn in bold, and Backspace after it takes one `*`, leaving
`**bold*`.

Exceptions:

- **Return in a list or a quote** starts the next line with a `-`, the next number or a
  `>`, because nearly everyone who starts a list wants another item. On an item or a line
  of a quote with no words in it, Return ends the list or the quote instead. It leaves an
  empty line below, because Markdown reads words right under either one as part of it. One
  undo takes back the Return and the syntax it added.
- **The start of a line is its first word.** On the first row of a list item, a quote, a
  heading or a line of a table, Home stops at the first word rather than at the `-`, `>`,
  `#` or `|`, because you nearly always want the words. Press it again to go to the very
  start. In the first three, Cmd+Backspace on a Mac deletes back to the first word, and
  pressed again, deletes the syntax too. A click in the margin of a list item or a quote
  puts the caret at its first word.
- **The end of a line of a table is its last word.** End, and a click past the end, stop
  there, as in `| a | b▏ |`, because words typed after the closing `|` are outside the
  table. Press End again to go past it.
- **Pasting** fits what you paste to where it goes. Several lines pasted into a list or a
  quote all stay in it, where the first blank line would end it. Words copied from a web
  page bring their links and lists with them, as Markdown. Inside code they arrive plain,
  and so does a table anywhere.

```text
Before:        • hello wo▏rld
Home:          • ▏hello world
Home again:    ▏- hello world
```

Tests: the "Record", "Undo" and "Leave" rules in `tests/runtime/field-editor.test.mjs`,
"arrow keys stop at every line and every character" in
`tests/e2e/browser/drafts/editor-principles.spec.ts`, and
`tests/e2e/journeys/drafts/draft-fuzz.spec.ts`.

## 2. What you see is what readers will see

While you write, each word has the same formatting, and the same place on screen, as it
will have for a reader. Only the syntax at the caret differs (principle 3).

Exceptions:

- **Each line you type keeps a row of its own on screen**, so that the caret can go to
  every line. Code in a sentence that runs over a line break stays on two rows, where a
  reader will see them joined.
- **A line you have only begun**, such as a `-` or a `- *`, looks like the line it is
  becoming while the caret is on it. Markdown gives those first keys other meanings: a `-`
  under a line of words makes that line a heading. Move the caret to another line and it
  looks as readers will see it.

Tests: "a draft edits where it reads" and "a table too wide for its draft stands in the
field as it does in the body" in `tests/e2e/browser/drafts/draft-editing.spec.ts`.

## 3. Markdown syntax stays hidden until the caret reaches it

Put the caret in a bold word, some code, a link, a formula, a picture or a line of a
table, or right beside one, and its syntax shows, so you can edit it. Move the caret away
and it hides. Selecting only part of one shows it too.

While the caret is in a code block, both its lines of backticks show. Until you type the
second, the block has no bottom edge.

The `-`, number, `>` or `#` that starts a line, or the four spaces that make a line code,
go with the line rather than with its words. They show only when the caret is at them.

```text
Caret in a word:        • read the do▏cs
Caret in a link:        • read [the do▏cs](https://example.com)
Caret at the start:     ▏- read the docs
```

No exceptions.

Tests: "a row of a table shows its syntax while the caret is in it", "a code block shows
both its fences while the caret is in it" and "a heading shows its hashes only while the
caret is in them" in
`tests/e2e/browser/drafts/editor-principles.spec.ts`.

## 4. Moving the caret doesn't shift other lines on screen

Syntax takes up room on screen when it shows, which pushes the words after it along the
caret's own line. Every other line stays where it is on screen.

When you click, the syntax shows or hides as you let go of the mouse button, so the words
under the pointer don't shift while it is down.

Exceptions:

- **Syntax that takes more rows on screen than its formatting, or fewer**, pushes the
  lines below it down, or lets them up. A link's long address wraps onto another row, a
  picture stays visible below its syntax, and a formula on lines of its own turns into the
  lines that write it.
- **A line you have only begun**, such as a `-` under a line of words, can change how the
  words above it look as the caret comes or goes (principle 2).

Test: "the caret moves no line but its own" in
`tests/e2e/browser/drafts/editor-principles.spec.ts`.

## Shortcuts

These keys are additions to a plain text box.

- **Cmd+] and Cmd+[** (Ctrl on other systems) indent and unindent the selected lines by
  two spaces. Tab goes to the next control on the page.
