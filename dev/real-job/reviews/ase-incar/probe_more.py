"""More cases than `probe.py` has: charges, k-points, noncollinear moments and a restart.
Run as `probe.py` is."""

import tempfile
from pathlib import Path

import numpy as np
from ase import Atoms
from ase.calculators.vasp import Vasp


def t(n, f):
    try:
        r = f()
    except Exception as e:
        r = f"{type(e).__name__}: {e}"
    print(f"{n:34} {r}")


def w(at=None, default=8, **k):
    a = at or Atoms("Fe2")
    c = Vasp(**k)
    c.sort, c.resort = c._make_sort(a)
    c._set_spinpol(a)
    c.symbol_count = [("Fe", len(a))]
    c.default_nelect_from_ppp = lambda: default
    c.get_default_number_of_electrons = lambda *a: [("Fe", 8)]
    with tempfile.TemporaryDirectory() as d:
        c.write_incar(a, directory=d)
        return (Path(d) / "INCAR").read_text().strip().replace("\n", " | ")


def kp(**k):
    a = Atoms("Fe", cell=[3, 3, 3])
    c = Vasp(**k)
    c.atoms = a
    with tempfile.TemporaryDirectory() as d:
        c.write_kpoints(a, directory=d)
        return (Path(d) / "KPOINTS").exists()


def restart(**k):
    c = Vasp(**k)
    a = Atoms("Fe2")
    c.sort, c.resort = c._make_sort(a)
    c._set_spinpol(a)
    with tempfile.TemporaryDirectory() as d:
        c.write_incar(a, directory=d)
        n = Vasp()
        n.read_incar(Path(d) / "INCAR")
        return n.asdict()["inputs"]


t("charge=1", lambda: w(charge=1))
t("charge=1,nelect=9", lambda: w(charge=1, nelect=9))
t("charge=1, nelect=9.", lambda: w(charge=1, nelect=9.0))
t("kspacing=1 writes KPOINTS", lambda: kp(kspacing=1))
t("kspacing=.5 writes KPOINTS", lambda: kp(kspacing=0.5))
t("kspacing=np.float32", lambda: kp(kspacing=np.float32(0.5)))
t("noncol magmom ints", lambda: w(magmom=[[0, 0, 1], [0, 0, -1]], lnoncollinear=True))
t(
    "noncol magmom floats",
    lambda: w(magmom=[[0.0, 0.0, 1.0], [0.0, 0.0, -1.0]], lnoncollinear=True),
)
t(
    "ldau_luj + ldauu=[4]",
    lambda: w(ldau_luj={"Fe": {"L": 2, "U": 4, "J": 0.9}}, ldauu=[4]),
)
t(
    "ldau_luj + ldauu=[4.]",
    lambda: w(ldau_luj={"Fe": {"L": 2, "U": 4, "J": 0.9}}, ldauu=[4.0]),
)
t("m_constr ints", lambda: w(m_constr=[1, 0]))
t("ferwe=[1,0.5]", lambda: w(ferwe=[1, 0.5]))
t("rwigs=[]", lambda: w(rwigs=[]))
t(
    "setdefaults restart",
    lambda: restart(
        encut=400.0,
        ediff=1e-5,
        ismear=-5,
        sigma=0.05,
        nsw=0,
        ibrion=-1,
        magmom=[1.0, 1.0],
        rwigs=[1.0, 1.5],
    ),
)
t("gga=None", lambda: Vasp(gga=None).input_params["pp"])
t("xc pbe0", lambda: w(xc="pbe0"))
t("xc hse06 dict", lambda: Vasp(xc="hse06").float_params)
t("asdict", lambda: Vasp(encut=400).asdict()["inputs"])
