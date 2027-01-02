# The recorder on pages people read and explore

`recorder-explore.mjs` finds every kind of control and mark on a page (buttons, tabs,
options, scrubbers, chart marks, canvas, images, tips, links), then uses each one by
mouse, keys or finger, and reads what each frame shows while it does.

```sh
LEAF=<checkout> $(bin/leaf _bun) --no-install --no-env-file --config=/dev/null \
  campaign/recorder/recorder-explore.mjs OUT --browser=firefox --route=mouse \
  [--per=2] [--only=REGEX] [--acts=hold,off,twice,drag,agent,then] [--budget=600] PAGE…
```

- `hold`: point 620 ms, press 650 ms, let go. `off`: press, move away, let go. `twice`.
  `drag`. `agent`: a reply and then a revision that lengthens a sentence above land while
  the button is down. `then`: the same after a press. By keys, each press is followed by
  Tab, to see where the keyboard went. Each page also gets one `select` act.
- `--per` is how many controls of one kind to use, `--budget` the seconds a page may take.
  What a budget leaves out is in the record's `left`, and what nothing reached in `skipped`.
- `in-page-explore.mjs` finds controls and reads the page. `judge-explore.mjs` turns the
  frames into findings: words that come and go (`passing`), a control that moves from
  under the pointer (`aim-moves-*`, `aim-lost`), focus lost, a scroll nobody made.
- A page that animates by itself (`rust-sort`) fills the list with its own motion.

`--rest=DIR` runs a page again on only the kinds of control that DIR's run of the same page
left for want of time. Those runs are saved as `*.rest.json`. Probes added for this sweep:
`notes` (Hide notes by touch), `scrub` (the sort film's slider on a phone) and `strip`
(picking a day on low-water's strip). `repaired-*.json` are probes run against a throwaway
copy of Leaf that holds the trial repairs.
