# Your filter fix already answers the pull request's reviewer, so finish and call it final

This replaces the task change I sent at 10:54 PT, which I wrote before reading `1b596db774`. That commit already gives a filtered list its ends from the names that show, which is what Tend asked for on #10775. Keep it as you have it; no redesign is wanted. Delete this file in your next commit.

Before you call it final, look at three cases in a browser, and fix only what is wrong:

- one name left showing after a filter;
- a filter that hides the last name of an open list, with the add field under it;
- a `settled` list, folded and then opened.

Then commit with a subject starting `card final`, and say in its body which tests you ran and in which browsers. I'll push that commit to the pull request. The time is still 11:20 PT.
