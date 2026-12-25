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

Day's page: 5 of 5 files asked again. On a fresh page: 1 of 1 on today's 09729e9, 1 of 1 on last
night's 1469adb. So it is older.
Firefox, light, 1440x900 (picture), and Chromium, dark. Picture: day/review/asked-again.jpg.

