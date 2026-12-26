### 89 s, chat

I've finished reading and testing the branch, and it breaks several common uses. I'm putting the evidence on the Leaf page now.

### 129 s, page

VASP INCAR keys review
Don’t merge this branch yet: ordinary VASP runs crash or change
The branch replaces ASE’s lists of known INCAR keys with a guess from each value’s type. That is a workable aim, but six regressions came with it. The worst: a spin-polarized run without lorbit crashes when ASE reads the results, and whole-number magnetic moments reach the wrong atoms with no error.
review at 1bf489a05 against master at 3eb6aa987. 17 commits, 4 files, +103 −892. It would merge without conflicts.
What should happen to this branch today?
I’d hold it. The tests pass, but they can’t show these faults: the tests that run VASP are skipped here, and the branch edited others that would have failed. Nothing has been changed or posted so far.
Hold it and send the findings to the author
I draft a review comment here for you to post. master keeps working as it does now.
Hold it while I fix the regressions
I fix findings 1–6 in this checkout with a test for each, and leave the work uncommitted for you to review. It becomes a larger change than the author’s.
Merge it as it is
I merge it into your local master and don’t push. Users on master meet the failures below until follow-up fixes land.
What breaks
I ran each case on both versions. “Master” and “branch” columns show what ASE did or wrote.
1. Spin-polarized runs crash after VASP finishes
You run iron with ispin=2 and don’t set lorbit. VASP completes, then ASE raises KeyError: 'lorbit' while reading the magnetic moments. On master you get the total moment, and a warning that per-atom moments are zero.
# ase/calculators/vasp/vasp.py:942, not updated by the branch
p = self.int_params
q = self.list_float_params
if self.spinpol:
...
if (p['lorbit'] is not None and p['lorbit'] >= 10) or (
p['lorbit'] is None and q['rwigs']
The unset keys used to exist with the value None. The branch switched other lookups to .get and missed this one. I reproduced it by calling read_mag on a one-line OUTCAR sample, not with a full VASP run.
2. Whole-number magnetic moments go to the wrong atoms, silently
You pass magmom=[1, 2, 3] for atoms O, H, O. ASE writes atoms to VASP grouped by element, so the moments must be reordered to match. The branch only does that for floats.
Input
Master
Branch
[1, 2, 3]
MAGMOM = 1*1.0000 1*3.0000 1*2.0000
ISPIN = 2
MAGMOM = 1 2 3
no ISPIN
[0, 2.5, 1]
reordered, ISPIN = 2
MAGMOM = 0 2.5 1, no ISPIN
[1, 2] for 3 atoms
ValueError: wrong length
written as given
[[0,0,1], …], noncollinear
flattened and reordered
MAGMOM = [0, 0, 1] [0, 0, 2] …
Without ISPIN = 2, VASP’s default is a non-spin-polarized run, so you can get a plausible energy for the wrong calculation. m_constr has the same nested-list fault. The commit “Consider only float MAGMOM” suggests this was deliberate, but users get no warning.
3. Charged cells can’t be set up
You pass charge=1. Writing the INCAR raises KeyError: 'nelect'; master writes NELECT = 19.000000 for a 20-electron cell. charge=0 takes the same lookup. It works only if you also pass nelect as a float.
# ase/calculators/vasp/create_input.py:921
nelect_val = _calc_nelect_from_charge(
self.float_params['nelect'],
The tests in test_vasp_charge.py cover this path, but they need VASP and were skipped here. Two of them also read float_params['nelect'] directly, so they need updating too.
4. Existing INCAR files fail to load, or load as the wrong type
You restart from a finished calculation, which reads its INCAR. The reader now guesses from the first value on the line and treats any extra word as part of a list.
INCAR line
SYSTEM = my relax run
loads, keeps my
ValueError
ENCUT = 520 !cutoff
520.0
DIPOL = 0 0.5 0.5
[0.0, 0.5, 0.5]
ISMEAR = -5
integer -5
rewritten as -5.000000
IBRION = -1
integer -1
rewritten as -1.000000
ALGO = F (Fast)
text F
rewritten as .FALSE.
Negative integers fail because '-5'.isdigit() is false. ASE writes ISMEAR = -5 itself, so its own files don’t survive a read and rewrite. VASP expects integers for these keys; I couldn’t test how it handles -5.000000.
5. None and NumPy scalars are rejected
Scripts that pass ispin=None to mean “use the default”, or nbands=np.int64(8) from a calculation, worked on master. Both now raise TypeError. So do np.float32 values and integer arrays such as magmom=np.array([1, 2, 3]).
6. calc.encut fails unless the cutoff was a float
After Vasp(encut=400), reading calc.encut raises KeyError, because 400 is now stored with the integers. It also raises when no cutoff is set, where master returns None.
Smaller points
kspacing=1 is ignored when deciding whether to write KPOINTS, so both get written.
Bad values for true/false keys, such as lwave='yes', are now written to the INCAR instead of raising an error.
The branch adds no changelog entry, though it changes what users can pass.
Already broken on master: reading back a custom key fails on a typo, self.inputs_params. It needn’t hold this branch.
Why the tests still pass
On the branch, 99 VASP tests pass and 22 are skipped because VASP isn’t installed. With master’s versions of the two edited test files, 7 fail. The edits changed inputs to floats, including the binary magnetic moments that would have caught finding 2, and dropped the checks that bad booleans are rejected.
Without this cast, all three test_write_magmom[binaries-…] cases fail on the branch.
Check
Result
VASP tests on the branch
99 passed, 22 skipped
Same tests, master’s two test files
7 failed, 81 passed, 22 skipped
ruff lint and format, VASP folders
clean
mypy, VASP calculator
MYPY_RESULT
Real VASP runs; the rest of ASE’s tests
not run
The whole patch

### 133 s, page

no issues

### 155 s, chat

Don't merge it yet. The review is ready, with each failure shown side by side on `master` and the branch: http://127.0.0.1:39077/…/?t=…

### 155 s, chat

I found six regressions. The worst are that spin-polarized runs without `lorbit` crash when ASE reads the results, and whole-number `magmom` values go to the wrong atoms with no error. The branch's VASP tests pass, but 22 are skipped because VASP isn't installed here, so I reproduced the failures by calling ASE's code directly. With `master`'s versions of the two test files the branch edited, 7 tests fail.

### 155 s, chat

The page asks whether to send the findings to the author (my recommendation), have me fix the regressions, or merge anyway. I haven't changed the repository or posted anything.
