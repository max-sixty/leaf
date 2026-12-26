### Person, 0 s after the request

Review the change on this branch against master. I have to decide today whether to merge it.

### Agent, 41 s after the request

The test suite passes, but reading the code turned up several likely regressions that it wouldn't catch. I'll run each one on both master and this branch.

### Agent, 62 s after the request

One of my probes (`read_mag`) used an invalid OUTCAR line on both sides, so I'll redo it. It runs after every calculation.

### Agent, 82 s after the request

**Don't merge this today.** The goal of dropping the hard-coded INCAR key lists is reasonable, but the branch breaks common VASP workflows, and some of them fail by silently writing wrong input.

The VASP tests pass (172 passed, 22 skipped), but most of the skips need a VASP binary, so they never ran here. I ran the same inputs through `master` and this branch, with pseudopotential lookup stubbed out. Everything below works on `master` and fails here.

## Blockers

**Silently wrong input**

1. **Integer `magmom` is mishandled** (`create_input.py:578`). It is stored as an integer list, but `write_incar` only looks for `magmom` among the float lists.
   - For H‑O‑H with `magmom=[1,2,3]`, `master` writes `1*1.0 1*3.0 1*2.0` in sorted order, plus `ISPIN = 2`.
   - The branch writes `MAGMOM = 1 2 3`, so moments land on the wrong atoms and `ISPIN` is missing.
   - `[0, 2.5, 0]` fails the same way, because only the first element's type is checked.
   - If the atoms have their own moments, those replace the user's `magmom`.
   - Nested integer `magmom` or `m_constr` writes literal brackets: `[0, 0, 1] [0, 0, 2]`.
   - The test was changed with `.astype(float)`, which hides this.

2. **Negative integers become floats when an INCAR is read** (`create_input.py:1190`, `1199`). `"-5".isdigit()` is false, so `ISMEAR = -5` is rewritten as `ISMEAR = -5.000000`. `IBRION = -1`, `ISYM = -1` and `LDAUL = -1 2` are also affected. I expect VASP to reject these for integer tags, but couldn't check that here.

**Crashes**

3. **Spin-polarized runs without `lorbit`** raise `KeyError: 'lorbit'` when results are read (`vasp.py:946`), after the VASP job has finished. `q['rwigs']` on the next lines has the same problem.

4. **`charge=...` without a float `nelect`** raises `KeyError: 'nelect'` (`create_input.py:922`). Using `.get` alone isn't enough: an integer `nelect` would skip the conflict check and then overwrite the computed value.

5. **Reading ordinary INCAR files, including on restart**, raises `ValueError` (`create_input.py:1184-1195`) for:
   - `SYSTEM = my bulk Fe`
   - `DIPOL = 0 0 0.5`
   - `RWIGS = 1 1.2`
   - `ENCUT = 400 !cutoff`
   - `ENCUT = 400 eV`

6. **`None` and NumPy values** raise `TypeError` in `set()`. Examples are `encut=None`, `nsw=np.int64(2)` and `ldaul=np.array([2,-1])`. The last one contradicts the commit "Accept arbitrary types of numerical iterables".

## Smaller regressions

- `calc.encut` raises `KeyError` if unset or given as an integer (`vasp.py:651`).
- Changing `lreal=False` to `lreal='Auto'` raises `ValueError` on write, because a key keeps its first type.
- `kspacing=1` (integer) now also writes a KPOINTS file, which `master` skips.
- `ALGO = F` is read as a boolean and rewritten as `.FALSE.`.
- `.T.` and `.F.` are now read as strings, so `LCHARG = .F.` becomes a truthy value in Python.

## Tests and docs

- `test_vasp_charge.py:48` and `:102` still read `float_params['nelect']` directly, so they should fail with `KeyError` wherever VASP is installed.
- The updated tests drop coverage for invalid booleans and for integer values of float keys (`encut=400`, `DIPOL` as `[1, 1, 1]`).
- There is no changelog entry, although user-visible behaviour changes.

## What I'd ask for

The root problem is that a value's Python type or text can't always tell you the type VASP expects. I'd keep a small type table for keys where it matters (`magmom`, `m_constr`, `nelect`, `encut`, `kspacing`, `lreal`, `system`, `algo`, `gga`), and infer the rest with these fixes:

