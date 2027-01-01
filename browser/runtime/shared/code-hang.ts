/* The column, counted from a line of code's start, where the rows the line wraps onto
   begin: two past the line's indent, so they read as the rest of that line and keep its
   place in the code's structure, and at most 24, so a deep line in a narrow frame keeps
   room to wrap into. The indent is the number of columns the line's leading whitespace
   takes, each tab reaching the next stop of `tab` columns. Every box that draws a line
   of code sets this number as `--lf-code-hang`, and the sheets that indent such rows
   read it directly, so every line of code hangs alike. */
export const hangColumns = (text: string, tab: number) => {
  let indent = 0;
  for (const char of text) {
    if (char === " ") indent++;
    else if (char === "\t") indent += tab - (indent % tab);
    else break;
  }
  return Math.min(indent, 22) + 2;
};
