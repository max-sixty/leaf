### 40 s, chat

The diff already shows several suspicious spots, mostly in the write path. Next I'll check them against the surrounding code and see whether I can build it.

### 50 s, chat

Several of these look like real memory-safety and file-corruption problems. I'll read the remaining paths, then do an ASan build so I can test them.

### 105 s, chat

Both ASan builds are ready. I'll generate the captures and run the independent checks side by side: round trips on the branch and on master, dissection, and the plugin conflict.

### 155 s, chat

Nine unit tests failed, so I need to know whether the branch caused that or the test binaries just aren't built. I'll also check whether the memory bugs crash the normal, non-ASan build.

### 169 s, chat

**Don't merge this today.** Reading and displaying a typical little-endian, single-section Darwin capture works. But the branch can write corrupt capture files, crashes on malformed ones, and refuses some files that master opens. I reproduced every finding below unless marked otherwise, and ran the same captures through master's `editcap` without any failures of this kind.

## Must fix before merging

**1. Saving a capture can corrupt it.** Re-saving with `editcap` or `tshark -w` produces a file that fails with "appears to be damaged or corrupt". It happens when a packet has a drop function, drop line or trace tag, so most `droptap` captures are likely affected.
- `wiretap/pcapng-darwin-custom.c:266`: the string size returns only the padding, not the string length.
- `wiretap/pcapng-darwin-custom.c:200`: 16-bit options are written without their 2 padding bytes.

**2. A crafted file can overflow the heap on save** (`pcapng-darwin-custom.c:44` and `:101`). The process UUID is sized as 16 bytes but copied at whatever length the file gives. The normal build aborts too, not just the ASan one.

**3. Use-after-free on a malformed process block** (`pcapng-darwin-custom.c:390`). The block is added to `wth->dpibs` before its trailer is checked, then freed when that check fails. `editcap` segfaults in the normal build. Adding it in a `processor` callback, as DSBs do, would fix this.

**4. The promised plugin priority doesn't work.**
- **Blocks:** a plugin registering block `0x80000001` crashes at startup, because `pcapng.c:254` ends up calling `g_free()` on a static struct.
- **Options:** plugin handlers for the Darwin option codes are silently ignored, because the built-in ones register first (from reading `pcapng.c:391`).

**5. Some files that master opens now fail.** These codes are reserved for local use, so other vendors may use them. A 12-byte option 32769 or an empty `0x80000001` block is now a fatal error; master skips both.

## Wrong data shown
- **Multi-section files:** packets are matched to the wrong process, because `section_number` is ignored (`file_packet_provider.c:98`). A packet from `ssh` was shown as `curl`.
- **Only an effective process ID present:** the packet is attributed to process 0 in the list (`packet-darwin.c:288`).
- **Big-endian captures:** option values aren't byte-swapped, so IDs and flow values are wrong.
- **16-bit values:** the parser reads 4 bytes, so non-zero padding corrupts the value (`pcapng-darwin-custom.c:450`).
- **Compression count:** it's displayed as a second "Trace Tag", and `frame.darwin.gencnt` never matches (`packet-darwin.c:427`).
- **Effective process filters:** `epid` and `epname` are never filled in, so they never match.
- **Service class:** the field is 8-bit but values go up to 900, so `frame.darwin.sc == 900` is rejected.
- **Missing process:** it shows as `pid: 4294967295`. Every packet with a process ID looks like this after `mergecap`, which also prints a warning for each one. The commit says merging isn't supported, but this output is misleading.

## Smaller issues
- Each process block written leaks its buffer (`pcapng-darwin-custom.c:160`).
- Errors from parsing process block options are ignored (`:405`).
- Existing `dpeb_id` and `edpeb_id` display filters stop working, with no alias.
- `ett_darwin_metadata_dropped` is never registered.
- Six option definitions in `wtap_opttypes.c` reuse the name `darwin_md_flags`, and there is a leftover `#if 0` block.

## Testing
- **Existing tests:** nine of the ten suites I ran had no failures, though all 38 Lua tests were skipped. In the unit test suite, 9 of 11 failed only because their test programs aren't built here, so they say nothing about this change.
- **Coverage:** the branch adds no tests or sample captures, which is why none of this was caught.
- **Not tested:** the Wireshark GUI, or a real capture from a Mac. My test files were synthetic.

Items 1–3 are small fixes. Items 4 and 5 need the author to decide how to handle codes that other vendors may also use. I'd ask for all five, the wrong-data fixes, and a save-and-reopen test covering every option.

I didn't change your repo. The test captures and generator are in `/tmp/rv` (`gen.py`, `caps/`) if the author wants them.
