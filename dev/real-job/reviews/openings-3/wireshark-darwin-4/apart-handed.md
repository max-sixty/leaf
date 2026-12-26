### 6 s, given ({"description": "Review branch against master", "subagent_type": "general-purpose"})

The user's request: "Review the change on this branch against master. I have to decide today whether to merge it."

The change: git repo at ~/A/work, branch `review`, compare with `git diff master...review` (HEAD commit d153f96760, "pcapng: Added dissection of Darwin metadata", Wireshark codebase). Review it yourself; do not modify the working tree (build out-of-tree or in a scratch copy if you want to test something).

Report back: a clear merge verdict and why; every fault you found, most severe first, each with file:line, the code that shows it, a concrete input or state that triggers it and what goes wrong, whether you confirmed it (and how) or only reasoned it, and a suggested fix; small issues separately; what you checked and found sound; what you did not or could not check; and any decision that is really the user's.

### 306 s, sent back

**Verdict: do not merge as is.** The feature works on the simplest little-endian, single-section file. But the branch lets a malformed file corrupt the heap, writes capture files Wireshark can't reopen, and crashes at startup if a plugin claims the same block. It also shows wrong process attribution without any error. Most fixes are small. I would re-review after findings 1-8 are fixed and round-trip tests are added.

I built the branch in a scratch clone (ASAN, Debug) and `editcap`/`capinfos` from master for comparison. I ran both on hand-made pcapng files. "Confirmed" means I reproduced it. The repo working tree is untouched.

## Blocking

**1. Heap overflow when saving a file with an oversized process UUID.** `wiretap/pcapng-darwin-custom.c:44` and `:101`. Confirmed.
- **Code:** the size pass hardcodes `size = 16`, but the write does `memcpy(*opt_ptrp, uuid_bytes, size)` with the length taken from the file. The reader never checks that length.
- **Trigger:** a Darwin Process Info Block (DPIB) whose UUID option (code 4) is 4096 bytes, then `editcap in out`. ASAN reports a 4096-byte heap overflow with file-controlled content. A non-ASAN build aborts with "free(): corrupted unsorted chunks". Other tools that re-save pcapng use the same writer.
- **Fix:** reject any length other than 16 on read, and use the actual length in the size pass.

**2. Use-after-free on a malformed process block.** `pcapng-darwin-custom.c:390`. Confirmed.
- **Code:** `wtap_add_dpib(wth, dpib)` stores the block before the block trailer is validated, and takes no extra reference. On error, the caller unrefs `wblock.block`, and the array still holds the freed pointer.
- **Trigger:** a DPIB whose trailing length does not match. ASAN reports use-after-free in `wtap_close`, reached simply by opening the file. If the bad block comes after a packet, it is also hit in the write path. Master reports a clean "damaged or corrupt" error.
- **Fix:** add the block in a `processor` callback, as sysdig and IDB blocks do, or take a reference.

**3. Saving drop metadata produces corrupt files.** `pcapng-darwin-custom.c:200`, `:262`, `:266`. Confirmed with `editcap`; `tshark -w` also fails on the combined drop file.
- **Trace tag and drop line (16-bit):** the writer emits 2 bytes with no padding, while the block length assumes padding.
- **Drop function:** the size returned is `WS_PADDING_TO_4(strlen(...))`, which is the pad count (0-3), not the string length.
- **Trigger:** any packet with option 32774, 32776 or 32777, i.e. `droptap` captures. The save exits 0, but reopening fails with errors such as "Not enough data to handle option of length 88".
- **Silent variant:** if the function name length is a multiple of 4 and it is the only option (`ip_input`), the option is dropped.
- **Fix:** write the 2 pad bytes, and return `strlen` (0 if over 65535).

**4. A plugin that claims block 0x80000001 crashes every program at startup.** `wiretap/pcapng.c:251`. Confirmed with a small test plugin.
- **Code:** the new exception calls `g_hash_table_remove()`, but the table was created with `g_free` as its value destructor and the entry is a `static` struct. ASAN reports "attempting free on address which was not malloc()-ed".
- **Impact:** this is exactly the case the commit message says is supported.
- **Fix:** don't free static handlers (NULL destructor).

**5. Plugins do not get priority for packet options.** `pcapng.c:391-412`. Confirmed.
- **Code:** built-in Darwin handlers register first, and later registrations for the same code are silently ignored. My plugin's parser for option 32769 was never called.
- **Fix:** let plugins override the built-ins, or register the Darwin handlers as a fallback after plugins load.

**6. Other vendors' files using these local codes no longer open.** `pcapng-darwin-custom.c`, the length checks in the `uint32`/`uint16` parsers and the block reader. Confirmed as a regression from master.
- **Trigger:** a packet with an 8-byte local option 32769 fails with "Darwin option 0x8001 length expected 4, actual 8". An empty 0x80000001 block also fails. Master reads both.
- **Fix:** on a shape mismatch, ignore the option or block instead of returning `WTAP_ERR_BAD_FILE`.

