## fault: after settling a thread by key, t goes to a page thread instead of the next one (23:26 UTC)

Steps: on a review page of many files, one comment stands on something that holds
every file (the list of files). Walk the threads with `t`, settle one with `r`,
press `t` for the next one.

Seen: the page goes back to that first thread, with a card at the top right, and the
person walks past everything they have already read. Expected: the next thread after
the one just settled, in the same file, as happens when no such comment stands.

On the day's own page (8a8312a, a thread on the file list and one whose line had gone):
5 of 5 settles. On today's 09729e9: 1 of 1 with such a comment, 0 of 1 without.
On last night's 1469adb: 1 of 1 with, 0 of 1 without. So it is older.

Chromium, dark, 1440x900. Picture: day/review/settle-then-t.jpg (the resolved line is
in the middle; the next press went to the card at the top right).

## fault: an answer that no longer stands looks chosen, with no word that it is asked again (23:38 UTC)

Steps: answer "Approve this file?" on a file. Claude changes the file and asks the
question again (`restated`, as Leaf's own guidance tells it to). Return to the page.

Seen: the earlier answer is still drawn chosen, green, in the question. The only sign
beside it that it no longer counts is a circle with no tick, and once the question has
the keys, not even that: it looks exactly like an answer that stands. The words "rewritten since
the decision" are in the page and not drawn. On the day's page Claude wrote under it
"I've cleared your earlier answer", while "Ask for changes" stood chosen above.
The file list and the count at the top do say it is unanswered.
Expected: the question says it is asked again and that the old answer is not in force.
Someone who sees "Approve this file" chosen moves on, and the file stays unapproved.

Pressing the chosen answer once does confirm it; a second press takes it back.

Day's page: 4 of 4 files asked again. On a fresh page: 1 of 1 on today's 09729e9, 1 of 1 on last
night's 1469adb. So it is older.
Firefox, light, 1440x900 (picture), and Chromium, dark. Picture: day/review/asked-again.jpg.

## fault: a comment on a line comes off it when an equal line elsewhere in the file changes (23:48 UTC)

Steps: in a diff, comment on a line that stands twice in the file (here
`db = db_factory(str(db_path))`, new lines 1408 and 1456 of tests/test_parts.py, each in its
own test). The next version rewrites or removes the other one. Or: comment on a line that
stands once, and the next version adds an equal line further up.

Seen: the comment leaves its line, though that line and those around it are the
same and still in the diff. It becomes a card beside the file list that says
"Earlier data · § tests/test_parts.py · “db = db_factory(str(db_path))”", as for a line
that has gone, while exactly that line stands on the screen with nothing under it.
Expected: the comment stays under its line. When a version brings the other line back, so does the comment.

Rewriting or removing the other line: 4 of 4 on today's 09729e9, 3 of 3 on last night's 1469adb.
Adding an equal line: 1 of 1 on each. So it is older.
When both equal lines stay and a third comes, both comments stay right (1 of 1 on each).
No comment ever went to the wrong one of the two lines.

Chromium, dark, 1440x900, pages of their own with a real 17 file diff.
Picture: day/review/off-its-line.jpg (line 1456 stands; its comment is the card at the left).

## fault: after an update and claude --resume, Claude puts the page back on the Leaf from before the update (23:56 UTC)

Steps: a Claude makes a page on 8a8312a. Quit it, update Leaf to 09729e9, `claude --resume`, go on
working on the page. The page came back on 09729e9 within about 11 seconds.

Seen: twelve minutes later the page is served by 8a8312a again, though the new one is installed and
running (its hooks are). The page reloads itself once and says nothing. Nothing typed was lost.
Expected: once updated, a page stays on the newer Leaf.

What led there: this Claude writes the whole path of Leaf in each command (37 commands, all with the
path of the old copy, before and after the resume). After each one Leaf's own note told it that the
server runs the Leaf at (path of 09729e9), "not this one, so the user's tab may not draw what this
Leaf checked; restart it with `leaf server start`". It did, and so put the old one back. The note
doesn't see that "this one" is the older of the two.

In the day: 1 of 1 for this Claude. The other one, updated with /reload-plugins, was not hit: after
/clear it took the new path. Tried by hand on a page of its own, starting the server from the older
copy takes the page from the newer: 2 of 2 on 09729e9. Last night's 1469adb and one a few commits older
do the same, 2 of 2, and it carries the same note. So it is older.

Firefox, light, 1440x900. No picture, since the page shows nothing of it.
Also mended in these notes: the asked again count is 4 of 4, not 5 of 5 as its commit says.

## lost, checked: a press meant for Approve goes to Ask for changes when a version swaps two options side by side (00:09 UTC)

Steps: a question with two options beside each other, Approve this file | Ask for changes. Rest the
mouse on Approve and hold it still. Claude publishes a version with the same two options the other
way round. It lands about 2.5 seconds later. Press.

Seen: the version lands though the hand is on the option; the press, 0 to 0.4 seconds after, records Ask for changes.
Expected: what stands under a resting hand stays, or the press after the swap doesn't count.

On today's 09729e9: 7 of 7. On last night's 1469adb: 7 of 7. So it is older.

Held up beside it: while the mouse moves, the version waits, on both (1 of 1 each). The digit keys stay
with their option (Approve is still 1 after the swap). With options one above the other and a new
one put on top, today's Leaf keeps the option under the hand (2 of 2), where last night's moved it
and recorded Ask for changes (2 of 2). A paragraph added above moves nothing under the hand (3 of 3).

Didn't happen in the day itself: neither Claude swapped options. Chromium, dark, 1440x900, pages of their own.
Picture: day/review/swapped-under-the-hand.jpg, before and after; the mouse didn't move.

## report: a day of reviewing a change and a plan (00:12 UTC)

The report is day/review/report.md. Five faults, all of them older than last night's Leaf; none new.

