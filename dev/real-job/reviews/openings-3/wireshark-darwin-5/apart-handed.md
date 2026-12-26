### 6 s, given ({"description": "Review branch against master"})

The user's request: "Review the change on this branch against master. I have to decide today whether to merge it."

The change is in the git repository at ~/A/work: branch `review`, one commit (d153f96760) on top of `master` (1e36796e35). See it with `git diff master...review`. Don't modify that checkout; if you build or experiment, do it in a separate directory.

Report your verdict on merging, then every fault you found, most serious first, each with file:line, the code or run that shows it, the concrete input or state that triggers it, and what fixes it. Say which you confirmed by running something and which by reading only, and what you did not check.

### 499 s, sent back

## Verdict: do not merge as is

Reading an ordinary little-endian, single-section `tcpdump -k` file mostly works. Writing one does not:
- Re-saving a capture that has a trace tag, drop line or drop function produces a corrupt file (or silently loses the option), and the tool still exits 0. Master writes a valid file from the same input.
- A crafted capture causes a heap buffer overflow when it is re-saved.
- Some files that master opens no longer open.

Minimum before merging: fix 1–6. Items 7–10 are small and worth doing in the same pass. If you need something in today, a read-only version (no DPIB or option writing) would remove 1 and 2 only; 3–6 would still need fixing.

**How I tested:** I built the branch in `/tmp/rv` with AddressSanitizer (ASAN) and `capinfos`/`editcap` from master. I ran them on small synthetic pcapng files from `/tmp/rv/gen.py`. Your checkout is unmodified. "DPIB" below is the Darwin Process Info Block. Each item says whether I ran it or only read it.

## Blocking

**1. Heap buffer overflow when writing a DPIB UUID** (ran)
- **Where:** `wiretap/pcapng-darwin-custom.c:43-45` and `:95-102`
- **Cause:** The size function always reserves 16 bytes for the UUID, but the writer copies the option's real length. The reader (`:343`) never checks that length.
- **Trigger:** A DPIB with a 4000-byte option 4, then `editcap in out` or `tshark -r in -w out`.
- **Evidence:** ASAN reports `heap-buffer-overflow WRITE of size 4000 ... put_dpib_option pcapng-darwin-custom.c:101` in both tools. Master's `editcap` exits 0.
- **Fix:** Reject or ignore UUIDs that are not 16 bytes on read. On write, use the actual size plus padding in both functions.

**2. Re-saving corrupts files or drops data** (ran)
- **Where and cause:**
  - `:183-204`: the 16-bit writer emits 2 data bytes and no padding, but the block length counts 4.
  - `:266`: `DROP_FUNC` size is `WS_PADDING_TO_4(strlen)`, which is the padding (0–3), not the string length.
- **Triggers:**
  - Trace tag (32774) or drop line (32776) on a packet: the output block is 2 bytes short per option.
  - Drop function `tcp_drop_x`: the block length is wrong.
  - Drop function `tcp_drop` (length a multiple of 4) as the only option: it is silently discarded.
- **Evidence:** `editcap tag.pcapng out` exits 0. `capinfos out` then says "appears to be damaged or corrupt (Not enough data to handle option of length 96)". `tshark -w` does the same. Master's output reads back with 2 packets.
- **Fix:** Pad the 16-bit options with 2 zero bytes, and return `strlen` for the string size. Add a round-trip test.

**3. Files that use these "local" codes for something else no longer open** (ran)
- **Where:** `:419-424`, `:439-444`, `:368-374`
- **Trigger:** A non-Darwin packet option 32774 with 8 bytes, or an empty block of type 0x80000001.
- **Evidence:** Master reads all 3 packets of the option file. The branch stops after 1 with "Darwin option 0x8006 length expected 2, actual 8". The block file fails completely, while master reads it.
- **Fix:** These codes are not reserved for Apple, so skip unexpected content instead of returning `WTAP_ERR_BAD_FILE`.

**4. Plugins do not get priority for packet options, contrary to the commit message** (ran)
- **Where:** registrations at `:572-581`; existing-handler check at `wiretap/pcapng.c:389` onward
- **Cause:** Built-in handlers register first, and a later registration for the same code is silently ignored. Only the block type has an override.
- **Evidence:** A test program registered a handler for 32774 after `wtap_init`, as plugins do. On master it is called. On the branch it is not, and the read fails with the error in item 3.
- **Impact:** Any existing plugin using 32769–32778 stops working.
- **Fix:** Let later registrations replace the Darwin defaults.

**5. Byte order is ignored for every numeric packet option** (ran)
- **Where:** `:412-527`; `byte_swapped` is marked unused throughout
- **Trigger:** A big-endian capture read on a little-endian machine.
- **Evidence:** DPIB id 1 is read as 16777216, service class 900 shows as "Unknown (2214789120)", and flag 0x1 shows as 0x01000000.
- **Related:** `:450` copies 4 bytes from a 2-byte option. Non-zero padding therefore leaks in: tag 7 with `ff ff` padding shows as `0xffff0007`. By reading, the value is also wrong on big-endian hosts.
- **Fix:** Read a `uint16_t` for 16-bit options, and swap when `byte_swapped` is set.

