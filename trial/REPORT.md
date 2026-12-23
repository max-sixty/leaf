# Where a thread opens on a phone

Tried at 390×844 with touch in Chromium and Playwright's WebKit; 504px show with the
keyboard up. "Clear" means the whole subject shows. Send and answer were tried with the
keyboard up, not at every place under every candidate.

| | Today | A: the end its subject isn't in | B: top | C: foot | D: dragged |
|---|---|---|---|---|---|
| Very top of the page | clear | clear | clear, but only 208–263px of thread, over the page's switch | clear | clear |
| Chart's lowest point | clear | clear | clear | clear | clear |
| Midway | clear | clear | clear | clear | clear |
| Last passage | **covered** | clear | clear | **covered**; the head line quotes it | **covered** at the foot, clear once dragged up |
| Keyboard up | **none in view** | clear | clear | last passage covered, the rest clear | as C at the foot, as B at the top |
| Page moves on open | up to 230px | 0 here | 0 here | 175–210px for the chart and midway | as C at the foot |
| on keyboard up | 0 | 40–240px, back when it goes | 0–240px, back | 40–340px, back | 40–340px, back |
| on send, answer | 0 | 0 | 0 | 0 | 0 |
| on close | stays where opening moved it | back to where it was | back | back | back |
| Reply box, typed words | above the keyboard, in view | same | same | same | same |
| Lines only it needs | | about 15 | 1 | about 30 | about 75 |

- The thread grows downward by up to 15px under A and B while a long reply is typed.
- With the keyboard up, C and D (at the foot) leave 208–252px of thread, mostly the reply box.
- Leaf's bar is the thread's own foot, so at the top it goes up with the thread and
  comes back on close. A covers the page's switch only when the page is at its start.
- Playwright can't pan iPhone Safari's window behind the keyboard, so the last passage
  with the keyboard up is known only from Chromium, where the window shrinks.
- Pictures of every place are in `trial/pictures/` (Chromium; `-keyboard` is keyboard up).

**Code.** 332 lines added and 8 removed, without the switch (`trial-switch.ts`, 14 lines,
and one field in `thread.ts`). About 210 are shared by all four: they keep the subject
in view and put the page back. One other module reads new state: `box-motion.ts` asks
`atTop()`, which joins its existing "grows downward" reading. D also remembers an end,
in memory only, so a reload starts at the foot.

**I'd take A.** It is the only one that kept every subject clear with a useful height of
thread at all four places, and it moved the page only for the keyboard. Its cost is that
the thread and Leaf's bar can open at either end, so a person looks before reaching; B
avoids that but squeezes a thread at the page's start, and C and D can't clear the last
passage from the foot without the page scrolling past its end. No E seemed better.

**Serve it to a phone**, from a checkout of this branch. NAME is a name or address of
this machine that the phone can reach:

    uv run --frozen leaf-dev setup
    uv run leaf-dev preview --source trial/thread-place.html --slot phone   # Ctrl-C once it prints a URL
    bin/leaf server start --lifetime persistent --host NAME .tmp/previews/phone   # open its `url` on the phone
    bin/leaf server stop .tmp/previews/phone   # when done