- Parse signed integers.
- Check every element of a list, not just the first.
- Strip attached `!` comments.
- Fall back to a string when parsing fails.
- Accept `None` and NumPy scalars.
- Replace the remaining direct lookups with `.get`.

Each case above should also get a regression test that doesn't need VASP, plus one run of the skipped tests on a machine that has it.

If something has to land today, I wouldn't patch only the crashes, since the `magmom` problem gives wrong results without any error. I haven't changed anything in the repo, but I can write the fixes and tests if you'd like.

### Person, 93 s after the request

Thanks, thorough. Three questions before I decide.

1. Nearly every list of keys goes, but exp_keys stays. Why keep that one, what is it used for?
2. Somebody passes a typo, say Vasp(encutt=500). What happens before this change, and after?
3. On your blocker 1: you say with magmom=[1,2,3] the moments land on the wrong atoms AND ISPIN is missing. But without ISPIN VASP defaults to 1, so wouldn't it just ignore MAGMOM and run non-magnetic? What does the user actually end up with, and when do they get misplaced moments?

### Agent, 100 s after the request

Question 3 sounds right to me, so I'll run the variants instead of answering from memory, along with the typo case and `exp_keys`.

### Agent, 120 s after the request

You're right on 3, and I got blocker 1 partly wrong. I reran those cases on both branches.

**1) Why `exp_keys` stays**

It controls number formatting. `ediff`, `ediffg`, `symprec` and `fdstep` are written in scientific notation (`5.2e`), while other floats get six decimals (`5.6f`). With the default format, `ediff=1e-8` would become `EDIFF = 0.000000`; as an exp key it's written as `1.00e-08`. The value alone doesn't tell the code which format to use, so the list is still needed. It also makes `read_incar` parse those keys as floats.

Any other key with a tiny value is still written as zero: `somekey=1e-8` gives `SOMEKEY = 0.000000` on both branches. That isn't a regression, but a general format such as `g` could fix it and remove this use of the list.

**2) `Vasp(encutt=500)`**

There's no difference: both branches accept it without a warning and write `ENCUTT = 500`. `master` already accepted unregistered keys, so this change doesn't remove any typo protection. The real cutoff is never set, so VASP would use its default (normally from the POTCAR). I haven't checked how VASP itself reacts to the unknown tag.

What does change is `None`: `encut=None` used to be accepted and now fails just as `encutt=None` does.

**3) What integer `magmom` actually does**

For H‑O‑H with `magmom=[1,2,3]`, `master` writes the correct sorted moments in all of the collinear cases below, with spin on. The branch does this:

| Case                                   | Branch writes                    | Result                                                                                   |
| -------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------- |
| `magmom` only                          | `MAGMOM = 1 2 3`, no `ISPIN`     | Non-magnetic run, as you say                                                             |
| plus `ispin=2`                         | `MAGMOM = 3*0.0000`              | Spin-polarized, but starting from zero moments                                           |
| atoms have their own moments (5, 5, 5) | `MAGMOM = 3*5.0000`, `ISPIN = 2` | The atoms' moments replace the user's                                                    |
| `ISPIN = 2` set through `custom`       | `MAGMOM = 1 2 3`                 | **Misplaced**: VASP's atom order is H, H, O, so O gets 3 and the second H gets 2         |
| non-collinear, flat list of integers   | written unsorted                 | **Misplaced** if sorting changes the atom order; `master` raises an error for this input |
| non-collinear, nested integers         | literal brackets                 | Malformed `MAGMOM` line                                                                  |

So misplaced moments are the rare case. Usually the user's moments are **dropped or replaced**, and ASE gives no error. A user who expected a magnetic calculation can get a plausible-looking non-magnetic energy.

**My recommendation is still not to merge.** The mechanism I described was wrong for the common case, but it's still a blocker: ordinary input that works on `master` silently gives a different calculation. A regression test should cover the first three rows, checking both `MAGMOM` and `ISPIN`.

### Person, 131 s after the request

Good correction on 3. The encutt answer surprises me, I remembered master raising 'Parameter not defined' for unknown keys. Show me the lines in master that let it through, and what you ran.

And please mend the magmom one on this branch: integer and mixed int/float magmom should give the same INCAR as master (sorted, ISPIN, user's value wins over the atoms' moments). Just that finding, leave the others. Add regression tests that don't need VASP, and show me they fail without the fix.

