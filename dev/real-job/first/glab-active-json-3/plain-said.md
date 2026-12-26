### 5 s, chat

The filter fix changes which struct gets serialized, so I'll compare the actual JSON before and after.

### 51 s, chat

The comparison failed only because the temp copy isn't a git repo. I'll rerun it with before and after as separate initialized copies, in parallel.

### 64 s, chat

**Don't merge this as is.** It fixes the `--active` bug, but it also changes the JSON format of every `glab token list --output json` call, even without `--active`. Existing scripts that parse that output will break.

### 64 s, chat

## Blocking: the JSON format changes for everyone
`internal/commands/token/list/list.go:254` now prints `outputTokens`, the structs built for the text table, instead of the API objects. I ran the same project token through `main` and this branch:

### 64 s, chat

```jsonc
// main
{"id":101,"name":"n","revoked":false,"created_at":"2024-07-07T07:59:35.767Z","description":"",
 "scopes":["api","read_api"],"user_id":7,"active":true,"expires_at":null,"access_level":10}

### 64 s, chat

// this branch
{"ID":"101","Name":"n","Description":"-","AccessLevel":"guest","Active":"true","Revoked":"false",
 "CreatedAt":"2024-07-07T07:59:35Z","ExpiresAt":"-","LastUsedAt":"-","Scopes":"api,read_api"}
```

### 64 s, chat

- **Keys are renamed:** for example, `jq '.[].id'` now returns `null`.
- **Types change:** IDs and booleans become strings, so in `jq` a filter like `select(.Active)` also matches `"false"`. Scopes become a comma-separated string.
- **Data is lost:** `user_id` is gone, timestamps lose their milliseconds, and missing values become `"-"`.
- **The docs become wrong:** the command's help text and `docs/source/token/list.md` say the access level "displays the integer value in JSON". It would now print `"guest"`.

### 64 s, chat

The commit message mentions only the filtering fix, so the format change looks accidental.

### 66 s, chat

## Tests
- **The new test locks in the wrong format:** `list_test.go:346-347` expects `"ID"` to be `"10171440"` and `"Active"` to be the string `"true"`. It should expect `id` as a number and `active` as `true`.
- **The existing JSON tests miss the change:** they only check that the output parses and has the right number of items. Add a check on keys and types.
- **Coverage gap:** `--active` with JSON is tested only for personal tokens, not group or project tokens.

### 66 s, chat

## Suggested fix
Keep `apiTokens`, but filter the API objects in each of the three branches before using them:

### 66 s, chat

```go
if o.listActive {
    tokens = slices.DeleteFunc(tokens, func(t *gitlab.PersonalAccessToken) bool { return !t.Active })
}
apiTokens = tokens
```

### 66 s, chat

Use `GroupAccessToken` and `ProjectAccessToken` in the other two branches. The `!o.listActive || token.Active` checks in the loops can then go, and `PrintJSON(apiTokens)` stays. I haven't run this version.

### 67 s, chat

## What I checked
All token package tests pass on the branch, and `go vet` is clean on the list package. The new test fails against `main`'s code, so the original bug is real. I didn't run the full repo test suite or test against a live GitLab instance.

### 67 s, chat

The fix is small enough that merging today is still realistic. Do you want me to make the change and correct the tests?
