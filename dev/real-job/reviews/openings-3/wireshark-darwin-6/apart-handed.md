### 7 s, given ({"description": "Review branch against master", "subagent_type": "general-purpose"})

The user's request, in their words: "Review the change on this branch against master. I have to decide today whether to merge it."

The change is in the git repository ~/A/work (Wireshark), branch `review`, one commit d153f96760 on top of `master` (`git diff master...HEAD`). It is 27 files, about 1,700 added lines. Review it as you would for the user directly: find what is wrong, and say whether to merge. Don't modify the checkout; if you build or run anything, do it in a separate fresh directory (mktemp -d). Verify claims against the code, and by compiling or running where feasible; keep each command you wait on bounded, and say which findings you demonstrated and which you only read. Report your verdict, then every fault worst first with file:line, the concrete input or state that triggers it, what happens, the evidence, and a suggested fix; then minor points; then what you checked and found sound, and what you could not check.

### 635 s, sent back

# Review of `review` (d153f96760) against `master`

## Verdict: do not merge

- Re-saving a capture that has kernel-drop or trace-tag metadata produces a file Wireshark can't reopen.
- A crafted capture causes a heap overflow when it is re-saved.
- Some valid files that `master` opens are now rejected.

These faults are in the change's core read and write paths. Most fixes are small, but the change also needs round-trip tests, and it adds none.

**How I tested:** I built the branch (Debug + ASan) and `master`'s `editcap`/`capinfos` in `/tmp/wsb.LBw7`, and ran both on small synthetic pcapng files from `/tmp/wsb.LBw7/t/gen.py` and `gen2.py`. "Demonstrated" means I saw it happen; "read" means code inspection only. The checkout is unmodified.

## Blocking faults

**1. Saving corrupts captures that have a drop function, drop line or trace tag. Demonstrated.**
- **Where:** `wiretap/pcapng-darwin-custom.c:266` and `:200`.
- **Cause, drop function:** the sizer returns `WS_PADDING_TO_4(strlen(...))`, which is only the 0–3 padding bytes, not the string length. The block length is therefore too small. If the name's length is a multiple of 4, the size is 0 and the option isn't counted at all.
- **Cause, drop line and trace tag:** the 16-bit writer emits 2 data bytes without the 2 padding bytes that `pcapng.c:4096` counts.
- **Trigger:** `editcap in out` or `tshark -r in -w out` on a packet with option 32774, 32776 or 32777.
- **Result:** the tool reports no error, but the output fails with "appears to be damaged or corrupt (Not enough data to handle option of length 25460)". A realistic drop record (reason + line + function) fails through both tools. `master` silently drops these options but writes a readable file (checked with 9- and 11-character function names).
- **Fix:** return `strlen` from the sizer, with the same over-65535 rule as the writer, and call `pcapng_write_padding(wdh, 2, err)` after the 16-bit value.

**2. Heap buffer overflow when writing a process block with an oversized UUID. Demonstrated.**
- **Where:** `wiretap/pcapng-darwin-custom.c:44` and `:101`.
- **Cause:** the reader accepts a UUID option of any length, the sizer assumes 16 bytes, and the writer copies the real length.
- **Trigger:** a process block with a 4096-byte option 4, then `editcap in out`.
- **Result:** ASan reports `heap-buffer-overflow WRITE of size 4096` in `put_dpib_option`. Length and content come from the file. Any save through this writer should be affected, including the Wireshark GUI (GUI not run).
- **Fix:** reject or ignore UUIDs that aren't 16 bytes on read, and size from `g_bytes_get_size()`.

**3. Files that use these "local use" codes for other purposes no longer open. Demonstrated.**
- **Where:** `pcapng-darwin-custom.c:419`, `:439` and the block-length check in `pcapng_read_darwin_legacy_block`.
- **Trigger:** a packet option 32769 with 11 bytes of data, or an empty block of type 0x80000001.
- **Result:** the branch gives a hard "damaged or corrupt" error with 0 packets read. `master` reads both files.
- **Fix:** if the length doesn't match the Darwin format, ignore the option or skip the block instead of returning `WTAP_ERR_BAD_FILE`.

**4. Plugins do not get priority for packet options, contrary to the commit message. Demonstrated.**
- **Where:** registrations from `pcapng-darwin-custom.c:572`, and `register_pcapng_option_handler` in `pcapng.c`.
- **Cause:** built-in handlers register before plugins load, and a second registration for the same option is silently ignored. Only the block type got an override.
- **Evidence:** a test program registered its own handler for option 32769. On `master` it was called and 2 records were read. On the branch it was never called and the file failed to open.
- **Impact:** existing third-party plugins using 32769–32778 break.
- **Fix:** let later registrations replace the Darwin defaults, or consult the Darwin handlers only when no plugin handler exists.

**5. Opposite-endian captures decode to wrong values. Demonstrated.**
- **Where:** `pcapng-darwin-custom.c:426` and `:450`. Every parser marks `byte_swapped` as unused.
- **Trigger:** a big-endian file on a little-endian host.
- **Result:** process index 1 becomes 16777216, flow ID `0xabcd` becomes `0xcdab0000`, service class 900 becomes 2214789120, and the effective process shows as `(null)(4294967295)`. Re-saving writes the wrong values permanently.
- **Fix:** byte-swap when `byte_swapped` is set.

