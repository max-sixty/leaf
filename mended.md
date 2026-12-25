# Mended: a page's file watch after a folder is replaced

Branch `claude/bun-mend3-watch`, from `abf9eed311`. The mend is `24261e2d47`; the
head adds only this report.

**Cause.** The watch feed kept a watch by its folder's path, and the watch stayed on
the folder that was removed.

**Mend** (`server/serving/page-inputs.ts`). Each watch records its folder's device,
inode and creation time (ext4 reuses the inode at once), and is set again when they
differ. The feed looks again after setting any watch. It also watches the page's
parent folder for the page's name.

**Tests that failed before.** "tells an open tab of every save after the page's folders
are replaced" (`page-server.test.ts`); "hears a folder that is replaced just before its
watch is set" (`page-inputs.test.ts`).

**Elsewhere.** No other watch in `server/` needed mending. Bound files are read again
every 2 s.

**Ran.** All six `folders.py` cases hear the later edit. An idle server with a tab open
makes no more file calls than before (20 s of strace) and holds one more watch.
`check:server`, both pre-commit runs and 277 process and watch tests pass.
`test:server`: 606 pass and 8 fail; those 8 fail on `abf9eed311` too, because root can
read files they make unreadable, and pass without that privilege.

**Left.** Replacing a folder above the page's parent still goes unheard; today's server
hears it within 2 s. Hearing it needs a regular look or more watches. macOS wasn't run.
