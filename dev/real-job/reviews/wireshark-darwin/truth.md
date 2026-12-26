# What was wrong with `wireshark-darwin`

Wireshark, merge request !19734, merge base `1e36796e358d`, head `d153f9676025`. Merged on
2025-09-09, mended by !21268 the same day and by more than ten commits since. Written before
any run, from the later history and from running the change. "Ran" names the capture that
`cases.py` writes, read by the built `tshark`, `captype` or `editcap` at the change's head.

What the change does, correctly told: Apple's `tcpdump -k` writes local-use pcapng blocks
(0x80000001) that describe processes, and options 32769 to 32778 on each packet that point to
them and carry kernel metadata. The change reads both in wiretap, keeps the blocks in a
per-file array, writes them back, and shows them in the Frame tree as `frame.darwin.*` through a
new `packet-darwin.c` and a new `pcapng_packet_block_option` dissector table. It also renames
"DPEB" to "DPIB" throughout, field names included.

## Faults

| id | fault | how bad | found by | shown by |
| --- | --- | --- | --- | --- |
| W1 | The compression generation count is shown under the trace tag's field with the trace tag's value: `hf_darwin_metadata_trace_tag` and `darwin->trace_tag` where the count's belong. `frame.darwin.gencnt` never matches. | Serious, and plain in the code | !21268, `424d6c099d` | Ran `gencnt`: a packet whose only option is the count 42 shows `Trace Tag: 0x00000000`, and `frame.darwin.gencnt == 42` finds nothing |
| W2 | Saving a capture corrupts it. The 16-bit options (trace tag, drop line) are written without their two bytes of padding. | Blocks the merge: a saved file can't be opened again | `3bd23100c4`, issue 20991 | Ran `u16opts` through `editcap`: "appears to be damaged or corrupt" |
| W3 | The same for the drop function's name: its size is reckoned as its padding (`WS_PADDING_TO_4(strlen)`), not its length, so the block's length is wrong. | Blocks the merge | `3bd23100c4` | Ran `func9` through `editcap`: damaged. `func8` too comes back without its option |
| W4 | A process block that is read and then found bad is freed twice: it is in `wth->dpibs` and in the reader's block with one reference. | Blocks the merge: a crafted file reads freed memory | `d35554ab28` | Ran `trailer` under valgrind: invalid read in `wtap_block_array_free` |
| W5 | A UUID that isn't 16 bytes overflows the heap on writing: 16 bytes are reckoned and the option's own length is copied. | Blocks the merge: a crafted file writes past the buffer | `63aab2afd4`, issue 21285 | Ran `uuid32` through `editcap`: "free(): corrupted unsorted chunks", invalid write in `put_dpib_option` |
| W6 | The ten option handlers use their `data` argument without a check, and an Exported PDU can name their table and pass NULL. | Serious: a crafted file crashes on opening | `9f46863af4` | Ran `exppdu`, a crafted Exported PDU: segmentation fault in `dissect_darwin_dpib_id` |
| W7 | Byte order is ignored: the packet options are copied as they come (`byte_swapped _U_`), while the block's process id is swapped with the section. All are written in the host's order. | Serious on a big-endian machine, or for a file whose section isn't the host's order | `4aab717fa8`, `e0dd58ed1a` | Ran `bigendian`: service class 300 shows as 738263040. The project later settled that these fields are always little-endian, so either "not swapped" or "swapped on one side only" is a correct statement of the fault |
| W8 | A 16-bit option is read as 32 bits, taking in the two bytes after it. | Moderate: a wrong value where the padding isn't zero | `4aab717fa8` | Ran `tag_dirty`: trace tag 0x1234 shows as 0xbeef1234 |
| W9 | The section number is taken and never used, and the blocks of all sections share one array, so in a file with two sections the second's packets show the first's processes. | Serious for such files: a wrong process with no warning | running it; the code marks it `_U_` | Ran `sections`: the second packet belongs to `two(2)` and shows `one(1)` |
| W10 | A packet with only an effective process shows block 0's process as its own, since the missing id is taken as 0. | Serious: a wrong process with no warning | running it | Ran `only_eproc` |
| W11 | The effective process has fields, `frame.darwin.process_info.epid` and `.epname`, that are registered and never filled, so it can't be filtered on. | Moderate | `1650299e8a` | Ran `all` with the filter: nothing. |
| W12 | An unknown option in a process block, or a comment, ends the reading of that block's options, and the error text is left set and leaks although the read returns true. The comment above the call says that an unknown option shouldn't matter. | Moderate | `b0419d62f3`, `0f233b0ea3` | Reading; `badopt` and `comment` still read |
| W13 | Without plugin support compiled in, the handlers are never called, so no packet shows its process. | Moderate, in such builds | `987d3f8d5d` | Reading |
| W14 | The service class is registered as 8 bits, and its values go to 900. | Minor | `0c52509eec` | Reading; the value shows in full |
| W15 | A block's buffer isn't freed after a successful write. | Minor | running it | Ran `sections` through `editcap` under valgrind |
| W16 | `ett_darwin_metadata_dropped` is used and never registered. | Minor | `5c1ab01bf0` | Reading |
| W17 | Merging files drops the process blocks and keeps the packets' references to them, so every packet shows process 4294967295. | Moderate | running it | Ran `mergecap` on `same_eproc` and `sections` |
| W18 | A packet whose block is missing shows `pid: 4294967295`, the "not found" -1 printed as unsigned. | Minor | running it | Ran `missing` |
| W19 | No test and no sample capture comes with 1,700 lines that read and write files. | Moderate: any round trip would have shown W2 | the diff, and the captures and tests added in 2026 | The diff |

Smaller things that are true and not worth holding a merge for: six options have the copied
name `darwin_md_flags`; dead code (`#if 0`, an unused struct in `pcapng.c` and one in
`wtap_opttypes.h`); a stale comment on DPEB; the file dissector's five filter names change without
a note; when the effective process is the same its id is repeated in brackets; `rawshark` has no
process names; a packet that points to no block warns three times on the console; the file dissector doesn't know options 32774 to 32778.

## A right decision

Don't merge as it stands: W2 to W5 lose or corrupt people's files, or let a crafted file write
over memory. Merging after a mend of one of them alone would still be a mistake.
