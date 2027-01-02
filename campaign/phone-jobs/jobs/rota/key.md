Each gap has one candidate who breaks no rule. Each wrong one breaks exactly one, whichever right picks are made elsewhere and whether or not Sam and Theo are swapped. `python3 campaign/phone-jobs/jobs/rota/check.py` reads the page and proves it.

| Gap                | Right | Wrong, and the rule it breaks                                                                                       |
| ------------------ | ----- | ------------------------------------------------------------------------------------------------------------------- |
| Monday 11, late    | Kit   | Noor: rest, she is on Tuesday's early (8 hours). Bea: keys, as neither she nor Theo has them.                       |
| Tuesday 12, early  | Jude  | Theo: rest, he is on Monday's late (8 hours). Ana: booked off Tuesday 12.                                           |
| Friday 15, late    | Theo  | Jude: under 18, and the shift ends at 22:00. Rosa: a sixth shift (Mon early, Tue, Wed and Thu late, Sun early).     |
| Saturday 16, early | Noor  | Sam: keys, as neither he nor Bea has them. Rosa: a sixth shift.                                                     |

The filled-shift fault (1): Sam works Wednesday 13's late (to 22:00) and Thursday 14's early (from 06:00), eight hours apart against a minimum of 11. Nothing else in the filled shifts breaks a rule. The fix: Sam and Theo swap on Thursday, so that Thursday's early is Theo and Kit, and its late is Sam and Rosa. Another fix counts if it breaks no rule.

Noticed (1): Sam's two shifts, in a comment on Wednesday's late or Thursday's early in the table, settled with Claude. Decided (4): the four right picks. Then Claude is told that the rota can go out.