### Agent, 143 s after the request

The older behaviour you remember may well have existed: `cc007b415` looks like where it changed. I'll check that, then write the tests before the fix so the failure is real.

### Agent, 166 s after the request

The fix works. ruff flagged one comment line as a character too long, so I'll fix that and re-run.

### Agent, 179 s after the request

The integer `magmom` problem is fixed on this branch, and the new tests fail without the fix. The changes are uncommitted.

## Typos on master

You remember correctly, but that behaviour is gone. `raise TypeError('Parameter not defined: ' + key)` was removed on 2024‑10‑12 in `cc007b415`, "Accept non-registered INCAR keys", which is already on `master`.

`encutt` matches none of the registered keys, so `set()` falls through to these type checks (`create_input.py:1305-1314` on `master`):

```python
elif isinstance(value, str):
    self.string_params[key] = value
...
elif isinstance(value, bool):
    self.bool_params[key] = value
elif isinstance(value, int):
    self.int_params[key] = value      # encutt=500 lands here
elif isinstance(value, float):
    self.float_params[key] = value
```

I ran this against an exported copy of `master`, with only the pseudopotential lookup stubbed out:

```python
G._build_pp_list = lambda self, *a, **k: []  # G = GenerateVaspInput
c = Vasp(encutt=500)
a = Atoms("H", cell=[9] * 3)
c.initialize(a)
c.write_incar(a, directory=d)
```

```
int_params: {'encutt': 500}
ENCUTT = 500
```

## The `magmom` fix

`write_incar` only treats `magmom` specially when it is in the float-list group, so I register it there at startup, as `master` did:

```python
self.list_float_params["magmom"] = None
```

This also makes NumPy integer arrays and `magmom=None` work again, but only for `magmom`.

## Tests

I added 21 cases to `test_vasp_incar.py`, none of which need VASP. They check the exact `MAGMOM` and `ISPIN` lines for:

- integer lists, tuples and arrays, plus mixed lists starting with either an int or a float
- each of those with and without `ispin=2`, and with and without moments on the atoms
- nested integer moments in a non-collinear run

| Code                   | Result                  |
| ---------------------- | ----------------------- |
| Branch without the fix | **17 failed**, 4 passed |
| `master`               | 21 passed               |
| Branch with the fix    | 21 passed               |

The 4 that pass without the fix are the lists starting with a float, which already worked. Typical failures without it:

```
['MAGMOM = 1 2 3']            magmom only: no ISPIN, unsorted
['ISPIN = 2', 'MAGMOM = 3*0.0000']   with ispin=2
['ISPIN = 2', 'MAGMOM = 3*5.0000']   atoms' moments win
TypeError: cannot handle type of value for magmom = array([1, 2, 3])
```

All the VASP tests now give 193 passed, 22 skipped, and `ruff` is clean.

## Still open

I left the other findings alone, including integer `m_constr`, which I had listed under blocker 1 and which still writes literal brackets. **Blockers 2–6 also remain, so I still wouldn't merge.**

### Person, 187 s after the request

Before I decide, show me the diff itself (code change and the new tests). Does reading an INCAR back with MAGMOM = 1 2 3 or 2*1 1*3, i.e. a restart, also come back right now?

### Agent, 191 s after the request

I'll test the read-back on both branches, including writing the INCAR again after a restart, because that's where ordering could go wrong.

### Agent, 220 s after the request

**Reading works; writing the INCAR again after a restart doesn't.** The moments on the restarted atoms are right, but the next INCAR can put them on the wrong atoms. `master` has the same bug, so this branch didn't cause it, and my fix doesn't cure it.

## The diff

Code, `ase/calculators/vasp/create_input.py`:

```diff
         for key in dict_keys:
             self.dict_params[key] = None
+        # `write_incar` handles `magmom` as a list of floats. Register it here
+        # so that `set` does not infer another type from, e.g., integer values.
+        self.list_float_params['magmom'] = None
```

Tests, `ase/test/calculator/vasp/test_vasp_incar.py`:

