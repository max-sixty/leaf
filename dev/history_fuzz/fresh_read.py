"""Prints the state a page server started now would serve, on a copy of the Python Leaf."""

import json
import sys
from pathlib import Path

from leaf.serving.served_state.service import LivePage, PageStateService

page = Path(sys.argv[1])
print(json.dumps(PageStateService(page, source=LivePage(page)).page_state()))
