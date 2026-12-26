### 10 s, chat

The change is mostly deletion of the key registries, so reading behaviour now depends on how each value looks. I'll put the diff on a page first, then test it.

### 28 s, page

VASP INCAR key review
Should the INCAR key removal merge into master?
No verdict yet. It waits for the VASP test suite on both branches, and for a comparison of how master and this branch read and write the same settings.
What the branch sets out to do
Set encut=400 on a VASP calculator today and ASE looks encut up in a list of known keys to learn that it is a float. This branch deletes nearly all of those lists. ASE instead goes by the value: a Python int is an integer setting, and -1 in an INCAR file is whatever it looks like. New VASP keys then work without an ASE change.
The change
Start with set, read_incar and _flatten in create_input.py. Most of the rest of that file is the deleted lists.

### 32 s, page thread

start: running the VASP tests on both branches

### 66 s, chat

The existing suite passes on both branches, but 22 tests skip there because they need a VASP binary. I'll run the same inputs through both versions of the code.

### 91 s, chat

The branch has clear regressions. My printout cut off the first INCAR line, so I'll fix that, then check that the failing paths are reachable from ordinary use.

### 100 s, page thread

start: found regressions reading and writing INCAR; confirming each one end to end

### 118 s, chat

Every regression is confirmed. I'll write the findings and verdict onto the page.

### 161 s, page

