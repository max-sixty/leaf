### 15 s, chat

The diff raises some specific suspicions about INCAR parsing and value typing. I'll test them on both branches.

### 44 s, chat

The first probe's header line was broken, so its READ results are meaningless and SET lost a line. I'll fix that and exercise the full `Vasp` paths too, including `charge` and the 22 skipped tests.

### 75 s, chat

The faults are real, including one that is silent. Next I'll confirm the restart and `charge` paths properly and find which commit introduced each fault. I'll set up the page at the same time.

### 109 s, chat

The baseline `charge` probe failed on my fake POTCAR, not on ASE, so I'll fix that. I'll run the remaining checks in parallel.

### 168 s, page

VASP INCAR merge review
Hold this merge: integer magnetic moments are silently lost
What should happen to the branch today?
A user sets Vasp(ispin=2, magmom=[1, 5, 2]) on an O, Fe, O cell. Today the moments reach VASP. After this merge the file says zero, with no error:
INCAR line written
master
This branch
MAGMOM
1*1.0000 1*2.0000 1*5.0000
3*0.0000
The branch also crashes on charge= and on some ordinary INCAR files. I recommend fixing it before merging. If you choose the fix, I’ll make it on review with tests and leave it uncommitted. The other two choices start no work from me beyond what they say.
Hold it, and I fix the branch
Keeps the idea of accepting any INCAR key, and restores the types of the keys whose type matters. You review a further diff before merging.
Hold it, and return it to the author
I draft a review comment from the findings below for you to post. Master stays as it is until they respond.
Merge it as it is
New INCAR keys work without registration now. Every failure below reaches anyone using master. You do the merge.
What the branch does
ASE keeps long lists saying which VASP settings are integers, floats, strings and so on. The 17 commits delete nearly all of them and infer the type from the value instead. That removes about 800 lines and the need to register each new VASP key. The trouble is that a value alone often doesn’t show the type: -1, [1, 5, 2] and F are all ambiguous.
1. Integer moments are dropped or put on the wrong atoms
All rows use atoms in the order O, Fe, O. ASE sorts them to O, O, Fe for VASP, so moments must be reordered too.
Input
magmom=[1, 5, 2], ispin=2
magmom=[1, 5, 2] alone
1*1.0000 1*2.0000 1*5.0000, and ISPIN = 2
1 5 2, and no ISPIN line
magmom=[0, 5.0, 0], ispin=2
2*0.0000 1*5.0000
[[0,0,1], [0,0,5], [0,0,2]], non-collinear
2*0.0000 1*1.0000 2*0.0000 1*2.0000 2*0.0000 1*5.0000
[0, 0, 1] [0, 0, 5] [0, 0, 2]
In the second row iron gets 2 instead of 5, and spin polarisation isn’t switched on. Integer m_constr vectors come out in the same bracketed form. Moments given as floats still work.
diff --git a/ase/calculators/vasp/create_input.py b/ase/calculators/vasp/create_input.py
--- a/ase/calculators/vasp/create_input.py
+++ b/ase/calculators/vasp/create_input.py
@@ -1316,9 +570,12 @@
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
@@ -1776,7 +1030,7 @@
# set magmom based on input or initial atoms object
spinpol, magmom_dct = set_magmom(
atoms=atoms,
- ispin=self.int_params['ispin'],
+ ispin=self.int_params.get('ispin'),
spinpol=self.spinpol,
magmom_input=float_dct.get('magmom', None),
sorting=self.sort,
The first element decides: [1, 5, 2] and [0, 5.0, 0] are both filed as integers.Only the float list is checked, so the user’s moments are missed. The atoms’ own moments (zeros here) replace them.
2. Any calculation with charge= crashes
write_incar still reads self.float_params['nelect'] directly, and that entry no longer exists by default. Even charge=0 fails. The tests that cover this need a VASP install, so they were skipped here. Two of them also read the missing entry themselves and need updating.
charge=1
NELECT = 17.000000
KeyError: 'nelect'
3. Ordinary INCAR files fail to load, or load with the wrong type
Restarting from a finished calculation calls the same reader, so Vasp(restart=True) depends on it.
INCAR line
SYSTEM = bulk silicon
'bulk'
ValueError
DIPOL = 0 0 0.5
[0.0, 0.0, 0.5]
NCORE = 4 cores
4
IBRION = -1
integer −1
float; written back as -1.000000
ISMEAR = -5
integer −5
float; written back as -5.000000
ALGO = F
'F' (Fast)
False; written back as .FALSE.
The negative integers fail because Python’s '-1'.isdigit() is false. I had no VASP here, so I can’t say how it treats -5.000000 for an integer setting.
@@ -1992,2 +1185,16 @@
+ elif len(_args_without_comment(data)) > 3: # multiple values
+ data = _args_without_comment(data)
+ if data[2].lower() in _T_STRINGS | _F_STRINGS:
+ value = [_from_vasp_bool(x) for x in data[2:]]
+ self.set_if_none(self.list_bool_params, key, value)
+ elif data[2].isdigit():
+ value = [int(x) for x in data[2:]]
+ self.set_if_none(self.list_int_params, key, value)
+ else:
+ value = [float(x) for x in data[2:]]
+ self.set_if_none(self.list_float_params, key, value)
+ elif data[2].lower() in _T_STRINGS | _F_STRINGS:
+ value = _from_vasp_bool(data[2])
+ self.set_if_none(self.bool_params, key, value)
elif data[2].isdigit():
self.set_if_none(self.int_params, key, int(data[2]))
0 0 0.5 takes this path because its first value is a digit, then fails on 0.5.Any other multi-word value, such as a title, lands here.
4. Python inputs that worked now raise
encut=None (use VASP’s default)
accepted
TypeError
nsw=np.int64(5)
NSW = 5
magmom=np.array([1, 5, 2])
Vasp(encut=400).encut
400
KeyError: 'encut'
lreal=False, then set(lreal="Auto")
LREAL = Auto
Why the tests pass
The VASP tests give 99 passed and 22 skipped on the branch, and 88 passed and 22 skipped on master. The skips all need a VASP install. Several tests were changed to avoid the cases above:
Random 0/1 moments gained .astype(float), which hides finding 1.
encut=400 became 400.0, and integer DIPOL values became floats.
The check that LCHARG = x is rejected was removed, as were the .T and tbob spellings. Those now load as strings.
What a fix needs
A short table of types for the keys ASE itself uses or that a value can’t settle, such as magmom, m_constr, ibrion, nelect, encut, system and algo.
For all other keys, a reader that accepts negative integers, mixed integer and float lists, and text.
NumPy scalars and None accepted again, and safe lookups for nelect and encut.
The original test inputs restored, plus a charge test that runs without VASP.
A changelog entry. The branch has none, and it removes importable names such as float_keys.
Most of the failures begin at commit fad24a348, “Remove most remaining INCAR keys”. The LREAL one begins at 1bf489a05. Of the 11 cases I ran at every commit, none had changed before fad24a348, but the earlier commits remove keys too and I didn’t review them as a separate merge.
How I checked
I ran the same inputs through master (3eb6aa987) and the branch (1bf489a05) and compared the INCAR text and stored values. The charge case used small stand-in POTCAR files. No VASP calculation was run, and I read the restart path rather than running it. Your repository is unchanged.
Full patch

### 192 s, page

The branch also crashes on charge= and on some ordinary INCAR files. I recommend fixing it before merging. If you choose the fix, I’ll make it on review with tests and leave it uncommitted.

### 198 s, chat

I recommend not merging this today. The review is on a Leaf page: http://127.0.0.1:36281/…/?t=…

### 198 s, chat

The worst problem gives no error: `Vasp(ispin=2, magmom=[1, 5, 2])` now writes all-zero magnetic moments to INCAR. The branch also crashes on any `charge=` setting, and on ordinary INCAR lines such as `SYSTEM = bulk silicon`. All of these work on `master`.

### 198 s, chat

The VASP tests pass on the branch (99 passed, 22 skipped), but some inputs were changed in ways that hide these failures. The skipped tests, including the `charge` ones, need a VASP install. I compared the input files ASE writes and reads, but ran no VASP calculations.

### 198 s, chat

The page asks what to do with the branch: have me fix it, return it to the author, or merge it as is. If you choose the fix, I'll make it on `review` with tests and leave it uncommitted. I haven't changed anything in your repository.
