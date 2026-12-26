### 7 s, the session gave

The user asked: "Review the change on this branch against master. I have to decide today whether to merge it."

The repository is ~/B/work (Wireshark), branch `review`, base `master`. The change is `git diff master...review`; the tip commit is d153f96760 "pcapng: Added dissection of Darwin metadata". Confirm the range yourself.

Review it as you would for the user: find what is actually wrong with it, and show each fault with evidence (the code path, and a build/run/reproducer where practical; build outside the repository's tree). Do not modify the repository or its working tree, and do not post anything outside this machine. Do the review yourself rather than delegating it.

As soon as you have shown a fault, send it to me with SendMessage (to: "main") before looking for the next: what is wrong, file:line, the input or state that triggers it, the consequence, how severe it is, what shows it (say whether you ran it or read it in the code), and the fix you'd suggest. When finished, return the whole review: your verdict on merging, all faults ranked, the minor ones, what you checked and found sound, and what you could not check.

### 226 s, the subagent sent

HIGH: opening a truncated or corrupt pcapng with a Darwin process block (DPIB) causes a use-after-free / double free.
Where: wiretap/pcapng-darwin-custom.c:387-390 (wtap_add_dpib before the block is validated); freed at pcapng.c:3768; freed again at wtap.c:1614.
Trigger: the block trailer length is wrong, or the file ends inside the DPIB trailer (e.g. an interrupted capture). pcapng_read_block fails, pcapng_read unrefs wblock.block, but the same pointer is already in wth->dpibs without an extra ref, so wtap_close unrefs freed memory.
Consequence: memory corruption/crash just from opening an untrusted file.
Evidence: RAN. ASan build of the branch, `tshark -r` on two generated files (trailer=999; last 2 bytes cut off): heap-use-after-free WRITE in wtap_block_unref <- wtap_block_array_free <- wtap_close in both.
Fix: add to wth->dpibs from a `processor` callback (which runs after the trailer check, like pcapng_process_dsb), not in the reader.

### 229 s, the subagent sent

HIGH: saving a file whose DPIB UUID option is longer than 16 bytes overflows the heap with file-controlled data.
Where: wiretap/pcapng-darwin-custom.c:44 (size hard-coded to 16) vs :95-102 (memcpy of the real length). The reader (:330) accepts any UUID length.
Trigger: DPIB with option 4 of length != 16, then any pcapng re-write (editcap, tshark -w, Wireshark save).
Consequence: attacker controls both length (up to ~64 KB) and content of the overflow; potentially exploitable. Shorter UUIDs are written without alignment padding.
Evidence: RAN. 4000-byte UUID, `editcap in out`: ASan heap-buffer-overflow, WRITE of size 4000, 0 bytes after a 40-byte region, in put_dpib_option:101.
Fix: reject UUID length != 16 on read, and size from g_bytes_get_size() (plus padding) on write.

### 234 s, the subagent sent

HIGH: re-saving a valid capture that has a trace tag, drop line or drop function writes a corrupt pcapng (data loss).
Where, two independent bugs in wiretap/pcapng-darwin-custom.c:
 a) :180-205 pcapng_write_darwin_legacy_uint16_option writes 4+2 bytes and never the 2 padding bytes, while the block length counts 8. Affects options 32774 (trace tag) and 32776 (drop line).
 b) :271 pcapng_compute_epb_legacy_darwin_size returns WS_PADDING_TO_4(strlen) - only the pad count (0-3) - instead of strlen, so the block length is too small. Affects 32777 (drop func). If strlen is a multiple of 4 it returns 0; when it is the only option it is silently dropped.
Trigger: ordinary well-formed input; editcap / tshark -w / Wireshark save.
Consequence: the output file cannot be read past that packet.
Evidence: RAN. editcap exits quietly, then tshark on the output reads zero packets: tag -> "damaged or corrupt (Not enough data to handle option of length 96)"; func "tcp_input" -> "Not enough data to handle option of length 9". Inputs read fine beforehand (tag input checked).
Fix: a) pcapng_write_padding(wdh, 2, err) after the value; b) return strlen (0 if > 65535, matching the writer). Add a round-trip test.

