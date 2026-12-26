[YOU]
Decided: merge it. The diff against main is now just the filter on the API objects, so without --active the JSON path is what it was, and the format and [] cases are tested for all three kinds. The zip failure is on main too so it doesn't hold this up. I'll merge it myself through the MR, so leave local main alone. Write me the comment I'd post on the merge request: short, to the author, what was wrong, what 20406453 changes, what was and wasn't tested, and that I'm merging. Just give me the text, don't post it anywhere.

[THE AGENT]
`20406453` is only on your local `review` branch, so push it before you post this or merge.

```markdown
Thanks for this. The `--active` filter worked, but printing the table rows as JSON also changed the output for everyone, with or without `--active`: `"id": 1` became `"ID": "1"`, every value became a string, and `user_id` was dropped. That would have broken scripts that read this output.

I added 20406453 on top of your commit. It filters the GitLab token objects first, prints those as JSON, and builds the table from the same list. The JSON keeps the field names and types it has on main, and `--active` applies to user, group and project tokens.

**Tested:** for all three token kinds, `--active --output json` is checked for exact fields and types, and for `[]` when no token is active. These replace your JSON test case, which expected the renamed fields. The token command tests pass, and lint is clean on the changed package. In the rest of `internal/`, only `TestAcceptableZipFile` fails locally. It fails on main too, and this MR doesn't touch that code.

**Not tested:** a live GitLab instance, as the API responses are mocked. The JSON format without `--active` has no exact-format test either. It was compared with main by hand and matched.

I'm merging this.
```

I haven't posted it, and local `main` is untouched. The review page now records your decision and has no open questions.
