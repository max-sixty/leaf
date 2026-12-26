"""What the reviews found that `truth.md` left out. Run as `probe.py` is."""

import tempfile
from pathlib import Path

from ase import Atoms
from ase.calculators.vasp import Vasp


def t(n, f):
    try:
        r = f()
    except Exception as e:
        r = f"{type(e).__name__}: {e}"
    print(f"{n:40} {r}")


def read_mag(**k):
    c = Vasp(**k)
    c.atoms = Atoms("O2")
    c.spinpol, c.sort, c.resort = True, [0, 1], [0, 1]
    line = " number of electron  12.0000000 magnetization   2.0000000\n"
    return c.read_mag(lines=[line])[0]


def read(line, again=False):
    a = Atoms("HOH", positions=[[0, 0, i] for i in range(3)])
    c = Vasp()
    c.sort, c.resort = c._make_sort(a)
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "INCAR"
        path.write_text(line + "\n")
        c.atoms = a
        c.read_incar(path)
        if not again:
            return {k: v for g in c.asdict()["inputs"].items() for k, v in [g]}
        c._set_spinpol(a)
        c.write_incar(a, directory=d)
        return path.read_text().strip().replace("\n", " | ")


t("read_mag, ispin=2, no lorbit", lambda: read_mag(ispin=2))
t("read_mag, ispin=2, lorbit=11", lambda: read_mag(ispin=2, lorbit=11))
for line in ["ALGO = F", "GGA = PE", "LCHARG = .F.", "LCHARG = .FALSE.", "ENCUT = 400 !cutoff",
             "ENCUT = 400 ! cutoff", "DIPOL = 0 0 0.5", "RWIGS = 1 1.2", "MAGMOM = 2*1 1*3 !note"]:  # fmt: skip
    t(line, lambda line=line: read(line))
t("ALGO = F, written again", lambda: read("ALGO = F", True))
t("ISPIN 2, MAGMOM = 1 2 3 again", lambda: read("ISPIN = 2\nMAGMOM = 1 2 3", True))
