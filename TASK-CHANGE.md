# One more case for the same change, after the typing table

**First, send what you have on the question you were asked.** As soon as the table for `main`, the branch and your change is measured in the three browsers, commit it as `HOLD.md` on your branch and push, before the rest. Another agent is waiting for that table and the diff tonight.

**Then this case.** After a pick, a new version made a patch above the pressed option longer. `restorePlace` ran before the patch had drawn its new lines, found the option in view at 459 px, and left it. The patch then drew, and the option went to 979 px in a 900 px window: 557 px from where the person pressed it, out of sight. `launch/still-after-pick` does the same as `main` here.

To replay it, no agent needed: fetch `claude/cloud-machine-setup-7c7042` (commit `574f9a6321`), then

    RUNS=dev/trial/after-the-work/moves python dev/trial/after-the-work/moves.py TREE OUT s2-i18n-b

`TREE` is a checkout of the branch to test, with its own `.venv`. The page, its two versions and its log are in `dev/trial/after-the-work/moves/s2-i18n-b`, and `pictures/still-moves-557-with-10910.jpg` shows it.

The patch is one case. Any widget that draws after the version arrives, above where the person is, does it: a chart, a picture without a size, a sample, highlighted code. So look for what already says that a version has finished drawing (`browser/runtime/startup/readiness*`, what a widget reports as drawn, what the arrival record waits for), and have the place kept until then, rather than adding a wait of your own or a rule about patches. Two shapes to weigh: put the reader back once, after the last late drawing; or put them back at once, as now, and again as each later drawing above them lands. Someone who scrolls, presses or types in between has moved on: their new place wins, and nothing pulls them back.

Say what each shape costs in code and what a person sees between the version and the last drawing. If the browser's own scroll anchoring could do it, say why it doesn't here.

**Prove it** with a test that fails on `launch/still-after-pick`: a control in use, and a widget above it that draws late and taller. Add someone scrolling before the late drawing, who must stay where they scrolled. Then replay all six runs in `dev/trial/after-the-work/moves/replays.jsonl` where their pages are on that branch, and give the move and how much of the option shows, before and after, beside the numbers there. Drop nothing from `dev/trial` into your branch.

If the late case needs more than a small addition to the change you have, stop, send the first part finished, and describe the second in your last commit's message.

**Your table has arrived and is what was needed. One replay more.** The same branch has since gained `moves/done.jsonl` (fetch it again): five recorded tables in which someone presses Done at the foot and the save makes the table taller. Four behave the same on `main` and `launch/still-after-pick`. In `xt2-j`, `main` keeps Done where it was with its result under it, and `launch/still-after-pick` sends Done down 110 px, behind Leaf's panel, with the result below the window (`pictures/done-leaves-with-10910.jpg`). Your change should hold Done, since it's the control in use. Replay all five and say whether the result is in view after each.
