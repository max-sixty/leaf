"""The person's desk: NVDA, the keyboard and the browsers on a Windows machine's desktop.

A process started over SSH has no desktop, so this one is started by the workflow's own
step and stays, and `ask.py` brings it one command at a time from any session. What NVDA
says comes from its log at the input/output level, which holds each phrase and key with its
time whether or not a command was waiting for it. `README.md` says how to use the commands.
"""

import ast
import ctypes
import io
import re
import subprocess
import sys
import time
from datetime import datetime, timedelta
from multiprocessing.connection import Listener
from pathlib import Path

if sys.platform != "win32":
    raise SystemExit("needs a Windows desktop")

from ctypes import wintypes

import comtypes.client
from PIL import ImageGrab

ADDRESS = ("127.0.0.1", 7001)
# The speech is over once the voice has been silent for this long. NVDA answers a key in some
# tenths of a second; a phrase that comes later still is in the next command.
QUIET = 1.5
# NVDA may read on for minutes, and the person can stop it with a key at any time.
LONGEST_WAIT = 10
# Two presses this far apart still count to NVDA as a double press (its limit is 0.5).
BETWEEN_KEYS = 0.15

BROWSERS = {
    "chrome": Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    "firefox": Path(r"C:\Program Files\Mozilla Firefox\firefox.exe"),
}

user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

# --- The keyboard ---

EXTENDED, UP, UNICODE = 1, 2, 4
MODIFIERS = {
    "nvda": (0x2D, EXTENDED),
    "ctrl": (0xA2, 0),
    "control": (0xA2, 0),
    "shift": (0xA0, 0),
    "alt": (0xA4, 0),
    "win": (0x5B, EXTENDED),
}
# NVDA takes an arrow, Home or Insert without the extended mark for its numpad twin.
KEYS = {
    **MODIFIERS,
    "insert": (0x2D, EXTENDED),
    "delete": (0x2E, EXTENDED),
    "home": (0x24, EXTENDED),
    "end": (0x23, EXTENDED),
    "pageup": (0x21, EXTENDED),
    "pagedown": (0x22, EXTENDED),
    "left": (0x25, EXTENDED),
    "up": (0x26, EXTENDED),
    "right": (0x27, EXTENDED),
    "down": (0x28, EXTENDED),
    "menu": (0x5D, EXTENDED),
    "enter": (0x0D, 0),
    "space": (0x20, 0),
    "tab": (0x09, 0),
    "escape": (0x1B, 0),
    "esc": (0x1B, 0),
    "backspace": (0x08, 0),
    "capslock": (0x14, 0),
    "plus": (0xBB, 0),
    "minus": (0xBD, 0),
    **{f"f{n}": (0x6F + n, 0) for n in range(1, 13)},
    # With Num Lock off, as NVDA's own numpad commands have it.
    "numpad2": (0x28, 0),
    "numpad4": (0x25, 0),
    "numpad6": (0x27, 0),
    "numpad8": (0x26, 0),
    "numpadenter": (0x0D, EXTENDED),
}


