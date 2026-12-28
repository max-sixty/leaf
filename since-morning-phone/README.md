# What changed in Leaf's widgets on a phone, 9798e78019 to 75cfa54

Playwright's WebKit as an iPhone 14, 390 by 664 upright and 750 by 340 on its side, with
touch and an on-screen keyboard 290 px (upright) or 160 px (sideways) tall.

The scripts expect one folder, `$LEAFS`, holding a worktree of each version (`old`, `new`),
set up with `leaf-dev setup`; Bun 1.5 under `bun/`; `fonts.conf`, a copy of
`tests/fonts.conf`; and these scripts in `drive/`.

| Fault | Run it | Picture |
| --- | --- | --- |
| Sideways, a reply hides the message it answers | `node measure.mjs sidereply side 3 old new` | `pictures/reply-sideways.png` |
| Sideways, a thread doesn't open after a send | `node card.mjs vanish side 3 old new`, and `vanishshot` | `pictures/thread-gone-after-send.png` |
| The offer of a newer page covers the words a thread is about | `node pill.mjs 3 old new` | `pictures/offer-over-words.png` |
| Saving a letter drawn afresh loses its focus | `node focus.mjs lettersave up 3 old new` | none, since nothing on screen shows it |

`step.sh` and `step-letter.sh` are what `git bisect run` ran for the second and the
fourth. `node run.mjs NAME... --times=2` plays any journey in `s-*.mjs` on both versions
and prints only what differs every time.
