"""Copy what `look.py` left of each page into `found/`, and two of its pictures, as JPEG.

uv run --frozen --with pillow python dev/trial/both-schemes/keep_pictures.py
"""

import json
from pathlib import Path

from PIL import Image

from leaf_dev import ROOT

HERE = Path(__file__).resolve().parent
(HERE / "found").mkdir(exist_ok=True)
for look in sorted((ROOT / ".tmp/both-schemes/looks").iterdir()):
    found = json.loads((look / "found.json").read_text())
    (HERE / "found" / f"{look.name}.json").write_text(
        json.dumps(found, ensure_ascii=False, separators=(",", ":")) + "\n"
    )
    for scheme in ("dark", "light"):
        picture = Image.open(look / f"desk-{scheme}.png").convert("RGB")
        picture.save(HERE / "pictures" / f"{look.name}-{scheme}.jpg", quality=70)
