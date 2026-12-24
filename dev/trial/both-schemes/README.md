# Does a page come out dark for someone who keeps their browser dark?

Three requests, played by fresh Claude Code sessions on two arms of Leaf that differ only in
what `page-authoring.md` says about colour schemes. The report is the body of the commit
`cloud done: hc-both-schemes`. `requests/` holds each file and message word for word; keep
formatters off it and off `pages/`. A page's name is its request, arm and round.

```sh
uv run --frozen python -c "from pathlib import Path; from leaf_dev.arms import build_arm; build_arm('<commit>', Path('.tmp/both-schemes/<arm>').resolve())"
uv run --frozen python dev/trial/both-schemes/play.py takings <arm> 1
```

When `handed.json` appears in `.tmp/both-schemes/runs/<name>/`, run `look.py` on the address
it holds, then `touch finish` there, which ends the session. `panel.py` comments on the
page, so run it on a copy. `keep_page.py` copies out the source as handed over,
`keep_pictures.py` fills `found/` and `pictures/`, `css.py` counts the CSS, and `read.py`
gives the times and dollars, or the lines of the transcript that hold a word.

`.tmp/both-schemes/runs` holds transcripts and page keys, so push nothing from it as it is.
