# What a builder of a one-page widget finds out alone

Two requests, each played once on each arm by a fresh Claude Code session with that arm's
Leaf as its plugin. `requests/` holds each session's one file and its message, word for word;
keep formatters off it and off `pages/`. The report for an arm is the body of the commit
`cloud done: hc-widget-guide <arm>`.

Build an arm, then play both requests side by side:

```sh
uv run --frozen python -c "from pathlib import Path; from leaf_dev.arms import build_arm; build_arm('<commit>', Path('.tmp/widget-guide/<arm>'))"
uv run --frozen python dev/trial/widget-guide/play.py garden <arm> &
uv run --frozen python dev/trial/widget-guide/play.py rota <arm> &
```

On Linux it needs `bwrap` and `tmux`. When `handed.json` appears in
`.tmp/widget-guide/runs/<request>-<arm>/`, the page is up at the address it holds:

1. Read the page's markup and point `READ` and the selectors of `person_<request>.py` at it.
2. Rehearse on a copy of the page's directory. The copy keeps the page's port, so start it
   with `leaf server start COPY --lifetime persistent --port PORT`.
3. Run the script on the real page with `work`, then with `settle`.
4. Once the session is idle again, `touch finish` in that directory. That ends the session.
5. `keep_page.py` copies out the page as it was handed over, and `read.py` gives the
   counts, or each numbered block of the transcript that holds a word.

`.tmp/widget-guide/runs` holds transcripts and page keys, so push nothing from it as it is.
`found/` is what the person's script saw, and `pages/` the pages as they were handed over.
