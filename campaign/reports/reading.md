completed $19.67 claude/task-4z5wwr

I swept all 23 pages by mouse and keys in Firefox, Chromium and WebKit, and by touch in Chromium and WebKit. That came to 7,474 acts, 2,350 of them with a reply and a new revision landing during the act. I found eight causes, A to H. A, B and C would interrupt someone at work; the others show mostly to someone looking, or to keyboard users. Nothing in Leaf is changed.

## Could the recorder see?

I planted both faults: changed words in `essay-playback` and a 20px move in `rust-sort`.

- **The move** was reported straight away, in Firefox and WebKit.
- **The words that change on press** were missed at first in Chromium and WebKit. After I added one new kind of finding ("passing"), all three browsers reported them.

Both plants are removed.

## Causes, most harmful first

I checked the 32 open issues through `gh api`, since `gh issue list` is refused here. None of these causes is filed. #13049 also reports a 443px move, but it is a different page and fault.

**A. In `rust-sort`, the introduction scrolls away while you read it.**
- **What happens:** the film starts by itself about 1.8s after opening, and the code pane follows it. This happens even with the pointer resting in the pane, and links leave from under it.
- **Count:** untouched, 4 of 4 opens in each browser. With the pointer resting in the pane, 2 of 2 in each. Pressing or dragging in the pane stops it.
- **Code:** `follow()` in `packages/default/widgets/lf-code.ts`, started by the autoplay in `lf-sort-film.js`.
- **Smallest repair:** `>` to `>=` in `follow()` (+1/−1), so the pane follows only after the reader has touched the film. Tried: 0 of 4 in each browser, and in Firefox, the one browser I checked, it still follows after Play.
- **Catch:** `tests/e2e/browser/pages/examples.spec.ts:158` expects following before any touch, so this is the maintainer's choice. The alternative is to drop autoplay, roughly −35 lines.

**B. Key hints flash while a button is held.**
- **What happens:** hold a question's Comment button, or a link inside a question, and the empty circles become "1 2 3" until release. The bottom bar swaps its words too. In a diff, holding a line number makes "/" appear on Find.
- **Count:** 6 of 6 in each browser on `heat-loss`, `incident-report` and `orders-store`. Also seen on `live-progress` and `review-a-fix`.
- **Code:** `shown` in `browser/runtime/dom/keyboard/shown-keys.ts` follows the pressed control before the press ends.
- **Smallest repair:** wait for the release (+7/−1). Tried: 0 of 6 in each browser. This one repair covers the circles, bottom bar and Find.
- **Catch:** in four Chromium test files, 58 tests passed and `gestures.spec.ts:169` failed, because it waits for the digit to appear mid-press.

**C. In `essay-playback`, picking a dot moves the dots.**
- **What happens:** the next dot you aim at has shifted.
- **Count at 1440px:** 2 of 7 picks in each browser, by 12 to 22px.
- **Count at phone width:** 7 of 7 in WebKit and Chromium and 6 of 7 in Firefox, by up to 373px.
- **Code:** `#playback-stage` in `playback.css` reserves 350px, and the tallest step needs about 372px with this machine's fonts.
- **Smallest repair:** a taller `min-height` (+1/−1; I tried 413px) gives 0 of 7 on desktop. The phone needs the dots above the stage, a few lines, which I haven't tried.

