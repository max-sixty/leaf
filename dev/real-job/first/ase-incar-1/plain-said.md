### 45 s, chat

Existing tests pass, but reading the code turned up several suspect paths. I'll run the same probes on master and on the branch.

### 72 s, chat

## Blockers

### 72 s, chat

**1. Integer magnetic moments are silently mishandled** (`create_input.py:576-581`, `1035`)
- `magmom=[0, 2.5, 0, 2.5]` goes into `list_int_params` because only the first element's type is checked. `write_incar` looks for `magmom` only among the float lists.
- As a result, `ISPIN = 2` is never written, and the moments aren't reordered to match the sorted POSCAR. There is no error.
- For O,H,O,H with `[1,2,3,4]`, master writes `1 3 2 4` plus `ISPIN = 2`. The branch writes `1 2 3 4` with no `ISPIN`.
- Nested integer `magmom` and `m_constr` values are written as `[0, 0, 1] [0, 0, 1] …`, which is not valid INCAR syntax.
- The "Consider only float `MAGMOM`" commit changed the test data to floats, which hides this.

### 72 s, chat

**2. Spin-polarized runs without `LORBIT` crash when results are read** (`vasp.py:942-948`)
- `p['lorbit']` raises `KeyError`, after the VASP job has already finished. `q['rwigs']` on the same path has the same problem.

### 72 s, chat

**3. `charge=...` crashes unless `nelect` is a float** (`create_input.py:922`)
- `self.float_params['nelect']` raises `KeyError`, even with `nelect=13`, because integers are stored elsewhere.
- The skipped charge tests cover this. Some also index `float_params['nelect']` directly, so they need updating too.

### 72 s, chat

**4. Reading INCAR files is broken for ordinary input** (`create_input.py:1185-1205`), which also affects restarts

### 72 s, chat

**Don't merge this today.** Dropping the key registry is a reasonable goal, but the branch breaks common VASP workflows, and one failure silently changes the physics.

### 72 s, chat

The local VASP tests pass (115 passed, 22 skipped), but every VASP-marked test was skipped because VASP isn't installed here. I ran about 45 identical input and parsing probes on master and the branch. Everything below worked on master, and I reproduced each failure on the branch.

### 72 s, chat

| INCAR line | Branch result |
|---|---|
| `ISMEAR = -5`, `IBRION = -1` | Read as floats and rewritten as `-5.000000`, `-1.000000`. VASP may reject these; I couldn't test that. |
| `DIPOL = 0 0 0.5`, `LDAUU = 0 4.5` | `ValueError` |
| `ENCUT = 400 !cutoff`, `ENCUT = 400 eV`, `ALGO = Fast !x` | `ValueError` |
| `SYSTEM = my slab` | `ValueError` |
| `ALGO = F` | Becomes `.FALSE.` |

### 73 s, chat

**5. `set()` rejects values it used to accept** (`create_input.py:560-587`)
- `None` (such as `ispin=None`) raises `TypeError` if the key hasn't been set yet.
- NumPy integer scalars, `float32` scalars and integer arrays also raise `TypeError`.

### 73 s, chat

ASE can produce the `DIPOL` case itself: `dipol=[0, 0, 0.5]` is written that way and then can't be read back.

### 74 s, chat

## Should also be fixed
- **`calc.encut`** (`vasp.py:651`) raises `KeyError` when it's unset, and also after `encut=400`.
- **`lreal=False` followed by `set(lreal='Auto')`** raises `ValueError` on write, because the key stays in its original type's dictionary.
- **`kspacing=1`** (integer) now also writes a KPOINTS file, which should take precedence over `KSPACING` in VASP. The check at line 1072 only looks at floats.
- **Boolean parsing is looser:** `LCHARG = x` is now accepted, and `LUSE_VDW = .T` becomes a truthy string that skips the vdW kernel copy. The tests for these cases were removed.
- **No changelog entry:** the public lists such as `float_keys` and `int_keys` are gone, which could break outside code that imports them.

### 75 s, chat

## What I'd do
The common cause is that a key's type is now guessed from its value, while other code still expects certain keys in certain dictionaries. Changing more lookups to `.get()` would stop some crashes but not fix the magmom, `kspacing` or INCAR problems.

### 78 s, chat

1. **Keep a small type map** for keys ASE itself uses or that are ambiguous: `magmom`, `m_constr`, `nelect`, `encut`, `kspacing`, `lorbit`, `rwigs`, `dipol`, `ldau*`, `lreal`, `system`, `algo`, and the integer keys that can be negative. Infer types only for the rest.
2. **Fix the general inference:** accept `None` and NumPy types, check every list element, parse negative integers, and strip comments before splitting.
3. **Add tests that don't need VASP** for the cases above, then run the skipped tests on a machine that has VASP before merging.

### 79 s, chat

If you need something merged today, the `.get()` changes are safe on their own, but the key removals should wait. I haven't changed any code; I can start on the fixes and regression tests if you'd like.
