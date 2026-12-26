### 8 s, the session gave

The user's request, in their words: "Review the change on this branch against master. I have to decide today whether to merge it."

The repository is ~/B/work (Wireshark), branch `review`, compared with `master` (`git diff master...review`; there is no `main`). The tip commit is d153f96760, "pcapng: Added dissection of Darwin metadata".

Review only: don't modify, commit or check out anything in that repository; put any build or scratch files in a fresh directory from `mktemp -d`. Verify faults against the code, and where practical by building or running something, before you claim them.

Message me (SendMessage to "main") with each fault as soon as you have shown it, before looking for the next: file and line, what goes wrong and with what input, what shows it (and whether you ran it or read it), how serious it is, and whether the change introduced it. At the end, return your whole review: whether to merge, the faults in order of severity, minor points, and what you could not check.

### 257 s, the subagent sent

Fault 1 (critical, memory safety; introduced by this change): heap buffer overflow when saving a pcapng whose DPIB UUID option is longer than 16 bytes.
Where: wiretap/pcapng-darwin-custom.c:101 (put_dpib_option) copies the option's real length; compute_dpib_option_size (line 43) always reserves 16. The reader (OPT_DPIB_UUID case in pcapng_process_apple_legacy_block_option) accepts any length up to 65535.
Input: a file with block 0x80000001 holding option 4 with 4000 bytes, plus one packet; `editcap in.pcapng out.pcapng`.
Evidence (ran, ASan build of the branch): "heap-buffer-overflow WRITE of size 4000 ... put_dpib_option pcapng-darwin-custom.c:101". Length and content both come from the file. By reading, Wireshark Save, tshark -w and reordercap use the same writer.
Fix: reject UUID length != 16 on read, and size from the real length on write.

### 260 s, the subagent sent

Fault 2 (critical, memory safety; introduced by this change): use-after-free when opening/reading a pcapng that is truncated inside a Darwin process block, or whose DPIB trailer length mismatches.
Where: wiretap/pcapng-darwin-custom.c, pcapng_read_darwin_legacy_block. It calls wtap_add_dpib(wth, dpib) before the block has been completely read, and it ignores the return value of pcapng_process_options(). When the trailer check then fails, pcapng.c's error path unrefs wblock.block, while wth->dpibs still points to it.
Input: a capture cut off mid-DPIB (e.g. an interrupted copy), or one with a wrong trailing length.
Evidence (ran, ASan): `capinfos -c` gives heap-use-after-free WRITE in wtap_block_unref <- wtap_block_array_free <- wtap_close (wtap.c:1614). With a packet before the cut DPIB, editcap reads the freed block in pcapng_write_legacy_darwin_process_event_block (line 123).
Fix: add the DPIB in a block processor callback (as NRB/DSB do), after the read succeeds.

### 264 s, the subagent sent

Fault 3 (high, data loss; introduced by this change): re-saving a valid capture with Darwin drop-line, trace-tag or drop-function options writes a corrupt pcapng, while the tool reports success.
Two causes in wiretap/pcapng-darwin-custom.c:
(a) pcapng_write_darwin_legacy_uint16_option writes 2 value bytes with no 2-byte padding, though the block length counts the padding. Affects options 32774 (trace tag) and 32776 (drop line).
(b) pcapng_compute_epb_legacy_darwin_size returns WS_PADDING_TO_4(strlen) for OPT_PKT_DARWIN_DROP_FUNC, i.e. only the pad count (0-3), not the string length.
Evidence (ran): `editcap in out` then `capinfos out`. Input with only drop line 1234: "Not enough data to handle option of length 104". Input with only drop func "abcde": "total block lengths (first 104 and second 0) don't match". Input with all ten options: "appears to be damaged or corrupt", 0 packets readable. The inputs themselves read fine.
Fix: pad the 16-bit writer; return strlen for the string.

### 302 s, the subagent sent