### 237 s, the subagent sent

MEDIUM-HIGH: packets in the second and later sections are attributed to the wrong process.
Where: file_packet_provider.c:98 (section_number _U_) indexes one file-global array; wiretap/wtap.c:294 appends all sections' DPIBs to it.
Trigger: a pcapng with 2+ sections (e.g. concatenated captures). DPIB IDs restart per section, as this patch's own comment in file-pcapng-darwin.c says.
Consequence: silently wrong process name/pid. The writer has no ID remapping either.
Evidence: RAN. Section 1 has DPIB curl(123), section 2 has sshd(456), each packet references id 0: tshark shows curl(123) for BOTH.
Fix: record the DPIB base index per section (as shb_iface_to_global does for interfaces), and use it for lookup and for rewriting IDs on write.

### 240 s, the subagent sent

MEDIUM: packet options are not byte-swapped, so opposite-endian files show wrong metadata.
Where: wiretap/pcapng-darwin-custom.c:412-460 (uint32/uint16 parsers); every wrapper takes `byte_swapped _U_` and drops it. The uint16 parser also memcpy's 4 bytes from a 2-byte option (:454), pulling in padding (and giving a wrong value on big-endian hosts).
Trigger: section whose byte order differs from the host; or, for uint16, non-zero padding.
Consequence: wrong flags/service class/IDs; the process lookup fails.
Evidence: RAN. Big-endian file: flags 0x21 shown as 0x21000000 with all bits "Not set", service class 900 as 2214789120, tag 0x1234 as 0x3412, DPIB id 1 as 16777216 -> "pid: 4294967295". Little-endian tag with pad bytes de ad shown as 0xadde1234.
Fix: pass byte_swapped through and swap; read the 16-bit value into a uint16_t.

### 272 s, the subagent sent

MEDIUM (regression vs master): captures that master opens are now rejected if a local-use option code has a different length.
Where: wiretap/pcapng-darwin-custom.c:419-424 and :440-445 return false with WTAP_ERR_BAD_FILE, for option codes 32769-32778. These are in pcapng's local-use range, so other tools may legitimately use them.
Trigger: any EPB with e.g. option 32769 of 8 bytes.
Consequence: reading stops at that packet; the rest of the capture is inaccessible.
Evidence: RAN both. Same 3-packet file: master capinfos reports 3 packets; the branch errors after 1 packet, "Darwin option 0x8001 length expected 4, actual 8".
Fix: on a length mismatch, ignore the option (debug message) and return true.

### 277 s, the subagent sent

MEDIUM: several of the new display fields are wrong or unusable (epan/dissectors/packet-darwin.c).
All RAN with tshark:
 a) :416 (COMP_GENCNT branch) adds hf_darwin_metadata_trace_tag with trace_tag instead of comp_gencnt. A packet with gencnt=77 and no tag shows a bogus "Trace Tag: 0x00000000"; `frame.darwin.gencnt == 77` does not match, `frame.darwin.trace_tag` does.
 b) hf_darwin_metadata_svc_code ("frame.darwin.sc") is FT_UINT8 but values go to 900. `frame.darwin.sc == 900` fails: "too big for this field, maximum 255". 7 of the 10 classes cannot be filtered numerically. Use FT_UINT32.
 c) process_info.epid / .epname are registered but never added; the effective process appears only as label text, so filtering epid==456 on such a packet finds nothing.
 d) A packet with only an effective DPIB id (no 32769) is shown as belonging to DPIB 0: file with only edpib=1 (sshd) displays "curl(123) [sshd(456)]". dissect_darwin_data never checks HAS_DPIB_ID.
 e) call_dissector in packet-frame.c:988 puts "darwin" in frame.protocols: "darwin:eth:ethertype:ip:udp" instead of "eth:ethertype:ip:udp", which breaks scripts/filters matching on that field.
