[YOU]
Checked, thanks, and good that you flagged the part that moved. My decision: don't merge, send it back to the author. Dropping the key lists is a good aim, but charged cells and spin-polarized runs without lorbit crash (the second after VASP has already burned the hours), INCARs that ASE wrote itself can't be read back, numpy ints and None get refused, and tests were edited to fit the new behaviour. Finding 1 being fixed doesn't change that. Write the comment I'd post on the merge request: to the author, courteous, what has to change before it can go in and what is just nice to have, mention the magmom fix, which exists only as a local commit here, so they can't see it. Say what wasn't checked against real VASP. Don't post it anywhere, just give me the text.

[THE AGENT]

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
