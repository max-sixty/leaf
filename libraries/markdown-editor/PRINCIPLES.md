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
  `>`, because nearly everyone who starts a list wants another item. On an item or a line
  of a quote with no words in it, Return ends the list or the quote instead. It leaves an
  empty line below, because Markdown reads words right under either one as part of it.
- **Cmd+Backspace on a Mac** deletes back to the first word of a list item, a quote or a
  heading, and keeps its `-`, `>` or `#`, so you can write the line again. Pressed again,
  it deletes those too.
- **Pasting** fits the text to where it goes. Several lines pasted into a list or a quote
  all stay in it, where the first blank line would end it. Formatted text keeps its links
  and lists, as Markdown.

Test: the "Record" rule in `tests/runtime/field-editor.test.mjs`.

## 2. What you see is what readers will see

While you write, each word is in the same place on screen, and looks the same, as it
will for someone reading the finished text. Only the Markdown at the caret differs
(principle 3), and each line you type keeps a row of its own on screen. So code in a
sentence that runs over a line break stays on two rows, where the finished text joins
them.

Exceptions:

- **A line you have only begun**, such as a `-` or a `- *`, looks like the line it is
  becoming while the caret is on it. Markdown gives those first keys other meanings: a `-`
  under a line of words makes that line a heading. Move the caret to another line and it
  looks as readers will see it.

Tests: "a draft edits where it reads" and "a table too wide for its draft stands in the
field as it does in the body" in `tests/e2e/browser/drafts/draft-editing.spec.ts`.

## 3. Markdown stays hidden until the caret reaches it

Put the caret in a bold word, some code, a link, a formula, a picture or a row of a
table, or right beside one, and its Markdown shows. Move the caret away and it hides.
Selecting only part of one shows it too.

A code block shows both its lines of backticks. Until you type the second, the box has no
bottom edge.

The `-`, number, `>` or `#` that starts a line, or the four spaces that make a line code,
are separate from the words after them. They show only when the caret is at them.

```text
Caret in a word:        • read the do▏cs
Caret in a link:        • read [the do▏cs](https://example.com)
Caret at the start:     ▏- read the docs
```

When you click, the Markdown shows or hides as you let go of the mouse button, so the
words under the pointer don't shift on screen while it is down.

No exceptions.

Tests: "a row of a table shows its source while the caret is in it", "a code block shows
both its fences while the caret is in it" and "a heading shows its hashes only while the
caret is in them" in
`tests/e2e/browser/drafts/editor-principles.spec.ts`.

## 4. Moving the caret doesn't shift other lines on screen

Arrow keys and clicks never change the text. They can only change where it stands on
screen. Markdown takes up room when it shows, which pushes the words after it along the
caret's own line. Every other line stays where it is on screen.

Exceptions:

- **Markdown that takes more rows on screen than what it replaces, or fewer**, pushes
  the lines below it down, or lets them up. A link's long address wraps onto another
  row, a picture stays visible below its Markdown, and a formula on lines of its own
  turns into the lines of its Markdown.
- **A line you have only begun**, such as a `-` under a line of words, can change how the
  words above it look as the caret comes or goes (principle 2).

Test: "the caret moves no line but its own" in
`tests/e2e/browser/drafts/editor-principles.spec.ts`.

## 5. The arrow keys go through everything

Left and Right move the caret one character. Up and Down move it one row on screen, and
a long line can take several rows. They stop at all of the Markdown, such as a table's
`| --- |` row or each line of a formula.

Home and End go to the start and the end of the caret's row on screen. On a line's first
row, Home stops at the first word, and pressed again, goes to the very start. In a table,
End stops after the last cell's words, `| a | b▏ |`, and pressed again, goes past the
closing `|`. Words typed after that `|` are outside the table.

```text
Before:        • hello wo▏rld
Home:          • ▏hello world
Home again:    ▏- hello world
```

No exceptions.

Test: "arrow keys stop at every line and every character" in
`tests/e2e/browser/drafts/editor-principles.spec.ts`.

## 6. The caret goes where you click

The caret lands beside the character you clicked, on the nearer side. A click in the
margin, on a bullet or beside a quote, goes to the line's first word. A click selects
nothing unless you drag past the middle of a character, as in a plain text box. A double
click selects the word you clicked.

The next letter you type appears where the caret was, unless it makes the line something
else in Markdown. On the empty line right under a list, for example, it joins the list's
last item and appears in line with that item's words.

No exceptions.

Test: `tests/e2e/journeys/drafts/draft-fuzz.spec.ts`, which clicks as a hand does, moving
the pointer a little before it lets go.

## 7. One undo takes back one thing you did

Undo puts back the words and the selection as they were. A run of typing counts as one
thing. So does a paste, or a Return with the bullet it adds.

No exceptions.

Test: the "Undo" rule in `tests/runtime/field-editor.test.mjs`.

## 8. You can always write below a block

Whatever a draft ends in, Return leads to an empty line below it. In a code block, type
the closing backticks first.

No exceptions.

Test: the "Leave" rule in `tests/runtime/field-editor.test.mjs`.

## Shortcuts

These keys are additions to a plain text box.

- **Cmd+] and Cmd+[** (Ctrl on other systems) indent and unindent the selected lines by
  two spaces. Tab goes to the next control on the page.
