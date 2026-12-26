Use `lf-table` when you would write a table with a status, verdict or recommendation
column and the user might disagree with a row. It asks one question of many things;
`lf-options` asks one question with several answers. A table that asks nothing stays a
plain `<table>`. Where the user only ticks off rows as they deal with them, put a checkbox
on each, in an `lf-playground` form with no submit button, which keeps the ticks.

The user reads your proposals looking for the wrong ones, so make those show:

- Give a column to each fact that would change the answer, worded alike from row to row,
  so the row that differs stands out.
- Head each group of rows with the reason you propose what you do, not with the answer,
  which the user may change row by row. A row that doesn't fit its group's reason is then
  easy to see.
- Put what counts against your proposal in the row. Where the evidence is split, propose
  nothing and say what is missing.
