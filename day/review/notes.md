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

