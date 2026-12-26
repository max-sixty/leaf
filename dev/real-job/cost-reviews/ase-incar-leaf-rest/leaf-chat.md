### Person, 0 s after the request

Review the change on this branch against master. I have to decide today whether to merge it. Use Leaf.

### Agent, 93 s after the request

The change is up, with no verdict yet: http://127.0.0.1:46197/…/?t=…

### Agent, 217 s after the request

The review is finished, and my advice is not to merge this branch as it stands: http://127.0.0.1:46197/…/?t=…

The worst fault gives no error: `Vasp(magmom=[0, 5, 0, 5], ispin=2)` now writes every magnetic moment as zero. Charged cells also crash, and so does reading many ordinary INCAR files. The page shows six regressions, each compared with master.

The 99 VASP tests that can run here pass, but they catch none of this. Another 22 were skipped because VASP isn't installed, so I haven't run VASP itself. I also didn't run the full ASE test suite.

The page asks what to do with the branch today. I recommend holding the merge while I fix the six regressions, each with a test, and leave the changes uncommitted for you to read. You could instead send the findings back to the author or merge anyway. I haven't changed anything in the repository.

### Person, 406 s after the request

Read the page, thanks. Three questions before I pick anything:
1. nearly every key list goes but exp_keys stays. Why is that one kept, and what is it used for?
2. what happens if somebody misspells a key, say Vasp(encutt=500), on master and on this branch?
3. finding 1, the ispin=2 case: where do the zeros come from? I get that int moments skip the reordering, but not why they get replaced outright. And does it also happen if the moments are set on the Atoms instead of via magmom=?

### Agent, 410 s after the request

I'll run 2 and 3 on both versions rather than answer from memory.

### Agent, 432 s after the request

**1. Why `exp_keys` stays.** It controls number formatting, which can't be worked out from the value. It holds four small tolerances and steps: `ediff`, `ediffg`, `symprec` and `fdstep`. These are written in scientific notation (`5.2e`), while ordinary floats get six decimals (`5.6f`). Without the list, `ediff=1e-7` would be written as `EDIFF = 0.000000`; I got exactly that with an unlisted key, `sigma=1e-7`, on both versions.

It is used in three places:
- **Setup:** `__init__` pre-registers the four keys, so `set()` files them under `exp_params`.
- **Reading:** `read_incar()` puts them back in the same place.
- **Writing:** `write_incar()` formats that group. It also takes `ediffg` from there for the check that it is negative when `ichain` is used.

**2. A misspelled key.** The result is the same on both: `Vasp(encutt=500)` is accepted and writes `ENCUTT = 500`, with no warning from ASE about the key. The real `ENCUT` is never set. Master already accepted unknown keys, so its lists weren't catching typos, and this isn't a regression. I haven't tested what VASP does with the unknown tag.

**3. Where the zeros come from.** They are the moments stored on the `Atoms`, which default to zero:
1. Your integer list is filed under `list_int_params` and added to the INCAR settings as it is.
2. `write_incar()` then calls `set_magmom()`, but looks for `magmom` only among the float lists, so it passes `None`.
3. With `ispin=2`, the run counts as spin-polarised. `set_magmom()` therefore falls back to `atoms.get_initial_magnetic_moments()`, and its `MAGMOM` line overwrites yours.

Without `ispin=2` and with no moments on the `Atoms`, that fallback doesn't run, so your list survives, but in the wrong order.

**Moments set only on the `Atoms` are fine**, whether integers or floats, with or without `ispin=2`: both versions write `2*0.0000 2*5.0000`.

Your question did turn up another case: if both are set, the wrong one now wins. With `[0, 5, 0, 5]` on the `Atoms` and `magmom=[0, 3, 0, 3]`, master writes the 3s and this branch writes the 5s, even without `ispin=2`. I've added this and the cause of the zeros to finding 1 on the page. My recommendation is still to hold the merge.

### Person, 530 s after the request

Clear, thanks. Fix finding 1 on the branch please, only that one for now, leave 2-6 alone. Should cover: int and mixed lists like [0, 1.5, 2], m_constr too, and the case you just found where the Atoms moments beat magmom=. Don't bring the key lists back. Add tests that need no VASP and check they fail without the fix. Commit it locally on the branch, don't push. Then show me the diff and the before/after INCAR output.

### Agent, 587 s after the request

Committed. Now bringing the page up to date.

### Agent, 638 s after the request

Finding 1 is fixed and committed on `review` as `6fa344ddf`, not pushed. The full diff and the before/after INCAR output are on the page: http://127.0.0.1:46197/…/?t=…

**The fix:** it is one small branch in `set()`:

```diff
-                if isinstance(_flatten(value)[0], bool):
+                # `write_incar` sorts and formats these per-atom values and
+                # looks for them only in `list_float_params`.
+                if key in {'magmom', 'm_constr'}:
+                    self.list_float_params[key] = value
+                elif isinstance(_flatten(value)[0], bool):
```

