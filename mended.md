# Mended: a page's file watch after a folder is replaced

Branch `claude/bun-mend3-watch`, from `abf9eed311`. The head adds only this report.

**Cause.** The watch feed kept a watch by its folder's path, and the watch stayed on
the folder that was removed.

**Mend** (`server/serving/page-inputs.ts`).

- `24261e2d47`: each watch records its folder's device, inode and creation time, and is
  set again when they differ. The page's parent folder is watched for the page's name.
- `c761811d0f`: Bun can drop a folder's making that follows its removal within 2 ms, as
  in `leaf page stamp --replace`. A path that is gone now sets the watches again too.
  In a stress run, 51 of 100 replacements went deaf before this commit and none after.

**Tests that failed before.** "tells an open tab of every save after the page's folders
are replaced" (`page-server.test.ts`); "hears a folder that is replaced when only its
removal is told" and "hears a folder that is replaced just before its watch is set"
(`page-inputs.test.ts`).

**Elsewhere.** No other watch in `server/` needed mending.

**Ran.** Every `folders.py` case, `folder_tab.py`, `--replace` ten times, a folder in
`page/`, and `data/`: each later edit is told. An idle server makes no more file calls,
and holds one more watch. `check:server`, `test:server` (615 pass, without root's
right to read any file), both pre-commit runs and 277 Python tests pass.

**Left.** Replacing a folder above the page's parent still goes unheard; today's server
hears it within 2 s. macOS wasn't run.
