# Four reported faults, run again

`old` is `eb3e040ac6`, `new` is `24dc199e24`, `main` is `05f3160dab` (28 December). One
Playwright, 1.66.1: Chromium 161, Firefox 162, WebKit 27.2. 1500 × 950, except the phone:
iPhone 14 in WebKit, Pixel 7 in Chromium, and a window 390 wide in Firefox, which has no
phone to stand in for.

- `scripts/plays.mjs` plays each fault from its steps in words, on a page of my own.
- `scripts/run.mjs PLAY TREES ENGINES TRIES [OPTIONS]` runs one and prints its table.
  `TREES` is the folder that holds the worktrees by name.
- `tables/` holds each table with every try above it. In a tree's name, `c12340` is the
  change #12340 and `p12340` its parent, and `d12380` is the head of #12380.
- `traces/` holds what the page logged on copies of the worktrees with log lines put in.
