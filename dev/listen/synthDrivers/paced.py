"""An NVDA voice for a machine with no sound: it says nothing, at a speaking pace.

NVDA hands its voice a few lines at a time and goes on when the voice has reached them.
NVDA's own silent voice never says so, so reading a whole page stops after some lines, and a
voice that answers at once would race through the page before any key could stop it.

It writes to NVDA's log when it starts and stops, for `desk.py` to know when NVDA is silent.
"""

import queue
import threading

import synthDriverHandler as handler  # ty: ignore[import-not-found]
from logHandler import log  # ty: ignore[import-not-found]
from speech.commands import IndexCommand  # ty: ignore[import-not-found]

# About 300 words a minute, an unhurried pace for someone who uses a screen reader daily.
CHARACTERS_PER_SECOND = 25


class SynthDriver(handler.SynthDriver):
    name = "paced"
    description = "Silent, at a speaking pace"
    supportedSettings = frozenset()
    supportedCommands = frozenset({IndexCommand})
    supportedNotifications = frozenset(
        {handler.synthIndexReached, handler.synthDoneSpeaking}
    )
    _availableVoices = {name: handler.VoiceInfo(name, description, "en")}  # noqa: RUF012

    @classmethod
    def check(cls):
        return True

    def __init__(self):
        super().__init__()
        self._waiting = queue.Queue()
        # Each cancel replaces the event, so it stops what was handed over before it.
        self._cancelled = threading.Event()
        threading.Thread(target=self._run, daemon=True).start()

    def _get_voice(self):
        return self.name

    def speak(self, speechSequence):
        self._waiting.put((self._cancelled, speechSequence))

    def cancel(self):
        self._cancelled.set()
        self._cancelled = threading.Event()

    def terminate(self):
        self.cancel()
        self._waiting.put(None)

    def _run(self):
        speaking = False
        while (item := self._waiting.get()) is not None:
            if not speaking:
                log.io("Voice starts")
                speaking = True
            self._say(*item)
            if self._waiting.empty():
                log.io("Voice stops")
                speaking = False

    def _say(self, cancelled, sequence):
        for part in sequence:
            if isinstance(part, str):
                cancelled.wait(len(part) / CHARACTERS_PER_SECOND)
            if cancelled.is_set():
                return
            if isinstance(part, IndexCommand):
                handler.synthIndexReached.notify(synth=self, index=part.index)
        handler.synthDoneSpeaking.notify(synth=self)
