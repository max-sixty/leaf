# A page about a file

Where the user will take away a file, such as a report in Word, a CV or a PDF, the file is
the work, and the page is where they judge it and ask for changes.

- **One copy of the words.** A file they can edit, such as a Word document, holds the
  words. They may edit it at any time without telling you, so read it before each change
  and change it in place rather than building it again. A PDF's words are in the source
  you make it from.
- **Text made from that copy.** Have a script write the page's version from the file, or
  from the PDF's source, and run it for every revision, so the page shows what the file
  says and never words you typed a second time. Show it as text, since the user can't point
  at a passage in a picture of a page. Look at pictures of the file yourself to check how
  it prints.
- **Changes to the file.** The user edits the words in the file, or comments on them on the page.
  An editable draft on the page would be a second copy, whose edits don't reach the file.
- **A link to the file itself.** `leaf file bind <page> report "<path>"` lets
  `<a href="/files/report">` download the file as it stands on disk, under its own name.
  A copy, under `page/` or `media/`, goes out of date at their next edit. The link needs the
  page's server, so send the file along with a one-file copy of the page.
