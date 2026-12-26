### 147 s, page

VASP INCAR review
Don’t merge this branch yet: common VASP runs break
A spin-polarized run that doesn’t set LORBIT now finishes in VASP and then crashes while ASE reads the results. On master it returns the magnetic moment. I confirmed this and the faults below by running the same calls on both versions. The VASP tests pass on the branch, but those that would reach the first two crashes need a VASP installation or don’t exist.
What should happen to this branch today?
I recommend holding it and letting me fix it. The goal, accepting any INCAR key without a registry, is sound, and the faults are confined to a few places. If you pick the fix, I’ll make it on review with a test for each fault and leave it uncommitted. Any other pick changes nothing in the repository.
Merge it as it stands
Users get the crashes and the misordered MAGMOM described below.
Hold it while I fix the faults
You review a further change before merging. The registry stays gone, except for a short list of keys whose type can’t be guessed.
Hold it and send the findings to the author
I draft the review comment for you to post. The merge waits on the author, the author.
What the change does
master lists several hundred INCAR keys with their types. The branch deletes nearly all of those lists, a net 789 lines, and infers each type from the value: the Python type when you set a key, the text when ASE reads an INCAR. Two things follow, and they cause most of the faults: a key you didn’t set no longer exists in the parameter dictionaries, and 400 and 400.0 now go to different ones.
Faults that should block the merge
1. Spin-polarized runs crash after VASP finishes
Vasp(ispin=2) without lorbit raises KeyError: 'lorbit' in read_mag, which every calculation calls through read_results. Magnetic moments on the atoms lead to the same path. rwigs on the next line has the same problem. These lines, at ase/calculators/vasp/vasp.py:946, are not in the patch: the branch switched other lookups to .get and missed them.
p = self.int_params
q = self.list_float_params
if self.spinpol:
magnetic_moment = self._read_magnetic_moment(lines=lines)
if (p['lorbit'] is not None and p['lorbit'] >= 10) or (
p['lorbit'] is None and q['rwigs']
):
2. Setting charge crashes before VASP starts
Vasp(charge=1) raises KeyError: 'nelect', and so does charge=0. Giving nelect=21 as an integer as well doesn’t help, because it is stored with the integers. On master, charge=1 writes NELECT = 21.000000 for my 22-electron example. The lookup is at ase/calculators/vasp/create_input.py:922, also outside the patch. test_vasp_charge.py covers this, but its tests are skipped without VASP.
if (
'charge' in self.input_params
and self.input_params['charge'] is not None
nelect_val = _calc_nelect_from_charge(
self.float_params['nelect'],
self.input_params['charge'],
self.default_nelect_from_ppp(),
)
if nelect_val:
float_dct['nelect'] = f'{nelect_val:{FLOAT_FORMAT}}'
3. Integer magnetic moments go to the wrong atoms, with no error
ASE groups atoms by element before writing them, so moments must be reordered to match. For atoms Fe, O, Fe, written as Fe, Fe, O:
Input
master
Branch
magmom=[5, 0, -5]
1*5.0000 1*-5.0000 1*0.0000 and ISPIN = 2
5 0 -5, no ISPIN
magmom=[[0, 0, 1], …]
2*0.0000 1*1.0000 …
[0, 0, 1] [0, 0, 1] …
m_constr=[[0, 0, 1], …]
In the first row the second iron gets 0 and the oxygen gets −5. Without ISPIN = 2, VASP’s default is a run without spin. A list that merely starts with an integer, such as [0, 2.5, -5], fails the same way. An existing test used integer moments; the branch converts them to floats:
4. Reading an existing INCAR fails or changes its values
This affects Vasp(restart=True) and read_incar. The new reader (create_input.py:1185) guesses from the first word, and recognises only unsigned digits as integers.
INCAR line
LDAUU = 0 4.5
Reads 0.0, 4.5
ValueError
ENCUT = 400 !cutoff
Reads 400
SYSTEM = Fe bulk
Reads Fe
ISMEAR = 0 ; SIGMA = 0.05
Reads 0, ignores the rest
ISMEAR = -5
Integer, rewritten as -5
Float, rewritten as -5.000000
IBRION = -1
Integer, rewritten as -1
Float, rewritten as -1.000000
LDAUL = -1 2
Rewritten as -1 2
Rewritten as -1.0 2.0
ALGO = F
Rewritten as F (Fast)
Rewritten as .FALSE.
LUSE_VDW = .T.
True
The text .T., so ASE skips copying the vdW kernel
I had no VASP here to see how it treats ISMEAR = -5.000000. It expects an integer there.
Smaller regressions
Call
Vasp(encut=400).encut
400
KeyError
kspacing=1 or -1
1 skips KPOINTS; −1 is rejected
Both write a KPOINTS file
set(ispin=None)
Leaves the key unset
TypeError, unless the key is already set
nsw=np.int64(5)
Works
TypeError; also integer arrays and np.float32
The branch has no changelog entry for the change in behaviour.
What I ran
VASP calculator tests: 99 passed and 22 skipped on the branch, 88 passed and 22 skipped on master. Part of the increase comes from splitting one boolean test into 12 cases.
Three test edits hide lost behaviour: moments and encut became floats, and the cases for .T, tbob and invalid booleans were dropped.
For fault 1, I called read_mag with a one-line sample OUTCAR. For fault 2, I supplied the electron count instead of reading a real POTCAR. Nothing here ran VASP itself.
Ruff passes on the VASP code, and mypy passes on create_input.py.
The whole patch
17 commits, 4 files, compared with master at 3eb6aa987. Most of it is the deleted key lists.

### 159 s, page

VASP calculator tests: 99 passed and 22 skipped on the branch, 88 passed and 22 skipped on master. The 11 extra come from splitting one boolean test into 12 cases.

### 183 s, chat

Don't merge this today: the branch breaks common VASP runs that work on `master`. The worst is a spin-polarized run without `LORBIT`: ASE crashes while reading the results after VASP finishes. Another gives no error at all: integer `magmom` values can go to the wrong atoms.

### 183 s, chat

The full review compares each fault with `master` and asks what you want to do with the branch: http://127.0.0.1:40833/…/?t=…

### 183 s, chat

I recommend holding it while I fix the faults. If you pick that on the page, I'll add a test for each and leave the changes uncommitted.

### 183 s, chat

The VASP tests pass on the branch, but 22 are skipped because VASP isn't installed here, including the ones that would catch the `charge` crash. I reproduced the faults by calling ASE directly, without running VASP. I haven't changed the repository.