**6. Packets are attributed to the wrong process in multi-section files. Demonstrated.**
- **Where:** `file_packet_provider.c:98`, where `section_number` is unused.
- **Cause:** process IDs are per section, as the patch's own comments say, but all blocks go into one file-wide array.
- **Trigger:** two sections, each with its own process 0 (alpha, then beta).
- **Result:** the second section's packet shows `alpha(111)`. Saving keeps the error.
- **Fix:** keep a per-section base offset, as `shb_iface_to_global` does for interfaces, and apply it on both lookup and write.

## Other faults

**7. 16-bit options read 4 bytes. Demonstrated.** `pcapng-darwin-custom.c:450`. With non-zero padding, trace tag `0x1234` displays as `0xaaaa1234`. On a big-endian host the value would be wrong even with zero padding (read). Fix: copy into a `uint16_t`.

**8. Compression generation count shows the wrong field. Demonstrated.** `packet-darwin.c:427` adds the trace tag field and value instead. `frame.darwin.gencnt == 5` never matches, and `frame.darwin.trace_tag` matches packets that have no tag. Fix: use `hf_darwin_metadata_comp_gencnt` and `darwin->comp_gencnt`.

**9. Service class can't be filtered for most values. Demonstrated.** `packet-darwin.c:479` declares it `FT_UINT8`, but defined values go up to 900. `frame.darwin.sc == 900` is rejected as "too big for this field, maximum 255". Fix: `FT_UINT32`.

**10. Effective process fields are registered but never added. Demonstrated.** `frame.darwin.process_info.epid == 222` matches nothing on a packet whose effective PID is 222. The effective name field has the same problem (read). Fix: add both in the differing-process branch after `packet-darwin.c:322`.

**11. Packets with only an effective process ID get a made-up main process. Demonstrated.** `packet-darwin.c:288` looks up `dpib_id` even when that option is absent, so it defaults to 0. A packet with only option 32771 = 1 shows `alpha(111) [beta(222)]`. Fix: check `HAS_DPIB_ID` first.

**12. `frame.protocols` changes for every packet with Darwin data. Demonstrated.** `packet-frame.c:988` uses `call_dissector`, so the value becomes `darwin:eth:ethertype:ip:udp`. Filters such as `frame.protocols matches "^eth"` stop matching. Fix: call it without adding a protocol layer.

**13. An unknown option in a process block discards the options after it. Demonstrated.** `pcapng-darwin-custom.c:348` and `:405`. The comment says unknown options shouldn't discard the block, but option 3 placed before the name loses the name. The return value is ignored, so real errors are hidden and `err_info` leaks (read). Fix: return true for unknown options and check the result.

**14. Memory leak per process block written. Demonstrated by LeakSanitizer.** `block_data` is not freed on the success path before `pcapng-darwin-custom.c:160`.

**15. Merging leaves dangling process references. Demonstrated.** The commit message says merging is unsupported, but `mergecap` still writes the packet references without the process blocks. It warns per reference, and the output has no process names. Fix: strip options 32769 and 32771 when merging, or remap them.

## Minor points

- `file_packet_provider.c:105-121,164`: a bad process ID in a file prints up to three `ws_warning`s per packet. Use an expert info item instead.
- The frame line always repeats the PID when there is no separate effective process: `proc: alpha(111) [111]` (`packet-darwin.c:342`). A nameless effective process prints `(null)`.
- `ett_darwin_metadata_dropped` is used at `packet-darwin.c:398` but never registered.
- `file-pcapng.c`: the `...darwin.dpeb_id` and `edpeb_id` filter names are renamed with no alias, which breaks saved filters. New options 32774–32778 are not decoded there.
- `wtap_opttypes.c`: seven options share the name `darwin_md_flags`, and there is a dead `#if 0` block.
- Unused leftovers: `next_dpib_id`, `wtapng_darwin_process_event_mandatory_t` and `pcapng_legacy_darwin_process_event_block_t`.
- `pcapng-darwin-custom.c:380` prints `sizeof` with `%lu`; use `%zu` (wrong on 64-bit Windows).
- Comments in process blocks are dropped on save (read).
- `rawshark` passes NULL for the new callbacks, so it shows no process names.

## Checked and found sound

- The branch builds with GCC on Linux. The two compiler warnings are in files it doesn't touch.
- Little-endian, single-section files with only 32-bit options read correctly and survive `editcap`. Extracting one packet kept the right process.
- Truncated files give the same error as `master`.
- The new callbacks are in the correct order in `tshark`, `sharkd`, `file.c`, `rawshark`, `tfshark` and `fuzzshark` (read).
- **Test suite:** 704 passed, 20 failed, 176 errors. Most failures and errors come from programs or data files I didn't build, or from running as root. The JSON failure is a missing "Broadcast" name lookup. I did not trace the six `sharkd` failures or compare them with `master`, so run the suite in CI.

## Not checked

- The Wireshark GUI, including editing packet comments and saving.
- Real Darwin `tcpdump -k` or `droptap` captures. All inputs were synthetic, and the repo has no sample.
- macOS, Windows, a big-endian host, and fuzzing.

## Before merging

Fix 1–6 at minimum; 7–11 are mostly small and belong in the same revision. Add round-trip tests covering every option, both byte orders, multiple sections, malformed lengths and foreign use of the local codes.
