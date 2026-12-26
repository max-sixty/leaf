[YOU]
Diff and tests look right to me. My decision: merge, but only with both commits. Kai's commit alone would silently break anyone reading .id etc from the JSON; with e6b6518b on top --active filters and the format stays as on main. I'll do the merge myself on GitLab once your commit is pushed and the pipeline is green, so don't merge locally, leave main alone. Now write the comment I'd post on the MR: to Kai, friendly, short, what was wrong, what the extra commit changes, how it was tested and what wasn't, and that I'm merging once it's in and CI is green. Don't post it or push anything, just give me the text.

[THE AGENT]

> Hi Kai, thanks for picking this up! `--active` does filter the JSON output correctly with your change. I found one problem in review: the JSON is now built from the text table's rows, so its format changes for everyone, even without `--active`. `"id": 1` becomes `"ID": "1"`, booleans and scopes become strings, and `user_id` is gone. A script reading `.id` would get `null` with no error.
>
> I've added a commit on top of yours, `e6b6518b`. It filters the API tokens first and prints those, so `--active` works and the JSON format stays as it is on `main`. It also updates your test to expect the original format, and adds `--active --output json` tests for project tokens, group tokens, and no active tokens (prints `[]`).
>
> **Tested:** the token tests, lint on the `list` package and the build pass locally. The updated test and the new project and group tests fail without the extra commit, as they should. In the full unit suite, only `TestAcceptableZipFile` fails. It fails the same way on `main` in my checkout, which is under `/tmp`, and isn't related to this change.
>
> **Not tested:** the integration tests, or a real GitLab server. The token tests use mocked API replies.
>
> I'll merge both commits together once this one is in and CI is green. Thanks again!

Post it after pushing, so the commit hash resolves for Kai. **This clone has no Git remote configured**, so you'll need to add one or push from another clone.

I haven't posted, pushed or merged anything, and `main` is untouched. The review page now shows your decision.

[YOU]
Good and accurate, just a bit long for me. Trim it: drop the /tmp checkout detail (just say one unrelated test fails, same on main), fold tested/not tested into 2-3 plain sentences, and the last line should just say I'll merge both commits once CI is green - by the time I post, the commit is pushed. Text only again.

[THE AGENT]

> Hi Kai, thanks for picking this up! `--active` does filter the JSON output correctly with your change. One problem I found in review: the JSON is now built from the text table's rows, so its format changes for everyone, even without `--active`. `"id": 1` becomes `"ID": "1"`, booleans and scopes become strings, and `user_id` is gone, so a script reading `.id` would get `null` with no error.
>
> I've added `e6b6518b` on top of yours. It filters the API tokens first and prints those, so `--active` works and the JSON format stays as it is on `main`. It also updates your test to expect that format and adds `--active` JSON tests for project tokens, group tokens, and no active tokens.
>
> The token tests pass locally, and the updated test and the new project and group tests fail without the extra commit. In the full unit suite one unrelated test fails, same on `main`. I haven't run the integration tests or tried it against a real GitLab server.
>
> I'll merge both commits once CI is green.
