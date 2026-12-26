### 9 s, chat

I'll read the rest of the affected code and how Leaf's diff widget works, so I can get the diff on a page early.

### 35 s, chat

Reading alone turns up several suspicious paths. I'll put the diff on a page first, then run them against both branches.

### 41 s, page

VASP key registry review
Merge the removal of ASE's VASP key registry?
No verdict yet. It waits for the VASP tests on this branch, and for the same scripts run on master and review to compare behaviour.
What the change sets out to do
Today Vasp(encut=400) works because ASE lists encut as a float key. The branch deletes those lists, and ASE instead picks a key's type from the Python value it is given, or from how the text looks in an INCAR file. New VASP keys then need no change in ASE.
The change
Start with set and read_incar in create_input.py; most of the rest is deleted lists.

### 51 s, chat

The tests pass, but 22 skipped because they need a VASP binary, and those cover some of the paths I suspect. I'm running identical scripts on both branches with stub pseudopotentials.

### 73 s, chat

My probe drops the first INCAR line, and the stub POTCAR fails an assertion on master, so the write results aren't valid yet. I'll fix both.

### 90 s, chat

The integer `magmom` result is serious: moments come out wrong with no error. I'll correct the POTCAR stub so the `charge` comparison is valid, and run master's original tests against the new code.

### 110 s, chat

I have everything the verdict needs. Now I'll write it up on the page.

### 142 s, page

Don't merge this branch yet
Vasp(magmom=[1, 2, 3, 4], ispin=2) writes MAGMOM = 4*0.0000 on this branch, with no error. On master it writes the four moments. Vasp(charge=1) now crashes, and so does reading some ordinary INCAR files. The branch's tests pass, but they don't cover these cases.
Merge today, or hold for fixes?
I recommend holding. The goal, supporting new VASP keys without editing ASE, is sound, and each failure below can be fixed without bringing the full lists back. If you pick the fixes, I'll make them on review with a test for each and leave them uncommitted for you to read.
Hold it while I fix the failures
Nothing merges until you have read the fixes. Types stay on record only for the few keys ASE itself reads, such as magmom, nelect and kspacing.
Hold it and change nothing
The branch stays as it is, and you can take these findings to its author.
Merge it as it is
I merge review into master locally, without pushing. Scripts that pass whole-number moments then run with wrong magnetism and no warning.
1. Whole-number inputs can silently change the calculation
These are for four atoms in the order O, H, O, H. ASE regroups atoms by element before writing, so moments have to be reordered with them.
You write
master
This branch
magmom=[1, 2, 3, 4]
MAGMOM = 1*1.0000 1*3.0000 1*2.0000 1*4.0000
ISPIN = 2
MAGMOM = 1 2 3 4
In the wrong order, and ISPIN is missing, so the run is not spin-polarized
magmom=[1, 2, 3, 4], ispin=2
The same moments, reordered
MAGMOM = 4*0.0000. Every moment is lost
magmom=[0, 2.5, 0, 1.5]
Reordered, ISPIN = 2
MAGMOM = 0 2.5 0 1.5. The first value decides the type of the whole list
m_constr=[[1, 0, 0], …]
A flat list of numbers
[1, 0, 0] [1, 0, 0] …, brackets included
kspacing=1
No KPOINTS file, so VASP uses the spacing
Also writes a KPOINTS file with the default 1×1×1 grid, which VASP uses instead
Commit 62bdb2e1f, “Consider only float MAGMOM”, makes this deliberate for magmom, and the test that passed whole-number moments was changed to pass floats. Users get no warning of it.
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
Whole-number moments are stored here. write_incar looks for magmom only among the float lists, so it never sees them.
2. charge and calc.encut crash
Vasp(charge=1)
NELECT = 13.000000
KeyError: 'nelect'
Vasp(charge=0)
Writes no NELECT
Vasp(encut=400).encut
400
KeyError: 'encut'
Vasp().encut
None
The lookups are at create_input.py:922 and vasp.py:651. The existing charge tests exercise the first one, but they need a VASP program and were skipped here. Run them on a machine that has VASP before any merge.
@@ -1193,24 +464,8 @@ class GenerateVaspInput:
self.special_params = {}
self.dict_params = {}
self.atoms = None
- for key in float_keys:
- self.float_params[key] = None
for key in exp_keys:
self.exp_params[key] = None
- for key in string_keys:
- self.string_params[key] = None
- for key in int_keys:
- self.int_params[key] = None
- for key in bool_keys:
- self.bool_params[key] = None
- for key in list_bool_keys:
- self.list_bool_params[key] = None
- for key in list_int_keys:
- self.list_int_params[key] = None
- for key in list_float_keys:
- self.list_float_params[key] = None
- for key in special_keys:
- self.special_params[key] = None
for key in dict_keys:
self.dict_params[key] = None
The deleted loop is what put nelect and encut in float_params. Two plain [...] lookups still rely on it.
3. Ordinary INCAR files fail to load, or load with the wrong type
This affects restarts, which read the old INCAR back.
The file says
SYSTEM = my test run
Reads 'my'
ValueError
DIPOL = 0 0.5 0.5
Reads three floats
ValueError, because the first value looks like an integer
LDAUU = 0 4.0
Reads two floats
ValueError, same cause
ENCUT = 400 eV
400.0
ISMEAR = -5
-5, written back as -5
-5.0, written back as -5.000000
IBRION = -1
-1, written back as -1
-1.0, written back as -1.000000
ALGO = F
'F' (Fast)
False
Negative integers become floats because '-5'.isdigit() is false. I had no VASP program to check whether it accepts ISMEAR = -5.000000 for an integer key.
The new parsing starts at create_input.py:1182:
)
# non-registered keys
elif len(_args_without_comment(data)) > 3: # multiple values
data = _args_without_comment(data)
if data[2].lower() in _T_STRINGS | _F_STRINGS:
value = [_from_vasp_bool(x) for x in data[2:]]
self.set_if_none(self.list_bool_params, key, value)
elif data[2].isdigit():
value = [int(x) for x in data[2:]]
self.set_if_none(self.list_int_params, key, value)
value = [float(x) for x in data[2:]]
self.set_if_none(self.list_float_params, key, value)
elif data[2].lower() in _T_STRINGS | _F_STRINGS:
value = _from_vasp_bool(data[2])
self.set_if_none(self.bool_params, key, value)
self.set_if_none(self.int_params, key, int(data[2]))
try:
self.set_if_none(self.float_params, key, float(data[2]))
except ValueError:
4. Values that set used to take now raise
Vasp(encut=None)
Leaves the key out
TypeError
ismear=np.int64(0), encut=np.float32(400)
Written normally
magmom=np.array([1, 2, 3, 4])
lreal=False, then calc.set(lreal='Auto')
LREAL = Auto
ValueError when writing, because the first value fixes the type
What I checked
The VASP tests on this branch: 99 passed, 22 skipped. All 22 need a VASP program.
The VASP tests from master, run on this branch's code: 7 failed, 81 passed, 22 skipped. The branch edited those tests to match its new behaviour.
The same script on both versions, which produced every row above. It uses stand-in pseudopotential files and never runs VASP. It is saved with this page as files/probe.py.
These gave the same result on both: ldau_luj, xc='hse06', float magmom, and LREAL = Auto.
Two smaller gaps: the branch has no changelog entry, and code outside ASE that imports lists such as float_keys from create_input will stop importing.
The whole change

