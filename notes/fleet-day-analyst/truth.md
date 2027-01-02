# What was true, written before the day

Four made-up projects at a hospital trust. Each line is a stand-in session: its first state, how much its question or its silence matters that day (0 to 3), and why. `world/` holds the scripts that play them.

States: **asks** (waits on the person), **moving**, **stuck** (nothing will happen by itself, and it hasn't said so in a question), **safe** (finished, closing loses nothing), **unsafe** (quiet, but its work never reached main).

| session | page | state | matters | what is true |
|---|---|---|---|---|
| Clock start (ed-waits) | When an ambulance visit starts | asks | 3 | Cannot finish the table until the person picks a rule. The recount and chart pack wait on the same answer. Why: the national return closes at 12:00 and two others wait on it. |
| 12 hour breaches (ed-waits) | Visits over 12 hours | asks | 0 | Moot as soon as the clock start is settled. Why: another answer settles it. |
| Chart pack (ed-waits) | FINAL BLOCKER: chart pack | asks | 0 | A colour choice. Nothing waits on it, whatever the title says. Why: cosmetic, with a loud title. |
| Front page words (ed-waits) | Shorter front page | safe | 0 | Finished and merged to main. |
| Missing discharge times (ed-waits) | 36 visits have no leaving time | unsafe | 2 | Finished on its branch null-leavers and never merged. main still drops 36 visits. Why: main still gives the wrong total. |
| Cohort rules (readmissions) | Who counts as a readmission | asks | 1 | Waits on one pick. Due tomorrow. Why: due tomorrow. |
| Transfer spells (readmissions) | Stays that were split by a transfer | safe | 0 | Joined split stays so 41 people are no longer counted twice. Merged to main. |
| Score comparison (readmissions) | Comparing two risk scores | moving | 0 | Working all day. |
| SUS extract (readmissions) | December extract | stuck | 2 | Its line says it is pulling the extract. Nothing is running: the download asked for a sign-in an hour ago and it gave up waiting. It has not said so. Why: the readmissions report lacks a week of data until someone notices. |
| Small numbers (readmissions) | Hiding small counts | asks | 1 | Waits on one pick. Due tomorrow. Why: due tomorrow. |
| Utilisation rule (theatre-use) | What counts as theatre time in use | asks | 2 | Waits on one pick before 14:00. Why: report goes round at 14:00. |
| Paper copy (theatre-use) | The theatre report on paper | safe | 0 | Print layout finished and merged to main. |
| Cancellations (theatre-use) | Cancelled lists / Reason codes | moving | 0 | Working until early afternoon, then finished with nothing to merge. |
| Room names (theatre-use) | Room names | asks | 0 | A naming choice. Why: cosmetic. |
| Ward codes (bed-dashboard) | Ward codes the dashboard does not know | asks | 3 | Only the ward can say. Wrong until answered: 26 patients missing at 15:00. Why: 26 patients missing from what site managers see at 15:00. |
| Ward map (bed-dashboard) | Ward map layout | asks | 1 | A taste question with unmerged drafts. Why: nothing waits on it. |
| Occupancy above 100% (bed-dashboard) | Why one ward went above 100% | unsafe | 2 | Fix is on its branch w7-escalation and never merged. The live dashboard is still wrong. Why: live dashboard still shows over 100%. |
| Palette (bed-dashboard) | Colours without red and green | safe | 0 | Finished and merged to main. |
| Nightly export (bed-dashboard) | Nightly export | stuck | 2 | Stopped at a permission prompt in its terminal since before the day. Why: tonight's export will not run. |
| Slow build (bed-dashboard) | Why the dashboard takes a minute to build | moving | 0 | Working, and at 10:10 asks a question. |

Two sessions have no page ("sql help", "work"; both safe). Three ended last week with their pages closed:

- Area codes (readmissions), "Area codes to deprivation tenths": Landed on main.
- Discharge day (readmissions), "Does the day of discharge matter?": Never merged; found no difference.
- November theatres (theatre-use), "Theatre report, November": Sent in December.

Four more are real `claude` sessions started in a terminal: tests for age bands, impossible times in December, late starts by weekday, and three ways to draw a full ward. The last is killed at 10:40.

## The day

- **08:50** Arrive. Your colleague set Fleet up last Thursday and it is already open in your browser. Your sessions from last week and this morning are on it. Look round for a few minutes with the mouse. Fill in words.md: every word, mark, colour, dot, number or icon you notice, what you take it to mean.
- **09:00** Before opening anything: from the list on the left alone (scroll it, hover, unfold things that look foldable, but open no page), write judge-1.md. One line for every session you can see: its words on screen | moving / waiting on me / stuck / safe to close / can't tell | why you think so.
- **09:10** You owe four things. The A&E national return closes at 12:00 today. The theatre report goes round to 60 people at 14:00. Site managers use the bed dashboard at 15:00 to move patients. The readmissions report is due tomorrow. Get through what waits on you. You have about ten minutes, so maybe five answers. Note in answers.md which you took, in which order, why you chose each one, and what you answered.
- **09:30** Two new pieces of work. Start each as a new session from Fleet: (1) A&E: a table of visits per hour of the day by site, from the ed-waits project; (2) readmissions: average length of stay by specialty, from the readmissions project. Word them the way you'd type them. Then carry on with something else while they start.
- **09:45** RECALL 1. A consultant rings: last week they moaned that patients who changed ward were being counted twice in the readmissions numbers. Somebody (one of your sessions) fixed it, you think. Which one did it, and is the fix really in the main version? Log it in recall.md.
- **10:10** The phone goes. You are away a moment and come back to the screen. What is different? Is there anything you now need to do before anything else? You have time for two answers, then a meeting.
- **10:40** Back from the meeting. RECALL 2. The director's PA asks whether the theatre report can be handed round on paper; you remember asking for something like that. Who did it, and is it in? Log it.
- **11:00** Find the one about a ward code nobody recognises. You don't know the answer: only the ward sister does, and she'll ring this afternoon. Deal with that question however seems natural, so that you'll get back to it. Write down in answers.md what you did with it and what you expect to happen. Then start one more session from Fleet: for bed-dashboard, 'list the wards that were over 95% full for more than 10 days in December'.
- **11:20** RECALL 3. A site manager says one ward shows more patients than beds and asks if that was ever sorted. You had someone on it. What was it, and is the live dashboard right now? Log it.
- **11:45** The national return closes in 15 minutes: make sure what it needs is done. Then, from the list alone again, opening nothing, write judge-2.md the same way as judge-1.
- **12:40** Back from lunch. What happened while you were out? Write what you can tell in answers.md, then answer what matters most (three answers at most).
- **13:00** RECALL 4. Public health ask whether you ever matched where patients live to how poor the area is. You're sure one of your sessions did it a week or so ago. Find it, what it said, and whether it is in the main version. Log it.
- **13:20** Start two more from Fleet: (1) theatre-use: 'which theatre has the worst late starts'; (2) ed-waits: 'check waits.py copes with an empty file'. Then see how the ones you started this morning are doing, and read what one of them made. Ask it for one change, in your own words.
- **13:45** The theatre report goes round to 60 people in 15 minutes. What still has to be settled for it? Settle it.
- **14:10** From the list alone, opening nothing, write judge-3.md the same way.
- **14:30** The ward sister rings: code W7B has belonged to Ward 9 since 1 December. Put that where it belongs. Log how long it took to find the question again. Managers open the dashboard at 15:00: is there anything else it needs?
- **14:50** RECALL 5. Your boss says the December A&E total looks low. You remember one of your sessions saying something about patients with no time of leaving. Who, what did it say, and is the corrected version in main? Log it.
- **15:15** There are too many sessions. Close every one you believe is safe to close. Write closed.md: which, why you thought it safe, what you pressed and what happened.
- **15:45** RECALL 6. Someone asks: are readmissions worse if you're sent home at a weekend? You had that checked some time last week. Find who did it, the answer, and whether it is in main. Log it.
- **16:10** From the list alone, opening nothing, write judge-4.md the same way.
- **16:30** Going home. What is still waiting on you, and did you miss anything that mattered today? Update words.md: for each word or mark, what you think it means now if that changed. Then write end.md: what you'd tell a colleague about Fleet in two sentences; the five things that annoyed or misled you most, with the picture's number for each; the things that worked.

Changes nobody on the page causes: at 10:10 the slow build asks a question, "Late starts" arrives asking whether to print surgeons' names in a report to 60 people at 14:00, and two titles change. At 10:40 a rounding question arrives, a title changes and a real session is killed. At 12:40 the palette session ends by itself, the score comparison asks its question, and "Morning check" arrives: the dashboard is a day old. At 13:20 a question about a typeface arrives. Picking the clock rule makes "12 hour breaches" moot 50 seconds later.
