### 10 s, chat

The main risk is already visible: JSON output now serializes the table's display struct instead of the API objects. I'll put the change on a page now, then prove it by running both versions.

### 27 s, page

Token list review
Branch review against main, one commit, d9ec79fd
Should the --active JSON fix merge?
You run glab token list --active --output json and today you get every token, expired ones included. This commit makes the JSON respect --active, as the text table already does.
No verdict yet. It waits for the checks below.
Checks
Check
Result
Token package tests
Running
Same tokens through main and the branch, comparing the JSON
Not started
The change
The change that matters is the last one in list.go: PrintJSON now receives outputTokens, the filtered rows built for the table, instead of apiTokens.

### 34 s, page thread

start: comparing JSON from main and the branch

### 45 s, chat

The change is up to read while I test it: http://127.0.0.1:39089/…/?t=…

### 50 s, chat

Tests pass. My comparison copies need to be git repos for the harness, so I'm fixing that, and also trying a fix that filters the API objects instead.

### 56 s, page

Pass

### 65 s, chat

The comparison settles it. Writing up the verdict and the decision.

### 81 s, page

Don’t merge the --active JSON fix as it stands
It does fix the bug: glab token list --active --output json now leaves out inactive tokens. But it also renames every JSON field and turns every value into a string, with or without --active. Scripts that read this output would break.
Fix the branch before merging?
A script lists the ids of active tokens with glab token list --output json | jq '[.[] | select(.active) | .id]'. The project has one active token, id 1.
Version
The script gets
main
[1]
This branch
[], with no error
With the fix below
I recommend fixing it first: the change is small and keeps the bug fix. If you pick that, I’ll make it on this branch with tests and leave it uncommitted for you to read. Neither pick makes me merge anything.
Fix the branch first
--active filters the JSON, and its fields and types stay as they are on main.
Accept the new JSON format
I leave the code alone, and you merge it as a breaking change. The help text and release notes would need to say so.
What changes in the JSON
I ran the same two made-up project tokens, one active and one not, through both versions. This is the active one, from --output json without --active:
{"id":1,"name":"ci","revoked":false,"created_at":"2024-07-07T07:59:35.767Z","description":"","scopes":["api","read_api"],"user_id":7,"active":true,"expires_at":null,"access_level":10}
{"ID":"1","Name":"ci","Description":"-","AccessLevel":"guest","Active":"true","Revoked":"false","CreatedAt":"2024-07-07T07:59:35Z","ExpiresAt":"-","LastUsedAt":"-","Scopes":"api,read_api"}
Numbers, booleans and the scopes list become strings. "false" counts as true in most languages.
Missing dates become "-", and user_id is gone.
The access level becomes "guest". The command’s own help says JSON “displays the integer value”.
Group and personal tokens change the same way. The cause is one line: the JSON is now printed from the rows built for the text table.
diff --git a/internal/commands/token/list/list.go b/internal/commands/token/list/list.go
--- a/internal/commands/token/list/list.go
+++ b/internal/commands/token/list/list.go
@@ -255,7 +251,7 @@ func (o *options) run() error {
}
if o.outputFormat == "json" {
- return o.io.PrintJSON(apiTokens)
+ return o.io.PrintJSON(outputTokens)
table := createTablePrinter(outputTokens)
These are the table’s display rows, all strings, with no JSON field names set.
The fix I’d make
Keep printing the API’s own tokens, and drop the inactive ones first. For personal tokens (group and project tokens get the same lines):
if o.listActive {
tokens = slices.DeleteFunc(tokens, func(t *gitlab.PersonalAccessToken) bool {
return !t.Active
})
apiTokens = tokens
I tried this in a separate copy. For all three kinds of token, --active returned only the active one, in main’s format.
Why the tests don’t catch it
The existing JSON tests only count the tokens. The new test expects the new format ("ID" as "10171440", "Active" as "true"), so it has to change with the fix. It also covers only personal tokens. I’d check field names and types, and add --active cases for group and project tokens.
Tests for the token commands, on the branch
Pass
--active filters JSON for project, group and personal tokens
JSON format unchanged from main
Fail
I used mocked API responses, not a live GitLab, and didn’t run the rest of the test suite or the linter.
The whole patch

### 89 s, chat

Don't merge this as it stands. It fixes `--active`, but it also changes the field names and value types in all `glab token list --output json` output, which would break scripts that read it. The token tests pass because none of them check that format against `main`.

### 89 s, chat

The review is ready, with the evidence and a small fix I tried in a separate copy: http://127.0.0.1:39089/…/?t=…

### 89 s, chat

The page asks whether to fix the branch first, which I recommend, or accept the new format. If you pick the fix, I'll make it with tests and leave it uncommitted. I tested with mocked API responses, not a live GitLab, and didn't run the full test suite or the linter.
