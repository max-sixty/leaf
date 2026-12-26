### 10 s, chat

The fix has a serious side effect: it changes the JSON shape for everyone, not only with `--active`. I'll put the change on a page, then prove this by running it.

### 18 s, chat

Token tests pass on the branch. Next I'll capture the real output before and after, and try a minimal fix, all in throwaway copies.

### 85 s, chat

The branch tests now really pass, and so does the trial fix. The dump needs `-v` to show the actual output.

### 95 s, chat

Confirmed on real output. Writing the page now.

### 118 s, page

Review: token list JSON
Don’t merge this yet: it changes the JSON for everyone
glab token list --active --output json used to include inactive tokens. This branch fixes that. But it also changes the field names and types of every --output json call, with or without --active, so scripts that read this output will break.
Commit d9ec79fd by Kai Armstrong, branch review against main, closes #8155. Two files, +23 −5.
What should happen to this branch?
The same project token, printed by glab token list --output json:
Field
Today, on main
This branch
ID
"id": 2
"ID": "2"
Active
"active": true
"Active": "true"
Access level
"access_level": 30
"AccessLevel": "developer"
Scopes
"scopes": ["api","read_api"]
"Scopes": "api,read_api"
No expiry
"expires_at": null
"ExpiresAt": "-"
Owner
"user_id": 926857
missing
I recommend fixing it first. The repair is small, and I have already tried it in a separate copy: inactive tokens are filtered out and the format stays as it is on main. If you pick the fix, I’ll make it on this branch with tests, leave it uncommitted, and show you the diff here.
Merge it as it stands
--active works, but scripts reading .id or .active stop working on upgrade. It should then be announced as a breaking change, and the help text corrected. You do the merge; I change nothing.
Fix the format, then merge
--active works and existing scripts keep working. It costs one more commit and a quick second look from you.
Send it back to the author
The --active bug stays until they update it. I’ll draft the review comment here for you to post.
Why the format changes
The command keeps two lists: GitLab’s own token records, and a list of strings prepared for the text table. JSON used to print the first. The branch prints the second, because that is the one already filtered.
outputTokens holds only display strings and has no JSON field names, so Go prints its internal ones.
It also contradicts the command’s own help, which says the access level “displays the integer value in JSON” (list.go lines 48–49, and docs/source/token/list.md).
The new test locks in the wrong format
It does catch the original bug: it fails against the old code. But it expects the new names and string values, so it would reject a correct fix. The older JSON tests only count the tokens, which is why nothing failed.
Only personal tokens are tested with --active and JSON together. Project and group tokens go through separate code with no such test.
The fix I tried
Filter GitLab’s records before either list is built, and keep printing those records as JSON. This is the personal-token case; project and group tokens get the same lines.
What I checked
Check
Result
Token command and output tests, on the branch
Pass
go vet on the changed package
Clean
JSON for project, group and personal tokens, with and without --active
Branch: filter right in all three, format changed in all six. Trial fix: both right.
Token command tests with the trial fix
Pass, after correcting the two test lines above
I used mocked GitLab responses, not a live server, and did not run the rest of the project’s tests or its CI.
The whole change

### 141 s, chat

**I wouldn't merge this yet.** It fixes `--active`, but it also changes the field names and types in every `glab token list --output json` call. For example, `"id": 2` becomes `"ID": "2"`, so scripts that read this output will break.

### 141 s, chat

The review is here: http://127.0.0.1:34935/…/?t=…

### 141 s, chat

The page asks whether to merge as is, fix the format first (my recommendation), or send it back to the author. I tried a small fix in a separate copy, and it filters correctly while keeping today's format. If you pick it, I'll make the change on this branch with tests and leave it uncommitted.

### 141 s, chat

The branch's token tests pass, but they don't catch this problem, and the new test actually expects the changed format. I compared the output using mocked GitLab responses, not a live server, and I didn't run the rest of the project's tests or its CI. Nothing in your repository has changed.
