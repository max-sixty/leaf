"""`hear`, `open` and `look`: bring one command to the desk (`desk.py`) and print its answer."""

import sys
from multiprocessing.connection import Client
from pathlib import Path

command, *arguments = sys.argv[1:]
if (command, len(arguments)) == ("look", 1):
    name = arguments.pop()
elif command == "look" or not arguments:
    sys.exit(
        'hear press KEY… | hear type "words" | hear wait SECONDS\nopen URL [chrome|firefox]\nlook NAME'
    )

try:
    desk = Client(("127.0.0.1", 7001))
except ConnectionRefusedError:
    sys.exit("the desk isn't running: C:\\listen\\desk.log says why")
with desk:
    desk.send((command, *arguments))
    answer = desk.recv()
if isinstance(answer, Exception):
    sys.exit(str(answer))
if command == "look":
    picture, tree = answer
    Path(f"{name}.png").write_bytes(picture)
    Path(f"{name}.txt").write_text(tree, encoding="utf-8")
    answer = f"{name}.png {name}.txt"
sys.stdout.buffer.write(f"{answer}\n".encode())
