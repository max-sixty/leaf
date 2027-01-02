# The fault recorder

Uses every control of a page's playgrounds, by mouse, keyboard or finger, and reports the
small faults a person would meet: what changes and changes back, what moves from under
them, what covers or dims what they compare, and where their focus goes.

```sh
# One page. --touch and --viewport 390x844 for a phone.
FAULTS_ROUTE=mouse FAULTS_OUT=/tmp/faults FAULTS_TAG=course \
  dev/leaf-dev probe examples/course-page.html --browser firefox \
  --journey campaign/recorder/recorder.mjs
node campaign/recorder/show.mjs /tmp/faults/course.json      # ● sure, ○ unsure

# Every shipped playground and every page of campaign/made, then the counts.
node campaign/recorder/sweep.mjs /tmp/sweep --at=3 --only='firefox.mouse.desktop'
node campaign/recorder/sum.mjs /tmp/sweep --all
```

- `in_page.mjs` reads the page after each frame it draws. It keeps, for each element, the
  values it took and when: its own words, opacity, paint and, for a control, its box.
  It also follows what is under the pointer, what opens over the page, and focus.
- `recorder.mjs` drives the inputs and films the window with Playwright's screencast, so
  no screenshot stops the page. It waits for the page to fall still rather than for a
  fixed time. It puts away what an act opened, or loads the page again where it can't.
- `judge.mjs` says what is a fault. It has no browser in it and takes a record.
- `runs/` holds each run's JSON, and `runs/round-2/` that of the ten pages recorded after it.

`exam.mjs` ran the last check: the pages of `held/` and `exam/`, with presses of 620 ms and
with each press let go off its control (`FAULTS_HOLD`, `FAULTS_OFF`). `play-exam.mjs` keeps
one page open for an agent to use a step at a time, and `exam-steps/` holds the steps it was
sent. Its runs are in `runs/exam/`, and `campaign/reports/exam.md` says what they found.

Three narrower probes do what the recorder's one pass can't, each a `--journey` too, with
its settings in its header. Their round-3 readings are in `runs/round-3-probes/`.

- `pointing.mjs`: whether pointing alone moves the preset or ⓘ the pointer is on.
- `keep-focus.mjs`: whether repeated key presses, or a mouse press on a setting from inside
  the preview, leave focus on nothing.
- `info-then-press.mjs`: an ⓘ pressed and then its option, with the picture still open or
  still on its way. The recorder closes each picture first, which hides what that does.

A tap in WebKit can put back a scroll that the recorder's script made just before it, which
reads as the control moving by the distance of that scroll.

## What it says

A finding is **sure** where no page would want it: a setting's words that change and
change back in a press, the control moving from under the pointer, focus dropped by a key.
It is **unsure** where an author may have meant it, as with a preset's fade. It is
**unseen** where the film doesn't show it: a browser can report a place or an opacity it
never draws, as WebKit does in the middle of a transition.

Not reported: a preview that follows its setting, a control's own look while it is pressed,
what pointing shows until the pointer leaves, a scroll that brings a focused control into
view, and whatever moves with nobody touching the page.

## What it can't see

- What is inside a live sample's frame, which is another page, and what is in an SVG.
- A finger held down in WebKit, where Playwright has only a tap. Chromium's comes from
  its DevTools protocol and Firefox's from Playwright's private connection to it.
- The lists a `select` opens, and the browser's color, file and date pickers.
- A fault of less than about 50 ms in Firefox, whose film has 20 frames a second. The
  reading still has it, and it is reported as unseen.
