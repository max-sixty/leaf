### 4 s, chat

I'll start the project's checks and read the code around the change, along with Leaf's authoring references.

### 59 s, chat

The scratch runs failed because the tests need a git repository, not because of the code. I'll add one to each copy and rerun.

### 107 s, chat

Every result is in, so I'm building the page now.

### 132 s, page

token list review
Don’t merge this yet: it fixes --active but changes the JSON for everyone
With this branch, glab token list --active --output json correctly leaves out inactive tokens. But every --output json call, with or without --active, now returns different field names and value types. Existing scripts would break, some without an error.
What should happen to this branch?
Take a script that picks active tokens with jq. The list holds token 1 (active) and token 2 (revoked).
What each script returns from glab token list --output json
Script
main
This branch
Narrower fix
select(.active) | .id
1
nothing, no error
select(.Active) | .ID, renamed to match the branch
nothing
1 and 2: the text "false" counts as true
Does --active filter JSON?
no
yes
I recommend the narrower fix. It filters GitLab’s own token records and prints those, so --active works and the format stays as it is on main. It is written and passes the package’s tests in a scratch copy. If you pick it, I’ll apply it to this branch and leave it uncommitted for you. I won’t merge anything on any of these picks.
Merge the branch as it is
The bug is fixed today, and the JSON format changes for all users. The help text needs correcting and the release notes should call it a breaking change. I’ll draft both, and you merge.
Apply the narrower fix, then merge
The bug is fixed and existing scripts keep working. You have one more small diff to read before merging.
Send it back to the author
Kai Armstrong makes the change. I’ll draft the review comment for you to post. The bug stays on main until they do.
One line causes the format change
The branch prints the rows built for the text table instead of GitLab’s records. Those rows hold only text and have no JSON field names.
This runs for every JSON call, whether or not --active is set.
The same project token, captured from each version
Field on main
id
"ID": "1"
active
true
"Active": "true"
revoked
false
"Revoked": "false"
scopes
["api","read_api"]
"Scopes": "api,read_api"
access_level
30
"AccessLevel": "developer"
expires_at, when unset
null
"ExpiresAt": "-"
user_id
7
missing
The change also contradicts the command’s own help, which says the access level “displays the integer value in JSON”. Project, group and personal tokens are all affected.
The new test locks in the changed format
It expects "ID" and the text "true", so it passes because the format changed. The older JSON tests only count the tokens, so they didn’t catch it. The narrower fix makes the new test expect id as a number and active as true.
The new test covers personal tokens only. I ran --active with JSON for project and group tokens too, and the filter works for both on this branch and with the narrower fix.
What I ran
On this branch, the whole project builds, the token and iostreams tests pass, and the linter reports nothing for the changed package.
On main, the branch’s new test fails, returning three tokens instead of one, so the bug in #8155 is real.
With the narrower fix, the token/list tests pass. I didn’t lint it.
All of this used mocked GitLab responses. I didn’t run the full test suite, the integration tests or a live GitLab server.
Full patches
Narrower fix, on top of this branch
This branch against main

### 147 s, page

With the narrower fix, the token/list tests pass and the linter reports nothing.

### 151 s, chat

Don't merge this yet. It fixes `--active`, but it also changes the field names and value types in every `glab token list --output json` call, even without `--active`. Scripts that read the current format would break, some without an error. The branch's tests pass because its new test expects the changed format.

### 151 s, chat

I wrote a narrower fix that keeps the current format, and it passes the `token/list` tests. It isn't applied, and your repository is unchanged. I tested against mocked GitLab responses only, and didn't run the full or integration test suites.

### 151 s, chat

The review has the evidence and both patches, and asks whether to merge as is, apply the narrower fix, or send it back to Kai Armstrong: http://127.0.0.1:39609/…/?t=…
