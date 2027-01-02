# The second round's rig

Plays whole jobs at a person's pace while an agent answers and revises, and says what was
taken from the person. Run from a checkout where `dev/leaf-dev setup` has run:

```sh
bun() { $(bin/leaf _bun) --no-install --no-env-file --config=/dev/null --tsconfig-override=dev/tsconfig.json "$@"; }
S=campaign/recorder/runs/second
bun $S/play.mjs firefox OUT --only=^5-board --seed=1   # a job; the seed moves the agent's moments
bun $S/play.mjs webkit OUT --only=^1-plan --touch      # on a phone's size
bun $S/probes.mjs firefox OUT --only=^board --n=4      # one moment again and again, counted
bun $S/repairs.mjs firefox OUT --n=3                   # the first round's own cases
bun $S/hand.mjs school-trip firefox OUT                # by hand: write OUT/do.js, read OUT/done.txt
```

`LEAF=<checkout>` runs any of them against another checkout. `FILM=1` keeps every frame,
which `sheet.py` lays out.

- `jobs.mjs`: the twelve jobs. `pages/`: four pages of the rig's own.
- `person.mjs`: the hand, the agent, the film, and a ledger of every word sent and answer
  given, held against the page's log at the end.
- `watch.mjs`: what the page runs at each frame. `judge.mjs`: a change with no input of the
  person's before it is a finding.
- `records/`: each run's findings.

What it can't see: a change inside 700 ms of the person's own key or press counts as
theirs, so only the ledger or a step's own check catches it. A phone's words are selected
by script, and WebKit's finger only taps.