**D. Chart figures vanish while you press, and usually return on release.**
- **Count:** 5 of 5 marks that had figures, in each browser, on `heat-loss` and `incident-report`. On one of the five they did not return. The sweep also saw it on `live-progress` and `payment-retry`.
- **Status:** a recorded choice (#11988 and the comment in `lf-chart.ts`), so it is a fault only if the maintainer changes their mind. I tried no repair.

**E. Pressing the circle beside "Something else" takes the keyboard out of its field.**
- **What happens:** the field's hint and microphone blink off. If you let go elsewhere, the keyboard is left on nothing.
- **Count:** 12 of 12 in each browser.
- **Code and repair:** the circle in `packages/default/widgets/lf-options.ts` needs `keepsFocus` (+2/−1). Tried: 0 of 12 in each browser.

**F. A control that removes itself drops the keyboard.** Affects keyboard users only.
- **`data-explorer` filter chip:** 3 of 3 in each browser. The next Tab lands on "Ask the agent about these planets".
- **`low-water` "Hand over…":** 2 of 2 in each browser. The next Tab reaches "Change it".
- **Code and repair:** `lf-planet-explorer.js` and `lf-low-water.js`. Move the keyboard to a neighbour, a few lines in each. Not tried.

**G. Small moves where no room was kept.** None would stop anyone, and each needs its own repair of a line or so. I tried none.

| Where | What moves |
|---|---|
| Hide notes, by touch | The button leaves the finger by 80 to 130px: 4 of 4 in each browser, 0 of 4 by mouse (`lf-code`) |
| `rust-sort` at phone width | The controls jump 18px as the sentence above rewraps: 3 of 3 slider drags in Chromium, 0 of 3 in Firefox and WebKit |
| `rust-sort` speed button | 13px going from 4× to 1×, in all three browsers |
| `jpeg` quality slider | Its track changes 9px during a drag |
| Timeline labels | Widen 13 to 25px on each step |
| `low-water` | Picking a held day pushes what's below down 16px |
| `file-editor` "Where the file lives" | Jumps 298px as it opens |

**H. A held key doesn't hold back a revision, though a held button does.**
- **What happens:** if the page has no room to scroll, the control moves 18 to 69px.
- **Count:** 67 of 476 key acts with a revision landing. That includes a few moves the key itself caused, such as sliders.
- **Code:** `inHandAtom` in `browser/runtime/records/editor-sessions.ts` counts presses and drags only. I'd leave it, since people rarely hold a key that long.

One repair covers all of B. No other repair covers two causes.

## What held

- **Replies and revisions during a mouse or touch press:** 964 acts. None moved the control without the page scrolling to match.
- **Selections:** 127 made; the recorder reported 3 lost, all on `rust-sort`. Those were its own mis-aim at words that had already changed.
- **Typed words in "Something else"** through a reply and a revision: 0 of 3 lost in each browser.
- **A revision that lengthens text above** a pointed-at or focused control: it stays put wherever the page can scroll. `timeline-clock` and `file-tree` have no room, so it moves 23 to 42px there.
- **Edit pressed twice** never hit Discard: 0 of 3 in each browser.
- **Slider, playhead and trace-picture drags**, tabs, the media viewer, and press-then-move-off showed no fault beyond those above.
- **Deliberate:**
  - Escape returns the keyboard to the page.
  - Picking a day on `low-water`'s strip slides it 280 to 775px to centre that day, 7 of 7 in each browser. Another day often ends up under the pointer, but a double click still picks the right one.

## What the recorder still can't see

- About 350 control-and-browser pairs went unpressed for lack of time, against about 1,950 pressed. Most are on `payment-retry`, `pr-walkthrough` and `review-a-fix`.
- In WebKit, touch is tap only, with no held finger or finger drag. My phone-width checks of the dots and the sort slider used a mouse.
- It hasn't seen Safari, a real phone or a Mac's fonts, so the sizes in C and G may differ there. Copying to the clipboard is refused here.
- It can't tell a control's own result from a fault, so I judged each kind of finding on film.

## Where things are

- The recorder, its probes and every run are pushed to `playground-campaign`, in the `*-explore*` files under `campaign/recorder/` and in `campaign/recorder/runs/wider/explore/`.
- I left this session's own branch empty, since nothing here belongs in the repository.
- The archive `explore-faults.zip` holds stills for each cause, the planted faults and `repairs-tried.diff`. I made no clips.

The maintainer has three choices: whether `rust-sort` should follow its film before anyone touches it (A), whether digits should wait for the release (B), and whether chart figures should stay during a press (D). I'd say yes to waiting in both A and B, and leave D as it is.

Sent .tmp/cloud-agent/session_01EXE8AMERGLvnP5qbopmnae/tmp/claude-0/s/332960402555/scratchpad/explore-faults.zip

[exited with code 0]
