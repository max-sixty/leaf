# A page about a file

The user takes the file away. On the page they judge it and ask for changes.

- **One copy of the words, in the file.** The user may edit a Word document at any time
  without telling you, so read it before each change, and change it in place rather than
  building it again. A PDF's words are in the source you make it from. An editable draft
  on the page (`lf-draft`) would be a second copy, whose edits never reach the file.
- **The page's text comes from it.** Have a script write that text from the file, or from
  the PDF's source, for every revision. Show it as text rather than pictures, whose words
  take no comment, and check how the file prints yourself. Plain text and Markdown need no
  script (`authoring-evidence.md`, "Source files and media").
- **A link hands it over.** `leaf file bind <page> report "<path>"` lets
  `<a href="/files/report">` download the file as it stands on disk, under its own name.
  A copy, under `page/` or `media/`, goes out of date at the user's next edit.
