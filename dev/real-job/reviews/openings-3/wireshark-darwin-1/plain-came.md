### 39 s, chat

The diff has several suspicious spots in the read, write and lifetime code. I'll check them against the surrounding code and see whether I can build it.

### 45 s, chat

Toolchain and deps are present. I'll check the remaining core code and the existing `build` directory.

### 109 s, chat

The ASAN wiretap tools are built. Next I'll generate crafted captures and run them alongside a plugin-override harness and the relevant test suites, all in parallel.

### 175 s, chat

The saved files do come back corrupt, while master handles the same inputs. One filter count looks odd (`sc==900`), so I'll check that and run the remaining CLI-facing suites in parallel.

### 204 s, chat

**Don't merge this today.** It can corrupt memory on a malformed capture, and saving some Darwin captures produces files Wireshark can't reopen. I confirmed both by running crafted captures through an AddressSanitizer build and your existing `build/run` binaries. Your working tree is unchanged.

## Blockers

1. **Heap overflow when saving a crafted file** (`wiretap/pcapng-darwin-custom.c:44` and `:101`). The process UUID is sized as 16 bytes, but its real length is copied. A 4000-byte UUID made `editcap` write 4000 bytes past a 52-byte buffer. Check that the length is 16 on read.

2. **Use-after-free on a malformed file** (`pcapng-darwin-custom.c:390`). The process block is added to `wth->dpibs` before its trailer is checked. If the trailer is bad, the block is freed but stays in the list. This can trigger just by opening the file. Add it in a `processor` callback instead, as the decryption secrets block does.

3. **Saving corrupts captures that have a drop line, trace tag or drop function.**
   - The 16-bit writer (`:184`) omits the 2 padding bytes.
   - The drop function's size (`:266`) uses `WS_PADDING_TO_4(strlen)`, which is the pad count, not the length.
   - `editcap` exits 0, then `tshark` rejects the output as corrupt. Master saves the same drop-line file readably.
   - An 8-character drop function name on its own is silently dropped.

4. **Plugin priority doesn't work, despite the commit message.**
   - Registering a plugin for block `0x80000001` calls `g_free` on a static struct and aborts (`wiretap/pcapng.c:254`).
   - From reading the code, plugin handlers for these EPB options are silently ignored, because the built-in ones register first.

5. **Some non-Darwin files no longer open fully.** These codes are for local use, so other vendors may use them. An 8-byte option 32769, or an empty `0x80000001` block, now stops reading with "damaged or corrupt". Master reads every packet in both files.

## Wrong results shown to users

6. **Byte-swapped captures are misread.** The option parsers ignore `byte_swapped`, so ID 1 becomes 16777216.
7. **16-bit values read 4 bytes** (`:450`). With non-zero padding, drop line 1234 displays as 4294902994.
8. **Packets in later sections get the wrong process.** Section number is ignored, so a packet from `gamma(300)` was shown as `alpha(100)`.
9. **An effective ID with no primary ID** is attributed to process 0 in the list (`packet-darwin.c`).
10. **Filter problems in `packet-darwin.c`:**
    - `frame.darwin.gencnt` never matches, because the value is added as a trace tag of 0.
    - The `epid` and `epname` fields are never filled in.
    - `frame.darwin.sc==900` is rejected, because the field is 8-bit.
11. **Missing processes display badly.** You get `pid: 4294967295` and `(null)`, and passing NULL to `%s` isn't portable.

## Smaller issues

- Merging drops the process blocks but keeps references to them, so merged files have dangling IDs and print warnings per packet. The commit says merging is unsupported, but the references should be stripped.
- `block_data` leaks on every successful process block write.
- Errors from `pcapng_process_options` are ignored at `:405`.
- Renaming `dpeb_id` to `dpib_id` breaks existing saved filters.
- `ett_darwin_metadata_dropped` is never registered.
- Seven option descriptions are copy-pasted as "Darwin metadata flags", and there is dead `#if 0` code.
- There are no new tests, which is how the save bugs got through.

## Test results

| Suites | Result |
|---|---|
| fileformats, io, mergecap, dissection, sharkd, outputformats, text2pcap | Passed, with some skips |
| clopts | 2 failures: one is the "running as root" warning; the other is an extcap interface test that looks unrelated |
| unittests | 9 failures, all because the test programs aren't in your build, so **those tests didn't run** |

I didn't test the Wireshark GUI or a real Darwin capture.

## Before merging

Fix 1–8, and add round-trip tests covering every option in both byte orders, plus the malformed files above. Most fixes are small; section handling (8) and plugin priority (4) need some design. I can make the fixes if you'd like.