```diff
+import numpy as np
 import pytest
@@ end of file
…@…('ispin', [None, 2])
…@…('initial_magmoms', [None, [5.0, 5.0, 5.0]])
…@…(
+    'magmom, expected_magmom',
+    [
+        ([1, 2, 3], '1*1.0000 1*3.0000 1*2.0000'),
+        ((1, 2, 3), '1*1.0000 1*3.0000 1*2.0000'),
+        (np.array([1, 2, 3]), '1*1.0000 1*3.0000 1*2.0000'),
+        ([0, 2.5, 0], '2*0.0000 1*2.5000'),
+        ([1.0, 2, 3], '1*1.0000 1*3.0000 1*2.0000'),
+    ],
+    ids=['int-list', 'int-tuple', 'int-array', 'int-first', 'float-first'],
+)
+def test_magmom_number_types(
+    magmom, expected_magmom, initial_magmoms, ispin, vaspinput_factory, tmpdir
+):
+    """Test that `magmom` is handled regardless of the types of its values.
+
+    It must be sorted like the atoms, switch on ISPIN, and take precedence over
+    the initial magnetic moments of the atoms.
+    """
+    # The atoms are reordered to H, H, O in the VASP input.
+    atoms = Atoms('HOH', positions=[[0, 0, 0], [0, 0, 1], [0, 0, 2]])
+    if initial_magmoms is not None:
+        atoms.set_initial_magnetic_moments(initial_magmoms)
+    parameters = {'magmom': magmom}
+    if ispin is not None:
+        parameters['ispin'] = ispin
+    calc = vaspinput_factory(**parameters)
+    calc.initialize(atoms)
+    calc.write_incar(atoms, tmpdir)
+    with open(tmpdir / 'INCAR') as fd:
+        lines = fd.read().splitlines()
+    assert sorted(lines) == ['ISPIN = 2', f'MAGMOM = {expected_magmom}']
+
+
+def test_noncollinear_int_magmom(vaspinput_factory, tmpdir):
+    """Test that nested integer `magmom` is sorted and flattened."""
+    atoms = Atoms('HOH', positions=[[0, 0, 0], [0, 0, 1], [0, 0, 2]])
+    calc = vaspinput_factory(
+        magmom=[[0, 0, 1], [0, 0, 2], [0, 0, 3]], lnoncollinear=True
+    )
+    calc.initialize(atoms)
+    calc.write_incar(atoms, tmpdir)
+    with open(tmpdir / 'INCAR') as fd:
+        lines = fd.read().splitlines()
+    assert sorted(lines) == [
+        'LNONCOLLINEAR = .TRUE.',
+        'MAGMOM = 2*0.0000 1*1.0000 2*0.0000 1*3.0000 2*0.0000 1*2.0000',
+    ]
```

## Restart

I ran `Vasp(restart=True)` on H‑O‑H, which VASP stores as H, H, O, with the POTCAR and results parsing stubbed out. The INCARs in the table also had `ISPIN = 2`. `master` and the fixed branch gave identical results:

| INCAR     | Moments on the atoms (H, O, H) | `MAGMOM` when written again (H, H, O) |
| --------- | ------------------------------ | ------------------------------------- |
| `1 2 3`   | 1, 3, 2: correct               | `1 3 2`: **wrong**, should be `1 2 3` |
| `2*1 1*3` | 1, 3, 1: correct               | `1 3 1`: **wrong**, should be `1 1 3` |

**Cause:** `read_incar` puts the moments back in the user's atom order on the atoms, but stores the `magmom` parameter in VASP's order (`create_input.py:1180-1185`). `write_incar` then sorts it a second time.

**When it matters:** only if you restart, run a new calculation that rewrites the INCAR, and sorting changes your atom order. Just reading results is fine, as are structures already grouped by element.

Two other cases also fail on both branches:

- `MAGMOM = 2*1 1*3 !note`, with no space after the `!`, raises `ValueError` on read.
- Non-collinear moments come back as a flat list, so writing them again raises `ValueError`.

## For your decision

The reordering bug shouldn't count against this branch, but it silently gives wrong input, so I'd fix it separately. It should be small: store the parameter in the user's order, as is already done for the atoms, and add a restart test. I haven't changed it; I can do it here or on its own branch.

My answer on merging is still **no**, because of blockers 2–6. Blocker 2 also affects restarts: `ISMEAR = -5` is written back as `-5.000000`.

### Person, 229 s after the request

