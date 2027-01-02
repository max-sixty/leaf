# The recorder for widgets that take answers

`recorder-answers.mjs` presses, types and drags on a page's own controls, by mouse, keys
or a finger, and reports what changed and came back, what moved from under the press, and
where the keyboard was left. It runs on Bun, from a checkout where `dev/leaf-dev setup`
has run:

    bun campaign/recorder/recorder-answers.mjs developer/table --browser=firefox --route=mouse --out=DIR

- `--drafts` types into a draft instead, and presses Save and Discard as the agent acts.
- `--plant=words` or `--plant=move` plants a fault, which the run has to report.
- `sweep-answers.sh OUT JOBS page:browser:route...` runs many, and leaves finished ones.
- `show-answers.mjs FILES` lists findings; `count-answers.mjs DIR` counts them by cause.
- `hand-answers.mjs PAGE JOURNEY.mjs` serves a page to a journey of your own.

`runs/wider/` holds each run's JSON. A hollow mark in a listing is a finding to look at
before believing. In the files that don't end `.double`, mouse runs in Chromium and Firefox
may have pressed twice without telling the page it was a double click, so count double
presses from the `.double` files.

It can't see a fault that needs a second person, a real finger or on-screen keyboard, or
sound. Keys are aimed at each control by script, so a control no Tab reaches can look as if
it lost focus. A change shorter than a frame is missed.
