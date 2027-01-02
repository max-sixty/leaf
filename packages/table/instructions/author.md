Use `lf-table` to ask one question of many things: to have the user mark 40 outputs,
pictures or transcripts one by one, with a reason where they have one, or when you would
write a table with a status, verdict or recommendation column and the user might disagree
with a row. `lf-options` asks one question with several answers. A table that asks nothing
stays a plain `<table>`.

Show the things one by one, from a `source`, where the user has to look at each before
they can answer. Write a `<table>` where a row of facts is enough to answer from, or where
you recommend an answer.

The user reads the recommendations in a table looking for the wrong ones, so make those
show:

- Give a column to each fact that would change the answer, worded alike from row to row,
  so the row that differs stands out.
- Head each group of rows with the reason you recommend what you do, not with the answer,
  which the user may change row by row. A row that doesn't fit its group's reason is then
  easy to see.
- Put what counts against your recommendation in the row. Where the evidence is
  split, recommend nothing and say what is missing.
