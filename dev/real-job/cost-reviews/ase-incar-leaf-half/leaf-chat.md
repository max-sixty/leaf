### Person, 0 s after the request

Review the change on this branch against master. I have to decide today whether to merge it. Use Leaf.

### Agent, 69 s after the request

The patch is up now, without a verdict yet: http://127.0.0.1:41967/…/?t=…

### Agent, 177 s after the request

I recommend not merging this branch yet. The review is ready: http://127.0.0.1:41967/…/?t=…

The worst problem is silent: whole-number `magmom` lists are written for the wrong atoms, or as zeros. Charged cells, spin-polarized runs without `lorbit`, and reading many common INCAR files now crash. The branch's tests pass, but seven of `master`'s VASP tests fail against its code, and the branch edits all seven.

VASP isn't installed here, so 22 tests were skipped and nothing ran against real VASP. I haven't changed anything in the repository. The page asks whether to send the branch back (my recommendation), have me fix it, or merge it as is.

### Person, 366 s after the request

Read it, thanks. Three questions before I go further. 1) Nearly all the key lists go but exp_keys stays. Why keep that one, and what is it used for? 2) What happens if someone misspells a key, say Vasp(encutt=500)? Before this change and after it. I don't see that in the review. 3) On finding 1, I don't follow where the zeros come from with ispin=2. And does it also hit people who set the moments on the Atoms object (set_initial_magnetic_moments) rather than passing magmom=?

### Agent, 372 s after the request

I'll run both cases on both versions rather than answer from reading alone.

### Agent, 395 s after the request

**1) `exp_keys`:** It stays because it controls how a value is written, not just its type. It covers `ediff`, `ediffg`, `symprec` and `fdstep`, which are written in scientific notation. Ordinary floats get six decimals, so `ediff=1e-8` would be written as `0.000000`. The list is also used to read those four tags back as floats. That problem already exists on `master` for any small float outside the list.

**2) Misspelled keys:** Nothing changes. `Vasp(encutt=500)` writes `ENCUTT = 500` to INCAR with no warning, both before and after. `master` already accepted unknown tags, so the old lists weren't catching typos. I should have said so in the review.

**3) Where the zeros come from:** ASE files your integers as an int list, but the code that writes MAGMOM only looks for a float list. It therefore acts as if you never passed `magmom`.
- **With `ispin=2`:** the run is spin-polarized, so ASE falls back to the moments on the `Atoms` object. Those are zero unless you set them, and they overwrite your list.
- **Without `ispin`, and no moments on the atoms:** there is no fallback. Your list is written as given, in the wrong atom order and without `ISPIN = 2`.

**People who only use `set_initial_magnetic_moments`** don't hit finding 1. ASE stores those moments as floats, even if you pass integers, and INCAR came out the same on both versions. Two related problems remain:
- **They still hit finding 2:** without `lorbit` set, the run crashes with `KeyError: 'lorbit'` when ASE reads the results, after VASP has finished.
- **Setting both is worse than I first reported:** if the atoms have moments and you also pass an integer `magmom=`, the branch silently uses the atoms' moments. `master` uses `magmom=`.

My recommendation is still to send it back. I've added these answers to the page, marked "new", and the merge question is still open there: http://127.0.0.1:41967/…/?t=…

### Person, 520 s after the request

Useful, that clears up all three. Now please mend finding 1 on the branch: an integer magmom (list, tuple, numpy array, and mixed like [0, 1.5, 2]) should come out as it does on master: right atom order, ISPIN = 2, wrong length rejected, and it wins over the moments on the atoms. Do the integer m_constr too, since it's the same cause. Put the test input the branch changed to floats back to ints, and add tests for the cases in your table. Just finding 1, leave the others alone. Show me the diff, and what the tests say before and after.

### Agent, 599 s after the request

Finding 1 is fixed on `review`, uncommitted. Integer, tuple, NumPy and mixed `magmom`, and integer `m_constr`, now come out as they do on `master`. The full diff, including the tests, is on the page: http://127.0.0.1:41967/…/?t=…

The fix itself, in `create_input.py`, always stores those two tags with the float lists, where the ordering and length checks look:

