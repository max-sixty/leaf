# Does Fleet say what is true?

Lives about a hundred agent sessions against one Fleet page and compares each thing the
page says with what happened. Scratch: it never merges.

    git worktree add --detach /root/ft/leaf <commit>      # the Leaf to try, clean
    (cd /root/ft/leaf && dev/leaf-dev setup)
    LEAF_TREE=/root/ft/leaf ./batch.sh /root/ft/A 8801 'permit*' 'error-*'

`batch.sh LAB PORT NAME...` makes a folder `LAB` with a home, a Claude Code config and a
state home of its own, lives the lives named (`*` at the end takes all that begin so), and
prints what was wrong or late. Give each run a fresh folder and port. Eight lives run at
once, and about 25 sessions fit in 15 GB.

- `model.mjs` stands in for Anthropic's API, so a real `claude` process does what a life's
  script says: a command, a question, a usage limit, a dropped connection. The `real-*`
  lives use the real model instead.
- `lab.mjs` starts the sessions in tmux, serves Fleet with a session holding it, and writes
  down all that a Fleet tab says each time it changes (`rail.jsonl`), on a desktop, on a
  phone, in a tab with the pointer resting on the Summary, and in a tab loaded anew.
- `lives.mjs` holds the lives. At each turn of its story a life writes what is true, and
  from what evidence, before Fleet is read (`truth.jsonl`).
- `judge.mjs LAB...` compares the two. `right` means right within 5 seconds and from then
  on, `late` means it came right later, and `wrong` means it never did while it was true.
- `clean.sh LAB...` ends whatever a broken run left.
- `CLAIMS.md` lists what Fleet can say, and what each word rests on.
- `tally.mjs LAB...` adds several labs up, each life counted once, from the last lab that
  lived it to its end.

`TAB=person node judge.mjs LAB` judges the tab whose pointer rests on the Summary, and
`TAB=touched` the tablet of `summary-touched`. Keep other work off the machine: twenty
sessions starting at once take 4 CPUs over a load of 100, and lateness measured then is the
machine's, not Fleet's.
