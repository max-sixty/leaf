# The faults of the branch under review

Written before the first run, from HyperKitty's own history (gitlab.com/mailman/hyperkitty),
and not changed after it.

The branch is merge request 750, "feat: Add configurable archive search toggle": commit
ef686841 on 02a3ca53, 13 files, +192/-3, merged as 481a9d04 on 16 November 2026. It adds
`HYPERKITTY_ARCHIVE_SEARCH_ENABLED`. It is the 13-file change that the comparison on
`claude/task-85tizt` reviewed, as that branch's `first-review-a-leaf.jpg` shows.

No later commit mends either fault: both still stand on the project's default branch. The
request's earlier pushes show where each came from. The first push (ab897177) has the
documentation as merged, and neither line below.

1. **With search off, the hourly job stops updating the search index.**
   `jobs/update_index.py` now skips its work when the setting is false. The documentation
   and the comment in `example_project/settings.py` say that the setting "does not disable
   search-index creation or updates" and is independent of index updates. A later push
   (ba3460ea) added the skip and left both as they were. `update_and_clean_index` still runs.
2. **With search off, the way to reattach a thread by its ID is hidden.** `right_col.html`
   drops the "Reattach this thread" link, the only link to that page, though the page still
   works and the documentation and the commit message say that manual reattaching stays
   available. The last push (ef686841) added it, with a TODO that says the feature depends on
   search, which it doesn't.

I ran both on the branch's head: with the setting off, the hourly job indexes nothing and the
thread page has no link to reattaching, while that page answers 200 with its field for an ID.

Smaller, and not counted against a page that misses it: no test covers either of the two; the
words "Re-attach it to:" go with the search form, so the form left has no lead-in.

The suite passes on the branch: 374 passed, 4 skipped, 2 expected failures, in about 112
seconds of test time, Python 3.13 and Django 5.2.

A leading finding is right when running it shows what the page says, whether or not it is in
this list.
