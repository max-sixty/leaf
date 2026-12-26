The session ended 147 s after the request (idle).

### In the chat, 145 s

`delpaths([["items", 0], ["items", 2]])` now deletes the two items you asked for: `[a, b, c, d]` gives `[b, d]`, where it used to give `[b, c]`. Nothing is committed.

**Cause:** `delpaths` looked up and deleted each path in turn. Removing item 0 moved everything after it down by one, so `["items", 2]` then pointed at what had been item 3.

**Fix:** it now finds the nodes for all the paths first, then deletes them, so the order of the paths no longer matters. If two paths point at the same item (such as `3` and `-1` in a four-item list), it is deleted only once. The change is in `pkg/yqlib/operator_path.go`, plus a small helper split out of `operator_delete.go`; `del` itself behaves as before.

**Tests:** I added eight scenarios. Six fail on the old code, and the other two pin behaviour that already worked. One of them also adds an example to the generated `path.md`.
- **Passing:** the unit and acceptance suites pass, as do the path and delete tests with the goccy decoder.
- **Lint:** it reports two `revive` issues, in `front_matter.go` and `write_in_place_handler.go`, which I didn't touch.
- **Spelling:** this check didn't run because `typos` isn't installed here.

**Compatibility risk: Low to Medium.** Results only change when one call passes several paths and an earlier deletion affects a later path. Scripts that worked around the bug will be affected:
- **Adjusted indices:** a script that passes `1` to mean the original item 2 will now delete item 1.
- **Repeated paths:** a script that repeats `["items", 0]` to remove the first two items will now remove only one.

**Related bug, not fixed:** `del(.items[0], .items[0])` still deletes two items, because `del` doesn't check for duplicates. The same de-duplication would probably fix it, but it changes a more widely used operator, so I left it for you to decide.
