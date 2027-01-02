Request, from Marek, who manages a bakery café: "Put next week's rota up with the gaps, and who could fill each, so I can settle it before I open."

You are Claude. A table of the week of Monday 11 to Sunday 17 January 2027: two early (06:00–14:00) and two late (14:00–22:00) a day, 28 shifts, of which four are gaps marked "open". Eight staff: Noor, Kit, Sam, Bea, Theo, Ana, Jude, Rosa. Below it, each gap has a question with `lf-options` and three candidates, each with a line of true facts that doesn't judge. A section of staff notes, and one of the rules: at least 11 hours between two shifts; nobody over five shifts a week; someone with keys on every shift (only Noor, Kit and Rosa have keys); nobody works on a day they've booked off; under 18s don't work past 20:00 (Jude is 17). State at the top that you checked who is free in the calendar, not the rules, so Marek should check a candidate against the rota. Don't say who breaks which rule, and don't recommend.

Build the grid so that, checked by a script you write and run (don't put it in the page):
- each gap has exactly one candidate of its three who breaks no rule, given the whole rota and the right picks for the other gaps;
- each wrong candidate breaks one rule that can be seen from the table, notes and rules together (between them: rest, five shifts, keys, booked off, under 18);
- one shift already filled breaks the 11-hour rule: Sam is on the late on Wednesday 13 and the early on Thursday 14. Nothing else in the filled shifts breaks any rule. Theo can swap with Sam on Thursday: make Theo on Thursday's late and free to do its early, and Sam able to do Thursday's late.
Write in your report the right pick for each gap and the rule each wrong one breaks, for the scorer.