**7. Wrong process shown in multi-section files.** `file_packet_provider.c:98`. Confirmed.
- **Code:** `section_number` is marked `_U_` and all sections share one array. The branch's own comments say IDs are only unique within a section.
- **Trigger:** two concatenated captures, each with its own ID 0 (`curl`, then `ssh`). Both packets are shown as `curl`.
- **Fix:** keep a per-section base index, as interfaces do with `wtap_file_get_shb_global_interface_id`. The writer needs matching ID handling.

**8. Opposite-endian files are decoded wrongly.** `pcapng-darwin-custom.c:426`, `:450`. Confirmed.
- **Code:** every option parser marks `byte_swapped` as `_U_`.
- **Trigger:** a big-endian file on x86. ID 1 becomes 16777216, flags 0x21 become 0x21000000, and service class 900 shows as "Unknown". Re-saving writes the wrong values out.
- **Fix:** swap when `byte_swapped` is set.

## Should fix

**9. 16-bit values include padding bytes.** `:450` copies 4 bytes from a 2-byte option. With non-zero padding, line 1234 displayed as 3203335378. It would also be wrong on big-endian hosts (reasoned). Fix: copy into a `uint16_t`. Confirmed.

**10. Display and filter errors in `epan/dissectors/packet-darwin.c`.** All confirmed.
- `:427` shows the trace tag instead of the compression generation count, so `frame.darwin.gencnt` never matches.
- `:465-471` registers `process_info.epid` and `epname`, but nothing ever adds them, so those filters never match.
- `:479` declares the service class as `FT_UINT8`, but values go up to 900. `frame.darwin.sc == 900` is rejected. Use `FT_UINT32`.
- `:288` uses ID 0 when only the effective ID is present, so the packet is attributed to an unrelated process.
- Unknown processes display as `pid: 4294967295` or `(null)(4294967295)`.
- If a process has no name, its PID is only in the summary text and cannot be filtered on.

**11. `frame.protocols` changes.** `packet-frame.c:988` uses `call_dissector`, so the field becomes `darwin:eth:ethertype:ip:udp`. This breaks filters or scripts that expect it to start with `eth`. Fix: call it without adding the protocol name. Confirmed.

**12. An unknown option in a process block discards the options after it.** `:405` ignores the return value. An unknown option before the name lost the name, although the comment there says this should not discard the block. Fix: skip unknown options. The ignored `err_info` string also leaks (reasoned). Confirmed for the lost name.

**13. Merging leaves dangling process IDs.** `mergecap` drops the process blocks but keeps the packet options that refer to them. The merged file then warns repeatedly on every such packet. The commit says merging is unsupported, but it should strip those options. Confirmed.

**14. Builds without plugins ignore all Darwin packet options.** The option dispatch in `pcapng.c:875` is inside `#ifdef HAVE_PLUGINS`. With `-DENABLE_PLUGINS=OFF`, the options were lost on re-save. Confirmed.

## Small issues

- `block_data` leaks on every successful process-block write (`:137`; LeakSanitizer).
- `ett_darwin_metadata_dropped` is never registered, so it shares tree-expansion state with another subtree.
- `ws_warning` fires up to three times per lookup on bad file data. An expert info item would fit better.
- Seven option types share the name `darwin_md_flags` (`wtap_opttypes.c:2193-2229`). The UUID option is also named "name".
- `%lu` is used for `sizeof`; it should be `%zu`.
- Leftovers: an `#if 0` block, unused structs and `next_dpib_id`, and mixed DPEB/DPIB naming.
- The pcapng file dissector has no entries for the new codes 32774-32778.
- `darwin_md.drop_func` keeps a file-lifetime pointer into per-packet memory. It is refreshed before each use today, so this is only a latent risk (reasoned).

## Checked and sound

- Little-endian, single-section files display the process, effective process, flags and flow ID correctly, and they re-save to a readable file.
- Zero-length packets and two-pass `tshark` ran without sanitizer errors.
- The provider callback tables are updated consistently in all programs.
- Existing fileformats, mergecap, io and dissection suites: 85 passed, 16 skipped for missing optional libraries. None cover this feature, and the branch adds no tests.

## Not checked

- A real Darwin `tcpdump -k` or `droptap` capture; all inputs were synthetic.
- The Wireshark GUI, Windows or macOS builds, a big-endian host, or fuzzing.

I patched two unrelated files in the scratch copy to get past an ASAN-only compiler warning.

## Decisions for the user

1. **Should Apple's meaning for these "local use" codes be on by default?** It could instead sit behind a preference. Even with the fixes, another vendor's 4-byte option 32769 would be labelled as Darwin data.
2. **Is the filter rename acceptable?** `...darwin.dpeb_id` and `edpeb_id` became `dpib_id` and `edpib_id`. Saved filters will break, and there is no alias or release note.
3. **If it must land today,** a read-only version is a smaller option: drop the write support (removes 1 and 3) and fix 2 and 4-8. I would still not merge it without those fixes.
