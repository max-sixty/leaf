"""What `Vasp` does with each case, for `git stash`-free runs on either commit:
python probe.py, in a checkout with ASE installed. No VASP is needed."""

import tempfile
from pathlib import Path

import numpy as np
from ase import Atoms
from ase.calculators.vasp import Vasp


def read(text):
    calc = Vasp()
    with tempfile.TemporaryDirectory() as at:
        path = Path(at) / "INCAR"
        path.write_text(text)
        calc.read_incar(path)
    return calc.asdict()["inputs"]


def written(atoms=None, then=None, **given):
    atoms = atoms or Atoms("FeNiFe")
    calc = Vasp(**given)
    if then:
        calc.set(**then)
    calc.sort, calc.resort = calc._make_sort(atoms)
    calc._set_spinpol(atoms)
    calc.symbol_count = [(s, atoms.symbols.count(s)) for s in ("Fe", "Ni")]
    with tempfile.TemporaryDirectory() as at:
        calc.write_incar(atoms, directory=at)
        return " | ".join((Path(at) / "INCAR").read_text().split("\n"))


def roundtrip(**given):
    calc = Vasp(**given)
    atoms = Atoms("Fe")
    calc.sort, calc.resort = calc._make_sort(atoms)
    calc._set_spinpol(atoms)
    with tempfile.TemporaryDirectory() as at:
        calc.write_incar(atoms, directory=at)
        return read((Path(at) / "INCAR").read_text())


CASES = {
    "Vasp(npar=None)": lambda: Vasp(npar=None) and "accepted",
    "Vasp(npar=4).set(npar=None)": lambda: written(npar=4, then={"npar": None}),
    "Vasp().encut": lambda: Vasp().encut,
    "Vasp(encut=520).encut": lambda: Vasp(encut=520).encut,
    "Vasp(encut=520.0).encut": lambda: Vasp(encut=520.0).encut,
    "encut=np.int64(520)": lambda: written(encut=np.int64(520)),
    "encut=np.float64(520)": lambda: written(encut=np.float64(520)),
    "encut=np.float32(520)": lambda: written(encut=np.float32(520)),
    "lwave=np.bool_(True)": lambda: written(lwave=np.bool_(True)),
    "magmom=np.array([1,-1,2])": lambda: written(magmom=np.array([1, -1, 2])),
    "magmom=[1,-1,2]": lambda: written(magmom=[1, -1, 2]),
    "magmom=[1.,-1.,2.]": lambda: written(magmom=[1.0, -1.0, 2.0]),
    "magmom=[1,-1.5,2]": lambda: written(magmom=[1, -1.5, 2]),
    "encut=400": lambda: written(encut=400),
    "encut=400 then set 520.0": lambda: written(encut=400, then={"encut": 520.0}),
    "encut=400. then set 520": lambda: written(encut=400.0, then={"encut": 520}),
    "sigma=0.1 then set 0": lambda: written(sigma=0.1, then={"sigma": 0}),
    "kspacing=1, KPOINTS": lambda: Vasp(kspacing=1).float_params.get("kspacing"),
    "lreal=True": lambda: written(lreal=True),
    "lreal=Auto": lambda: written(lreal="Auto"),
    "lreal True then Auto": lambda: written(lreal=True, then={"lreal": "Auto"}),
    "ldau_luj": lambda: written(ldau_luj={"Fe": {"L": 2, "U": 4, "J": 0.9}}),
    "ediff=1e-6": lambda: written(ediff=1e-6),
    "ispin=2.0": lambda: written(ispin=2.0),
    "nsw=10.0": lambda: written(nsw=10.0),
    "dipol=(0.5,0.5,0.5)": lambda: written(dipol=(0.5, 0.5, 0.5)),
    "encutt=500": lambda: written(encutt=500),
    'encut="500"': lambda: written(encut="500"),
    "xc=pbe gga default pp": lambda: Vasp(xc="pbe").input_params["pp"],
    "read LDAUL = -1, LDAUU = 4": lambda: {
        k: v for k, v in read("LDAUL = -1\nLDAUU = 4\n").items() if "ldau" in k
    },
    "read LDAUL = 2 -1": lambda: read("LDAUL = 2 -1\n").get("ldaul"),
    "read LDAUL = -1 2": lambda: read("LDAUL = -1 2\n").get("ldaul"),
    "read LDAUU = 4 0.5": lambda: read("LDAUU = 4 0.5\n").get("ldauu"),
    "read IBRION = -1": lambda: repr(read("IBRION = -1\n").get("ibrion")),
    "read ISIF = 3": lambda: repr(read("ISIF = 3\n").get("isif")),
    "read ENCUT = 520": lambda: repr(read("ENCUT = 520\n").get("encut")),
    "read ENCUT = 520 eV": lambda: repr(read("ENCUT = 520 eV\n").get("encut")),
    "read ENCUT = 520 # note": lambda: repr(read("ENCUT = 520 # n\n").get("encut")),
    "read SYSTEM two words": lambda: repr(read("SYSTEM = my slab\n").get("system")),
    "read ALGO = Fast mode": lambda: repr(read("ALGO = Fast x\n").get("algo")),
    "read LCHARG = .T": lambda: repr(read("LCHARG = .T\n").get("lcharg")),
    "read LCHARG = tbob": lambda: repr(read("LCHARG = tbob\n").get("lcharg")),
    "read LCHARG = x": lambda: repr(read("LCHARG = x\n").get("lcharg")),
    "read LREAL = .FALSE.": lambda: repr(read("LREAL = .FALSE.\n").get("lreal")),
    "read LREAL = Auto": lambda: repr(read("LREAL = Auto\n").get("lreal")),
    "read RWIGS = 1*1.0 2*0.5": lambda: read("RWIGS = 1*1.0 2*0.5\n").get("rwigs"),
    "read FERWE = 2*1.0 0.0": lambda: read("FERWE = 2 * 1.0 0.0\n").get("ferwe"),
    "roundtrip nbands=8, nsw=-1": lambda: {
        k: v
        for k, v in roundtrip(nbands=8, nsw=-1, isym=-1).items()
        if k in ("nbands", "nsw", "isym")
    },
    "is_params empty": lambda: sorted(
        k for k, v in vars(Vasp()).items() if k.endswith("_params") and v
    ),
    'Vasp().int_params["nsw"]': lambda: Vasp().int_params["nsw"],
    'Vasp().float_params["encut"]': lambda: Vasp().float_params["encut"],
    "import key lists": lambda: __import__(
        "ase.calculators.vasp.create_input", fromlist=["float_keys"]
    ).float_keys[:1],
}

for name, case in CASES.items():
    try:
        said = case()
    except Exception as error:  # the cases are here to raise
        said = f"{type(error).__name__}: {error}"
    print(f"{name:32} {said}")
