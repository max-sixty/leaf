Use `lf-table` when you would write a table with a status, verdict or recommendation
column and the user might disagree with a row of it. It asks one question of many things;
`lf-options` asks one question with several answers. A table that asks nothing stays a
plain `<table>`.

The user reads your proposals looking for the ones you got wrong, so write the table to
make those show:

- Give a column to each fact that would change the answer, and keep the wording of a
  column alike from row to row, so the row that differs stands out.
- Group rows by why you propose what you do, each group under a heading that states the
  reason. A row that doesn't fit its group's reason is then easy to see.
- Put what counts against your own proposal in the row.
- Leave `data-answer` off where the evidence is split. Say what is missing in the row.

When Done arrives, act on `answered` as the user's word. Rows in `as_proposed` go ahead as
you proposed them, but the user didn't rule on them one by one, so check the evidence
again before anything that can't be undone.
