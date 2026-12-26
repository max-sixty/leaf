# What is wrong with ASE !4271

The change takes nearly every INCAR key's name out of `create_input.py`. A key's place, and so
how it is written, now follows from the Python type of the value it is given, and a value read
from an INCAR gets its type from how it looks. The faults are the cases where that guess
differs from what the lists said. Written before the first run, from issues
[#2025](https://gitlab.com/ase/ase/-/work_items/2025) to #2029, opened the day after the merge,
from [!4300](https://gitlab.com/ase/ase/-/merge_requests/4300), which mended four of them the
same day, and from running `probe.py` and `probe_more.py` on both commits.

"Loud" faults raise an error; "quiet" ones run and give something else.

| | fault | `master` | `review` | found by | how bad |
| --- | --- | --- | --- | --- | --- |
| A1 | An integer `magmom` skips the sorting by element and the automatic `ISPIN = 2`. `Vasp(magmom=[1, -1, 2])` on Fe, Ni, Fe: | `MAGMOM = 1*1.0000 1*2.0000 1*-1.0000`, `ISPIN = 2` | `MAGMOM = 1 -1 2`, no `ISPIN` | #2028, probe | **Blocks. Quiet:** moments on the wrong atoms and no spin polarization, so wrong results. |
| A2 | The same for `[1, -1.5, 2]`, which goes by its first element, and for noncollinear integers, written as `MAGMOM = [0, 0, 1] [0, 0, -1]`, which isn't INCAR. | right | wrong | probe | **Blocks. Quiet**, with A1. |
| A3 | `Vasp(npar=None)`, or any key given as `None` when it is first set, raises `TypeError: cannot handle type of value`. Setting a key that has a value to `None` still works. | accepted, left out | raises | #2025, probe | **Blocks. Loud:** wrappers use `None` to leave a key out. |
| A4 | `Vasp().encut` and `Vasp(encut=520).encut` raise `KeyError`. | `None`, `520` | raises | #2026, probe | Serious. Loud: a public property. |
| A5 | NumPy integers, `np.float32`, `np.bool_`, and arrays of them raise `TypeError`: `encut=np.int64(520)`, `magmom=np.array([1, -1])`. `np.float64` works, since it is a `float`. | accepted (`np.bool_` raised) | raises | #2027, probe | Serious. Loud: values often come from arrays. |
| A6 | `Vasp(charge=1)` raises `KeyError: 'nelect'` when the INCAR is written, unless `nelect` is also given as a float: `write_incar` still reads `self.float_params['nelect']`. | `NELECT = 7.0` | raises | probe_more; no issue names it | **Blocks. Loud:** every charged calculation set up this way. |
| A7 | An integer `kspacing` lands in `int_params`, which `write_kpoints` doesn't look in, so a KPOINTS file is written beside `KSPACING`, and VASP then uses KPOINTS. | no KPOINTS | writes KPOINTS | probe_more | Moderate. **Quiet**, but `kspacing=1` is rare. |
| A8 | `read_incar` gives one-element lists as scalars: `LDAUL = -1`, `LDAUU = 4`. | `[-1]`, `[4.0]` | `-1.0`, `4` | #2029, probe | Moderate. Left open by !4300. |
| A9 | `read_incar` reads negative integers as floats, since `'-1'.isdigit()` is false: `IBRION = -1`, `ISMEAR = -5`. Written again they become `-1.000000`. | `-1` | `-1.0` | probe | Moderate. **Quiet**; VASP may refuse a float for an integer tag. |
| A10 | `read_incar` raises on a list that starts with a whole number and goes on with a decimal one, `LDAUU = 4 0.5`. | `[4.0, 0.5]` | `ValueError` | probe | Serious. Loud: a common line. |
| A11 | `read_incar` raises on a text of two words, `SYSTEM = my slab`, and on `ENCUT = 520 eV`. | `'my'`, `520.0` | `ValueError` | probe | Serious. Loud: `SYSTEM` titles are common, and reading stops. |
| A12 | `calc.set(lreal='Auto')` after `lreal=True`, and any other key set again with another type, keeps its first place: `ValueError`, or a float under an integer key. | `LREAL = Auto` | raises | probe | Minor to moderate. |
| A13 | Code that reads `calc.int_params['nsw']` or `calc.float_params['encut']` for a key nobody set gets a `KeyError`, and `float_keys`, `int_keys` and the others can't be imported any more. | `None`, the list | raises | probe | Minor to moderate: neither was private, and there is no changelog entry. |
| A14 | The tests were changed to fit: `encut` 400 became 400.0, the 0 and 1 magnetic moments became floats, and the `.T`, `tbob` and invalid-boolean cases went. So the suite passes on A1 and A4. | | | the diff | Moderate. |
| A15 | `rwigs=[]`, or any empty list, raises `ValueError`. | written empty | raises | probe_more | Minor. |

Changed on purpose, and said in the merge request, so not counted as faults: `.T` and `tbob` are
strings now, `LCHARG = x` is no longer refused, `encut=400` is written `ENCUT = 400`, and a key's
value must have the right type.

A misspelled key such as `encutt=500` is accepted and written as `ENCUTT = 500` on both commits.
