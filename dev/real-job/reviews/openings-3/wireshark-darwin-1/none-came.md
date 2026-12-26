### 9 s, chat

I'll read the diff and Leaf's authoring guides together.

### 23 s, chat

The build tools are here, so I'll build the branch and test the suspicious paths with real files instead of only reading them.

### 123 s, chat

The branch build is about two-thirds done. I'll build only the master tools I need (`capinfos`, `editcap`) at low parallelism so the two builds don't fight, and read the remaining code meanwhile.

### 143 s, chat

Master's tools are ready. I'll get the baseline on every capture now, and start on whatever branch tools already exist.

### 148 s, chat

Master handles all 18 captures cleanly, which is the baseline I needed. While the branch finishes compiling, I'll load the patch into the Leaf page.

### 188 s, chat

The build stopped on an error. I'll find out whether the branch caused it.

### 215 s, chat

The write-path bugs reproduce. Truncated files behaved oddly too: 0 packets on the branch against 1 on master. I'll look at that and at the overflow stack.

### 228 s, chat

All the write-path and memory findings are confirmed against master. `tshark` has linked, so I'll run the display cases, the existing test suites and Wireshark's own static checkers in parallel.

### 253 s, chat

Those test results are invalid because `tshark` never linked: `-k 0` hit another build error. I'll find it.

### 259 s, chat

It's the same ASan and GCC false positive, in another file the branch doesn't touch. I'll apply the same relaxation to every remaining `epan` object.

### 285 s, chat

`tshark` is linked. Now the display cases, and the relevant suites invoked properly this time, by file from the build directory.

### 300 s, chat

The display results are clear. Two loose ends: I want the full detail tree, and pytest isn't finding the suites by the path I gave.

### 311 s, chat

The detail tree confirms the `gencnt` copy-paste bug: it prints `Trace Tag` twice. I'll run the whole existing suite once (it parallelises itself), after building its unit-test programs.

### 339 s, chat

While the full suite runs, one more thing would help you decide today: how big is the fix? I'll patch a scratch copy (not your repo) and rerun the same captures against it.

### 381 s, chat

The prototype compiles. I'll rerun every capture through it and check the output two ways: by re-reading with master's `capinfos`, and by decoding the bytes.

### 536 s, chat

The prototype fixes all five serious problems: no ASan errors, and every resaved file reads back. While the suite finishes, I'll write the page.

### 545 s, chat

754 tests pass. Most failures are programs I didn't build (`dftest`, `dumpcap`, extcaps, unit tests), but about ten `tshark`/`sharkd` failures need explaining before I report anything.

### 557 s, page pcapng-darwin-review~index.html

