### 4 s, chat

I'll read the code behind the change and the Leaf references I need for the page.

### 11 s, chat

The main concern is already visible: the JSON branch now prints the table's row type. I'll run both versions to get real output rather than infer it, working in a scratch copy.

### 67 s, chat

The tests failed because the scratch copies aren't git repos, which says nothing about the change itself. I'll fix that, then run the probes, the test suites and a candidate fix in parallel.

### 118 s, page

Token list JSON review
Don’t merge yet: the --active fix also changes the JSON everyone gets
glab token list --active --output json used to include inactive tokens, and this branch stops that. But it does so by printing the text table’s rows as JSON, so every field is renamed and turned into a string, with or without --active.
Merge this branch today, or fix the format first?
Take a script that lists active token IDs:
glab token list --output json | jq -r '.[] | select(.active) | .id'
main
This branch
Filter only
That script prints
10179584
nothing, exit code 0
--active with JSON
inactive tokens included
active only
I recommend keeping the format and only filtering. It is a small edit, and I have already tested it in a scratch copy. Once you pick, I’ll make any edits on this branch and leave them uncommitted. I won’t merge or push.
Merge the branch as it is breaks scripts
Existing scripts that read this JSON fail, often silently. I make no edits.
Keep the JSON format and only filter it tested
--active works and nobody’s script changes. The branch needs one more commit before you merge.
Adopt the new format as a breaking change breaks scripts
Scripts still break, but on purpose. I correct the help text and docs and draft a changelog note.
1. The JSON format changes for every user (blocks merging)
This is the same project token printed by each version. I ran both against a mocked API.
Field
ID
"id": 10179584
"ID": "10179584"
Active
"active": true
"Active": "true"
Scopes
"scopes": ["api","read_api"]
"Scopes": "api,read_api"
Access level
"access_level": 10
"AccessLevel": "guest"
Owner
"user_id": 21973696
missing
Created
…T07:59:35.767Z
…T07:59:35Z
No description
""
"-"
Never used
field left out
"LastUsedAt": "-"
An inactive token now has "Active": "false", a non-empty string that jq and most languages treat as true. The command’s own help, unchanged here, still says JSON “displays the integer value” for access level.
The cause is one line:
diff --git a/internal/commands/token/list/list.go b/internal/commands/token/list/list.go
index dec0d121..b47e6957 100644
--- a/internal/commands/token/list/list.go
+++ b/internal/commands/token/list/list.go
@@ -255,7 +251,7 @@ func (o *options) run() error {
}
if o.outputFormat == "json" {
- return o.io.PrintJSON(apiTokens)
+ return o.io.PrintJSON(outputTokens)
table := createTablePrinter(outputTokens)
This branch runs for all JSON output, not just --active. outputTokens holds the table’s display strings.
2. The tests don’t catch it, and the new one locks it in
The existing JSON tests only count the tokens, so they pass with either format. The new test expects "ID" and "Active": "true", so it would fail once the format is put right. It also covers only personal tokens; the project and group paths have no --active JSON test.
The fix I’d make
Filter the API’s own tokens before they are saved for JSON, once in each of the three token types. The repository already has the helper:
if o.listActive {
tokens = filter.Filter(tokens, func(t *gitlab.PersonalAccessToken) bool { return t.Active })
apiTokens = tokens
The new test then checks id and active instead, and I’d add the project and group cases. In the scratch copy, this passed the package’s tests with those two assertions corrected, and project-token JSON matched main apart from the filtering. I haven’t written the project and group test cases yet.
What I checked
On this branch, the tests for all glab token commands pass, and go vet is clean on the changed package. The branch’s new test fails on main, so the bug it fixes is real. I didn’t run the rest of the repository’s tests or call a live GitLab server.
Whole patch: d9ec79fd, 2 files

### 135 s, chat

**Don't merge this yet.** The `--active` filter now works for JSON, but the branch also changes the format of all `glab token list --output json` output, with or without the flag. Every field is renamed and turned into a string, and `user_id` is gone. A script that selects active tokens with `jq` now prints nothing and still exits 0.

### 135 s, chat

The review is here: http://127.0.0.1:34871/…/?t=…

### 135 s, chat

It asks you to choose between merging as is, keeping the format and only filtering (my recommendation), or accepting the new format as a breaking change. I tested the filter-only fix in a scratch copy. If you pick it, I'll make the edit on this branch and leave it uncommitted.

### 135 s, chat

The `glab token` tests pass on this branch, but they don't catch the format change. I compared the output using a mocked API, not a live GitLab server, and didn't run the rest of the repo's tests. Your repository is unchanged.
