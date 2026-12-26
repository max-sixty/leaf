### 35 s, chat

The main risk is already visible: keys used to have registered types, and now the type is inferred from the value. I'll set up the page and a master copy to compare against.

### 49 s, chat

Existing tests pass on both sides, but all the charge tests are skipped because VASP isn't installed. I'll put the change up for you to read, then test the behaviours those skips hide.

### 61 s, page

VASP INCAR review
Should the VASP INCAR change merge?
No verdict yet. The VASP tests that can run here pass on both sides. I am now comparing how each side handles real inputs, including the charge and restart code whose tests need a VASP install.
What it sets out to do
Today, when you write Vasp(encut=400), ASE looks encut up in long lists of known INCAR keys to learn it is a float. The branch deletes nearly all those lists and takes the type from the value itself, so new VASP keys work without registration.
The logic that changed
The whole patch
Four files, mostly deleted key lists.

### 65 s, page thread

start: running the same inputs through both versions

### 90 s, chat

The change is up to read, no verdict yet: http://127.0.0.1:46381/…/?t=…

### 97 s, chat

Several failures confirmed. Before I rate them, I'm checking how reachable they are from normal runs and restarts.

### 118 s, chat

Both reproduce through the calculator's normal write and read paths. Now for the verdict on the page.

### 147 s, page

Don’t merge the VASP INCAR change yet
What should happen to the branch today?
The idea is sound, but ordinary calculations that work on master break on this branch, and one of them gives wrong input without an error. I'd fix the branch first.
What someone does
master
This branch
Sets magmom=[3, 3] on iron
Writes moments of 3.0
Writes 2.3, silently
Sets charge=1
Writes NELECT
KeyError
Runs a spin-polarized job without lorbit
Returns results
KeyError after VASP finishes
Restarts from an INCAR with SYSTEM = bulk Al
Reads it
ValueError
If you pick the fix, I'll change this branch, add a test for each case below, and leave it all uncommitted for you to read. Picking either of the others starts no work from me, and I won't run the merge.
Merge as it is
Every failure on this page reaches master, including the silent one.
Hold the merge while I fix the branch
Keeps the shorter code. The fixes are local to three files' worth of lookups, type checks and parsing, but need your review before merging.
Hold the merge and return it to its author
This page is the list of what to fix. Nothing merges until they reply.
What breaks
I ran the same inputs through master (3eb6aa987) and this branch (1bf489a05). All five problems have one root: a key's type used to come from a list, and now comes from whatever value it was given. A key nobody set is also now missing, where it used to be None.
1. Integer magnetic moments are ignored
You ask for magmom=[3, 3] on bulk iron. The integers are filed with the integer lists, but the code that sorts, checks and writes moments looks only in the float lists (create_input.py:1034). It then uses the moments already on the atoms.
master MAGMOM = 2*3.0000 | ISPIN = 2
branch MAGMOM = 2*2.3000 | ISPIN = 2
If the atoms carry no moments, ISPIN = 2 is not written, and the moments go out in your order, not the sorted order the POSCAR uses. For Fe, O, Fe with [5, 0, 3], master writes 5, 3, 0 and the branch 5, 0, 3, so oxygen gets 3. A wrong-length list is no longer rejected. A list that merely starts with an integer, such as [5, 0.6, 3], fails the same way.
The branch's own test had integer moments and was changed to floats, which is why it passes. Integer m_constr values fail too: they are written with Python brackets.
2. Any charge crashes
Vasp(charge=1) stops while writing the INCAR, because create_input.py:922 still reads self.float_params['nelect'] directly. An integer nelect alongside it crashes as well. Tests for this exist in test_vasp_charge.py, but they are skipped without VASP.
KeyError: 'nelect'
3. Spin-polarized runs crash when results are read
Unless lorbit was set, read_mag fails at vasp.py:947. ASE calls it after every run, so the compute time is spent before the error appears. With lorbit=11 it works.
master (4.4, array([0., 0.]))
branch KeyError: 'lorbit'
4. Many valid INCAR files can't be read back
Restarting reads the INCAR. The branch picks a type from the first value and applies it to the rest of the line.
INCAR line
SYSTEM = bulk Al relax
'bulk'
DIPOL = 0 0 0.5
[0.0, 0.0, 0.5]
ENCUT = 400 !cutoff
400.0
ISMEAR = -5
-5
-5.0, rewritten as -5.000000
LDAUL = -1 2
[-1, 2]
[-1.0, 2.0]
ASE can write the SYSTEM, DIPOL and ISMEAR lines itself, so it fails on its own files. I couldn't check whether VASP accepts -5.000000 for an integer setting.
5. Common ways of setting values now fail
Call
Vasp(encut=None)
Uses VASP's default
TypeError
nbands=np.int64(20)
NBANDS = 20
iband=np.array([1, 2])
IBAND = 1 2
lreal=False, later 'Auto'
LREAL = Auto
calc.encut after encut=400
400
What the fix needs
Look up nelect, lorbit, rwigs and encut so that unset, or stored as an integer, both work.
Always treat magmom and m_constr as floats.
When reading, recognise negative integers, choose a list's type from all its values, strip ! comments, and fall back to text.
Accept None and NumPy scalars, and let a key change type when it is set again.
Put integer cases back in the tests, and add charge and read_mag tests that run without VASP.
Smaller points
The lists float_keys, int_keys and the rest disappear from create_input.py. Nothing in ASE imports them, but outside code that does will break. There is no changelog entry for this.
INCAR text changes for integers given to float settings: ENCUT = 400, where it was 400.000000.
Booleans written .F or .FALSE are now read as text. The branch's tests say this is intended.
What I checked
The VASP tests pass on both sides: 115 on the branch, 104 on master. On each, 22 are skipped because VASP isn't installed here, so nothing was run against VASP itself. I called the write, read and read_mag code directly, with stand-in pseudopotentials and output. I didn't run the rest of ASE's tests.
The change
The branch deletes nearly all the lists of known INCAR keys and takes each type from its value, so new VASP keys need no registration. These are the parts with logic in them.

### 158 s, page

You ask for magmom=[3, 3] on bulk iron. The integers are filed with the integer lists, but the code that sorts, checks and writes moments looks only in the float lists (create_input.py:1035). It then uses the moments already on the atoms.
Unless lorbit was set, read_mag fails at vasp.py:946. ASE calls it after every run, so the compute time is spent before the error appears. With lorbit=11 it works.

### 168 s, page

Keeps the shorter code. The fixes stay within create_input.py, vasp.py and their tests, and need your review before merging.

### 172 s, chat

**Don't merge this today.** Ordinary calculations that work on `master` break on this branch. The worst case is silent: `magmom=[3, 3]` on bulk iron writes moments of 2.3 to the INCAR. Setting `charge` crashes, and so does reading the results of a spin-polarized run without `lorbit`. Many valid INCAR files can't be read back on restart.

### 172 s, chat

It asks whether to merge anyway, hold while I fix the branch (my recommendation), or return it to its author.

### 172 s, chat

The VASP tests pass on the branch, but 22 are skipped because VASP isn't installed here, including the ones for `charge`. I reproduced the failures by calling ASE's code directly with stand-in files, so nothing ran against VASP itself. I haven't changed anything in the repository.

### 172 s, chat

The review page has the evidence, the fixes needed and the patch: http://127.0.0.1:46381/…/?t=…
