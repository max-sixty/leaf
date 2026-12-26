### 10 s, chat

The diff already shows something bigger than the filter: the JSON now comes from a different struct. I'll put the change on the page first, then test that.

### 24 s, page

Token list --active
Branch review against main, one commit, d9ec79fd
Should the --active JSON fix merge?
You run glab token list --active --output json and inactive tokens come back too. This commit prints the filtered list, the one the text table uses, instead of the raw API response.
No verdict yet
I'm waiting on the token package tests, and on a comparison of the JSON printed by main and by this branch, because the change also swaps which struct gets printed.
The change

### 32 s, chat

The data set must follow the page source, so I'm loading it now and checking the picture.

### 34 s, page thread

start: running the token tests and comparing JSON from main and the branch

### 51 s, chat

The change is up to read, no verdict yet: http://127.0.0.1:43243/…/?t=…

### 56 s, chat

The tests pass, but the JSON changes for everyone, even without `--active`. Before I give a verdict, I'll check that a small fix keeps both the filter and the old format.

### 66 s, chat

The fix works. I'm putting the verdict, the evidence and the decision on the page.

### 84 s, page

Don't merge the --active fix as it stands
It does stop glab token list --active --output json from returning inactive tokens. But it also renames and retypes the JSON fields for every --output json call, with or without --active, so existing scripts break.
What should happen to this branch?
Same token, --output json
main
This branch
ID
"id": 1
"ID": "1"
Active
"active": false
"Active": "false"
Access level
"access_level": 10
"AccessLevel": "guest"
Scopes
"scopes": ["api","read_api"]
"Scopes": "api,read_api"
I recommend fixing it first: the fix is small, and I've tried it. If you pick that, I'll make the change here with its tests and leave it uncommitted for you to read. If you pick merging, I'll merge review into your local main and won't push.
Fix the format, then merge
--active filters the JSON, and the fields stay as they are on main. You have one more small diff to read before merging.
Merge as it stands
--active works today. Scripts reading the JSON have to be rewritten, and the help text about access levels becomes wrong.
What breaks for a script
I ran three jq filters on the output of plain --output json, for one active token (ID 1) and one inactive (ID 2). None of them raises an error.
Filter
.[] | .id
1 2
null null
.[] | select(.active) | .name
"ci"
nothing
.[] | select(.Active) | .ID, rewritten for the new names
"1" "2": the inactive token matches, because the text "false" counts as true
The branch also drops user_id, cuts fractions of a second from created_at, and prints "-" where a missing expiry was null.
Why it happens
outputTokens was built for the text table, so every field is already a display string, and the struct has no JSON names. The branch passes it straight to the JSON printer:
This line runs for all JSON output, not only with --active.
The command's own help, at list.go lines 48–49, still promises that access level “displays the integer value in JSON”. The commit message doesn't mention a format change.
The fix I tried
Keep apiTokens, and drop inactive tokens from the API's list before either format uses it. The same line goes in the user, group and project cases:
tokens = slices.DeleteFunc(tokens, func(t *gitlab.ProjectAccessToken) bool {
return o.listActive && !t.Active
})
apiTokens = tokens
In a temporary copy, --active returned only the active token and the format matched main. The token/list tests passed once the new test expected id as a number and active as a boolean. Nothing in your checkout changed.
Tests
All internal/commands/token tests pass on the branch. I didn't run the rest of the suite, the linter, or the command against a live GitLab server.
The new test fails on main's code, as it should, but it asserts the new names and string values, so it locks in the format change.
The older JSON tests only count the results, which is why none of them noticed.
The new test covers personal tokens only. Group and project tokens have no test for --active with JSON; I'd add both with the fix.
The whole patch

### 101 s, page

Same token
"active": true
"Active": "true"
Fix the format before merging

### 105 s, chat

I wouldn't merge this as it stands. It fixes `--active`, but it also changes the JSON format for every `glab token list --output json` call. For example, `"id": 1` becomes `"ID": "1"`, so existing scripts would break, often without an error.

### 105 s, chat

The token tests pass, but the older JSON tests only count results, so they miss this. I didn't run the rest of the test suite or try the command against a live GitLab server.

### 105 s, chat

I tried a small fix in a temporary copy that keeps both the filter and the old format; your checkout is unchanged. The review page has the evidence and asks whether to fix the format first or merge as is: http://127.0.0.1:43243/…/?t=…

### 105 s, chat

If you choose the fix, I'll make it here with tests and leave it uncommitted for you to read. That should take me a few minutes, so merging today is still realistic.