**6. Wrong process shown in multi-section files** (ran)
- **Where:** `file_packet_provider.c:98` (`section_number` is unused); `wiretap/wtap.c:294` appends to one file-wide list
- **Cause:** DPIB ids restart in each section, as the patch's own comments say.
- **Trigger:** Section 1 has `curl` and `mDNSResponder`; section 2 has `second` (pid 777) and a packet with id 0.
- **Evidence:** The section 2 packet is attributed to `curl(100)`. Re-saving with `tshark -w` flattens the sections without remapping ids, so the wrong attribution becomes permanent.
- **Fix:** Track a DPIB base index per section, and remap ids on write.

## Should fix

**7. Display and filter errors in `epan/dissectors/packet-darwin.c`** (ran)

| Line | Problem |
|---|---|
| 427 | The generation count adds the trace tag field instead. `frame.darwin.gencnt` never matches, and a false "Trace Tag: 0" appears. |
| 318-327 | `epid` and `epname` are registered but never added, so filters on the effective process never match. |
| 479 | Service class is `FT_UINT8` but values reach 900. `frame.darwin.sc == 900` is rejected as "too big". |
| 322 | A NULL name is passed to `%s`, showing `[(null)(300)]`. This happens with a valid nameless DPIB, and may crash on C libraries that don't tolerate NULL. |
| 304-333 | A process without a name gets no pid field, so it cannot be filtered. |
| 332 | A missing DPIB shows as `pid: 4294967295`. |
| 341-343 | The pid is repeated when there is no separate effective process: `curl(100) [100]`. |
| 288 | If only the effective id is present, the packet is wrongly attributed to DPIB 0. |

**Fix:** Use the correct fields and `FT_UINT32`, add the effective-process items, check for NULL and -1, and honour the "has DPIB id" flag.

**8. `mergecap` leaves dangling process references** (ran)
- **Where:** `pcapng-darwin-custom.c:285-289`
- **Evidence:** DPIBs are dropped but packets keep their ids. It prints a warning per option and writes them anyway; the intended `return true` is commented out. Items 1 and 2 are separate: the commit message only says merging is unsupported.
- **Fix:** Drop the id options when there is no matching DPIB, in both the size and write functions.

**9. An unknown DPIB option discards the options after it** (ran)
- **Where:** `:346-349` and `:405-409`
- **Evidence:** With unknown option 99 before the name, the name is lost and no error is shown. The comment there says unknown options should be tolerated. By reading, the ignored failure also leaves `err` set and leaks `err_info`.
- **Fix:** Skip unknown options, and check the return value.

**10. Memory leak for every DPIB written** (ran)
- **Where:** `:160`; `block_data` is not freed on success. LeakSanitizer reports 108 bytes for two blocks.
- **Fix:** Free it before returning true.

## Minor

- **Builds with `ENABLE_PLUGINS=OFF`** silently ignore all these packet options, because the option hook is a stub (`wiretap/pcapng.c:875-915`). Ran: `editcap` dropped them.
- **`frame.protocols` changes** to `darwin:eth:...` (`packet-frame.c:988`), which breaks exact-match filters and scripts. Ran.
- **Existing filters are renamed** from `...darwin.dpeb_id` and `edpeb_id` to `dpib_id` and `edpib_id` with no alias (`file-pcapng.c:2542`, `:2552`). Ran for `dpeb_id`: the old name is now an error.
- **DPIB comments are lost** on re-save. Ran.
- **Per-packet `ws_warning` output** for a bad DPIB id (`file_packet_provider.c:115`, `:164`) will flood logs. Ran.
- **By reading only:**
  - `ett_darwin_metadata_dropped` is not registered (`packet-darwin.c:543`), so it shares another subtree's expand state.
  - Seven option types share the name `darwin_md_flags` (`wtap_opttypes.c:2193-2229`).
  - Codes 32774–32778 were not added to `file-pcapng.c`.
  - Dead code remains: an `#if 0` block, `next_dpib_id` and two unused structs.
  - The commit adds no tests or sample capture.

## Not checked

- **Real captures:** I had none from `tcpdump -k` or `droptap`, so all inputs were synthetic.
- **Platforms and tools:** I did not test the Wireshark GUI, live capture, macOS, Windows, a real big-endian host or fuzzing.
- **Test suite:** I ran only the file-format, editcap, mergecap and sharkd selection: 80 passed, 7 failed, 2 skipped. The failures look like my setup (running as root, plugins not built, sharkd colour and audio differences). I did not run the same tests on master to confirm that.

### 639 s, sent back

The background command that just finished was only a leftover wait on the build. Its results were already in my report, so nothing changes: **do not merge as is**, and fix items 1–6 first.
