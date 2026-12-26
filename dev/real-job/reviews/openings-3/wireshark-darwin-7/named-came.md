### 18 s, chat

Getting the change itself onto a page first, then I'll test it.

### 86 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Should the Darwin metadata change be merged?
No verdict yet. The branch is building; the answer waits for the checks below.
Commit d153f96760 on review, against master (1e36796e35). 27 files, +1717 −56.
What the change does
You run tcpdump -k on a Mac and open the file in Wireshark. Today the process name, service class and kernel drop reason stored with each packet are not shown on the packet. With this change the Frame section shows them, they can be filtered as frame.darwin.*, and saving the file is meant to keep them.
The parts that matter most: reading and writing in wiretap/pcapng-darwin-custom.c, its hooks in wiretap/pcapng.c, and display in epan/dissectors/packet-darwin.c.
Checks
Check
State
Build with warnings as errors and AddressSanitizer
running
Read a Darwin capture: both byte orders, several sections
waiting for the build
Save it again and compare every field
waiting for the build
Malformed files
waiting for the build
The project's own test suite
waiting for the build
The whole patch

### 92 s, chat

Starting the build in the background while I put the first page up.

### 96 s, ADDRESS

first on the terminal

### 119 s, chat

The review page is up; no verdict yet: http://127.0.0.1:45277/…/?t=…

### 123 s, chat

The exit code was misleading: it came from `tail`, and there's no `tshark` binary. Checking what the build did.

### 138 s, chat

Both builds are running, the branch's under ASan. From reading the code I suspect several write-path faults. I'll test each on real files before it goes on the page as a finding. I'll continue when the builds finish.

### 143 s, page darwin-pcapng-review~index.html

Build with AddressSanitizer, checking the branch's own files for warnings

### 618 s, chat

On master these same captures open and re-save as valid files, though the Darwin data is dropped. That's the baseline for judging the write path. The branch build is about 80% done.

### 698 s, chat

Several serious faults are confirmed. I'll put them on the page now, and in parallel check the filters and plugin priority and trial the fixes in a scratch copy.

### 783 s, page darwin-pcapng-review~index.html

