# What every player does

## Get ready

Check out the commit your brief names, or `origin/main`, in a detached worktree, and run
`uv run --frozen leaf-dev setup` there. The browsers run from that copy, and so does Leaf
unless your reference installs it another way. Your own branch holds only what you push.

Start each `claude` in `tmux`, from a folder outside every Leaf checkout, so that it
doesn't load the instructions for developing Leaf. `notes/cloud-machine.md` says how to
keep it apart from your own session.

## Open a window

The browser tool that ships with Playwright keeps a window open between commands. In the
detached worktree:

```bash
window() { node node_modules/playwright/cli.js cli -s="$1" "${@:2}"; }
window laptop open "<page link>" --config .claude/skills/play-users/window.json --persistent --idle-timeout 0
window laptop press c
window laptop type "Which of these"
window laptop screenshot --type jpeg --filename <picture>
```

- The name is one device, and opening it again finds what its browser kept. Add
  `--browser firefox` or `--device "iPhone 15"` for another.
- A command prints where it saved an outline of the page. Judge what the person saw from
  a picture instead, since the outline also holds words that only a screen reader gets.
- A capital needs its Shift, as in `press "Shift+A"`.
- `click` is a mouse press, on a phone too. A finger's is
  `run-code 'page => page.touchscreen.tap(200, 340)'`.
- `run-code 'page => page.close({ runBeforeUnload: true })'` closes the page as a person
  does, so that it can ask about unsaved words. `dialog-accept` answers it.
- `--help` lists the rest, such as tabs, going offline, color schemes and forced colors,
  and `run-code` takes any Playwright code.

Act only as a hand would, by pointer, keyboard and touch. A value set, a scroll or a
press made by code inside the page can cause faults that nobody would meet. In a script of
your own, call `stand_for_person(context)` (`dev/leaf_dev/browser.py`) before the first
page opens, or Leaf treats the browser as an agent's.

## Push what you find

Everything you push is public. Use invented data, or work published for reuse. Keep home
paths, account names, credentials, logs, transcripts, links to your own session and page
links with their key (`?t=`) out of text and pictures, terminals above all. That holds
where your session's own instructions add a link to each commit. Pictures are
JPEG, under 8 MB in all. Push at least every 20 minutes, open no pull request, and never
force-push.

Where a reference asks for a commit per fault, its body holds the steps, what the person
saw and expected, how often in how many tries, the browser and window size, and the
picture's path:

- `lost: <what the person sees>` for lost words, answers, comments or place, pushed
  before you look for the cause.
- `fault: <what the person sees>` for the rest.
- `lost, withdrawn: …` when a later try shows that your own script caused it. The report
  corrects any other count or detail that changed.

If someone could do or reach what they shouldn't, push only "one finding to pass on in
private", and give its details in your last message.

Fix nothing. For each fault, read the code for its cause, with file and line, and look on
`origin/main` for a fix that has landed since. Then end with a report, both as your last
commit's body and as your last message.
