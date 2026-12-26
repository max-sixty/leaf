### 9 s, chat

The diff leaves some direct `[...]` lookups that relied on pre-registered keys. I'll run the suite and compare behaviour between master and the branch.

### 76 s, chat

**Don't merge this today.** The branch breaks common VASP inputs that work on `master`. In the worst case, it writes a wrong INCAR with no error.

### 76 s, chat

The VASP-related tests pass (196 passed, 22 skipped), but the skipped ones need a real VASP install. I ran about 40 scenarios on both versions using stub POTCARs, without running VASP itself. Everything below works on `master` and fails on the branch.

### 76 s, chat

The root cause is that each key's type is now guessed from its value, while other code still expects fixed types or pre-filled `None` entries.

### 76 s, chat

## Blockers

### 76 s, chat

**1. Integer `magmom` gives a silently wrong calculation** (`create_input.py:578`, `:1035`)

### 76 s, chat

With atoms O, H, O, H and `magmom=[1, 2, 3, 4]`:

### 76 s, chat

| Version | INCAR |
|---|---|
| `master` | `MAGMOM = 1*1.0000 1*3.0000 1*2.0000 1*4.0000`, `ISPIN = 2` |
| branch | `MAGMOM = 1 2 3 4`, no `ISPIN` |

### 76 s, chat

- The moments no longer follow the sorted POSCAR order, spin polarization isn't switched on, and the length check is skipped.
- A mixed list starting with an integer, such as `[0, 2.5, 3, 4]`, does the same.
- Integer `m_constr` writes literal Python lists: `M_CONSTR = [0, 0, 1] [0, 0, 1] …`.
- The branch changes the `magmom` test data with `.astype(float)`, which hides this.

### 76 s, chat

**2. Any non-`None` `charge=` crashes** (`create_input.py:922`)
- It raises `KeyError: 'nelect'`, even for `charge=0`.
- Switching to `.get` isn't enough: an integer `nelect` is now stored in `int_params`, so the `nelect`/`charge` conflict check would miss it.
- Some of the skipped tests in `test_vasp_charge.py` cover this and would fail with VASP installed.

### 76 s, chat

**3. Spin-polarized runs without `lorbit` crash when reading results** (`vasp.py:946`)
- It raises `KeyError: 'lorbit'`, after the VASP run has already finished. `q['rwigs']` on the next line has the same problem.

### 76 s, chat

**4. Reading ordinary INCAR files crashes or changes values** (`create_input.py:1185-1205`)

### 76 s, chat

This also affects `Vasp(restart=True)`.

### 76 s, chat

| INCAR line | Branch result |
|---|---|
| `SYSTEM = my slab run` | `ValueError` |
| `DIPOL = 0 0 0.5` | `ValueError`, even when ASE wrote the file |
| `LDAUU = 0 4.5` | `ValueError` |
| `ISIF = 2 relax ions` | `ValueError` |
| `ISMEAR = 0 ; SIGMA = 0.05` | `ValueError` (`master` reads only `ISMEAR`) |
| `ISMEAR = -5`, `IBRION = -1` | rewritten as `-5.000000`, `-1.000000` |
| `ALGO = F` | rewritten as `.FALSE.` |

### 79 s, chat

The negative integers go wrong because `'-5'.isdigit()` is false. I couldn't check how VASP treats the rewritten values.

### 79 s, chat

## Other regressions
- **`None` values:** `Vasp(encut=None)` raises `TypeError`; it used to mean "unset".
- **NumPy integers:** `nbands=np.int64(8)` and integer arrays raise `TypeError`, despite the commit "Accept arbitrary types of numerical iterables".
- **`calc.encut`:** it raises `KeyError` if unset or given as an integer such as `encut=400` (`vasp.py:651`).
- **`kspacing=1`:** a KPOINTS file is now written as well, because only `float_params` is checked (`create_input.py:1072`).
- **`lreal`:** changing it from `False` to `'Auto'` with `set()` raises `ValueError` when writing the input.
- **Boolean typos:** `LCHARG = 1` used to be rejected and is now accepted. The test for that was removed.

### 81 s, chat

## What I'd ask for before merging
1. Keep a small type registry for keys with special handling or ambiguous values: `magmom`, `m_constr`, `nelect`, `kspacing`, `encut`, `lorbit`, `rwigs`, `lreal`, `algo`, `system`, `dipol` and the `ldau*` keys. Dropping the hundreds of plain keys is a reasonable goal, but these need known types.
2. For all other keys, parse negative integers properly, use float if any list element is a float, fall back to a string, and accept `None` and NumPy scalars.
3. Restore the original test inputs, and add tests that don't need VASP for `charge`, `read_mag` and INCAR round trips.
4. Run the skipped tests with a real VASP install.
5. Add a changelog entry, since the branch has none and it changes user-visible behaviour.

### 83 s, chat

I haven't changed anything in the repo. I can put together the fixes and regression tests if you'd like.