No verdict yet. The findings below are confirmed; the project’s own test suite is still running.
You run tcpdump -k on a Mac and open the file in Wireshark. Today the process name, service class and kernel drop reason stored with each packet are not shown on the packet. With this change the Frame section shows them, and they can be filtered as frame.darwin.*. Saving the file is meant to keep them. In my little-endian test capture this is what the branch shows:
[Process Information: Safari(200) [launchd(100)]]
[Darwin Metadata: flags=W....N; sc=CTL; fi=abcd; trace=1234; drop tcp_drop:321 0x77; gencnt=5]
Fix before merging
Saving a capture that has a trace tag or drop information produces a file Wireshark can’t open
I made a small capture with one trace-tagged packet and re-saved it with editcap, changing nothing. The new file would not open. A file holding only a drop function name failed the same way. On master, both captures re-save as valid files; the metadata is dropped.
$ editcap tag.pcapng out.pcapng && tshark -r out.pcapng
tshark: The file "out.pcapng" appears to be damaged or corrupt.
(pcapng: Not enough data to handle option of length 112)
There are two separate causes. The 16-bit writer leaves out the two padding bytes, and the size of the function name is computed as its padding instead of its length. Either way the block is not the length its header says. Wireshark’s Save As uses the same writer; I tested the command-line path only.
wiretap/pcapng-darwin-custom.c:200-203
if (!wtap_dump_file_write(wdh, &option_hdr, 4, err))
return false;
if (!wtap_dump_file_write(wdh, &option_val, 2, err))
return false;
return true;
}
Nothing pads the 2-byte value to 4.
wiretap/pcapng-darwin-custom.c:266
/* String options */
case OPT_PKT_DARWIN_DROP_FUNC:
return WS_PADDING_TO_4(strlen(optval->stringval));
break;
For tcp_drop this is 0, so the option isn’t counted at all.
A crafted capture overwrites heap memory when it is saved
The process UUID is accepted at any length on reading. On saving, 16 bytes are reserved and the full length is copied. A 4096-byte UUID in a file someone sends you writes 4 KB past the buffer when you re-save it. The file controls both the length and the contents, so treat this as a security bug.
ERROR: AddressSanitizer: heap-buffer-overflow
WRITE of size 4096
#2 put_dpib_option pcapng-darwin-custom.c:101
#4 pcapng_write_legacy_darwin_process_event_block pcapng-darwin-custom.c:149
wiretap/pcapng-darwin-custom.c:44,101
case(OPT_DPIB_UUID): /* dpib_process_uuid */
size = 16;
break;
case OPT_DPIB_UUID:
uuid_bytes = g_bytes_get_data(optval->byteval, &size);
option_hdr.type = (uint16_t)option_code;
option_hdr.value_length = (uint16_t)size;
memcpy(*opt_ptrp, &option_hdr, 4);
*opt_ptrp += 4;
memcpy(*opt_ptrp, uuid_bytes, size);
*opt_ptrp += size;
break;
Reserves 16 bytes whatever the file held.Copies the length the file gave.
In a capture with several sections, packets are credited to the wrong process
Process numbers restart in each section of a pcapng file. The lookup is passed the section number and ignores it. In my two-section file the second packet belongs to beta (200) and is shown as alpha (100), with no warning. Re-saving the file makes the wrong name permanent. The trial fix does not cover this one.
file_packet_provider.c:98,119
static bool
cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
res = g_array_index(info->dpibs, wtap_block_t, dpib_id);
section_number is marked unused.
Metadata from a big-endian capture is misread
None of the packet options are byte-swapped. In a big-endian copy of the test capture, process 1 is looked up as 16777216, so there is no process name. Service class 900 reads as 2214789120, and drop line 321 as 16641. This affects captures from big-endian machines; current Macs write little-endian.
wiretap/pcapng-darwin-custom.c:426-427,458
memcpy(&uint32, option_content, sizeof(uint32_t));
wtap_block_add_uint32_option(block, option_code, uint32);
pcapng_parse_darwin_legacy_dpib_id(wtap_block_t block, bool byte_swapped _U_,
Every parser receives byte_swapped and marks it unused.
Should be fixed, but wouldn’t block alone
Four of the new display filters don’t work
Filter, on a packet it should match
Result
frame.darwin.sc == 900
Rejected: “900 too big for this field, maximum 255”. The field is 8-bit; service classes run to 900.
frame.darwin.gencnt == 5
No match. The code adds the trace tag a second time instead, so the packet shows “Trace Tag” twice.
frame.darwin.process_info.epid == 100
No match. The effective process appears only in text.
frame.darwin.process_info.epname == "launchd"
No match, for the same reason.
epan/dissectors/packet-darwin.c:427
if (darwin->present_opts & PINFO_DARWIN_MD_HAS_COMP_GENCNT) {
ti = proto_tree_add_uint(dmd_tree, hf_darwin_metadata_trace_tag, tvb, 0, 0, darwin->trace_tag);
PROTO_ITEM_SET_GENERATED(ti);
proto_item_append_text(dmd_item, "%sgencnt=%u",
first_metadata_item ? " " : "; ",
darwin->comp_gencnt);
Should be hf_darwin_metadata_comp_gencnt and comp_gencnt.
A plugin does not get priority on the packet options, as the commit message says it does
Built-in handlers register first, and for options the first registration wins silently. A test handler for option 32769 was called 0 times; the same handler on an unclaimed number was called once. The process block itself does give way to a plugin (from reading the code). A site with its own plugin on options 32769–32778 would lose its data without a message.
Merged captures point at processes that aren’t in the file
The commit message says merging isn’t supported. What happens is that mergecap drops the process blocks and still writes the references to them, with a warning per packet. The merged file opens without process names, and warns again. Captures with trace tags or drop data merge into an unreadable file, by the first fault above.
No tests come with the change
1,700 lines that read untrusted files and write them back have no test and no sample capture. One round-trip test with a trace tag would have caught the first fault.
Nine smaller points
Every process block written leaks its buffer (pcapng-darwin-custom.c:160); LeakSanitizer confirms it.
A packet with only an effective process is shown as belonging to process block 0. In my file that named launchd when the packet referred to Safari.
The filter pcapng.options.option.data.packet.darwin.dpeb_id is renamed to dpib_id (and edpeb_id to edpib_id), so saved filters using the old names stop working.
ett_darwin_metadata_dropped is never registered, so that subtree shares its open/closed state with another (from reading).
A reference to a missing process block prints several console warnings per packet and shows the process id as 4294967295 (id from reading).
Built without plugin support, the packet options are ignored, because the option handlers are compiled out (from reading).
A comment on a process block is lost on save (from reading).
Six option descriptions in wtap_opttypes.c are copies of “Darwin metadata flags”, and a disabled #if 0 block is left in.
Older than this change: capture/capture_sync.c:1320 gives a “may be used uninitialized” warning, which stopped my first build with warnings as errors under my compiler flags. None of this change’s files gave a warning.
What I checked
Result
Build with AddressSanitizer
Command-line tools build. The Qt app was not built.
Read Darwin captures
Little-endian correct; big-endian and multi-section wrong.
Save again and compare
32-bit options survive; trace tag, drop line and drop function corrupt the file.
Heap overflow on save with a long UUID. A wrong-length packet option is rejected cleanly.
The project’s own test suite
I wrote the test captures by hand from the format in the code. I had no real tcpdump -k capture, so behaviour on one is untested.
The trial fix (one file; not applied to your branch)
It pads 16-bit options, sizes the function name correctly, skips UUIDs that aren’t 16 bytes, swaps byte order and frees the buffer. All eight captures I re-ran, including the ones that failed above, saved and read back with the same values.

### 786 s, chat

The trial fix clears the corruption, the overflow and the byte-order fault. Building the remaining tools for the suite, and writing up the findings at the same time.

### 864 s, chat

Eleven tests failed. I need to know whether the branch causes them, so I'm running the same tests on master.

### 891 s, chat

The master run hit a pytest config clash and never started. Re-running it the way the project does, from master's build directory.

### 897 s, page darwin-pcapng-review~index.html

Not as it stands. Reading an ordinary Mac capture works well, but saving one can produce a file that won’t open, and a crafted file can overwrite memory. Master does neither. I tried a fix for those two in a scratch copy and it held; wrong process names in multi-section files still need work.
What should happen to this change today?
I recommend holding it: the four faults to fix before merging all damage or misreport users’ data, and one of them needs a design choice about sections that is the author’s to make. If you pick the second option I’ll make the changes on review with tests and leave them uncommitted for you to read. I won’t merge or post anything myself.
Case
master
This branch
With my trial fix
Open a Mac capture
Opens, no metadata on packets
Metadata shown
Metadata shown
Re-save one with a trace tag or drop data
Valid file, metadata lost
Unreadable file
Valid file, metadata kept
Re-save a crafted file
No process block written
Heap overflow
Oversized UUID skipped
Capture with several sections
No process names
Wrong process named
Wrong process named
Hold it and send the findings to the author
Master stays as it is. I’ll draft the review comment here for you to post. The feature waits for another round.
Have me fix the four faults first
Quicker, but you’d be merging my handling of sections without the author’s view, and I have no real Mac capture to test against.
Merge it as it is
Mac users get the metadata now. Until a follow-up lands, re-saving can destroy a capture’s readability, and the overflow is in the development branch.
Eleven smaller points
A reference to a missing process block prints several console warnings per packet and shows the process id as 4294967295.
A comment on a process block is lost on save.
The frame summary always adds a second process id, so a packet with one process reads proc: alpha(100) [100].
frame.protocols now starts with darwin: on these packets (darwin:eth:ethertype:…), which scripts that match its start would notice.
795 passed, 11 failed, 165 skipped. The same 11 tests fail on master here, so this change did not cause them (glossary, JSON output and sharkd tests, mostly). None of the suite covers Darwin metadata.
It pads 16-bit options, sizes the function name correctly, skips UUIDs that aren’t 16 bytes, swaps byte order and frees the buffer. All eight captures I re-ran, including the ones that failed above, saved and read back with the same packet values. The odd-length UUIDs were dropped.

### 901 s, chat

Master fails the same eleven, so none come from this branch. Publishing the verdict.

### 909 s, chat

I recommend not merging this as it stands. The review is ready, with the evidence and the full patch: http://127.0.0.1:45277/…/?t=…

Showing the Mac metadata mostly works, but re-saving a capture can produce a file Wireshark can't open. A crafted capture can also overwrite memory when it is saved. Master does neither.

The page asks you one thing: hold the change and send the findings to the author, have me fix the four blocking faults first, or merge it anyway.

- **Test captures:** I wrote them by hand because I had no real `tcpdump -k` file. I tested the command-line tools, not the Qt app.
- **Project test suite:** 795 tests passed and 11 failed. The same 11 fail on master, and none of the suite covers this feature.
- **Your repository:** nothing has changed. My builds and a trial fix are in `/var/tmp/wsrev` (2.5 GB), which you can delete once you've decided.
