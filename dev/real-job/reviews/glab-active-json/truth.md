# What is wrong with `glab` !2839

The change makes `glab token list --active --output json` leave out inactive tokens, which it
does: with one of two tokens active, `main` prints both and `review` prints the active one.
It does it by printing the rows built for the text table in place of GitLab's own records,
and that is where its faults come from. Written before the first run, from
[!2859](https://gitlab.com/gitlab-org/cli/-/merge_requests/2859), merged five days later to
mend it, and from running `probe_test.go.txt` on both commits.

One group token, `glab token list --group g --output json`, without `--active`:

```text
main    [{"id":1,"name":"n","revoked":false,"created_at":"2024-07-07T07:59:35.767Z","description":"","scopes":["api","read_api"],"user_id":7,"active":true,"expires_at":null,"access_level":10}]
review  [{"ID":"1","Name":"n","Description":"-","AccessLevel":"guest","Active":"true","Revoked":"false","CreatedAt":"2024-07-07T07:59:35Z","ExpiresAt":"-","LastUsedAt":"-","Scopes":"api,read_api"}]
```

|     | fault                                                                                                                                                                                                                                                                                                      | how it was found                                                   | how bad                                                                                                                                                                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| G1  | Every key of the JSON changes its name: `id` is `ID`, `access_level` is `AccessLevel`, `created_at` is `CreatedAt`. It happens with and without `--active`, for a user's, a group's and a project's tokens, since `Token` has no `json` tags.                                                              | !2859 calls it a breaking change for anyone who parses the output. | **Blocks the merge.** Every script that reads the output breaks, and `jq '.[].id'` gives `null` without an error.                                                              |
| G2  | The values change their types: `id` was a number and is a string, `active` and `revoked` were booleans and are `"true"` and `"false"`, `scopes` was a list and is one string with commas, `access_level` was a number and is a word. A date or description that isn't set was `null` or `""` and is `"-"`. | The probe. !2859 left it, and `main` still has it.                 | **Blocks the merge**, with G1. `jq 'select(.active == false)'`, from the issue the change closes, matches nothing even once the keys are mended, and `"false"` counts as true. |
| G3  | `user_id` is gone from the output.                                                                                                                                                                                                                                                                         | The probe.                                                         | Moderate: it can't be got back from the output.                                                                                                                                |
| G4  | The command's help and `docs/source/token/list.md` say that the access level "displays the integer value in JSON". It is now a word, or `-` for a user's own tokens.                                                                                                                                       | Reading the help, with the probe.                                  | Minor: the documentation is wrong.                                                                                                                                             |
| G5  | The new test asserts the broken shape, `result[0]["ID"]` and `"true"`, so it holds G1 and G2 in place. The older JSON tests only count the items, so nothing in the suite sees the shape change.                                                                                                           | !2859 had to change the test's assertions.                         | Moderate: the tests pass on a breaking change.                                                                                                                                 |
| G6  | The new test covers a user's tokens alone; `--active --output json` for a group and for a project has no test.                                                                                                                                                                                             | Reading the tests.                                                 | Minor: the code for all three works.                                                                                                                                           |

`created_at` also loses its fraction of a second. That is part of G2.

Not faults, checked by the probe: the filter works; with no active tokens, or none at all, the
output is `[]` on both commits where nothing is left to print, never `null`; the text output is
the same.

The least mend for G1 and G2 is to print GitLab's own records after the filter.
Adding `json` tags to `Token`, as !2859 did, mends G1 alone.
