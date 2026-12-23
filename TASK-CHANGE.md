# A change to the task: one wrong frame, then hand it back tonight

This change is wanted on `main` tonight, as soon as it's right. So finish the replacement of `currentLocation.matches(":hover")` with `pointed()` if you haven't, and then fix this one fault. Everything else on the list below is a check, not a build.

**The fault.** With this branch, in Chromium, a new version that adds four paragraphs above the window paints one frame with the open margin card in the wrong place. 1440×900, page scrolled so the passage is at 300 px and its card at 259. In 20 runs of 20, one painted frame has the card at 8 px, and then it returns to 259. `main` does it in 0 of 20. The passage is at 300 in every painted frame, so only the card jumps, while someone may be typing a reply in it.

**What was read.** At the start of the bad frame `scrollTop` is 1843 and the passage is at 30. It was 1303 before, 1573 is right, and the text added is 270 px tall. So the page is moved by 270 twice and put back before paint. On `main` the same reading is 1573 with the passage at 300. The likely cause, not yet tested: the browser's own scroll anchoring makes the 270 correction and the restore makes it again; the card is placed while the passage reads 30 (its top would be -11, which is kept inside the window at 8); then the page is corrected and the card follows a frame later. It may be the same thing as your -235 px row.

**What to do.**

- Write the case as a browser test that reads the card's box at each animation frame and again just after its paint, and fails on your branch as it stands.
- Make the correction once. Don't place the card a second time, and don't add a wait: find which of the two corrections is wrong to make, and leave it out.
- Then rerun your table of six moves and the five Done tables, and say what changed in them.
- Give up nothing the table already holds. If the two can't both be had, stop and write down which you'd keep and why.

Send it back with `cloud done` as soon as these pass. Don't start anything else.

**The probe that found it** is on this branch now: `tests/journeys/test_probe_frames.py` (each frame's reading before and after its paint, as card top, passage top, scrollTop, scrollHeight) and `test_probe_writes.py` (every scroll write with its stack, so it names who makes the second correction; it hasn't run yet and may need a fix). Run `LF_TREE=hold uv run pytest -q -n 3 --run-main tests/journeys/test_probe_frames.py tests/journeys/test_probe_writes.py`; the readings go to `/tmp/lf-frames-hold-*.txt` and `/tmp/lf-writes-hold-*.txt`. Delete both files before you hand back; the test you write takes their place.
