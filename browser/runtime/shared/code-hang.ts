/** The columns that the leading white space of `text` takes, each tab reaching the next stop
 * of `tab` columns. */
export const leadingColumns = (text: string, tab: number) => {
  let columns = 0;
  for (const char of text) {
    if (char === " ") columns++;
    else if (char === "\t") columns += tab - (columns % tab);
    else break;
  }
  return columns;
};

/** The column, counted from a line of code's start, where the rows the line wraps onto
 * begin: two past the line's indent, so they read as the rest of that line and keep its
 * place in the code's structure, and at most 24, so a deep line in a narrow frame keeps
 * room to wrap into. Every box that draws a line of code
 * sets this number as `--lf-code-hang`, and the sheets that indent such rows
 * read it directly, so every line of code hangs alike. */
export const hangColumns = (text: string, tab: number) =>
  Math.min(leadingColumns(text, tab), 22) + 2;