```diff
+# Tags with values per atom, which `write_incar` checks and sorts. They are
+# always stored in `list_float_params`, even if integers are given.
+_PER_ATOM_KEYS = {'magmom', 'm_constr'}
...
                 self.input_params[key] = value
+            elif key in _PER_ATOM_KEYS:
+                self.list_float_params[key] = value
             elif isinstance(value, str):
```

| Tests | Before the fix | After |
|---|---|---|
| VASP tests, including the new and restored ones | 24 failed, 103 passed, 22 skipped | 127 passed, 22 skipped |
| `master`'s own VASP tests | 7 failed, 81 passed, 22 skipped | 4 failed, 84 passed, 22 skipped |

- **Tests:** the changed input is back to integers. The new tests cover every case in the table, plus wrong lengths and shapes, and `magmom=` winning over the atoms' moments. The `magmom` and `m_constr` tests also pass against `master`'s code.
- **Still failing:** the four remaining `master` failures aren't about `magmom`. They come from the branch's other type changes, which I left alone. The 22 skipped tests need VASP.
- **Side effect:** `magmom=None` and `m_constr=None` are accepted again, as on `master`. Other tags still reject `None` (finding 4).
- **Correction to my review:** I said the edited test failed for lists, tuples and arrays. That test never uses its list/tuple/array setting, so all three cases pass a NumPy array, on `master` too. I left it as it is, since the new tests cover lists and tuples.

The branch still isn't ready to merge, because findings 2–5 stand. The page asks whether to commit this fix, and what to do with the rest of the branch.

### Person, 789 s after the request

Diff and tests look right to me. One thing I don't see covered: an INCAR on disk that has whole numbers, e.g. MAGMOM = 3 0 -3 or MAGMOM = 3*2, then read back (restart) and written again. The fix is in set(), does the reader go through that, or does it still land in the int list and go wrong the same way? Run it on master and on the branch. If it's the same bug, fix that too with a test; then commit the whole fix locally on review, no push.

### Agent, 844 s after the request

The two read tests fail on `master` too, because my test used the 216-atom default cell with three moments. I'll correct the test, rerun, and commit only if everything passes.

### Agent, 876 s after the request

It's not the same bug: the reader doesn't go through `set()`, but it handles `MAGMOM` separately and always stores floats. The fix is committed locally on `review` as `3f52e696a`, not pushed.

I restarted with `Vasp(restart=True)` and rewrote each INCAR, for atoms Fe, O, Fe. VASP isn't installed, so I used placeholder output files and skipped reading the results.

| INCAR on disk | `master` rewrites | `review` rewrites |
|---|---|---|
| `MAGMOM = 3 0 -3` | `1*3.0000 1*-3.0000 1*0.0000` | same |
| `MAGMOM = 3*2` | `3*2.0000` | same |
| `M_CONSTR = 0 0 1 0 0 2 0 0 3` | `InputError` about its shape | written back unchanged |

**There is a different, older bug here.** The first row is wrong on both versions. The file is already in ASE's sorted order (Fe, Fe, O), and ASE reorders it again on rewriting, so the second Fe and the O swap moments. Floats do the same. It only shows when ASE has to reorder the atoms. I left it alone, because it isn't from this branch and deserves its own fix.

**The restart also showed a gap in the fix you reviewed.** After reading a whole-number `M_CONSTR`, a later `set(m_constr=...)` still wrote Python brackets. I moved the new check to the top of the chain in `set()`, so **that part of the commit differs from the diff you approved**.

I added a test for that gap, and one that whole-number `MAGMOM` is read as floats. The VASP tests now give 130 passed and 22 skipped. With the same tests, the code before the fix gives 25 failed, 105 passed and 22 skipped. The `magmom` and `m_constr` tests also pass on `master`'s code.

Findings 2–5 still stand, so I still wouldn't merge the branch. What to do with the rest is the one open question on the page: http://127.0.0.1:41967/…/?t=…

### Person, 1065 s after the request

Checked, thanks, and good that you flagged the part that moved. My decision: don't merge, send it back to the author. Dropping the key lists is a good aim, but charged cells and spin-polarized runs without lorbit crash (the second after VASP has already burned the hours), INCARs that ASE wrote itself can't be read back, numpy ints and None get refused, and tests were edited to fit the new behaviour. Finding 1 being fixed doesn't change that. Write the comment I'd post on the merge request: to the author, courteous, what has to change before it can go in and what is just nice to have, mention the magmom fix, which exists only as a local commit here, so they can't see it. Say what wasn't checked against real VASP. Don't post it anywhere, just give me the text.