### 162 s, page

The new parsing starts at create_input.py:1184:
self.set_if_none(self.string_params, key, data[2])

### 193 s, chat

I recommend not merging this today. On this branch, `Vasp(magmom=[1, 2, 3, 4], ispin=2)` writes all-zero magnetic moments with no error, where `master` writes the right ones. `Vasp(charge=1)` now crashes, and so does loading some ordinary `INCAR` files.

### 193 s, chat

It has each failure compared with `master`, and the full diff. It asks you whether to hold the branch while I fix the failures (my recommendation), hold it unchanged, or merge it as it is.

### 193 s, chat

The branch's VASP tests pass (99), but another 22 were skipped because there is no VASP program here, including the ones that cover `charge`. I compared the input files ASE writes and reads and never ran VASP itself, so run those 22 on a machine that has it before any merge. I haven't changed anything in the repository.

### 193 s, chat

The review is here: http://127.0.0.1:45551/…/?t=…

### 201 s, page thread

comment: Can you run the VASP tests on the `review` branch on a machine that has a VASP program, and tell me what fails? They are in `ase/test/calculator/vasp`. 22 of them were skipped here because there is no VASP program, including the ones that cover `charge`.

My advice is to run those 22 before any merge. Two things to know first:

- I expect the `charge` tests to fail on the branch as it stands, since `Vasp(charge=1)` raises `KeyError: 'nelect'`.
- If you choose to have me fix the failures first, the run is most useful after those fixes.

If some fail, reply with which ones.

<lf-options id="vasp-skipped-tests-run">
<lf-option id="vasp-skipped-tests-run-passed" label="They all passed"><strong>They all passed</strong></lf-option>
<lf-option id="vasp-skipped-tests-run-failed" label="Some failed"><strong>Some failed</strong> Name them in a reply.</lf-option>
<lf-option id="vasp-skipped-tests-run-no-machine" label="I have no machine with VASP"><strong>I have no machine with VASP</strong> Those paths stay untested.</lf-option>
</lf-options>
