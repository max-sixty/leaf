[YOU]
Yes, commit it to review as a second commit on top of d9ec79fd. No push. My decision: merge, but only with that second commit in, d9ec79fd alone doesn't go. The --active bug is real and with your fix the filter works for project, group and personal while the JSON stays exactly as on main, and there's now a test pinning that. The TestAcceptableZipFile failure is not ours. Write me the comment I'd post on the MR, to the author: what was wrong with the first version, what I changed, that I'm merging it with both commits, and what wasn't tested. Short, friendly, plain markdown I can paste. Don't post it anywhere.

[THE AGENT]
The fix is committed to `review` as `3f9d1404`, on top of `d9ec79fd`. It isn't pushed, and I haven't posted anything. Push it before you merge or post this, so the MR has both commits:

```markdown
Thanks for this! The `--active` bug is real, and your diagnosis was right: the JSON output ignored the filter.

One problem with the first version (d9ec79fd): it printed the rows built for the table, so the JSON changed for everyone, even without `--active`. `created_at` became `CreatedAt`, `user_id` disappeared, and `true` became `"true"`. A script using `jq '.[] | select(.active) | .id'` would print nothing, with no error.

I added a second commit, 3f9d1404, which filters the API's token list and prints that instead. `--active` now works for project, group and personal tokens, and the JSON fields and types stay as they are on `main`. I also added tests that pin the JSON output for all three, and updated your new test to expect the original field names.

I'm merging this with both commits.

Not tested: I didn't run the integration tests or try it against a live GitLab instance. The unit tests pass, apart from `TestAcceptableZipFile`, which is unrelated: it fails on `main` in my checkout too, because of where that checkout lives.
```

The page now shows your decision and the commit: <link to the page>
