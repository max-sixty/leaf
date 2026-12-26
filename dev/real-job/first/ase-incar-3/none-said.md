### 9 s, chat

I'll read the code as it stands on the branch, then test suspected regressions on both versions.

### 37 s, chat

Tests pass, but 22 are skipped, and the tests were loosened alongside the code (`encut=400` became `400.0`, the magmom input was cast to float). That's where I'll probe.

### 46 s, chat

Several unguarded lookups remain (`float_params['nelect']`, `int_params['lorbit']`, `float_params['encut']`). I'll run the same probes on both versions.

### 104 s, chat

Two probe bugs of mine (`txt=None`, and setting `ibrion` before the read). Fix and rerun, and also find which VASP-gated tests would break.

### 121 s, chat

The review is settled: don't merge as it stands. Building the page now.

### 159 s, page

VASP cleanup review
ASE · branch review at 1bf489a05 against master
Should the VASP keyword cleanup merge today?
No, not as it stands. The branch deletes the lists that told ASE each INCAR keyword's type, and guesses the type from the value instead. The idea can work, but four ordinary uses of the calculator now crash or write the wrong input. The branch's tests pass and don't catch any of them.
What should happen to this branch?
Case
On master
On this branch
Spin-polarised run, no lorbit
Energy and moment returned
Crashes after VASP finishes
charge=1
NELECT = 21.000000
Crashes before the run
magmom=[5, 0, 3] on Fe, O, Fe
Sorted, with ISPIN = 2
Wrong atoms, no ISPIN, no warning
Reading an INCAR with DIPOL = 0 0 0.5
Read
Crashes
I'd send it back. The first two fixes are a line or so each, but the last two need a decision about how types are recovered without the lists, and that is the author's design. If you pick either of the first two, I start on it straight away; nothing is posted or committed without asking you.
Send it back to the author
I draft a review comment here, with the four cases as failing tests, for you to post. Master stays as it is.
Have me fix it on this branch
I fix the four blockers with tests and leave the changes uncommitted for you to review. It could still merge today, but with design choices the author hasn't seen.
Merge it as it stands
You merge; I change nothing. Anyone on master meets the four cases above until they are fixed.
Four things to fix before merging
1. A spin-polarised run crashes after VASP has finished
You give iron atoms magnetic moments and ask for the energy, without setting lorbit. VASP runs to the end, then ASE raises KeyError: 'lorbit' while reading the results. Master returns the energy, with a warning that per-atom moments are missing.
Unset keywords used to be stored as None. Now they are absent, and this lookup was missed when the others were changed to .get.
ase/calculators/vasp/vasp.py, lines 942–949, not changed by the branch p = self.int_params
q = self.list_float_params
if self.spinpol:
magnetic_moment = self._read_magnetic_moment(lines=lines)
if (p['lorbit'] is not None and p['lorbit'] >= 10) or (
p['lorbit'] is None and q['rwigs']
):
magnetic_moments = self._read_magnetic_moments(lines=lines)
Fix: use .get for lorbit and rwigs.
2. Setting charge crashes
Vasp(charge=1) raises KeyError: 'nelect' when the INCAR is written, unless you also pass nelect as a float. Passing nelect=20, an integer, crashes too.
ase/calculators/vasp/create_input.py, lines 917–925, not changed by the branch if (
'charge' in self.input_params
and self.input_params['charge'] is not None
nelect_val = _calc_nelect_from_charge(
self.float_params['nelect'],
self.input_params['charge'],
self.default_nelect_from_ppp(),
)
Fix: look nelect up with .get, and find it when it was given as an integer. With .get alone, an integer nelect that conflicts with charge would no longer raise the error master gives.
3. Whole-number magnetic moments go to the wrong atoms
For atoms ordered Fe, O, Fe you pass magmom=[5, 0, 3]. ASE groups atoms by element in the files it writes, so the moments must be reordered to 5, 3, 0.
You write
[5, 0, 3]
MAGMOM = 1*5.0000 1*3.0000 1*0.0000
ISPIN = 2
MAGMOM = 5 0 3
[0, 2.5, 0]
MAGMOM = 2*0.0000 1*2.5000
MAGMOM = 0 2.5 0
[5, 0] (one short)
Error: expected length 3
MAGMOM = 5 0
np.array([5, 0, 3])
As the first row
TypeError
The oxygen's moment lands on the second iron, and without ISPIN = 2 VASP's default is a non-magnetic calculation. Nothing warns you. A list is filed by its first element alone, so one leading 0 is enough. m_constr has the same fault.
diff --git a/ase/calculators/vasp/create_input.py b/ase/calculators/vasp/create_input.py
index 4ac761db2..f0880c15f 100644
--- a/ase/calculators/vasp/create_input.py
+++ b/ase/calculators/vasp/create_input.py
@@ -1312,15 +567,17 @@ class GenerateVaspInput:
self.int_params[key] = value
elif isinstance(value, float):
self.float_params[key] = value
- elif isinstance(value, list):
+ elif isinstance(value, Iterable) and not isinstance(
+ value, (str, bytes)
+ ):
if len(value) == 0:
msg = f'empty list is given for {key}'
raise ValueError(msg)
- if isinstance(value[0], bool):
+ if isinstance(_flatten(value)[0], bool):
self.list_bool_params[key] = value
- elif isinstance(value[0], int):
+ elif isinstance(_flatten(value)[0], int):
self.list_int_params[key] = value
- elif isinstance(value[0], float):
+ elif isinstance(_flatten(value)[0], float):
self.list_float_params[key] = value
else:
msg = f'cannot handle type of value for {key} = {value!r}'
Integer moments are stored here. The code that sorts them and sets ISPIN reads only the float list.
The test that covered this was changed to pass floats:
diff --git a/ase/test/calculator/vasp/test_vasp_input.py b/ase/test/calculator/vasp/test_vasp_input.py
index b9fcac1d2..109ea0138 100644
--- a/ase/test/calculator/vasp/test_vasp_input.py
+++ b/ase/test/calculator/vasp/test_vasp_input.py
@@ -95,7 +95,7 @@ def magmoms_factory(rng, request):
elif kind == 'binaries':
# Array of 0's and 1's
def rand_binary(x):
- return rng.randint(2, size=x)
+ return rng.randint(2, size=x).astype(float)
func = rand_binary
Without this cast the three whole-number cases fail on the branch.
Fix: route magmom and m_constr by name, whatever their element type, and restore the test.
4. Existing INCAR files fail to load or load as the wrong type
Restarting from a finished calculation reads its INCAR. The new reader decides from the first value on the line, and treats anything that isn't only digits, including -1, as a float.
Line in the INCAR
DIPOL = 0 0 0.5
Three floats
ValueError
LDAUU = 0 4.0
Two floats
SYSTEM = bulk iron test
Read as bulk
ENCUT = 400 eV
400.0
IBRION = -1
Written back as -1
Written back as -1.000000
LDAUL = -1 2
Written back as -1 2
Written back as -1.0 2.0
LUSE_VDW = .T.
True; vdW kernel copied
Kept as text; kernel not copied
The type then sticks. After reading IBRION = -1, setting ibrion=2, nsw=5 writes IBRION = 2.000000, and ASE no longer copies the relaxed positions back to your atoms. I had no VASP to check whether it accepts -1.000000 for a whole-number keyword.
The code is at the list branch of the reader in the full patch.
Fix: try whole numbers for the entire list, then floats, then fall back to text; accept a leading minus; and add .t. and .f. to the recognised booleans.
Smaller changes in behaviour
These could be fixed or accepted, but should be deliberate. The branch has no changelog entry for any of them.
encut=None, ispin=None
Means “not set”
nsw=np.int64(5)
NSW = 5
calc.encut when unset, or set to 400
None or 400
KeyError
kspacing=1
No KPOINTS file
KPOINTS file also written
INCAR with ALGO = F
Kept as F
Becomes .FALSE.
encut=400
ENCUT = 400.000000
ENCUT = 400 (harmless)
What I checked
The branch's VASP tests: 99 passed, 22 skipped. The skipped ones need a VASP executable, which this machine doesn't have.
Master's versions of those tests against the branch's code: 7 failed. Three are the whole-number moments above. The other four are tests the branch rewrote for its new typing rules.
At least two skipped tests would also fail with VASP present: test_vasp_no_inputs and test_vasp_nelect_no_write read float_params['nelect'], which is now absent.
Every before-and-after result here comes from running the same script on both versions. For the crash after a finished run, a stub stood in for VASP and its output.
ruff and mypy pass on the VASP calculator, and master has no commits the branch lacks.
The full patch

### 193 s, chat

The page reads well. One wording fix (the `NELECT` figure came from my stub's electron count), then I'll serve it.

### 194 s, page

One electron removed in NELECT
I'd send it back. The first two fixes are small, but the last two need a decision about how types are recovered without the lists, and that is the author's design. If you pick either of the first two, I start on it straight away; nothing is posted or committed without asking you.

### 200 s, chat

- **Spin-polarised runs:** without `lorbit` set, they crash after VASP finishes.
- **Charge:** `charge=1` crashes.
- **Magnetic moments:** whole-number `magmom` lists are silently written to the wrong atoms, without `ISPIN = 2`.
- **Restarts:** some existing INCAR files no longer load, or load with the wrong types.

### 200 s, chat

Don't merge this branch as it stands. It replaces the VASP keyword type lists with guessing from the value, which breaks four ordinary uses that work on master:

### 200 s, chat

The branch's own VASP tests pass, but 22 were skipped because there is no VASP on this machine. I reproduced each problem by running the same script on both versions, with a stub in place of VASP for the crash after a finished run. I haven't changed anything in the repository.

### 200 s, chat

The page asks you to choose between sending it back to the author, having me fix it here, or merging anyway. I'd send it back, because the `magmom` and restart fixes depend on how the author wants to recover types without the lists.

### 200 s, chat

The review has the evidence, suggested fixes, smaller behaviour changes and the full patch: http://127.0.0.1:44363/…/?t=…