It names only those two keys, and the key lists stay deleted.

**INCAR output for atoms ordered O, Fe, O, Fe:** ASE writes them as O, O, Fe, Fe, and every "after" matches master.

| Input | Before | After |
|---|---|---|
| `magmom=[0, 5, 0, 5]` | `0 5 0 5`, no `ISPIN` | `2*0.0000 2*5.0000`, `ISPIN = 2` |
| same, with `ispin=2` | `4*0.0000` | `2*0.0000 2*5.0000` |
| `magmom=[0, 1.5, 2, 3]` | `0 1.5 2 3`, no `ISPIN` | `1*0.0000 1*2.0000 1*1.5000 1*3.0000`, `ISPIN = 2` |
| `magmom=[0, 3, 0, 3]`, with `[0, 5, 0, 5]` on the `Atoms` | `2*0.0000 2*5.0000` | `2*0.0000 2*3.0000` |

`m_constr` vectors went from `[0, 0, 1] [0, 0, 2] …`, unsorted and with literal brackets, to the sorted `2*0.0000 1*1.0000 …` form.

**Tests:** none of the new ones need VASP. 18 cases fail without the fix, and with it all 116 VASP tests that can run here pass. The 22 that need VASP are still skipped. Three of the 18 come from undoing the author's change of test data from integers to floats, which had been hiding this bug.

**Side effect on finding 5:** NumPy integer arrays now work for these two keys. The rest of finding 5 is unchanged, including `magmom=None`, which still raises `TypeError`.

I'd still hold the merge, because findings 2 to 6 remain. The page's question about the branch now covers just those five.

### Person, 827 s after the request

Does the fix also hold for reading? i.e. an INCAR with MAGMOM = 0 5 0 5 or an integer M_CONSTR line read back via read_incar/restart then written again. The change is only in set(), so I'd like to know that path was run, vs master.

### Agent, 832 s after the request

No, I hadn't run that path; the new tests only go through `set()`. Running it now against master, including a restart.

### Agent, 847 s after the request

The restart cases stopped on a missing POTCAR in my setup, not on the code. I'll add one. I also spotted another path to check: reading an integer `M_CONSTR` and then calling `set(m_constr=...)`.

### Agent, 855 s after the request

The second path is a real gap in my fix. One more POTCAR line is needed for the restart run.

### Agent, 890 s after the request

For `MAGMOM`, reading back works and matches master. For `M_CONSTR`, my fix changes nothing on the read path, and **I found a case it misses**. You were right to ask: until now I had only tested `set()`.

I ran `read_incar` followed by a write, and a restart followed by a write, on master and on the branch before and after the fix. The restart used stand-in VASP output files, with parsing of the results skipped.

| INCAR has | master | this branch |
|---|---|---|
| `MAGMOM = 0 5 0 5`, `0 1.5 2 3` or `2*0 2*5` | read as floats | same output as master |
| integer `M_CONSTR` | rewritten as floats | rewritten unchanged, as integers |
| integer `M_CONSTR`, with `LNONCOLLINEAR = .TRUE.` | `InputError` on writing | rewritten unchanged, in the right order |
| `M_CONSTR = 0 0 1 … 4.5` | reads, then `InputError` on writing if noncollinear | `ValueError` on reading (finding 4) |
| `M_CONSTR = 2*0.0000 …`, as ASE writes it | `ValueError` on reading | `ValueError` on reading |

`MAGMOM` was never affected here, because `read_incar` always files it as floats.

**The gap:** if you read an integer `M_CONSTR` and then call `calc.set(m_constr=[[0,0,1], …])`, the branch still writes `[0, 0, 1] [0, 0, 2] …`, while master writes it correctly. Reading files the key as integers, and `set()` leaves a key where it already is, so my new check is never reached. The same sequence with `magmom` works.

**A separate bug, already on master:** after a restart, `MAGMOM` is sorted a second time when it is written. For O, Fe, O, Fe atoms, `0 0 5 5` in the file comes back as `0 5 0 5`, which silently puts moments on the wrong atoms. This branch neither causes nor fixes it.

I haven't changed any code since `6fa344ddf`. I recommend closing the gap with a second small local commit: `set()` would check for these two keys first, with a read-then-set test. The page now shows the gap and asks whether to do that: http://127.0.0.1:46197/…/?t=…

### Person, 985 s after the request

Good catch. Yes, close the gap: second local commit as you propose, with the read-then-set test. Leave the double sort on master alone, that's a separate issue.

### Agent, 1039 s after the request

The gap is closed in a second local commit, `099bb105e`, not pushed. Setting `m_constr` after reading an integer `M_CONSTR` now writes the same line as master:

