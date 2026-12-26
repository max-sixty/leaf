[YOU]
Review the change on this branch against master. I have to decide today whether to merge it. Use Leaf.

[THE AGENT]
The patch is up now, without a verdict yet: <link to the page>

[THE AGENT]
I recommend not merging this branch yet. The review is ready: <link to the page>

The worst problem is silent: whole-number `magmom` lists are written for the wrong atoms, or as zeros. Charged cells, spin-polarized runs without `lorbit`, and reading many common INCAR files now crash. The branch's tests pass, but seven of `master`'s VASP tests fail against its code, and the branch edits all seven.

VASP isn't installed here, so 22 tests were skipped and nothing ran against real VASP. I haven't changed anything in the repository. The page asks whether to send the branch back (my recommendation), have me fix it, or merge it as is.
