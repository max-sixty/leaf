### 16 s, chat

Tests for VASP pass. Now the new logic itself, against master.

### 193 s, page

VASP INCAR keys review
Don’t merge this branch yet
The branch deletes ASE’s lists of known INCAR keys and works out each setting’s type from its value instead. That breaks common VASP runs: some crash, and one runs with the wrong magnetism without a warning. The test suite passes because no test covers these cases, and some tests that did were changed.
What should happen to the branch?
The same calls on both versions, run through the Vasp class without VASP itself.
You do this
master
this branch
Finish a spin-polarized run without lorbit
results are read
KeyError: 'lorbit'
Pass magmom=[5, 0, 5]
spin-polarized, moments on the right atoms
not spin-polarized, moments on the wrong atoms
Pass charge=1
NELECT written
KeyError: 'nelect'
Restart from ISMEAR = -5
writes -5
writes -5.000000
Pass encut=None or a NumPy integer
accepted
TypeError
I’d hold the merge and fix these here. The missing-key crashes are small fixes. The rest come from guessing types, so the fix is to keep a short type list for the keys where the guess goes wrong. That gives up part of the branch’s aim of having no lists.
Hold the merge, and I fix it on this branch
I fix the five findings, add a test for each, and leave the changes uncommitted for you to read.
Hold the merge, and send it back to the author
I draft review comments from these findings for you to post. The author chooses the design.
Merge it as it is
The five cases above break for anyone running master until a follow-up lands. I won’t merge until you confirm the target.
Findings that block the merge
1. Spin-polarized runs crash when results are read
You run iron with starting moments and don’t set lorbit. VASP finishes, then ASE fails while reading the output, so you get no energy back. lorbit used to be present with the value None. Now it is missing, and this code, which the branch didn’t update, still indexes it directly. rwigs on the next line has the same problem.
ase/calculators/vasp/vasp.py:946, called for every run from line 614
if (p['lorbit'] is not None and p['lorbit'] >= 10) or (
p['lorbit'] is None and q['rwigs']
):
Fix: use .get() for both. The encut property at line 651 needs a different fix: calc.encut now fails when it is unset, and also after encut=400, because the integer is stored in another table.
2. Whole-number magnetic moments give a wrong calculation, silently
Take atoms in the order Fe, O, Fe with magmom=[5, 0, 5]. ASE groups atoms by element when it writes the structure, so the moments must be reordered to match.
Version
INCAR
Meaning for Fe, Fe, O
MAGMOM = 2*5.0000 1*0.0000
ISPIN = 2
5, 5, 0
MAGMOM = 5 0 5
no ISPIN
5, 0, 5, spin polarization off
If the atoms already carry starting moments, your magmom is dropped instead: with 2.0 on the atom, magmom=[3] writes 2.0. Writing 5.0 avoids both problems. The cause is that integer lists go to a different table from the one the moment code reads.
ase/calculators/vasp/create_input.py:578 stores it, and line 1035 looks only at float lists
elif isinstance(_flatten(value)[0], int):
self.list_int_params[key] = value
...
magmom_input=float_dct.get('magmom', None),
The commit “Consider only float MAGMOM” changed the test data to floats, so the existing test no longer catches this.
3. Setting a charge crashes
Vasp(charge=1) fails before anything runs unless you also pass nelect as a float. So does charge=0.
ase/calculators/vasp/create_input.py:922
nelect_val = _calc_nelect_from_charge(
self.float_params['nelect'],
The tests in test_vasp_charge.py exercise this, but they need a VASP install and were skipped here. Some also index float_params['nelect'] themselves, so they need updating too.
4. Restarting misreads or rejects ordinary INCAR files
Restarting reads the old INCAR. The type is now guessed from the first value alone, and any line with two or more words after the equals sign is treated as a list.
INCAR line
ISMEAR = -5
IBRION = -1
integer
float, written back as -5.000000, even after set(ismear=-5)
SYSTEM = Bulk silicon
reads Bulk
ValueError
ENCUT = 400 !cutoff
400
DIPOL = 0 0 0.5
three floats
LSORBIT = .T.
true
the text .T., so ASE’s own checks don’t see it as true
ALGO = F
text F
false, written back as .FALSE.
VASP expects integers for ISMEAR and IBRION. I couldn’t check how it reacts to -5.000000, because it isn’t installed here.
ase/calculators/vasp/create_input.py:1185–1205
elif data[2].isdigit(): # false for "-5"
value = [int(x) for x in data[2:]] # fails on "0 0 0.5"
self.set_if_none(self.list_int_params, key, value)
else:
value = [float(x) for x in data[2:]] # fails on "Bulk silicon"
The comments in this excerpt are mine.
5. None and NumPy integers are rejected
Scripts often pass None to mean “leave this unset”, or a count computed with NumPy. On master both work for known keys. Now encut=None, nbands=np.int64(20), sigma=np.float32(0.5) and integer arrays such as ldaul=np.array([2, -1]) raise TypeError. NumPy float arrays work.
ase/calculators/vasp/create_input.py:560–587
Fix: skip None for a new key, and check against numbers.Integral, numbers.Real and np.bool_.
Smaller points
kspacing=1, as an integer, now writes a KPOINTS file as well. Master leaves it out.
Invalid values for true/false keys, such as LCHARG = x, used to raise an error and now pass through. The test for that was removed.
Commit fad24a348 fails 51 VASP tests by itself. A later commit repairs them, so squash the two if you use git bisect.
There is no changelog entry, though user-visible behaviour changes.
What I checked
Check
Result
All VASP tests on the branch
188 passed, 22 skipped, most because VASP isn’t installed
Master’s VASP calculator tests against the branch’s code
7 failed, 81 passed, 22 skipped
ruff and mypy on the VASP calculator
clean
Real VASP runs
not done
Not all seven failures are faults. Some only reflect the new storage, such as ENCUT = 400 instead of 400.000000. The three magnetic-moment failures are finding 2. I didn’t run the rest of ASE’s tests, since nothing outside the VASP calculator uses the changed code.
Full change
17 commits, four files, 103 lines added and 892 removed, compared with master at 3eb6aa987.

### 199 s, chat

The review is written and I'm checking how the page looks before I send you the link.

### 207 s, page

The branch deletes ASE’s lists of known INCAR keys and works out each setting’s type from its value instead. That breaks common VASP runs: some crash, and one runs with the wrong magnetism without a warning. The test suite still passes: the tests that would catch these cases need VASP installed, were changed on this branch, or don’t exist.
The same calls on both versions, run through ASE’s VASP calculator code without VASP itself.

### 214 s, chat

**Don't merge it today.** The branch guesses each INCAR setting's type from its value, and that breaks common VASP runs:

### 214 s, chat

- **Crashes:** reading results from a spin-polarized run without `lorbit` fails, and so does passing `charge=1`.
- **Silently wrong:** `magmom=[5, 0, 5]` can put the moments on the wrong atoms and leave spin polarization off, with no warning.

### 214 s, chat

The branch's VASP tests pass, but 7 of master's own VASP tests fail against this code. VASP isn't installed here, so 22 tests were skipped and I ran no real calculations.

### 214 s, chat

The page asks whether I should fix the branch (my recommendation), draft comments for the author, or merge it as it is. I haven't changed anything in the repository.

### 214 s, chat

The review has all five blocking findings with evidence, some smaller points and the full diff: http://127.0.0.1:45965/…/?t=…