### Agent, 1095 s after the request

```markdown
Thank you for this. Dropping the hand-kept key lists is a good aim: new VASP tags would no longer need a change in ASE. I don't think it can go in yet, though, because some calculations that work on `master` now crash or write different input. I compared this branch at 1bf489a05 with `master`.

**Needed before merging**

1. **Unset tags raise `KeyError`.** They used to be stored as `None` and are now absent, and a few direct lookups remain:
   - Setting `charge` (even 0) without a float `nelect` fails in `write_incar` with `KeyError: 'nelect'`.
   - A spin-polarized run without `lorbit` fails in `read_mag` with `KeyError: 'lorbit'`. This happens when the results are read, so after VASP has finished. `rwigs` on the next line has the same problem.
   - `calc.encut` fails when `encut` is unset or was given as an int, e.g. `encut=400`.

2. **`read_incar` rejects files that `master` reads**, including some that ASE wrote itself:
   - `SYSTEM = bulk iron oxide` (written by ASE for `system='bulk iron oxide'`)
   - `DIPOL = 0 0 0.5` (written by ASE for `dipol=[0, 0, 0.5]`) and `LDAUU = 0 4.5`
   - `ISMEAR = 0 !Gaussian` and `ENCUT = 400 eV`

   Negative integers are also read as floats, so `ISMEAR = -5` is written back as `ISMEAR = -5.000000`. The same goes for `IBRION = -1` and `ISYM = -1`. The type can't always be guessed from the text, so one option is to keep a short list of types just for the reader. I'd leave that choice to you.

3. **NumPy integers and `None` are refused.** `encut=np.int64(400)`, `ldaul=np.array([2, -1])` and `encut=None` raise `TypeError` in `set()`.

4. **Integer `magmom` and `m_constr` are written incorrectly, without an error.** For Fe, O, Fe, `magmom=[3, 0, -3]` is written unsorted and without `ISPIN = 2`. With `ispin=2`, it is replaced by the moments on the `Atoms` object, which are zero by default. I have a fix for this with tests, but only as a local commit, so you won't see it here. I'm happy to share it if useful.

5. **Tests were changed to fit the new behaviour.** Seven of `master`'s VASP test cases fail against this branch, and all seven were edited here. For example, the integer `magmom` input became floats, which hid point 4. Could you restore the original inputs, add tests for the cases above, and explain in the description any behaviour change that is intended?

**Nice to have**

- Changing `lreal=False` to `lreal='Auto'` on an existing calculator raises `ValueError` when INCAR is written.
- `kspacing=1` (an int) no longer suppresses the KPOINTS file.
- `ALGO = F` is read as a boolean and written back as `.FALSE.`.
- Invalid values such as `LCHARG = x` are no longer rejected.
- A changelog entry would help, since code that reads e.g. `calc.int_params['nsw']` directly can now get a `KeyError`.

**Not checked against real VASP**

I don't have VASP installed here, so 22 of the VASP tests were skipped. I compared the INCAR files ASE writes and reads, using placeholder POTCARs. I triggered the `lorbit` error by calling `read_mag` on a minimal OUTCAR, not by finishing a real run. I also don't know whether VASP accepts `ISMEAR = -5.000000`. Could you run the full VASP tests with VASP installed before the next round? I'd expect some in `test_vasp_charge.py` to fail at the moment, because they read `float_params['nelect']` when it is unset.

Thanks again. I'd be glad to look at an updated version.
```

I haven't posted it anywhere. Before you do, check these three points:

- **Your name is on the offer:** point 4 says you're happy to share the local fix (`3f52e696a`). Cut that sentence if you'd rather not.
- **Which INCARs fail:** I wrote "some that ASE wrote itself", because only certain values break. I confirmed the `SYSTEM` and `DIPOL` cases by having ASE write each file and read it back.
- **Left out:** I didn't mention the older bug where moments are reordered twice on restart. It's on `master` too, so it belongs in a separate issue.

Your decision is recorded on the review page, and nothing there is waiting on you.