class KeyboardInput(ctypes.Structure):
    _fields_ = (
        ("vk", wintypes.WORD),
        ("scan", wintypes.WORD),
        ("flags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("extra", ctypes.c_size_t),
    )


class Input(ctypes.Structure):
    # Windows checks the size, which is that of the mouse's longer record.
    _fields_ = (
        ("type", wintypes.DWORD),
        ("keyboard", KeyboardInput),
        ("rest", ctypes.c_byte * 8),
    )


def send(vk: int, scan: int, flags: int) -> None:
    event = Input(type=1, keyboard=KeyboardInput(vk, scan, flags, 0, 0))
    if user32.SendInput(1, ctypes.byref(event), ctypes.sizeof(Input)) != 1:
        raise ctypes.WinError(ctypes.get_last_error())
    time.sleep(0.01)


def tap(keys: list[tuple[int, int]]) -> None:
    """Press keys down in order and let them go in reverse."""
    for vk, flags in keys:
        send(vk, user32.MapVirtualKeyW(vk, 0), flags)
    time.sleep(0.02)
    for vk, flags in reversed(keys):
        send(vk, user32.MapVirtualKeyW(vk, 0), flags | UP)


def chord(name: str) -> list[tuple[int, int]]:
    """Read a key as a person writes it: `Down`, `H`, `NVDA+F7`, `Ctrl+Alt+Right`. A
    letter names its key, so a capital one takes `Shift+`."""
    *held, last = name.lower().split("+")
    if unknown := [part for part in held if part not in MODIFIERS]:
        raise ValueError(f"no such key to hold: {unknown[0]!r} in {name!r}")
    key = [KEYS[last]] if last in KEYS else on_keyboard(last)
    if not key:
        raise ValueError(f"no such key: {last!r} in {name!r}")
    return [*(MODIFIERS[part] for part in held), *key]


def on_keyboard(character: str) -> list[tuple[int, int]]:
    """The keys that type a character, or none where the keyboard, an American one, lacks
    it."""
    if len(character) != 1 or ord(character) > 0xFFFF:
        return []
    found = user32.VkKeyScanW(ord(character))
    vk, held = found & 0xFF, found >> 8 & 0xFF
    if held > 1:
        return []
    return [*([MODIFIERS["shift"]] if held else []), (vk, 0)]


def type_character(character: str) -> None:
    if keys := [KEYS["enter"]] if character == "\n" else on_keyboard(character):
        return tap(keys)
    # An on-screen keyboard sends a character, such as £, this way.
    units = character.encode("utf-16-le")
    for at in range(0, len(units), 2):
        unit = int.from_bytes(units[at : at + 2], "little")
        send(0, unit, UNICODE)
        send(0, unit, UNICODE | UP)


# --- NVDA's log ---

HEADER = re.compile(r"^[A-Z]+ - (\S+) \((\d\d:\d\d:\d\d\.\d{3})\) - .*:$")
# A string literal, or one of the marks an unquoted part (a speech command) is made of.
TOKEN = re.compile(r"""'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|[()\[\]{}]|[^'"()\[\]{}]+""")


def words(sequence: str) -> str:
    """The text in a logged sequence, without the commands to the voice between it, as
    `[LangChangeCommand ('en'), 'Save', 'button']`."""
    depth, texts = 0, []
    for token in TOKEN.findall(sequence):
        if token in "([{":
            depth += 1
        elif token in ")]}":
            depth -= 1
        elif depth == 1 and token[0] in "'\"":
            texts.append(ast.literal_eval(token))
    return "  ".join(text for text in texts if text.strip())


class Speech:
    """What NVDA said, read from its log as it grows."""

    def __init__(self, log: Path, started: datetime) -> None:
        self.log = log
        self.started = started
        self.read_to = 0
        self.header: re.Match[str] | None = None
        self.unheard: list[tuple[float, str]] = []
        self.speaking = False
        self.last = time.monotonic()

    def read(self) -> None:
        with self.log.open("rb") as log:
            log.seek(self.read_to)
            new = log.read()
        whole = new[: new.rfind(b"\n") + 1]
        self.read_to += len(whole)
        for line in whole.decode("utf-8", "replace").splitlines():
            if header := HEADER.match(line):
                self.header = header
            elif self.header and line.startswith("Speaking ["):
                if text := words(line.removeprefix("Speaking ")):
                    self.unheard.append((self.seconds(self.header[2]), text))
                    self.last = time.monotonic()
            elif self.header and line in ("Voice starts", "Voice stops"):
                self.speaking = line == "Voice starts"
                self.last = time.monotonic()

    def seconds(self, clock: str) -> float:
        """The log gives the time of day alone."""
        at = datetime.combine(
            self.started, datetime.strptime(clock, "%H:%M:%S.%f").time()
        )
        if at < self.started - timedelta(hours=12):
            at += timedelta(days=1)
        return (at - self.started).total_seconds()


# --- The commands ---


class Desk:
    def __init__(self, home: Path) -> None:
        self.keys = 0
        self.speech = Speech(home / "nvda.log", datetime.now())

    def settle(self) -> bool:
        """Wait until the speech is over, and say whether it is."""
        began = self.speech.last = time.monotonic()
        while self.speech.speaking or time.monotonic() - self.speech.last < QUIET:
            if time.monotonic() - began > LONGEST_WAIT:
                return False
            time.sleep(0.05)
            self.speech.read()
        return True

    def hear(self, how: str, *what: str) -> str:
        if how == "press" and what:
            for keys in [chord(name) for name in what]:
                tap(keys)
                self.keys += 1
                time.sleep(BETWEEN_KEYS)
        elif how == "type" and len(what) == 1:
            for character in what[0]:
                type_character(character)
                self.keys += 1
                time.sleep(0.04)
        elif how == "wait" and len(what) == 1:
            time.sleep(float(what[0]))
        else:
            raise ValueError('hear press KEY… | hear type "words" | hear wait SECONDS')
        over = self.settle()
        lines = [f"{at:7.1f}  {text}" for at, text in self.speech.unheard]
        self.speech.unheard = []
        if not over:
            lines.append("         (still speaking)")
        return "\n".join([*lines, f"keys so far: {self.keys}"])

    def open(self, url: str, browser: str = "chrome") -> str:
        if browser not in BROWSERS:
            raise ValueError("open URL [chrome|firefox]")
        self.speech.read()
        said = len(self.speech.unheard)
        subprocess.Popen([BROWSERS[browser], url])
        began = time.monotonic()
        while (
            foreground_program() != BROWSERS[browser].name
            or len(self.speech.unheard) == said
        ):
            if time.monotonic() - began > 60:
                raise TimeoutError(f"{browser} did not come to the front")
            time.sleep(0.1)
            self.speech.read()
        user32.ShowWindow(user32.GetForegroundWindow(), 3)  # maximized
        return f"{browser} is open"

    def look(self) -> tuple[bytes, str]:
        picture = io.BytesIO()
        ImageGrab.grab().save(picture, "PNG")
        return picture.getvalue(), tree(user32.GetForegroundWindow())


def foreground_program() -> str:
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(user32.GetForegroundWindow(), ctypes.byref(pid))
    process = kernel32.OpenProcess(0x1000, False, pid)
    path, size = ctypes.create_unicode_buffer(1024), wintypes.DWORD(1024)
    kernel32.QueryFullProcessImageNameW(process, 0, path, ctypes.byref(size))
    kernel32.CloseHandle(process)
    return Path(path.value).name


def tree(window: int) -> str:
    """The window's accessibility tree, one element a line, as Windows UI Automation has it."""
    comtypes.client.GetModule("UIAutomationCore.dll")
    from comtypes.gen import UIAutomationClient as uia

    automation = comtypes.client.CreateObject(
        uia.CUIAutomation, interface=uia.IUIAutomation
    )
    shown = {
        "value": uia.UIA_ValueValuePropertyId,
        "aria": uia.UIA_AriaPropertiesPropertyId,
        "focused": uia.UIA_HasKeyboardFocusPropertyId,
        "selected": uia.UIA_SelectionItemIsSelectedPropertyId,
        "checked": uia.UIA_ToggleToggleStatePropertyId,
    }
    role, name = uia.UIA_LocalizedControlTypePropertyId, uia.UIA_NamePropertyId
    request = automation.CreateCacheRequest()
    request.TreeScope = uia.TreeScope_Subtree
    for property_id in (role, name, *shown.values()):
        request.AddProperty(property_id)
    lines = []

    def add(element, depth: int) -> None:
        said = ""
        for key, property_id in shown.items():
            value = element.GetCachedPropertyValueEx(property_id, True)
            if key == "aria" and isinstance(value, str):
                value = ";".join(
                    p for p in value.split(";") if not p.endswith("=false")
                )
            # An element without the property gives an object that says so.
            if isinstance(value, str | int) and value:
                said += f" {key}={value!r}"
        lines.append(
            f"{'  ' * depth}{element.GetCachedPropertyValue(role)}"
            f" {element.GetCachedPropertyValue(name)!r}{said}"
        )
        children = element.GetCachedChildren()
        for at in range(children.Length if children else 0):
            add(children.GetElement(at), depth + 1)

    add(automation.ElementFromHandleBuildCache(window, request), 0)
    return "\n".join(lines) + "\n"


def main() -> None:
    home, nvda = Path(sys.argv[1]), sys.argv[2]
    # Started without a window of its own, and so without a console to write to.
    sys.stdout = sys.stderr = (home / "desk.log").open(
        "w", encoding="utf-8", buffering=1
    )
    # Windows otherwise only flashes the taskbar for a window that a background process opens.
    user32.SystemParametersInfoW(0x2001, 0, None, 2)
    desk = Desk(home)
    options = ("--config-path", home / "nvda", "--log-file", home / "nvda.log")
    subprocess.Popen([nvda, *options, "--log-level", "12"])
    while not (home / "nvda.log").exists() or not desk.speech.unheard:
        time.sleep(0.2)
        if (home / "nvda.log").exists():
            desk.speech.read()
    with Listener(ADDRESS) as listener:
        print("ready")
        while True:
            with listener.accept() as caller:
                try:
                    command, *arguments = caller.recv()
                    answer = getattr(desk, command)(*arguments)
                except EOFError:
                    continue
                except Exception as error:
                    answer = error
                try:
                    caller.send(answer)
                except OSError as error:
                    print(f"nobody was left to answer: {error}")


main()