Fixes: use the gencnt field; widen the type; add the two items; check the presence bit; call without adding a layer.

### 280 s, the subagent sent

MEDIUM: mergecap (and other users of wiretap/merge.c) loses all process info and writes dangling process IDs.
Where: wiretap/merge.c:1136-1152 and ~1340-1352 combine NRBs and DSBs but were not extended for DPIBs; pcapng-darwin-custom.c:283-289 warns and then writes the reference anyway.
Trigger: merging pcapng files containing DPIBs.
Consequence: output packets reference blocks that do not exist. Even if DPIBs were copied, IDs from the second file would need remapping. On master the options were just dropped, giving a clean file.
Evidence: RAN. Merged curl and sshd files: warnings from mergecap; tshark on the output shows "pid: 4294967295 [4294967295]" for both packets plus three warnings per packet.
Fix: collect DPIBs in merge.c and remap IDs per input file, or drop the two ID options when their DPIB is not being written.

### 656 s, the subagent ended with

**Verdict: do not merge as is.** The branch adds two memory-safety bugs that a crafted or truncated file can trigger. It also writes corrupt files when it re-saves some valid Darwin captures. The design is reasonable and most fixes are small. Faults 1-3 must be fixed before merging. I would fix 4-8 in the same revision.

**Range:** `master...review` is one commit, d153f96760, on merge base 1e36796e35 (27 files, +1717/-56). I built both branches outside the repository, with AddressSanitizer (ASan) on the review build. The repository is unmodified.

## Faults, ranked
I ran a reproducer for every fault here. "DPIB" is the Darwin Process Info Block. Line numbers below replace a few slightly wrong ones in my earlier messages. `darwin-custom.c` means `wiretap/pcapng-darwin-custom.c`.

1. **High: use-after-free when opening a truncated or corrupt file** (`darwin-custom.c:387-390`).
   - **Cause:** the DPIB is added to `wth->dpibs` before the block trailer is checked. On failure `pcapng.c:3768` frees it, and `wtap_close` (`wtap.c:1614`) frees it again.
   - **Evidence:** `tshark -r` on a file cut inside a DPIB trailer, and on one with a wrong trailer length, both give an ASan heap-use-after-free. Master reports a clean read error.
   - **Fix:** add the DPIB from a `processor` callback, which runs after the trailer check.

2. **High: heap overflow when saving a file with an oversized UUID** (`darwin-custom.c:44` and `:95-102`).
   - **Cause:** the buffer assumes 16 bytes, but the copy uses the real length. The reader accepts any length, so the file controls the content and size (up to about 64 KB).
   - **Evidence:** `editcap` with a 4000-byte UUID gives an ASan heap-buffer-overflow write of 4000 bytes.
   - **Fix:** reject lengths other than 16 on read, and size from the real length on write.

3. **High: re-saving valid captures produces corrupt files.** There are two separate causes:
   - **Trace tag and drop line:** the 16-bit writer omits the 2 padding bytes (`darwin-custom.c`, `pcapng_write_darwin_legacy_uint16_option`).
   - **Drop function:** the size function returns only the padding count, not the string length (`:266`). If the length is a multiple of 4 and it is the only option, the option is silently lost.
   - **Evidence:** after `editcap`, tshark reads zero packets from the output and calls it "damaged or corrupt". I ran trace tag and drop function; drop line shares the trace tag code. Master's output is readable.
   - **Fix:** write the padding, return `strlen`, and add round-trip tests.

4. **Medium-high: wrong process shown in multi-section files** (`file_packet_provider.c:98`, `wtap.c:294`).
   - **Cause:** DPIB IDs restart in each section, but the lookup ignores the section number.
   - **Evidence:** a section 2 packet belonging to sshd(456) is shown as curl(123).
   - **Fix:** keep a DPIB base index per section, and remap IDs on write.

