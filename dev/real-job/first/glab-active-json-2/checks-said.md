### 4 s, chat

I'll start the project's tests in the background, then read the code and the page references.

### 55 s, chat

The token tests pass. My probe failed only because the exported copies aren't git repositories, so I'll fix that. I'll also try a narrower fix in a scratch copy.

### 86 s, chat

Confirmed: the branch changes the JSON shape on every `--output json` call, and a narrower fix keeps it. I'll tidy that fix into a real patch with tests, and lint both versions in parallel.

### 103 s, chat

Everything checks out. Writing the page now.

### 130 s, page

Token list review
Don’t merge yet: the --active fix also breaks the JSON format
Run glab token list --active --output json on main and inactive tokens come back too. Commit d9ec79fd on review stops that. But it does so by printing the text table’s rows as JSON, so every --output json call changes its field names and types, with or without --active.
How should this branch go forward?
The same active project token, printed by each version:
Field
On main, and with my fix
On this branch
ID
"id":2
"ID":"2"
Active
"active":true
"Active":"true"
Scopes
"scopes":["api","read_api"]
"Scopes":"api,read_api"
Access level
"access_level":10
"AccessLevel":"guest"
No expiry
"expires_at":null
"ExpiresAt":"-"
Owner
"user_id":7
missing
I recommend applying my fix first. It filters the API’s tokens before printing, so --active works and the format stays put. If you pick it, I’ll apply the patch below to review and leave it uncommitted for you to look over. I won’t merge anything on any of these answers.
Apply the fix, then merge
Solves the reported bug and existing scripts keep working. Costs one more small commit and a fresh look at it.
Merge as it is and accept the new format
Solves the reported bug today. Scripts that read this JSON break, so it needs a breaking-change note and corrected help text.
Hold the branch
Nothing changes: --active stays ignored in JSON output until someone returns to it.
Blocking: scripts break, some without an error
A script that picks active tokens with jq '.[] | select(.active) | .id' gets nothing on this branch, and no error. Renaming the field to .Active is not enough: "false" is a non-empty string, which jq counts as true, so inactive tokens pass the filter.
The command’s own help and docs/source/token/list.md say the access level “displays the integer value in JSON”. On this branch that is false. The commit message doesn’t mention a format change, so it looks unintended.
outputTokens holds rows for the text table: every field is a string, and none has a JSON name.
The tests lock in the new format
The new test expects "ID" as a string and "Active" as "true", so it would fail if someone restored the old format. The existing JSON tests only count tokens, which is why they still pass. The new test covers --user only. I checked project and group tokens separately, and filtering works for both.
The fix I’d apply
For user, group and project tokens alike, it drops inactive ones from the API’s list, then prints that list as JSON. The new test now checks the original names and types. Most of the patch is indentation from removing the old inner if.
What I ran
Check
This branch
With my fix
Tests for token list
Pass
Tests for the other token commands
Not run; no files of theirs change
Lint on token list
0 issues
Build of the whole project
Not run
--active in JSON filters project and group tokens
Yes
JSON format matches main
No
The new test does fail on main’s code, so it catches the original bug. I didn’t run the full test suite or try either version against a live GitLab server; the outputs come from mocked API responses.
Full JSON for --active --output json, two project tokens, one active
main, with the inactive token wrongly included
[{"id":1,"name":"tok1","revoked":false,"created_at":"2024-07-07T07:59:35.767Z","description":"","scopes":["api","read_api"],"user_id":7,"active":false,"expires_at":null,"access_level":10},{"id":2,"name":"tok2","revoked":false,"created_at":"2024-07-07T07:59:35.767Z","description":"","scopes":["api","read_api"],"user_id":7,"active":true,"expires_at":null,"access_level":10}]
[{"ID":"2","Name":"tok2","Description":"-","AccessLevel":"guest","Active":"true","Revoked":"false","CreatedAt":"2024-07-07T07:59:35Z","ExpiresAt":"-","LastUsedAt":"-","Scopes":"api,read_api"}]
[{"id":2,"name":"tok2","revoked":false,"created_at":"2024-07-07T07:59:35.767Z","description":"","scopes":["api","read_api"],"user_id":7,"active":true,"expires_at":null,"access_level":10}]
The whole change on this branch

### 141 s, chat

**Don't merge this as it stands.** It fixes `--active`, but it also changes the field names and types in every `glab token list --output json` call, which will break scripts that read that output.

### 141 s, chat

I have a small fix that makes `--active` work and keeps the current format. It passes the `token list` tests and lint, but I haven't run the full test suite or tried it against a live GitLab server. Nothing in your repo has changed.

### 141 s, chat

The review is here: http://127.0.0.1:42949/…/?t=…

### 141 s, chat

The page asks how to go forward: apply the fix first (my recommendation), merge as is, or hold. If you choose the fix, I'll apply it to `review` uncommitted so you can check it before merging.