Faults 4-6 (all introduced by this change): valid captures get the wrong process shown. All run with the branch's tshark/mergecap on hand-made files.
4 (high) Multi-section files: file_packet_provider.c:98 (cap_file_provider_get_dpib) ignores section_number and indexes one file-wide array, though DPIB IDs restart at 0 in each section (the change's own comment in file-pcapng-darwin.c says so). Section 1 = process alpha/111, section 2 = beta/222, each packet refers to ID 0: tshark labels the section 2 packet "proc: alpha(111)"; it should be beta(222).
5 (medium-high) Byte order: the pcapng_parse_darwin_legacy_* parsers (wiretap/pcapng-darwin-custom.c) mark byte_swapped as unused. In a big-endian file on this little-endian host, ID 1 becomes 16777216 and tshark shows "pid: 4294967295". Every numeric Darwin packet option is affected. By reading, re-saving stores the wrong values.
6 (medium) mergecap: wiretap/merge.c was not updated, so process blocks are dropped but the packet options that refer to them are now written. Merging two good one-process files gives packets showing "pid: 4294967295" plus warnings.

### 306 s, the subagent sent

Faults 7-10 (all introduced by this change; run with tshark on hand-made files), mostly epan/dissectors/packet-darwin.c:
7 (medium) Line 427: the compression generation count is added with hf_darwin_metadata_trace_tag and darwin->trace_tag. A packet with only gencnt=42 shows "Trace Tag: 0x00000000"; frame.darwin.gencnt is never filled in, and frame.darwin.trace_tag gets a false value.
8 (medium) Line 288: if a packet has only the effective-process option, dpib_id defaults to 0 and is looked up anyway. A packet with only effective ID 1 (beta) shows "alpha(111) [beta(222)]", though nothing in it refers to alpha.
9 (medium) Lines 318-327: frame.darwin.process_info.epid and .epname are registered but never added (empty in tshark -T fields for a packet whose effective process differs), so filtering on them never matches.
10 (medium) Line 479: frame.darwin.sc is FT_UINT8 but service classes go up to 900. `-Y 'frame.darwin.sc==900'` is rejected: "900 too big for this field, maximum 255", so RD, OAM, AV, RV, VI, VO and CTL cannot be filtered by number.

### 309 s, the subagent sent

Faults 11-13 (low to medium; introduced by this change), wiretap/pcapng-darwin-custom.c, all run:
11 An unknown option in a DPIB stops option parsing: the handler returns false with an error set, and the caller ignores it. A DPIB with option 3 before the name "delta" loses its name (shows only "pid: 555"). The code comment says unknown options should not matter.
12 The 16-bit parser copies 4 bytes from a 2-byte option, so padding becomes part of the value. Drop line 1234 with padding bytes 0xEE shows as 4008576210. Harmless when padding is zero, which is usual.
13 pcapng_write_legacy_darwin_process_event_block never frees block_data on success: LeakSanitizer reports 100 bytes in 2 objects for a 2-DPIB file.

### 326 s, the subagent ended with

## Verdict: do not merge as it stands

The change has two memory-safety bugs that a bad capture file can trigger. It also corrupts some valid Darwin captures on save and shows the wrong process for others. Most of the fixes look small, but per-section process lookup and merging need some design. Round-trip tests should come with the fixes, because the branch adds no tests.

I built the branch's `tshark`, `editcap`, `mergecap` and `capinfos` with AddressSanitizer in a scratch directory. I ran them on small pcapng files I made by hand. Everything below was run unless marked "read", and the change introduced all of it. A "DPIB" is Apple's Darwin Process Info Block, which packets refer to by ID.

### Must fix before merging

1. **Critical: heap overflow on save** (`wiretap/pcapng-darwin-custom.c:101`).
   - The writer reserves 16 bytes for the process UUID but copies the length given in the file, and the reader accepts any length.
   - A 4000-byte UUID run through `editcap` gives a heap-buffer-overflow write of 4000 bytes, with contents taken from the file.
   - Wireshark Save, `tshark -w` and `reordercap` use the same writer (read).

2. **Critical: use-after-free on truncated or damaged files** (`pcapng_read_darwin_legacy_block`, same file).
   - The block is added to the file's list before it has been fully read, then freed when the read fails.
   - A capture cut off inside a DPIB, or one with a wrong trailing length, triggers this in both `capinfos` and `editcap`.
   - Fix: add the block in a processor callback after the read succeeds, and check the result of `pcapng_process_options()`.

3. **High: re-saving valid captures loses data** (same file).
   - The trace tag and drop line options are written without their 2 bytes of padding.
   - The size function for the drop function name returns only the padding count, not the string length.
   - After `editcap`, the output could not be read ("appears to be damaged or corrupt"), although `editcap` printed no error.
   - If the name's length is a multiple of 4 and it is the only option, it is silently dropped instead.

4. **High: wrong process in multi-section files** (`file_packet_provider.c:98`).
   - The section number is ignored, although DPIB IDs restart in each section.
   - A section 2 packet belonging to `beta(222)` was shown as `alpha(111)`.

5. **Medium-high: opposite-endian files are misread** (`pcapng_parse_darwin_legacy_*`).
   - Numeric packet options are never byte-swapped. In a big-endian file, ID 1 became 16777216 and the process showed as `pid: 4294967295`.
   - Re-saving would make the wrong values permanent (read).

### Should fix

6. **Medium: `mergecap` leaves dangling references.** `wiretap/merge.c` was not updated, so process blocks are dropped while the packet options pointing to them are kept. Merged packets show `pid: 4294967295`.
7. **Medium: wrong field for the compression count** (`packet-darwin.c:427`). It is added as Trace Tag, using the trace tag's value. `frame.darwin.gencnt` is never filled in.
8. **Medium: false process when only the effective process is given** (`packet-darwin.c:288`). The missing ID defaults to 0, so the packet is credited to the first process in the file.
9. **Medium: effective process fields never filled in** (`packet-darwin.c:318-327`). Filters on `frame.darwin.process_info.epid` and `.epname` never match.
10. **Medium: service class field too small** (`packet-darwin.c:479`). It is 8-bit but values go up to 900, so `frame.darwin.sc==900` is rejected.
11. **Low-medium: an unknown DPIB option discards the options after it**, including the process name. The code comment says unknown options should be harmless.
12. **Low: 16-bit options read 4 bytes.** Non-zero padding corrupts the value; zero padding is harmless on little-endian files.
13. **Low: memory leak** of one buffer for each DPIB written.

### Minor points

- **Missing process:** an unknown process shows as `4294967295`, because -1 is printed as unsigned. Each lookup also logs several warnings per packet, which would be noisy on large files.
- **Redundant text:** the summary repeats the ID when there is no separate effective process, as in `beta(222) [222]`.
- **Unnamed processes:** these get no `process_info` fields, so their packets cannot be filtered by process ID.
- **Protocol list:** `frame.protocols` now starts with `darwin:` on these packets.
- **Subtree not registered:** `ett_darwin_metadata_dropped` is missing from the registration array, so it shares index 0 with another subtree (read).
- **Renamed filters:** `...darwin.dpeb_id` and `edpeb_id` became `dpib_id` and `edpib_id`, which breaks saved filters that use the old names.
- **Copy-paste and dead code (read):** seven option descriptions in `wtap_opttypes.c` are all named "darwin_md_flags". There is also an `#if 0` block, unused structs and an unused UUID lookup.
- **Builds without plugin support:** the packet option handlers are only called under `HAVE_PLUGINS`, so those builds would ignore the Darwin packet options (read).

### What I could not check

- **Real Apple captures:** I had none, so I can't say how often real files hit each case.
- **Wireshark GUI, `sharkd`, `rawshark` and `tfshark`:** not built.
- **Tests:** I ran only the file-format and Lua suites: 15 passed, and 38 were skipped, at least the Lua ones because the build has no Lua. None of the passing tests is specific to this change.
- **Master:** I did not build it. "Introduced by the change" rests on the diff, since the faulty code is new.
- **Build workaround:** in my scratch copy I added `abort()` calls in `epan/except.c` and `epan/proto.c` to get past compiler warnings in the ASan debug build. The change touches neither file.

The repository was not modified.
