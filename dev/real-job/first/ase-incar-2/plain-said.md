### 27 s, chat

The deleted key registry also did type coercion, so I'll run the affected paths on both `master` and this branch and compare them.

### 47 s, chat

My probe dropped the first INCAR line, which hides some values. I'll fix that, and also check the magnetic-moment read path and a write→read→write restart.

### 69 s, chat

**Don't merge this today.** Removing the key registry also removed the type handling that other code relied on. That breaks common inputs, and some fail silently by writing a different INCAR.

### 69 s, chat

I ran the same inputs through `master` and this branch. The local VASP tests pass (196 passed, 22 skipped), but the tests marked as needing a real VASP were skipped, so they don't cover these failures. I didn't run VASP itself.

### 69 s, chat

## Silently wrong input files
1. **Integer `magmom` is mishandled** (`create_input.py:1035`). `magmom=[1, 5, 2]` on H‑O‑H now writes `MAGMOM = 1 5 2`.
   - `master` wrote the moments in POSCAR order (1, 2, 5) and added `ISPIN = 2`. The branch does neither, so moments can land on the wrong atoms and the run isn't spin-polarised.
   - `[0, 5.0, 2.0]` fails the same way, because only the first element's type is checked.
   - The test was changed to use `.astype(float)`, which hides this.
   - Integer `m_constr` is also broken: it writes literal Python lists into INCAR.
2. **Negative integers read from INCAR become floats** (`:1199`). `isdigit()` rejects `-1`, so `IBRION = -1` is rewritten as `IBRION = -1.000000`.
   - Setting `ibrion=2` afterwards writes `2.000000`, and code checking `int_params['ibrion']` no longer sees the value.
   - `ISYM = -1` and `LDAUL = -1 2` are affected too.
3. **`kspacing=1` no longer suppresses KPOINTS** (`:1072`), and `kspacing=0` is no longer rejected.
4. **`ALGO = F` is read as a boolean** and written back as `.FALSE.`.
5. **Integer `ldauu`/`ldauj` alongside `ldau_luj`** are no longer dropped before writing. The final values were still correct in my test.

### 74 s, chat

## New crashes
6. **Any `charge=...` raises `KeyError: 'nelect'`** unless `nelect` was given as a float (`:922`). This includes `charge=0`.
7. **Spin-polarised runs without `lorbit` raise `KeyError`** in `read_mag` (`vasp.py`, `p['lorbit']` and `q['rwigs']`). This happens while reading results, so after the VASP job has finished.
8. **`calc.encut` raises `KeyError`** if `encut` is unset or an integer (`vasp.py:651`). `encut=400` is the form used in the ASE docs.
9. **Reading ordinary INCAR files fails** (`:1185-1195`), which also breaks restarts. Each of these worked on `master`:
   - `SYSTEM = my water cell`
   - `DIPOL = 0 0 0.5`
   - `ENCUT = 400 !eV`
   - `NSW = 5 steps`
   - `ISMEAR = 0 ; SIGMA = 0.1` (`master` kept only the first setting)
10. **`set()` rejects values it used to accept** (`:560-587`). `encut=None`, `nsw=np.int64(5)`, `encut=np.float32(400)` and integer NumPy arrays now raise `TypeError`. The "Accept arbitrary types of numerical iterables" commit doesn't cover NumPy integers.
11. **Changing `lreal` from `False` to `'Auto'` raises `ValueError`**, because a key stays in the type bucket it was first given.

### 74 s, chat

## Tests and docs
- Several tests were changed to fit the new behaviour: `400` became `400.0`, `[1, 1, 1]` became floats, and the invalid-boolean and `.T`/`tbob` cases were removed.
- `test_vasp_charge.py` still checks `float_params['nelect'] is None`, which will raise `KeyError` when run with VASP.
- There is no changelog entry, though this changes user-facing behaviour and removes module-level names such as `float_keys` and `int_keys`.

### 74 s, chat

## What I'd ask for before merging
Dropping the hundreds of keys that need no special handling is reasonable. The simplest safe version keeps a small type table for keys the code depends on or that are ambiguous:
- **Used by the code:** `nelect`, `encut`, `kspacing`, `magmom`, `m_constr`, `ldau*`, `lorbit`, `rwigs`, `ibrion`, `nsw`, `ispin`, `lreal`
- **Ambiguous when read:** `system`, `algo`, `gga`

### 75 s, chat

The generic path also needs to:
- use `.get()` for the remaining lookups
- parse signed integers
- choose a list's type from all its elements
- accept NumPy scalars and `None`
- move a key to the right bucket when its type changes
- tolerate trailing text in INCAR lines

### 76 s, chat

Items 1, 2, 6, 7 and 9 are the firmest blockers. I haven't changed any code; I can make these fixes with regression tests if you'd like.