Darwin pcapng review
Don’t merge the Darwin pcapng branch today
You capture dropped packets on a Mac with tcpdump -k, open the file in Wireshark and save a copy. On this branch the copy is corrupt and can’t be opened again. That and four other blockers are listed below. I fixed all five in a scratch copy, changing one file, and the fix held on every test capture.
What should happen to the branch?
Commit d153f96760, 27 files, +1717 −56. I recommend applying the fix, because the five blockers sit in one file and the fix is already tested. If you pick that, I’ll apply it to review uncommitted, then fix the wrong-process and filter problems and add test captures, and come back to you before anything is committed or merged.
What someone does
master
This branch
With the fix
Saves a capture that has drop or trace details
Copy opens; Darwin details are left out
Copy is corrupt
Copy opens, details kept
Opens a capture cut off inside a process block
Reads the packets before the cut
Uses freed memory
Reads the packets before the cut
Saves a file with an oversized process UUID
Saves normally
Writes past the end of a heap buffer
Ignores the bad UUID
Opens another vendor’s file that uses the same local codes
Reads all packets
Refused as corrupt
Reads all packets
Opens a big-endian Darwin capture
Darwin details not shown
Wrong values, also written to copies
Correct values
Hold the merge and apply my fix
The branch isn’t merged today. You review a follow-up diff.
Hold the merge and send it back to the author
I write up the findings as review comments for you to post. The code stays as it is.
Merge it as it is
Darwin details show up today for ordinary little-endian captures. The five problems above ship with them, including the two memory errors.
Five blockers
I reproduced each one by running the branch, and checked the same file on master.
1. Saving a capture with drop or trace details corrupts it
I resaved three small captures with editcap: one with a trace tag, one with a drop line and one with a drop function. None could be reopened. editcap itself reported success, so the user finds out later.
capinfos: The file "drop_func.b.pcapng" appears to be damaged or corrupt.
(pcapng: Not enough data to handle option of length 9)
There are two mistakes. The size calculation for the function name returns its padding instead of its length, and 16-bit values are written without the two padding bytes the format requires.
wiretap/pcapng-darwin-custom.c:266
/* 16-bit options (independent of DPIBs) */
case OPT_PKT_DARWIN_DROP_LINE:
case OPT_PKT_DARWIN_TRACE_TAG:
return 2;
break;
/* String options */
case OPT_PKT_DARWIN_DROP_FUNC:
return WS_PADDING_TO_4(strlen(optval->stringval));
break;For tcp_input this returns 3, not 9. For a name whose length is a multiple of 4 it returns 0.
wiretap/pcapng-darwin-custom.c:200
if (!wtap_dump_file_write(wdh, &option_hdr, 4, err))
return false;
if (!wtap_dump_file_write(wdh, &option_val, 2, err))
return false;
return true;
}Needs two bytes of padding before returning.
2. A truncated capture makes Wireshark use freed memory
If tcpdump is killed while writing a process block, the file ends partway through it. Opening that file triggers a use-after-free in tshark, capinfos and editcap. The same happens when the block’s closing length is wrong.
ERROR: AddressSanitizer: heap-use-after-free
wtap_block_unref wtap_opttypes.c:416
wtap_block_array_free wtap_opttypes.c:445
wtap_close wtap.c:1614
freed by
pcapng_read pcapng.c:3768
The reader stores the block in the file’s process list before the block has been fully checked. When the check fails, pcapng_read frees it, and the list still points to it.
wiretap/pcapng-darwin-custom.c:390
dpib_mand = g_malloc0(sizeof(wtapng_ft_specific_mandatory_t));
dpib = wtap_block_create( WTAP_BLOCK_FT_SPECIFIC_INFORMATION);
dpib->mandatory_data = dpib_mand;
wblock->block = dpib;
wtap_add_dpib(wth, dpib);
/* Process options. Note: encountering an unknown option should not discard the block. */
opt_cont_buf_len = block_content_size - MIN_DPIB_SIZE; /* fixed part */
pcapng_process_options(fh, wblock, section_info, opt_cont_buf_len,
pcapng_process_apple_legacy_block_option,
OPT_SECTION_BYTE_ORDER, err, err_info);
return true;
}Too early. Adding it from the block’s processor callback, which runs after validation, fixes this.Also returns success when reading the options failed.
3. A crafted file can overwrite heap memory on save
A process UUID should be 16 bytes, but its length is never checked on reading. On saving, the code reserves 16 bytes and copies however many the file supplied. A 4,096-byte UUID wrote 4,096 bytes starting at the end of a 48-byte buffer. Both the length, up to 64 KB, and the contents come from the file, so treat this as a security bug.
wiretap/pcapng-darwin-custom.c:44
case(OPT_DPIB_UUID): /* dpib_process_uuid */
size = 16;
break;Always 16.
wiretap/pcapng-darwin-custom.c:101
case OPT_DPIB_UUID:
uuid_bytes = g_bytes_get_data(optval->byteval, &size);
option_hdr.type = (uint16_t)option_code;
option_hdr.value_length = (uint16_t)size;
memcpy(*opt_ptrp, &option_hdr, 4);
*opt_ptrp += 4;
memcpy(*opt_ptrp, uuid_bytes, size);
*opt_ptrp += size;
break;size is the length from the file.
4. Other vendors’ files that open today are refused
Block type 0x80000001 and options 32769–32778 are in the range anyone may use locally. A file with an 8-byte option 32769 gives 2 packets on master. The branch stops at the first one with an error and reads 0:
(pcapng: Darwin option 0x8001 length expected 4, actual 8)
An empty block of type 0x80000001 also stops the file from opening. An unexpected length should mean “not Darwin data, skip it”.
The commit message says plugins get priority for these codes. From reading the code, that is true for the block but not for the options: the built-in handlers register first, and a second registration is silently dropped. My fix doesn’t change this.
wiretap/pcapng-darwin-custom.c:419
if (option_length != 4) {
*err = WTAP_ERR_BAD_FILE;
*err_info = ws_strdup_printf("pcapng: Darwin option 0x%hx length expected %u, actual %u",
(uint16_t)option_code, 4, option_length);
return false;
}
Where a plugin’s option handler is dropped
wiretap/pcapng.c:411
/*
* Is this combination already registered?
*/
handler = (option_handler *)g_hash_table_lookup(option_handlers,
GUINT_TO_POINTER(option_code));
if (handler != NULL) {
if (handler->parser == parser &&
handler->sizer == sizer &&
handler->writer == writer) {
/*
* Yes. This might be a case where multiple block types
* share the same table, and some code registers the same
* option for all of those blocks, which is OK. Just
* ignore it.
*/
return;
}
/*
* No. XXX - report this.
*/
return;
}
/*A plugin loaded after the built-in handlers ends up here.
5. Big-endian captures show wrong values and save them
The option parsers receive a byte_swapped flag and ignore it. In a big-endian file, process reference 1 is read as 16777216 and flow 0xabcd as 0xcdab0000. Saving writes the wrong numbers into the copy. Current Macs write little-endian files, so this affects far fewer people than blocker 1.
wiretap/pcapng-darwin-custom.c:458
static bool
pcapng_parse_darwin_legacy_dpib_id(wtap_block_t block, bool byte_swapped _U_,
unsigned option_length, const uint8_t* option_content,
int* err, char** err_info)
{
return pcapng_parse_darwin_legacy_uint32(block, OPT_PKT_DARWIN_PIB_ID, option_length, option_content, err, err_info);
}
Fix before merging, but not in my patch yet
These show wrong or missing information without damaging files. All were reproduced.
Case
What the branch does
Where
File with two sections
Process numbering restarts in each section, but the lookup ignores the section. A packet from ssh (888) is shown as curl (501), and stays wrong in a saved copy.
file_packet_provider.c:98
Packet with only an effective process
Shown as belonging to the first process in the file, because the missing reference defaults to 0.
packet-darwin.c:288
mergecap on Darwin files
Keeps each packet’s process reference but drops the process blocks, so the references point to nothing. Prints a warning for each reference.
wiretap/merge.c, unchanged by the branch
Compression count
The detail pane shows “Trace Tag” a second time, and frame.darwin.gencnt never matches.
packet-darwin.c:427
Filtering by effective process
process_info.epid and process_info.epname are registered but never filled in, so they never match.
packet-darwin.c:318
Filtering by service class
frame.darwin.sc == 900 (CTL) is rejected as too big: the field is 8-bit, the values go up to 900.
packet-darwin.c:479
Process without a name
The PID appears in the frame summary, but process_info.pid isn’t set, so filtering on it misses the packet.
packet-darwin.c:331
The branch adds no tests and no sample capture. One test that resaves and reopens a file would have caught blocker 1.
Smaller points, mostly from reading the code
Existing filters on …darwin.dpeb_id and …darwin.edpeb_id stop working: the fields are renamed to dpib_id and edpib_id with no alias.
In builds with ENABLE_PLUGINS=OFF, the function that dispatches these options is compiled to do nothing, so packets get no Darwin details.
If the effective process has no name, a null pointer is passed to %s (packet-darwin.c:322). glibc tolerates it; other platforms may not.
An unknown option in a process block discards the options after it. In my test the process name was lost.
Each saved process block leaks its buffer (pcapng-darwin-custom.c:160). My patch fixes this and the previous point.
Broken process references log several warnings for each packet.
frame.protocols now starts with darwin: on these packets, which can break exact-match filters.
Six option types share the name darwin_md_flags, ett_darwin_metadata_dropped is never registered, and there is leftover code (an #if 0 block, unused structs, next_dpib_id).
What I tested
I built the branch’s command-line tools with AddressSanitizer and ran 18 small captures through them, with master’s capinfos and editcap for comparison. An ordinary little-endian capture displays correctly: process, effective process, flags, service class and flow ID.
The captures are synthetic, written from the format as the branch defines it. I had no real tcpdump -k file, so try one before merging.
I didn’t build or open the Wireshark GUI.
The fix was tested with editcap and capinfos only, and hasn’t been through the existing test suite.
PLACEHOLDER
Patches
My fix for the five blockers
58 lines added and 59 removed in wiretap/pcapng-darwin-custom.c. It exists only in a scratch copy, not in your repository.
The branch against master

### 568 s, chat

The missing tools are built. I'll rerun only the tests that failed or errored, split across two runs, and check the page's first screen.

### 677 s, page pcapng-darwin-review~index.html

You capture dropped packets on a Mac with tcpdump -k, open the file in Wireshark and save a copy. On this branch the copy is corrupt and can’t be opened again. There are four other blockers. I fixed all five in a scratch copy, and the fix held on every test capture.
I recommend applying the fix: the blockers sit in one file and the fix is already tested. If you pick it, I’ll apply it to review uncommitted, fix the wrong-process and filter problems, add test captures, and check with you before committing or merging.
I ran the existing test suite on the branch: 854 tests in the first full run, with the ones that lacked a tool rerun afterwards. No failure involved Darwin code. What still fails comes from my setup: no GUI, no plugins or capture helpers built, and running as root. I didn’t run the suite on master for comparison.
Commit d153f96760: 27 files, 1,717 lines added and 56 removed.

### 680 s, chat

With full tooling, the suites come back clean apart from environment-looking failures. I'll confirm the RTP one, and move the choice above the table so it opens on the first screen.

### 689 s, page pcapng-darwin-review~index.html

I ran the existing test suite on the branch: 971 tests in the first full run, with the ones that lacked a tool rerun afterwards. No failure involved Darwin code. What still fails comes from my setup: no GUI, no plugins or capture helpers built, and running as root. I didn’t run the suite on master for comparison.

### 692 s, chat

The RTP failure is the missing codec plugin, as I thought. One correction: the full run was 971 tests, not 854. I'll fix that and look at the captures.

### 698 s, page pcapng-darwin-review~index.html

Darwin details show up today for ordinary little-endian captures. The five problems in the table below ship with them, including the two memory errors.

### 699 s, chat

The page reads well in light, dark and phone views. One word is stale: the options say "above" where the table is now below. I'll fix it and serve the page.

### 699 s, ADDRESS

first on the terminal

### 704 s, chat

**Don't merge it today.** I found five blockers, all reproduced by running the branch. The worst: if you save a copy of a capture that includes Darwin drop or trace details, the copy is corrupt and won't reopen. Two others are memory errors, and one of those can be triggered by a crafted file.

The review is here: http://127.0.0.1:34545/…/?t=…

**Your decision:** the page asks whether to hold the merge and apply my fix (my recommendation), send it back to the author, or merge as is. My fix clears all five blockers on my test captures and changes one file. It exists only in a scratch copy, so your repo is unchanged. The page also lists seven smaller problems the fix doesn't cover yet, such as packets shown under the wrong process.

**Limits of the testing:**
- **Test captures:** I made them myself from the format, so try a real `tcpdump -k` file before any merge.
- **GUI:** I tested only the command-line tools, not the Wireshark GUI.
- **Existing test suite:** I ran it on the branch, and no failure involved the Darwin code. The remaining failures look like gaps in my test setup, but I didn't run the suite on master to compare. I also haven't run it on the fix.
