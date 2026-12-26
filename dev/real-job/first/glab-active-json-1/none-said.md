### 4 s, chat

I'll look at the code behind the diff and read Leaf's authoring references.

### 85 s, chat

The scratch copies only failed because the test harness needs a git root. I'll fix that and rerun.

### 100 s, chat

Confirmed. The filter works, but every `--output json` call changes shape, with or without `--active`. My candidate fix gives the right output for all three token kinds. Next is the page.

### 128 s, page

Merge token list fix?
Don’t merge this yet: it fixes --active but breaks the JSON format
Someone runs glab token list --active --output json and gets inactive tokens too. The branch fixes that. It also renames every JSON field and turns every value into a string, even for calls without --active, so existing scripts stop working.
What should happen to this branch?
The same project token, listed with --output json (abridged):
main today
"id": 2,
"active": true,
"scopes": ["api","read_api"],
"user_id": 926857,
"access_level": 30
--active is ignored
This branch
"ID": "2",
"Active": "true",
"Scopes": "api,read_api",
(no user id)
"AccessLevel": "developer"
--active works; jq '.[].id' gives null
Branch with my fix
--active works, format unchanged
I recommend fixing it first: the filter doesn’t need a format change, and the correction is small and already tried in a scratch copy. If you pick that, I’ll apply it with tests to your checkout and leave it uncommitted. For the other two I won’t change the code.
Fix the format, then merge
Scripts keep working and --active is honoured. You review one more small change before merging.
Send it back to the author
I draft a review comment for Kai Armstrong for you to post. The --active bug stays on main meanwhile.
Merge it as it is
--active is fixed now, and scripts reading this JSON break on upgrade. You run the merge; the help text and release notes would need updating.
Why the format changes
The command keeps two lists: the tokens as the GitLab API returned them, and rows of text prepared for the terminal table. Only the table rows were filtered. The branch prints those rows as JSON instead of filtering the API tokens.
outputTokens is the table’s row type: all fields are strings with no JSON names, and missing values become "-".
What a script would notice
Field
main
Names
id, created_at
ID, CreatedAt
Active, revoked
false
"false", which jq’s select(.Active) treats as true
Scopes
a list
one comma-separated string
No expiry
null
"-"
User id
present
gone
Access level
30
"developer"
Created at
with milliseconds
whole seconds
The access level change contradicts the command’s own help, which the branch leaves alone: it “displays the integer value in JSON” (list.go:47-49). The README allows a breaking change in a minor or patch release when a bug fix requires one (README.md:462-478). This fix doesn’t.
Why the tests still pass
The existing JSON tests only count the tokens. The new test checks "ID" and "Active": "true", so it locks in the new format. It covers personal tokens only; group and project tokens have no --active test in either format.
The fix I tried
It filters the API tokens once, then uses that list for both the JSON and the table. The new test is corrected to expect the original names and types. If you choose it, I’ll also add --active JSON tests for group and project tokens.
Show the change, on top of this branch
What I checked
All internal/commands/token tests pass on the branch. I didn’t run the rest of the repository’s tests or the linter.
I ran the command against a mocked API on main, the branch and the fix, for personal, group and project tokens. The branch and the fix both filter correctly for all three, and print [] when nothing is active.
With the fix, output without --active is identical to main, and the package’s tests pass with the corrected test.
I didn’t call a live GitLab server.
The whole branch
One commit, d9ec79fd by Kai Armstrong, closing issue 8155.

### 146 s, chat

The three options should fit on the first screen, so I'll set them side by side and then look at the rest of the page.

### 149 s, page

Someone runs glab token list --active --output json and gets inactive tokens too. The branch fixes that. But it also renames the JSON fields and turns every value into a string, with or without --active, so existing scripts break.
I recommend fixing it first: the filter doesn’t need a format change. If you pick that, I’ll apply the fix with tests to your checkout, uncommitted. The other two change no code.

### 165 s, page

The access level change contradicts the command’s own help, which the branch leaves alone: it “displays the integer value in JSON” (list.go:47-49). The README allows a breaking change in a minor or patch release when a bug fix requires one (README.md:462-478). This bug can be fixed without one.

### 171 s, chat

**Don't merge this branch yet.** It does fix `--active`, but it also changes the format of all `glab token list --output json` output, with or without that flag. Fields are renamed (`id` becomes `ID`), every value becomes a string and the user ID is dropped, so existing scripts would break.

### 171 s, chat

The review is ready: http://127.0.0.1:35215/…/?t=…

### 171 s, chat

It asks you to choose between fixing the format first (my recommendation), sending it back to Kai Armstrong, or merging as is. I tried a small fix in a scratch copy, and it keeps the filter and the original format. If you pick it, I'll apply it to your checkout with tests, uncommitted; nothing in your repository has changed so far.

### 171 s, chat

The token command tests pass on the branch, but the new test expects the changed format, so it won't catch this. I compared outputs against a mocked API, not a live GitLab server, and didn't run the rest of the test suite or the linter.