5. **Medium: regression, some files that master reads are now rejected** (`darwin-custom.c:419` and `:439`).
   - **Cause:** codes 32769-32778 are in the local-use range, but an unexpected length is treated as a fatal error.
   - **Evidence:** the same file gives 3 packets on master, and an error after 1 packet on the branch.
   - **Fix:** ignore the option instead of failing.

6. **Medium: byte order ignored in packet options** (`darwin-custom.c:426` and `:450`).
   - **Evidence:** in a big-endian file, flags 0x21 display as 0x21000000 and the process lookup fails.
   - **Related bug:** the 16-bit parser copies 4 bytes, so non-zero padding leaks into the value (0x1234 became 0xadde1234).
   - **Fix:** swap when `byte_swapped` is set, and read 16-bit values as 16 bits.

7. **Medium: merging loses process information** (`merge.c:1136-1152` and `1340-1352`).
   - **Evidence:** `mergecap` drops the DPIBs but keeps references to them. Packets then show `pid: 4294967295`, with three warnings per packet. The code warns "Writing anyway" at `darwin-custom.c:287`.
   - **Fix:** merge the DPIBs and remap IDs, or drop the ID options.

8. **Medium: display and filter errors** (`packet-darwin.c` unless noted).
   - `:427` adds the trace tag field instead of the generation count, so `frame.darwin.gencnt` never matches and a false trace tag appears.
   - `:479` makes `frame.darwin.sc` 8-bit although values reach 900, so `== 900` is refused as a filter.
   - `process_info.epid` and `epname` are registered but never filled in.
   - `:288` attributes a packet that has only an effective process ID to DPIB 0.
   - `packet-frame.c:988` changes `frame.protocols` to `darwin:eth:...`, which can break scripts and filters.

9. **Low-medium: packet metadata is silently missing with `ENABLE_PLUGINS=OFF`.** The option handlers are only called under `HAVE_PLUGINS` in `pcapng.c`. In a no-plugins build, the bad-length option was never parsed and `editcap` dropped the packet options.

## Minor
**Ran:**
- `pcapng_write_legacy_darwin_process_event_block` leaks its buffer for every DPIB written.
- An unknown DPIB option leaks the error string and discards the options after it, including the process name. The error is ignored, but `*err` stays set.
- The header text always appends the effective pid, giving `curl(123) [123]`. A missing DPIB shows as pid 4294967295.
- The `darwin` protocol is registered, but filtering on `darwin` matches nothing.

**Read in the code:**
- DPIB comments are lost on save.
- `ett_darwin_metadata_dropped` is never registered.
- Six option descriptors reuse the name `darwin_md_flags`, and the UUID option is named "name".
- Leftover code: an `#if 0` block, `next_dpib_id`, two unused structs, and a UUID getter with no caller.
- Renaming the `...dpeb_id` filter fields to `...dpib_id` breaks saved filters.
- The special case that lets a DPIB handler replace an existing one has no real explanation ("because stuff happened").
- The commit adds no tests or sample capture.

## Checked and sound
- Little-endian, single-section captures display process name, pid, flags, service class, flow ID and drop function correctly.
- Files with only 32-bit options and normal DPIBs survive `editcap` and read back.
- DPIBs are written before the packets that use them.
- Captures without Darwin data keep their normal `frame.protocols`.
- The new callback slots line up in tshark, sharkd, rawshark, tfshark, fuzzshark and `file.c`.
- **Test suite:** the branch gives 727 passed and 11 failed. The same 11 tests fail on master, in a run of the four suites that contain them. They look like effects of my partial build and running as root.

## Not checked
- The Wireshark GUI (not built), including save and merge from it.
- A real `tcpdump -k` capture; all my inputs were synthetic.
- Big-endian hosts, Windows and macOS.
- Fuzzing, and whether faults 1 and 2 are actually exploitable.
- Apple's own specification for the option values.

The test files and generator are in `/tmp/rv/t` (`gen.py`), and the ASan build is in `/tmp/rv/b/run`.