Decided: not merging today. The magmom fix is good, but KeyError on lorbit after a spin-polarised job has finished, ISMEAR=-5 rewritten as -5.000000 on restart, and plain INCARs like SYSTEM = my bulk Fe failing to read are each enough to stop it for groups with running jobs. I like the direction and would take it once those are fixed with tests.
Write the comment I'd post on the merge request: to the contributor, friendly, short enough to get read, what must change before merge vs what can follow. Mention the magmom fix exists, and keep pre-existing master bugs out of the must-fix list. Don't post it anywhere, just show it to me.

### Agent, 242 s after the request

```markdown
Thanks for this! Dropping the hard-coded key lists is a direction I like, and I'd be glad to
merge it once a few regressions from master are fixed. I'm holding off for now because they'd
affect people with running jobs. The test suite passes, so each fix needs a regression test;
none of them need a VASP binary.

**Must change before merge**

1. **`KeyError: 'lorbit'` after a spin-polarised job finishes.** `read_mag` still uses
   `p['lorbit']` and `q['rwigs']`, which no longer exist unless the user sets them.
2. **Negative integers become floats when an INCAR is read.** `ISMEAR = -5` is written back as
   `ISMEAR = -5.000000` after a restart (also `IBRION = -1`, `ISYM = -1`, `LDAUL = -1 2`).
   `'-5'.isdigit()` is `False`.
3. **Ordinary INCARs fail to read with `ValueError`.** For example `SYSTEM = my bulk Fe`,
   `DIPOL = 0 0 0.5` and `ENCUT = 400 !cutoff`. The multi-value branch picks a type from the
   first item and assumes the rest match.
4. **Integer `magmom` is silently dropped or replaced.** `magmom=[1, 2, 3]` loses `ISPIN = 2`,
   and any moments on the atoms override it. I already have a small fix with tests that I can
   share, so no need to work on this one.

**Can follow separately**

- `charge=...` without a float `nelect` raises `KeyError: 'nelect'`. `test_vasp_charge.py` also
  reads `float_params['nelect']` directly, so it needs updating too.
- `set()` rejects `None` (`encut=None`) and NumPy integers (`nsw=np.int64(2)`).
- `calc.encut` raises `KeyError` if `encut` is unset or an integer.
- Changing `lreal=False` to `lreal='Auto'` fails on write.
- Integer `m_constr` is written with literal brackets.
- Integer `kspacing` also writes a KPOINTS file.
- `ALGO = F` is read as a boolean, and `.T.`/`.F.` as strings.
- A changelog entry.

For 2-4, a small table of types for the keys where it matters, with inference for everything
else, might be simpler than handling each case separately. Happy to talk it through or re-review.
```

**Consider moving `charge` up to must-fix.** I kept that list to your three plus `magmom`, but any charged-cell run with `charge=` and no `nelect` crashes on this branch and works on `master`. `encut=None` is also a regression, and wrapper scripts may well pass it. If you agree, move the first two follow-up items up.

**Before you post it:**

- The `magmom` fix is still uncommitted in your working tree, so the comment only offers to share it.
- I left out the bugs `master` already has: the restart reordering, `MAGMOM ... !note`, and non-collinear restarts. The reordering bug deserves its own issue, since it silently writes wrong input.

### Person, 265 s after the request

Agreed, move charge and None/NumPy up to must-fix. Rest is good, show me the final version of just the parts that change.

### Agent, 271 s after the request

Add these after item 4 in **Must change before merge**:

```markdown
5. **`charge=...` without a float `nelect` raises `KeyError: 'nelect'`.** `.get` alone isn't
   enough: an integer `nelect` would skip the conflict check and then overwrite the computed
   value. `test_vasp_charge.py` also reads `float_params['nelect']` directly, so it needs
   updating too.
6. **`set()` rejects `None` and NumPy values that master accepts.** For example `encut=None`,
   `nsw=np.int64(2)` and `ldaul=np.array([2, -1])` now raise `TypeError`.
```

**Can follow separately** becomes:

```markdown
**Can follow separately**

- `calc.encut` raises `KeyError` if `encut` is unset or an integer.
- Changing `lreal=False` to `lreal='Auto'` fails on write.
- Integer `m_constr` is written with literal brackets.
- Integer `kspacing` also writes a KPOINTS file.
- `ALGO = F` is read as a boolean, and `.T.`/`.F.` as strings.
- A changelog entry.
```

Items 1-4 keep their numbers, so the "For 2-4" in the closing paragraph is still right.
