### 170 s, chat

**Don't merge this today.** The branch can corrupt memory on a malformed file, writes broken capture files, and rejects some captures that master opens.

I reviewed `d153f96760`, the only commit ahead of `master`. I tested it with small hand-made pcapng files, not a real `tcpdump -k` capture. For the first four blockers, I also ran `editcap` built with AddressSanitizer from both the branch and master.

## Must fix before merging

1. **Heap overflow when saving a malformed file** (`wiretap/pcapng-darwin-custom.c:95`, size at `:43`). The process UUID is assumed to be 16 bytes when the buffer is allocated, but the file's actual length is copied in. A 4,000-byte UUID causes a 4,000-byte out-of-bounds write and crashes `editcap`. Whoever makes the file controls the contents. Reject any length other than 16 when reading.

2. **Saving a packet with a trace tag or drop line corrupts the file** (`:200`). The 2-byte value is written without its 2 bytes of padding. The save reports success, but the result can't be read past that packet.

3. **Saving a drop function name corrupts the file or loses the name** (`:266`). The size calculation returns only the padding, not length plus padding. `tcp_input` gives an unreadable file, and the 8-letter `tcp_drop` disappears silently.

4. **Some non-Apple captures no longer open** (`:413`, `:434`). These option codes are reserved for local use, so other vendors can use them with different lengths. Any mismatch is now a fatal error: master read both packets of my test file, the branch read none.
   - From reading the code, plugins can't work around this. Built-in option handlers register first and later ones are ignored, which contradicts the commit message.

5. **Opposite-endian files show wrong values** (`:426`, `:450`). Packet options are never byte-swapped, so process ID 1 is read as 16777216 and flow `0xabcd` as `0xcdab0000`.

6. **Packets can be attributed to the wrong process** (`file_packet_provider.c:98`). Process IDs restart in each file section, but the lookup ignores the section. In a two-section file, the second section's packet showed the first section's process.

## Should fix

- **16-bit reads:** `:450` copies 4 bytes from a 2-byte value, so non-zero padding shows up in the result (`0xbeef1234` instead of `0x1234`).
- **Display filters** (`packet-darwin.c`):
  - The effective process fields (`epid`, `epname`) are never filled in.
  - `gencnt` is stored under the trace tag field (`:427`).
  - `frame.darwin.sc==900` is rejected because the field is 8-bit (`:478`).
- **Effective process only:** if a packet has just that ID, the primary process is wrongly shown as entry 0 (`:288`).
- **Missing process info:** this shows as `pid: 4294967295`. `mergecap` output always hits this, because it keeps the IDs but drops the process blocks. The commit message says merging isn't supported.
- **Unknown process block options:** one of these silently drops the options after it, including the name (`:405`).
- **Memory leak:** every process block written leaks its buffer (`:160`).
- **Protocol list:** `frame.protocols` now starts with `darwin:` on these packets, which could break scripts.
- **Renamed filters:** `dpeb_id` and `edpeb_id` became `dpib_id` and `edpib_id` with no alias, so saved filters will break.

## Tests

The commit adds no tests. The existing suite gave 360 passed, 71 skipped, 16 failed and 5 errors. The failures I looked at come from this environment: programs that weren't built, missing extcap tools, and a warning about running as root. I didn't run the suite on master to compare. Nine unit tests couldn't run because their programs aren't built.

Before re-review, I'd ask the author for read/save/re-read tests covering every option, in both byte orders, with multiple sections and bad lengths. Most of the blockers are small, local fixes; the section lookup and the handling of other vendors' options need some design thought.
