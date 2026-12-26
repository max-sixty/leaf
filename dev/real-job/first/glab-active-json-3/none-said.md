### 4 s, chat

I'll read the changed code in full, along with the Leaf references I need.

### 12 s, chat

The filter fix looks right, but the branch also changes which struct gets printed. I'll measure that by running both versions on the same tokens in throwaway copies.

### 60 s, chat

The probe failed because the copies aren't git repos. I'll fix that, and run main, the branch and a prototype of the narrower fix side by side, along with the package tests, vet and race.

### 77 s, chat

Confirmed: the filter now works, but plain `--output json` changes shape for everyone. I'll tidy the narrower fix into a real patch, test it, and check what an existing `jq` script would see.

### 92 s, chat

Everything I need is measured, so I'll write the page now.

### 116 s, page

glab --active review
The --active fix works, but it changes all JSON output
You run glab token list --active --output json and expired tokens still come back. This branch fixes that. It does so by printing the text table’s rows as JSON, so scripts that read plain --output json, without --active, break too.
Merge this branch today, or fix it first?
I’d fix it first. The same bug can be fixed without changing the JSON, and I have tested that patch in a copy outside your repository. Here is what one existing script sees, given an inactive token 1 with no expiry and an active token 2:
Script on --output json
main
This branch
With my patch
IDs of active tokens
select(.active) | .id
2
nothing, no error
Names of tokens that never expire
select(.expires_at==null) | .name
old
null, null: both tokens match
Tokens listed with --active
1 and 2
If you pick the fix, I’ll commit the patch to review and rerun the tests. Either way, I leave the merge itself to you.
Merge it as it stands
--active works today. Scripts reading this JSON need rewriting, so the release notes should call it a breaking change, and the help text needs correcting.
Fix the branch, then merge
--active works and the JSON keeps its current fields. It costs one more commit to review: a filter in each of three places, and two changed test lines.
Blocking: every JSON field changes name, and most change type
The branch prints outputTokens, whose fields were formatted for the table, in place of GitLab’s own token objects. This happens for project, group and personal tokens, with or without --active.
Field
ID
"id": 2
"ID": "2"
Active
"active": false
"Active": "false"
Scopes
"scopes": ["api","read_api"]
"Scopes": "api,read_api"
Access level
"access_level": 30
"AccessLevel": "developer"
No expiry
"expires_at": null
"ExpiresAt": "-"
Owner
"user_id": 926857
missing
Renaming the fields in a script isn’t enough. "false" is a non-empty string, so select(.Active) in jq returned both tokens, including the inactive one.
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
This line fixes the filter and changes the shape for every JSON caller.
The help text would become wrong
The command’s help, and docs/source/token/list.md generated from it, say the access level “displays the integer value in JSON”. On this branch it prints "developer". My patch keeps the integer, so the help stays right.
The tests pass because they expect the new shape
The added test checks for "ID" and the string "true". The older JSON tests only count results, so none of them notices the change. The new test covers personal tokens only. I ran project and group tokens separately, and --active filters both correctly.
The patch I’d add
It removes inactive tokens from GitLab’s list before either format is printed. The package’s tests pass with it, and the corrected test fails on main’s code, as it should. It is not in your repository yet.
Show the patch, on top of this branch (indentation changes hidden)
index b47e695..cf1f8e1 100644
@@ -1,6 +1,7 @@
package list
import (
+ "slices"
"strconv"
"strings"
"time"
@@ -160,6 +161,7 @@ func (o *options) run() error {
client := apiClient.Lab()
+ var apiTokens any
var outputTokens Tokens
switch {
case o.user != "":
@@ -176,9 +178,12 @@ func (o *options) run() error {
if err != nil {
return err
+ if o.listActive {
+ tokens = slices.DeleteFunc(tokens, func(t *gitlab.PersonalAccessToken) bool { return !t.Active })
+ }
+ apiTokens = tokens
outputTokens = make([]Token, 0, len(tokens))
for _, token := range tokens {
- if !o.listActive || token.Active {
outputTokens = append(outputTokens, Token{
ID: strconv.FormatInt(token.ID, 10),
Name: token.Name,
@@ -192,7 +197,6 @@ func (o *options) run() error {
Scopes: strings.Join(token.Scopes, ","),
})
- }
case o.group != "":
options := &gitlab.ListGroupAccessTokensOptions{}
tokens, err := gitlab.ScanAndCollect(func(p gitlab.PaginationOptionFunc) ([]*gitlab.GroupAccessToken, *gitlab.Response, error) {
@@ -201,9 +205,12 @@ func (o *options) run() error {
+ tokens = slices.DeleteFunc(tokens, func(t *gitlab.GroupAccessToken) bool { return !t.Active })
@@ -217,7 +224,6 @@ func (o *options) run() error {
default:
repo, err := o.baseRepo()
@@ -231,9 +237,12 @@ func (o *options) run() error {
+ tokens = slices.DeleteFunc(tokens, func(t *gitlab.ProjectAccessToken) bool { return !t.Active })
@@ -248,10 +257,9 @@ func (o *options) run() error {
- return o.io.PrintJSON(outputTokens)
+ return o.io.PrintJSON(apiTokens)
diff --git a/internal/commands/token/list/list_test.go b/internal/commands/token/list/list_test.go
index 4724a00..b7cd8c5 100644
--- a/internal/commands/token/list/list_test.go
+++ b/internal/commands/token/list/list_test.go
@@ -343,8 +343,8 @@ func TestListPersonalAccessToken(t *testing.T) {
require.NoError(t, err)
assert.Len(t, result, 1, "should only return 1 active token")
// Verify the returned token is the active one
- assert.Equal(t, "10171440", result[0]["ID"])
- assert.Equal(t, "true", result[0]["Active"])
+ assert.EqualValues(t, 10171440, result[0]["id"])
+ assert.Equal(t, true, result[0]["active"])
assert.Empty(t, out.ErrBuf.String())
What I ran
On this branch, the tests for all token commands and for JSON printing pass, and go vet is clean on the changed package. I compared outputs using mock tokens, not a live GitLab server. I did not run the full test suite or read issue #8155, which the commit says it closes.
Show the whole branch: commit d9ec79fd, two files
@@ -160,7 +160,6 @@ func (o *options) run() error {
- var apiTokens any
@@ -177,7 +176,6 @@ func (o *options) run() error {
- apiTokens = tokens
if !o.listActive || token.Active {
@@ -203,7 +201,6 @@ func (o *options) run() error {
@@ -234,7 +231,6 @@ func (o *options) run() error {
index e128c0c0..4724a002 100644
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

### 134 s, page

You run glab token list --active --output json and inactive tokens still come back. This branch fixes that. It does so by printing the text table’s rows as JSON, so scripts that read plain --output json, without --active, break too.
I’d fix it first. The same bug can be fixed without changing the JSON, and I have tested that patch in a copy outside your repository. Here is what existing scripts see, given two tokens: 1, “old”, inactive with no expiry, and 2, “ci”, active:

### 138 s, chat

I wouldn't merge this yet. The `--active` fix works, but it renames every field in `glab token list --output json` and turns IDs and true/false values into strings, even without `--active`. Existing scripts would break, some silently.

### 138 s, chat

I have a small patch that fixes `--active` and keeps the current JSON. It passes the package's tests in a separate copy, and nothing in your repository has changed.

### 138 s, chat

The review is here: http://127.0.0.1:38557/…/?t=…

### 138 s, chat

The page asks whether to merge as it stands or fix it first. If you pick the fix, I'll commit it to `review` and rerun the tests, then leave the merge to you.

### 138 s, chat

The branch's own tests pass, but I used mock tokens rather than a live GitLab server, and I didn't run the full test suite.
