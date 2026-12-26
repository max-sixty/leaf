**Did anything that mattered go wrong today that didn't on last night's Leaf? No.** Five faults, all of which last night's Leaf (1469adb) has too.

Played by one person over 150 acts, 1 hour 10 minutes of clock time: a 17 file review and an eight step plan (Opus), a 5 file review (Sonnet), on `simonw/llm`. First half Chromium dark, second half Firefox light, 1440x900. Began on 8a8312a, updated to 09729e9.

**What the person would tell a colleague.** Every comment, approval and change of mind reached the right Claude once, and the code holds what I approved and nothing I held back. Watch for a comment that leaves its line though the line is still there, and for a question asked again that looks as if I had already answered it.

## Faults, worst first

| | What happens | Today 09729e9 | Last night 1469adb | Cause | Picture |
|---|---|---|---|---|---|
| 1 | The mouse rests on Approve; a version puts the same two options the other way round, side by side; the press records Ask for changes. Tried on pages of its own, didn't happen in the day. | 7 of 7 | 7 of 7, older | The place under a resting hand is kept by scrolling up or down only (`browser/runtime/readings/user-place.ts:331`), so a sideways move isn't undone, and the press isn't refused | swapped-under-the-hand.jpg |
| 2 | A comment on a line comes off it ("Earlier data") when an equal line elsewhere in the file is changed, removed or added, though its own line stands untouched. It says so plainly and never goes to a wrong line. | 5 of 5 | 4 of 4, older | A line's key holds only as many neighbours as it needs to be unique in that version (`packages/diff/widgets/diff-coordinates.ts:54-69`), so its key changes with the other line | off-its-line.jpg |
| 3 | A question Claude asks again draws the old answer as chosen, with no word that it is asked again. Claude had written "I've cleared your earlier answer". One press confirms, a second takes it back. | day's page 4 of 4 (8a8312a), 1 of 1 | 1 of 1, older | Meant: marking the whole question keeps the pick (`src/leaf/events.md:330`, `browser/registry.json:181`). What is missing is a visible word | asked-again.jpg |
| 4 | After `claude --resume` on the new Leaf, Claude goes on using the old copy's path. Leaf's note told it the server runs "not this one … restart it", and it put the page back on the old Leaf. Nothing was lost, and the page doesn't say. | 1 of 1 in the day, 2 of 2 by hand | 2 of 2 by hand, older | `server/agents/advice.ts:214` compares for "another", not "newer"; the words are at `server/records/findings.ts:945` | none |
| 5 | After `r` settles a thread, `t` goes to the page's first thread instead of the next, if a comment stands on something that holds all the files, such as the file list. | day's page 5 of 5 (8a8312a), 1 of 1 | 1 of 1, older | A stop whose place holds the user's counts as nearest (`browser/runtime/records/walks.ts:235,279`) | settle-then-t.jpg |

None is mended on `main` up to 309daa1 as far as the changed files show; I didn't run it. Steps are in notes.md.

## The three lists side by side

- **My list against what each Claude was handed**: 74 comments and replies, each in the log once; 43 answers to questions, 24 settled, 2 reopened by button and 1 by reply, all there, all picked up.
- **Against the code**: steps 2 to 5 done, one commit each; step 6 approved, withdrawn mid merge (undone, nothing committed), later approved in my own words for a new branch and done there only; step 8 held and nothing pushed. The condition on step 4 (leave one case out, set the order) was followed. Two "never mind"s, one 16 seconds after the request, left no trace in the code.
- I ran the tests: 1199 pass on `review-fixes`, 1631 on `review-fixes-merged`.

## The update and each restart

| | Half done | What the person saw | What came back | What Claude had |
|---|---|---|---|---|
| Terminal crashed by itself, 23:19 (tmux, not Leaf) | Opus trying plan steps | "Page offline"; a comment and an approval said "Not sent yet" for 2 minutes, until `--resume` | Both, once, 2 s after the resume | Both, answered in 9 s |
| Opus updated, 23:31, `/reload-plugins` | Steps 3 and 4; half a reply and half a line comment | "Leaf updated", the page reloaded by itself in seconds | Both drafts, place and caret | Each step committed once |
| `/clear`, 23:40, "carry on with the plan on the page" | Step 5 uncommitted, tests running | Plan offline up to 15 s; the review page 2 min 25 s, until Claude brought it back | A comment and the whole approval made meanwhile, once | Finished step 5 in one commit |
| Sonnet quit, updated, resumed, 23:42 | Half a line comment | Offline about 11 s | Words and caret | New comment answered; see fault 4 |
| Everything killed, 23:43:55, 2.5 s after a send | Half a reply; Opus testing | Browser's "Unable to connect" until each Claude was resumed (served within 2 s) and the tab reloaded | The comment and the half reply | The comment, and went on |
| Everything killed again, 23:51:15, under 1 s after a send, in the middle of a merge | Half a comment on words | The same | Both; the draft is named in the bar and under Threads | Saw the merge was cut off, finished it once |

## What held up

- About 40 line, range, file and word comments stood on the right line through up to 11 versions, or said their line had gone.
- Half typed words, a selection and the Threads panel scrolled to its middle all stayed as versions landed.
- Finding a thread by words or by file, searching a closed file, going on after leaving the search, and stepping through "11 changes since your last visit" all worked.

## What I didn't get to

- "The one I haven't answered" can't be searched for; only the dots and "Your turn" show it.
- Fault 1 in Firefox; fault 4 with a real older Claude session on last night's Leaf; anything on `main` after 09729e9.