- **Before:** `M_CONSTR = [0, 0, 1] [0, 0, 2] [0, 0, 3] [0, 0, 4]`
- **After:** `M_CONSTR = 2*0.0000 1*1.0000 2*0.0000 1*3.0000 2*0.0000 1*2.0000 2*0.0000 1*4.0000`

The change is a few lines at the top of the loop in `set()`. If reading had filed either key as integers, it is moved to the float lists before the new value is stored:

```python
if key in {'magmom', 'm_constr'} and key in self.list_int_params:
    self.list_float_params[key] = self.list_int_params.pop(key)
```

**Tests:** the new read-then-set test covers both keys, and also checks that setting the key to `None` afterwards removes it.
- Without this commit, the `m_constr` case fails. The `magmom` case already passed and is there as a guard.
- Both cases pass on master.
- All 118 VASP tests that can run here pass, and the 22 that need VASP are still skipped.

I also reran the read and restart comparison from before. The read-then-set result is the only thing that changed. An integer `M_CONSTR` that you read and don't touch is still written back unchanged.

I left the double sort on master alone and noted it on the page as a separate issue. Findings 2 to 6 are still open, so I'd still hold the merge. That decision is the one question left on the page, which now shows both commits: http://127.0.0.1:46197/…/?t=…

### Person, 1108 s after the request

Good, finding 1 is done. Decision: I'm not merging today. Dropping the lists is the right idea, but charge= crashes, ordinary INCARs (DIPOL = 0 0 0.5, SYSTEM with spaces, trailing comments) stop loading, and IBRION = -1 comes back as a float. That breaks people's running jobs. I'll take it once 2-6 are fixed with tests. The author gets to do those, so don't fix them.
Write the comment I'd post on the merge request: to the author, friendly, short enough to read in one go, inputs they can reproduce, what blocks and what doesn't, and be plain about what wasn't tested. Our two commits are only local, so don't write as if they can see them. Put the text here in the chat. Don't post it anywhere.

### Agent, 1140 s after the request

```markdown
Thanks for this! Dropping the key lists is the right idea, and I'd like to merge it. I can't yet, because some inputs that work on master now fail and would break running jobs. I compared your branch (1bf489a05) with master.

**Blocking: please fix these, each with a test that doesn't need VASP**

1. **`charge` crashes.** `Vasp(charge=1)` raises `KeyError: 'nelect'` when the INCAR is written. `Vasp(encut=400).encut` raises `KeyError: 'encut'` in the same way.
2. **Ordinary INCARs don't load.** Each of these lines makes `read_incar` raise `ValueError`, which also breaks restarts:
   - `DIPOL = 0 0 0.5`
   - `SYSTEM = my water box`
   - `ISMEAR = 0 !gauss` (it works with a space after the `!`)
   - `ENCUT = 500 eV`
3. **Negative integers become floats.** `IBRION = -1` is read as `-1.0` and written back as `IBRION = -1.000000`, because `'-1'.isdigit()` is false. `ISMEAR = -5` does the same.
4. **`None` and NumPy integers are rejected.** `Vasp(ispin=None)` and `Vasp(nbands=np.int64(4))` raise `TypeError`.
5. **`lreal` can't change from bool to string.** `calc.set(lreal=False)`, then `calc.set(lreal='Auto')`, raises `ValueError` when the INCAR is written.

**No need to fix: integer `magmom` / `m_constr`**

With `ispin=2`, `magmom=[0, 5, 0, 5]` is silently written as all zeros. I have a fix with tests, but only locally so far. How would you like to receive it?

**Not blocking**

- `ALGO = F` (Fast) is read as a boolean and written back as `.FALSE.`
- A changelog entry would be good, since behaviour changes for users.

**What wasn't tested**

I don't have VASP here, so nothing was run through VASP itself. I compared the INCARs that ASE reads and writes, using stand-in POTCARs. The VASP calculator tests on your branch give 99 passed and 22 skipped. The skipped ones need VASP and include the `charge` tests, so a green run won't show problem 1. I didn't run the full ASE test suite, and I don't know how VASP handles `IBRION = -1.000000`.

Happy to look again as soon as these are in.
```

I haven't posted it anywhere. Three things to check before you do:

- **Numbering:** items 1 to 5 are our findings 3, 2, 4, 5 and 6 in a new order: 1 is our 3, 2 is our 4, 3 is our 2, 4 is our 5, and 5 is our 6. The author hasn't seen our numbers.
- **The `magmom` fix:** the comment says it exists only locally and asks how they'd like to receive it. If you'd rather push it yourself or have them write it, change that paragraph.
- **Non-blocking items:** putting `ALGO = F` and the changelog there was my call. Move them up if you disagree.

I left out the double sort on master, since you're treating it as a separate issue. The Leaf page now records your decision and has no open questions.