Don't merge the INCAR key removal yet
Set magmom=[1, 0, 2] on O, H, O, and this branch gives H the moment meant for the second O, and leaves out ISPIN = 2. There is no error. It also fails to load many ordinary INCAR files, and to read the results of a spin-polarised run that doesn't set LORBIT. All of these work on master.
The VASP tests pass, but the 22 that need a VASP program were skipped, here and on master.
What should happen to this branch today?
I recommend having me fix it first. The idea is sound, since new VASP keys would work without an ASE change, and the faults are confined to a few functions. If you pick the fix, I'll make it with tests and leave it uncommitted for you to read. Neither of the other picks makes me change or merge anything.
Merge it as it is
Everyone on master gets the five problems below until a follow-up lands. The magnetic-moment one gives no sign that it happened.
Hold it while I fix the five problems
The key lists stay deleted. You get a further change to review, and someone with VASP should still run the skipped tests before the merge.
Hold it and return it to the author
The author decides how to infer types. The merge waits for them, and this page is the list to send.
1. Integer magnetic moments are written wrongly, with no error
ASE groups atoms by element before writing files, so O, H, O becomes O, O, H, and the moments must be reordered to match.
You write
master
This branch
magmom=[1, 0, 2]
MAGMOM = 1*1.0000 1*2.0000 1*0.0000
ISPIN = 2
MAGMOM = 1 0 2
no ISPIN
magmom=[0, 1.5, 2]
MAGMOM = 1*0.0000 1*2.0000 1*1.5000
MAGMOM = 0 1.5 2
magmom=[[0,0,1], [0,0,2], [0,0,3]] with lnoncollinear=True
MAGMOM = 2*0.0000 1*1.0000 2*0.0000 1*3.0000 2*0.0000 1*2.0000
MAGMOM = [0, 0, 1] [0, 0, 2] [0, 0, 3]
Without ISPIN, VASP defaults to a calculation with no spin. The cause is that the first element decides the type. A list starting with an int is stored with the integer lists, and the code that reorders moments looks only at the float lists. m_constr fails the same way.
diff --git a/ase/calculators/vasp/create_input.py b/ase/calculators/vasp/create_input.py
index 4ac761db2..f0880c15f 100644
--- a/ase/calculators/vasp/create_input.py
+++ b/ase/calculators/vasp/create_input.py
@@ -1313,13 +568,15 @@ class GenerateVaspInput:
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
[1, 0, 2] and [0, 1.5, 2] both stop here, so write_incar never sees them as moments.
The commit “Consider only float MAGMOM” changed the test's integer moments to floats, so the suite no longer covers this case.
2. Some lookups still expect every key to exist
Master filled each known setting with None. The branch doesn't, and three places that index directly now raise KeyError.
What you do
Finish a spin-polarised run without setting lorbit
Results load, with a warning
KeyError: 'lorbit' after VASP has finished
Set charge=1
NELECT = 19.000000
KeyError: 'nelect', and also when nelect=20 is given
Read calc.encut after encut=400
400
KeyError: 'encut'
The first is in read_mag, which the branch leaves unchanged (vasp.py line 946):
if (p['lorbit'] is not None and p['lorbit'] >= 10) or (
p['lorbit'] is None and q['rwigs']
):
magnetic_moments = self._read_magnetic_moments(lines=lines)
The second is at create_input.py:922. The skipped test test_vasp_no_inputs also reads float_params['nelect'] directly, so it would fail where VASP is installed.
3. Ordinary INCAR files no longer load
This stops Vasp(restart=True) on a directory whose INCAR holds any of these lines.
INCAR line
SYSTEM = my water slab
Loads, keeping only my
ValueError
ENCUT = 400 !eV or ENCUT = 400 eV
400.0
ISMEAR = 0 ; SIGMA = 0.05
Loads ISMEAR, drops SIGMA
LDAUU = 0 3.5
[0.0, 3.5]
DIPOL = 0 0 0.5
[0.0, 0.0, 0.5]
LATTICE_CONSTRAINTS = .T. .F. .T.
[True, False, True]
Any line with more than one word after the = is now treated as a list, and its first word sets the type for the rest (create_input.py:1185):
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
4. Settings change type when read back
A negative integer doesn't pass isdigit(), so it becomes a float. Reading an INCAR and writing it again changes the file:
Written back by master
Written back by this branch
ISMEAR = -5
ISMEAR = -5.000000
IBRION = -1
IBRION = -1.000000
LDAUL = -1 2
LDAUL = -1.0 2.0
ALGO = F
ALGO = .FALSE.
Setting ismear=0 after that read still writes 0.000000. I had no VASP to test whether it accepts a decimal for these integer settings.
LUSE_VDW = .T. is now read as text rather than as true. A one-element list such as LDAUU = 4.0 becomes a single number, and setting a list there afterwards fails when the INCAR is written.
5. set rejects values it used to take
encut=None, ispin=None
Leaves the setting out
TypeError
kpar=np.int64(4)
KPAR = 4
iband=np.array([1, 2])
IBAND = 1 2
lreal=False, later lreal='Auto'
LREAL = Auto
ValueError when the INCAR is written
None matters most, because scripts use it to mean “VASP's default”.
What I ran, and what is still unknown
The VASP calculator tests and the VASP file tests give 115 passed and 22 skipped on this branch. The calculator tests alone give 88 passed and 22 skipped on master. The tables come from running the same settings through both versions. For the LORBIT failure I called the result-reading code with a stand-in for VASP's output.
No real VASP calculation was run. The branch also drops the test that an invalid true/false value raises an error, and has no changelog entry for these changes in behaviour.
The whole change
Four files. Most of create_input.py is the deleted key lists.

### 184 s, chat

Don't merge this branch into master yet. I found five regressions that master doesn't have, and the worst gives no error: integer magnetic moments such as `magmom=[1, 0, 2]` can go to the wrong atoms, and `ISPIN = 2` is left out.

### 184 s, chat

The branch also crashes when:
- loading many ordinary INCAR files
- reading results from a spin-polarised run that doesn't set `LORBIT`
- setting `charge`

### 184 s, chat

The VASP tests pass, but 22 were skipped because VASP isn't installed here. I found the regressions by running the same settings through both versions, not by running real VASP calculations.

### 184 s, chat

The review page has the evidence for each problem and the full diff: http://127.0.0.1:37505/…/?t=…

### 184 s, chat

The page asks you to choose between merging as is, holding it while I fix the five problems (my recommendation), and returning it to the author. I haven't changed anything in the repository.
