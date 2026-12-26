[YOU]
Review the change on this branch against master. I have to decide today whether to merge it. Use Leaf.

[THE AGENT]
The change is up to read, with no verdict yet: <link to the page>

I'm now testing it on both branches.

[THE AGENT]
The review is finished. I'm correcting two imprecise sentences at the top of the page before handing it over.

[THE AGENT]
**Don't merge this today.** Ordinary VASP inputs that work on `master` now crash or give wrong results. The review is on the page: <link to the page>

The worst problem gives no error: `magmom=[5, 0, -5, 0]` puts moments on the wrong atoms and leaves spin polarization off. The page covers three more blockers, some smaller regressions, and why the branch's own tests still pass.

There's no VASP binary here, so I compared both branches on the input files they write and read, and on a simulated run. The 22 skipped tests on each branch still need a run with real VASP.

The page asks what to do next. I recommend holding the merge and sending the findings to the author; if you pick that, I'll draft the comment for you to post. I haven't changed anything in the repository.
