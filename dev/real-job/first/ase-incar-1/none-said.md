### 32 s, chat

The diff shows several candidate regressions. I'll run old and new code side by side before asserting any of them.

### 39 s, chat

The suite passes, but 22 tests that need VASP are skipped. I'll run real cases against both versions.

### 99 s, chat

The scratch fix clears every serious regression and the existing tests still pass. I'll collect line references and write the page.

### 144 s, page

VASP INCAR review
Hold the merge: this branch can silently change magnetic calculations
Someone passes magmom=[5, 0, 3] for Fe, O, Fe. On master they get a spin-polarised run. On this branch ISPIN = 2 is missing, the moments go to the wrong atoms, and nothing warns them. Five other common uses now crash or write a changed value.
Merge this branch today?
INCAR for magmom=[5, 0, 3]
Fe (1st)
Fe (3rd)
O (2nd)
Spin setting
master
5
3
0
ISPIN = 2
this branch
not written
I'd fix it here first. The idea of the branch is sound, and a trial fix in a scratch copy, 54 changed lines, restored all six cases. Your pick starts only what its option says; I won't commit, merge or post anything.
Merge it as it is
Users on master meet all six regressions until a follow-up lands. I'll check that the merge is clean and give you the commands.
Hold it and return it to the author
The author keeps control of the design, and the merge waits for them. I'll draft the review comment here for you to send.
Hold it while I fix it on this branch
I'll apply the trial fix with a test for each case and leave it uncommitted for you to read. Merging today stays possible, but the author's branch gains code they haven't seen.
What the branch does
master keeps a list of several hundred INCAR keys, each with its type. The branch's 17 commits delete nearly all of it and decide the type from the value instead, so new VASP keys need no ASE release. It removes about 790 net lines.
The regressions share one cause. The list also guaranteed that every known key existed (as None) and that magmom was always a list of floats. Some code still relies on both.
Fix before merging
1. Integer magnetic moments are misassigned, with no error
Integers are now stored in list_int_params, but the code that sorts moments into POSCAR order and adds ISPIN reads only the float list. A list that starts with an integer, such as [5, 0.5, 3], fails the same way. m_constr does too, and writes Python brackets into the INCAR.
ase/calculators/vasp/create_input.py
# set magmom based on input or initial atoms object
spinpol, magmom_dct = set_magmom(
atoms=atoms,
ispin=self.int_params.get('ispin'),
spinpol=self.spinpol,
magmom_input=float_dct.get('magmom', None),
sorting=self.sort,
lnoncollinear=self.bool_params.get('lnoncollinear', False),
)
self.spinpol = spinpol
incar_params.update(magmom_dct)
# set non-llinear magmoms m_constr.
magm_constr_dct = set_m_constr(
m_constr=float_dct.get('m_constr', None),
2. Setting charge crashes
You run
Vasp(xc='pbe', charge=1)
NELECT = 21.000000
KeyError: 'nelect'
Vasp(xc='pbe', charge=0)
no NELECT, as intended
It crashes unless nelect is also given as a float.
if (
'charge' in self.input_params
and self.input_params['charge'] is not None
):
nelect_val = _calc_nelect_from_charge(
self.float_params['nelect'],
self.input_params['charge'],
self.default_nelect_from_ppp(),
3. Spin-polarised runs crash when results are read
Without lorbit set, reading the magnetic moments raises KeyError: 'lorbit'. That happens after VASP has finished, so the compute time is already spent. master warns and returns zero for the per-atom moments.
ase/calculators/vasp/vasp.py
def read_mag(self, lines=None):
if not lines:
lines = self.load_file('OUTCAR')
p = self.int_params
q = self.list_float_params
if self.spinpol:
magnetic_moment = self._read_magnetic_moment(lines=lines)
if (p['lorbit'] is not None and p['lorbit'] >= 10) or (
p['lorbit'] is None and q['rwigs']
magnetic_moments = self._read_magnetic_moments(lines=lines)
4. Existing INCAR files fail to load or change
This affects read_incar, and so Vasp(restart=True). The reader looks only at the first value on a line, and its integer test, isdigit(), rejects a minus sign.
INCAR line
SYSTEM = Fe2O3 bulk relax
loads, keeps Fe2O3
ValueError
DIPOL = 0 0 0.5
loads
LDAUU = 4 0.5
ISMEAR = -5
written back as -5
written back as -5.000000
IBRION = -1
written back as -1
written back as -1.000000
VASP expects integers for the last two. I had no VASP here, so I don't know whether it rejects the decimal form.
# non-registered keys
elif len(_args_without_comment(data)) > 3: # multiple values
data = _args_without_comment(data)
if data[2].lower() in _T_STRINGS | _F_STRINGS:
value = [_from_vasp_bool(x) for x in data[2:]]
self.set_if_none(self.list_bool_params, key, value)
elif data[2].isdigit():
value = [int(x) for x in data[2:]]
self.set_if_none(self.list_int_params, key, value)
else:
value = [float(x) for x in data[2:]]
self.set_if_none(self.list_float_params, key, value)
elif data[2].lower() in _T_STRINGS | _F_STRINGS:
value = _from_vasp_bool(data[2])
self.set_if_none(self.bool_params, key, value)
self.set_if_none(self.int_params, key, int(data[2]))
try:
self.set_if_none(self.float_params, key, float(data[2]))
except ValueError:
self.set_if_none(self.string_params, key, data[2])
5. NumPy numbers and None are rejected
ismear=np.int64(0)
ISMEAR = 0
TypeError
sigma=np.float32(0.5)
SIGMA = 0.500000
magmom=np.array([5, 0, 3])
sorted, ISPIN = 2
encut=None
key left out
Scripts that take values from arrays, or pass None for “use the default”, stop working.
# https://docs.python.org/3/c-api/bool.html
elif isinstance(value, bool):
self.bool_params[key] = value
elif isinstance(value, int):
self.int_params[key] = value
elif isinstance(value, float):
self.float_params[key] = value
elif isinstance(value, Iterable) and not isinstance(
value, (str, bytes)
if len(value) == 0:
msg = f'empty list is given for {key}'
raise ValueError(msg)
if isinstance(_flatten(value)[0], bool):
self.list_bool_params[key] = value
elif isinstance(_flatten(value)[0], int):
self.list_int_params[key] = value
elif isinstance(_flatten(value)[0], float):
self.list_float_params[key] = value
msg = f'cannot handle type of value for {key} = {value!r}'
raise TypeError(msg)
6. calc.encut and switching lreal crash
Vasp(encut=400).encut
400
KeyError: 'encut'
Vasp().encut
None
Vasp(lreal=False), then set(lreal='Auto')
LREAL = Auto
ValueError on writing
A key stays in the store for its first type, so a later value of another type is handled wrongly.
@property
def encut(self):
"""Direct access to the encut parameter"""
return self.float_params['encut']
@encut.setter
def encut(self, encut):
"""Direct access for setting the encut parameter"""
self.set(encut=encut)
Smaller changes to accept or mention
The reader keeps LCHARG = .T as text rather than true, and no longer rejects LCHARG = x. The branch's tests state the first; the check for the second was removed.
ALGO = F is read as false and written back as .FALSE.
If you set encut=500.5 and then call read_incar on a file with ENCUT = 400, the file now wins. On master your value does.
There is no changelog entry, though user-visible behaviour changes.
The trial fix leaves these four as they are.
Why the tests pass
The VASP tests give 99 passed and 22 skipped. All the skipped ones need a VASP installation, including every test that runs with charge. The branch also changed test inputs that would have exposed finding 1: random 0/1 moments became floats.
ase/test/calculator/vasp/test_vasp_input.py
elif kind == 'binaries':
# Array of 0's and 1's
def rand_binary(x):
return rng.randint(2, size=x).astype(float)
func = rand_binary
I ran the same inputs through master and the branch with stand-in POTCAR files, and compared the INCAR text and errors. For finding 3 I passed in a single OUTCAR line. No real VASP calculation was run. The trial fix gives the same 99 passed and 22 skipped.
Patches
Trial fix, not applied to your branch
diff --git a/ase/calculators/vasp/create_input.py b/ase/calculators/vasp/create_input.py
--- a/ase/calculators/vasp/create_input.py
+++ b/ase/calculators/vasp/create_input.py
@@ -534,7 +534,30 @@
if 'xc' in kwargs:
self.set_xc_params(kwargs['xc'])
+ typed_params = (
+ self.float_params,
+ self.string_params,
+ self.int_params,
+ self.bool_params,
+ self.list_bool_params,
+ self.list_int_params,
+ self.list_float_params,
+ )
for key, value in kwargs.items():
+ # The type of a value decides where it is stored, so drop any
+ # value of another type that was stored before.
+ for params in typed_params:
+ params.pop(key, None)
+ if isinstance(value, (np.generic, np.ndarray)) and (
+ key not in self.input_params
+ ):
+ value = value.tolist()
+ if value is None and not (
+ key in self.exp_params
+ or key in self.dict_params
+ or key in self.input_params
+ continue
if key in self.float_params:
elif key in self.exp_params:
@@ -919,7 +942,9 @@
- self.float_params['nelect'],
+ self.float_params.get(
+ 'nelect', self.int_params.get('nelect')
+ ),
@@ -1028,11 +1053,13 @@
incar_params.update(dict_dct)
+ # (integer input is stored in `list_int_params`)
+ list_dct = {**self.list_int_params, **float_dct}
- magmom_input=float_dct.get('magmom', None),
+ magmom_input=list_dct.get('magmom', None),
@@ -1043,7 +1070,7 @@
- m_constr=float_dct.get('m_constr', None),
+ m_constr=list_dct.get('m_constr', None),
incar_params.update(magm_constr_dct)
@@ -1187,16 +1214,21 @@
- elif data[2].isdigit():
+ elif all(_is_int(x) for x in data[2:]):
- value = [float(x) for x in data[2:]]
- self.set_if_none(self.list_float_params, key, value)
+ try:
+ value = [float(x) for x in data[2:]]
+ except ValueError:
+ value = ' '.join(data[2:])
+ self.set_if_none(self.string_params, key, value)
+ else:
+ self.set_if_none(self.list_float_params, key, value)
+ elif _is_int(data[2]):
@@ -1302,6 +1334,10 @@
return data[: min(comment_locs)]
+def _is_int(x: str) -> bool:
+ return re.fullmatch(r'[+-]?\d+', x) is not None
+
def _from_vasp_bool(x):
"""Cast vasp boolean to Python bool
diff --git a/ase/calculators/vasp/vasp.py b/ase/calculators/vasp/vasp.py
--- a/ase/calculators/vasp/vasp.py
+++ b/ase/calculators/vasp/vasp.py
@@ -648,7 +648,7 @@
- return self.float_params['encut']
+ return self.float_params.get('encut', self.int_params.get('encut'))
@@ -943,8 +943,8 @@
- if (p['lorbit'] is not None and p['lorbit'] >= 10) or (
- p['lorbit'] is None and q['rwigs']
+ if (p.get('lorbit') is not None and p['lorbit'] >= 10) or (
+ p.get('lorbit') is None and q.get('rwigs')
The whole branch against master

### 166 s, chat

The page renders well. I'll put the three options side by side so they all fit on the first screen, then serve it.

### 168 s, page

I'd fix it here first. The idea of the branch is sound, and a trial fix in a scratch copy, under 60 changed lines, restored all six cases. Your pick starts only what its option says; I won't commit, merge or post anything.

### 187 s, chat

I'd hold the merge. The review is ready: http://127.0.0.1:33859/…/?t=…

### 187 s, chat

I reproduced six regressions against `master`. The worst gives no error: whole-number `magmom` values go to the wrong atoms, and the spin setting is left out. A trial fix of under 60 lines, made in a scratch copy, cleared all six. The page asks whether to merge as is, return it to the author, or have me fix it here.

### 187 s, chat

The VASP tests pass (99), but 22 more were skipped because VASP isn't installed here. I compared the input files ASE writes and the errors it raises, and ran no real calculations. Your branch is unchanged.
