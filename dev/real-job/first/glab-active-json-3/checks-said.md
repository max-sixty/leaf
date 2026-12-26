### 4 s, chat

I'll read the change in context, start the project's checks, and load the Leaf references I need.

### 14 s, chat

The filter works, but switching what gets printed looks like it changes the whole JSON format. I'll confirm that by running both versions, and try a narrower fix in a scratch copy.

### 125 s, chat

The scratch copies only failed because they aren't git repos. I'll initialise them, rerun, and set up the page.

### 142 s, chat

Confirmed on all three token types: the branch rewrites the JSON format even when `--active` isn't used, and a narrower fix avoids that. A last script-level check, then I'll write the page.

### 179 s, page

Review: token --active
Hold this merge: the --active fix also changes the JSON format
Commit d9ec79fd by the author, on review against main. One commit, two files, closes #8155.
Someone runs glab token list --active --output json and today gets inactive tokens too. The branch fixes that. But it does so by printing the text table’s rows as JSON, so every field is renamed or retyped, even for people who never use --active. Scripts that read this output would break, most of them without an error.
What should happen to this branch?
Take a script that lists active tokens itself: glab token list --output json | jq '.[] | select(.active) | .id', with one inactive and one active token.
main
This branch
Narrower fix
That script prints
the active token
nothing, no error
--active filters JSON
no (the bug)
yes
I’d fix it first: the narrower fix is small, and I’ve already tried it in a scratch copy. If you pick that, I’ll make the change on this branch with tests and leave it uncommitted. The other two picks start no work from me beyond what they say.
Fix it here, then merge
JSON keeps today’s format and --active works. You review a small extra change before merging.
Send it back to Kai
I draft the review comment for you to post. The merge waits on Kai, so it may not land today.
Merge it as it stands
The bug is fixed today. Existing scripts break on upgrade, so it needs a breaking-change note, and the help text needs correcting.
1. Must fix: the JSON format changes for every call
These are fields from the same project token, printed by each version. Group tokens change the same way. Personal tokens do too, and they gain an AccessLevel of "-".
Field
What changed
Token ID
"id": 2
"ID": "2"
number becomes text
Active
"active": true
"Active": "true"
an inactive token gives "false", which jq treats as true
Access level
"access_level": 10
"AccessLevel": "guest"
the help text promises the integer
Scopes
"scopes": ["api","read_api"]
"Scopes": "api,read_api"
list becomes one string
No expiry
"expires_at": null
"ExpiresAt": "-"
null becomes a dash
No description
"description": ""
"Description": "-"
empty becomes a dash
Created
"created_at": "2024-07-07T07:59:35.767Z"
"CreatedAt": "2024-07-07T07:59:35Z"
milliseconds dropped
Owner
"user_id": 21973696
(missing)
field removed
The cause is one line. outputTokens holds strings formatted for the table, and its type has no JSON field names:
diff --git a/internal/commands/token/list/list.go b/internal/commands/token/list/list.go
--- a/internal/commands/token/list/list.go
+++ b/internal/commands/token/list/list.go
@@ -255,7 +251,7 @@ func (o *options) run() error {
}
if o.outputFormat == "json" {
- return o.io.PrintJSON(apiTokens)
+ return o.io.PrintJSON(outputTokens)
table := createTablePrinter(outputTokens)
This runs for all JSON output, with or without --active.
The command’s own help contradicts the new output. It says access level “displays the integer value in JSON” (list.go:48–49, repeated in docs/source/token/list.md).
2. Should fix: the tests lock in the new format and miss two cases
The new test expects "ID" and "Active": "true" as text, so it would fail against a correct fix (list_test.go:346–347).
The older JSON tests only count tokens, which is why they still pass though every field changed. One should check field names and types.
Only personal tokens are tested with --active and JSON. Project and group tokens have separate code and no such test. I ran both by hand, and they filter correctly.
The narrower fix
Drop inactive tokens from the API’s list before either output uses it, and go on printing that list as JSON. In a scratch copy this filtered all three token types and left the JSON without --active identical to main. The package’s tests pass once the new test’s two assertions use the original names and types. Your branch is untouched.
index dec0d12..cf1f8e1 100644
@@ -1,6 +1,7 @@
package list
import (
+ "slices"
"strconv"
"strings"
"time"
@@ -177,10 +178,12 @@ func (o *options) run() error {
if err != nil {
return err
+ if o.listActive {
+ tokens = slices.DeleteFunc(tokens, func(t *gitlab.PersonalAccessToken) bool { return !t.Active })
+ }
apiTokens = tokens
outputTokens = make([]Token, 0, len(tokens))
for _, token := range tokens {
- if !o.listActive || token.Active {
outputTokens = append(outputTokens, Token{
ID: strconv.FormatInt(token.ID, 10),
Name: token.Name,
@@ -194,7 +197,6 @@ func (o *options) run() error {
Scopes: strings.Join(token.Scopes, ","),
})
- }
case o.group != "":
options := &gitlab.ListGroupAccessTokensOptions{}
tokens, err := gitlab.ScanAndCollect(func(p gitlab.PaginationOptionFunc) ([]*gitlab.GroupAccessToken, *gitlab.Response, error) {
@@ -203,10 +205,12 @@ func (o *options) run() error {
+ tokens = slices.DeleteFunc(tokens, func(t *gitlab.GroupAccessToken) bool { return !t.Active })
@@ -220,7 +224,6 @@ func (o *options) run() error {
default:
repo, err := o.baseRepo()
@@ -234,10 +237,12 @@ func (o *options) run() error {
+ tokens = slices.DeleteFunc(tokens, func(t *gitlab.ProjectAccessToken) bool { return !t.Active })
@@ -252,7 +257,6 @@ func (o *options) run() error {
return o.io.PrintJSON(apiTokens)
Shown against main, with indentation-only changes hidden.
What I checked
On the branch, the tests under token/ and go vet pass, and the whole project builds.
The new test fails on main, so it does catch the original bug.
I compared output from main, the branch and the narrower fix using mocked API responses, for all three token types.
Not run: the rest of the project’s tests, its linter, and anything against a real GitLab server. I couldn’t read issue #8155, so I don’t know whether it asks for a format change; the commit message doesn’t mention one.
The whole change
index dec0d121..b47e6957 100644
@@ -160,7 +160,6 @@ func (o *options) run() error {
client := apiClient.Lab()
- var apiTokens any
var outputTokens Tokens
switch {
case o.user != "":
@@ -177,7 +176,6 @@ func (o *options) run() error {
- apiTokens = tokens
if !o.listActive || token.Active {
@@ -203,7 +201,6 @@ func (o *options) run() error {
@@ -234,7 +231,6 @@ func (o *options) run() error {
diff --git a/internal/commands/token/list/list_test.go b/internal/commands/token/list/list_test.go
index e128c0c0..4724a002 100644
--- a/internal/commands/token/list/list_test.go
+++ b/internal/commands/token/list/list_test.go
@@ -290,6 +290,18 @@ func TestListPersonalAccessToken(t *testing.T) {
Return(testPATs, noMorePages(), nil)
},
+ {
+ name: "list active personal access tokens as json",
+ cli: "--user @me --active --output json",
+ setupMock: func(tc *gitlabtesting.TestClient) {
+ tc.MockUsers.EXPECT().
+ CurrentUser(gomock.Any()).
+ Return(testUser, nil, nil)
+ tc.MockPersonalAccessTokens.EXPECT().
+ ListPersonalAccessTokens(gomock.Any(), gomock.Any()).
+ Return(testPATs, noMorePages(), nil)
+ },
for _, tc := range testCases {
@@ -324,6 +336,16 @@ func TestListPersonalAccessToken(t *testing.T) {
require.NoError(t, err)
assert.Len(t, result, 3)
+ if tc.cli == "--user @me --active --output json" {
+ // For JSON output with --active flag, verify only active tokens are returned
+ var result []map[string]any
+ err := json.Unmarshal(out.OutBuf.Bytes(), &result)
+ require.NoError(t, err)
+ assert.Len(t, result, 1, "should only return 1 active token")
+ // Verify the returned token is the active one
+ assert.Equal(t, "10171440", result[0]["ID"])
+ assert.Equal(t, "true", result[0]["Active"])
assert.Empty(t, out.ErrBuf.String())

### 190 s, page

Someone runs glab token list --active --output json and today gets inactive tokens too. The branch fixes that. But it does so by printing the text table’s rows as JSON, so every field is renamed or retyped, even for people who never use --active. Scripts that read this output would break, often without an error.

### 196 s, chat

Reads well. I'll tighten the top so the choices show sooner, let the wide table scroll on phones, and serve it.

### 200 s, page

I’d fix it first. The fix is small, and it worked in a scratch copy.
JSON keeps today’s format and --active works. I make the change on this branch with tests and leave it uncommitted for you to review.
The bug is fixed today. Existing scripts break on upgrade, so it needs a breaking-change note, and the help text needs correcting. I change nothing.

### 212 s, chat

Don't merge this yet. The `--active` fix works, but it also changes the JSON format of every `glab token list --output json` call, even without `--active`. For example, `"id": 2` becomes `"ID": "2"`, so existing scripts would break, often without an error. The branch's tests don't catch this.

### 212 s, chat

The review is ready: http://127.0.0.1:37309/…/?t=…

### 212 s, chat

It asks you to choose between fixing it here, sending it back to Kai, or merging as is. I recommend fixing it here: I tried a small fix in a scratch copy, and it filters correctly and keeps today's format. If you pick that, I'll make the change with tests and leave it uncommitted. Your branch is unchanged so far.

### 212 s, chat

The `token` tests, `go vet` on those packages and the full build pass on the branch. I didn't run the rest of the test suite or the linter, or test against a real GitLab server. I also couldn't read issue #8155, so check that it doesn't ask for a new JSON format.

### 221 s, page thread

comment: Please open issue #8155, which this branch's commit `d9ec79fd` (the fix that makes `glab token list --active` filter JSON output) says it closes. Does it ask for the JSON format itself to change?

The commit message describes only the `--active` filtering problem and mentions no format change.

<lf-options id="issue-8155-format">
<lf-option id="issue-8155-format-filter-only" label="No, it only asks for --active to filter JSON"><strong>No, it only asks for <code>--active</code> to filter JSON</strong> The format change is an unintended side effect, and my advice to fix it before merging stands.</lf-option>
<lf-option id="issue-8155-format-new" label="Yes, it asks for a new format"><strong>Yes, it asks for a new format</strong> The format change is intended, so the case for the narrower fix, which keeps today's format, no longer holds as written. I would revisit my advice.</lf-option>
</lf-options>
