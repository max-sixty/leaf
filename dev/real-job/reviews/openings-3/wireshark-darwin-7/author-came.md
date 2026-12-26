### 13 s, chat

I'm having a background agent put the change on a Leaf page while I review the code.

### 80 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Should the Darwin packet metadata change be merged?
Commit d153f96760, “pcapng: Added dissection of Darwin metadata”, on review against master. 27 files, +1717 −56.
No verdict yet: the review is in progress. The change itself is below. Each fault will appear beside the code it concerns once it is confirmed, and the verdict will go here.
What the change sets out to do
You capture on a Mac with tcpdump -k and open the file in Wireshark. The file records which process each packet belongs to, but master doesn’t show it on the packet. With this change, the packet’s Frame section is meant to gain lines like these:
Process Information: curl(812)
Id: 812
Name: curl
Darwin Metadata: flags=..S..N; sc=BE; fi=5f3a21c0
Illustration with made-up values, put together from the format strings in packet-darwin.c. It is not output from a run.
For packets the kernel dropped, captured through droptap, it also shows the drop reason code and, where present, the function and line that dropped the packet.
The change can write this information back to a pcapng file too. Its commit message says merging files is not supported.
Apple’s tcpdump stores all this under pcapng’s “local use” codes, which other vendors’ plugins may also use. The commit message settles the clash by giving plugins priority: if none claims a code, Wireshark treats it as Darwin’s.
How a process name reaches the packet
The file holds one Darwin Process Info Block (DPIB) per process, with its process ID, name and UUID. Reading adds each to a list.
Each packet carries options, one of which is a number: the position of its process in that list. Option types define them.
The lookup turns that number into a process ID and name.
The new Darwin dissector displays them under Frame.
Reading and writing the file 4 files, +681 −8
The new pcapng-darwin-custom.c parses and writes the process block and ten packet options. pcapng.c calls it when writing, and lets a plugin replace the built-in handler for block type 0x80000001.
The ten packet options and their sizes
Code
Holds
Size in the file
32769
Process (DPIB number)
32 bits
32770
Service class
32 bits
32771
Effective process (DPIB number)
32 bits
32772
Metadata flags
32 bits
32773
Flow ID
32 bits
32774
Trace tag
16 bits
32775
Drop reason
32 bits
32776
Drop line
16 bits
32777
Name of the dropping function
text
32778
Compression generation count
32 bits
From the comments in wtap_opttypes.h.
Option types 2 files, +139 −1
Defines the option codes and registers the ten options on packet blocks, so that the rest of Wireshark can store and fetch them.
From DPIB number to process 4 files, +196
Dissectors ask epan.c for a process ID, name or UUID. file_packet_provider.c answers from the open file’s list of process blocks.
Showing it on the packet 2 files, +596 −1
packet-frame.c passes packet options it doesn’t handle itself to a new dissector table. packet-darwin.c registers for the ten codes there, gathers their values, then draws the lines under Frame as frame.darwin.* fields.
Keeping the process blocks with the file 4 files, +39 −1
Adds the list of process blocks to the open file, hands it to whatever writes a new file, and frees it on close.
Renaming in the existing file dissector 2 files, +42 −42
Wireshark could already show these blocks when a pcapng file is opened as raw file structure. Here “Process Event Block” (DPEB) becomes “Process Info Block” (DPIB), and the two display filter names ending in dpeb_id and edpeb_id now end in dpib_id and edpib_id.
Wiring into each program 9 files, +24 −3
Wireshark (file.c), tshark and sharkd supply the process lookups. rawshark, tfshark and fuzzshark leave them empty. The rest is build lists and a filter name check.

### 83 s, chat

The first serious fault is confirmed: a crafted file overflows the heap when it's saved. Next I'm checking the output files, truncated input and merging.

### 94 s, ADDRESS

first on the terminal

### 144 s, page darwin-pcapng-review~index.html

No verdict yet: the review is in progress. Five faults are confirmed so far. All were reproduced with editcap and mergecap, built with AddressSanitizer, on generated files.
Saving a file with an oversized UUID writes past the buffer blocker
A file cut off inside a process block causes a use after free blocker
Saving some packet options writes a corrupt file blocker
Merged files lose their process blocks but keep the references
Each saved process block leaks memory minor
The change can write this information back to a pcapng file too. Its commit message says merging is not supported.
Saving a file with an oversized UUID writes past the buffer blocker
Open a capture whose process UUID is 4000 bytes long and save it, as in editcap in out. Saving allows 16 bytes for the UUID (pcapng-darwin-custom.c:44) but copies the length found in the file (pcapng-darwin-custom.c:101).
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
Allows 16 bytes, whatever the file held.
Copies the real length: 4000 bytes here.
AddressSanitizer, in put_dpib_option at line 101:
heap-buffer-overflow WRITE of size 4000
Fix: reject any length other than 16 when reading, and size the block from the actual bytes.
A file cut off inside a process block causes a use after free blocker
Open a capture that ends partway through a process block. The block joins the file’s list (pcapng-darwin-custom.c:390) before the rest of it has been read. When that read fails, pcapng.c frees the block, at line 3768 or, while opening the file, line 3723. The list still points to it.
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
Added to the list here, with the options and block trailer still unread.
if (!pcapng_read_block(wth, wth->fh, current_section,
&new_section, &wblock, err, err_info)) {
ws_noisy("data_offset is finally %" PRId64, *data_offset);
ws_debug("couldn't read packet block");
wtap_block_unref(wblock.block);
return false;
}
Frees the block that the list still holds.
AddressSanitizer reports a heap use after free in wtap_close, or in the writer at pcapng-darwin-custom.c:123.
Fix: add the block to the list only once all of it has been read, as name resolution and decryption secrets blocks do in pcapng_process_internal_block.
Saving some packet options writes a corrupt file blocker
Save a capture whose packets carry a trace tag, a drop line or a dropping function’s name, and the new file can be unreadable. There are two separate mistakes.
The trace tag and drop line are 16-bit values, written without the 2 padding bytes that should follow (pcapng-darwin-custom.c:200).
if (!wtap_dump_file_write(wdh, &option_hdr, 4, err))
return false;
if (!wtap_dump_file_write(wdh, &option_val, 2, err))
return false;
return true;
}
Writes 2 bytes and no padding after them.
The size counted for the function name is the length of its padding, not of the name (pcapng-darwin-custom.c:266).
/* String options */
case OPT_PKT_DARWIN_DROP_FUNC:
return WS_PADDING_TO_4(strlen(optval->stringval));
break;
For a 5-character name this gives 3. For 8 characters it gives 0.
What happened to files saved by editcap
Packet option
Result
Trace tag only
Re-reading fails: “Not enough data to handle option of length 104”
5-character function name
Re-reading fails: “total block lengths (first 104 and second 0) don't match”
8-character function name, no other option
The name is dropped silently
Fix: write the padding, and return strlen of the name.
Each saved process block leaks memory minor
The buffer allocated at pcapng-darwin-custom.c:137 is freed only when the write fails. LeakSanitizer reported 2 blocks, 100 bytes.
block_data = (uint8_t *)g_malloc0(bh.block_total_length);
if (!wtap_dump_file_write(wdh, block_data, bh.block_total_length, err)) {
g_free(block_data);
return false;
}
return true;
}
The only place it is freed.
The code
Merged files lose their process blocks but keep the references
Merge two captures with mergecap, each with one process. The result had no process blocks, yet both packets still referred to process 0. merge.c passes on name resolution and decryption secrets blocks, but never sets dpibs_growing.
if (wtap_file_type_subtype_supports_block(file_type,
WTAP_BLOCK_NAME_RESOLUTION) != BLOCK_NOT_SUPPORTED) {
nrb_combined = g_array_new(false, false, sizeof(wtap_block_t));
params.nrbs_growing = nrb_combined;
}
if (wtap_file_type_subtype_supports_block(file_type,
WTAP_BLOCK_DECRYPTION_SECRETS) != BLOCK_NOT_SUPPORTED) {
dsb_combined = g_array_new(false, false, sizeof(wtap_block_t));
params.dsbs_growing = dsb_combined;
}
Decryption secrets are passed on. No line does the same for process blocks.
The commit message says merging is not supported.
The code

### 151 s, chat

The page with the diff is up, no verdict yet: http://127.0.0.1:38627/…/?t=…

### 179 s, page darwin-pcapng-review~index.html



### 203 s, page darwin-pcapng-review~index.html

Where the block is freed, in wiretap/pcapng.c:
The setup in wiretap/merge.c:

### 242 s, chat

The page lists the five confirmed faults. I'm waiting for the tshark build so I can test the display side.

### 413 s, chat

The 19 errors come from programs I hadn't built, not from the change. I'm building those and running the suites side by side.

### 444 s, chat

I recommend you **don't merge this today as it stands**. Opening a cut-off Darwin capture uses freed memory, saving a crafted one overflows the heap, and saving an ordinary one can write a file Wireshark can't read back. I reproduced all three, and `editcap` built from master has none of these problems on the same files.

The full review is going onto the page now, including five faults that show wrong or missing information and the merge question for you: http://127.0.0.1:38627/…/?t=…

I tested with generated captures, not a real `tcpdump -k` file from a Mac, and I haven't changed the repository. I'll tell you when the page is complete.

### 509 s, page darwin-pcapng-review~index.html

Don’t merge the Darwin packet metadata change yet
The idea is sound, and ordinary little-endian captures display correctly. But opening a cut-off Darwin capture uses freed memory, saving a crafted one overflows the heap, and saving an ordinary one can produce a file Wireshark can’t read back. master has none of these faults, and the fixes for them are small and local.
Commit d153f96760, “pcapng: Added dissection of Darwin metadata”, on review against master. 27 files, +1717 −56. Nothing in the repository has been changed.
Merge this change today?
The same files through editcap, built from each branch
Capture
master
This change
Cut off inside a process block
Reports it cleanly
Uses freed memory
Crafted with a 4000-byte UUID
Valid file, without the Darwin data
Overflows the heap
Packets with only a trace tag
Valid file, without the Darwin data
File can’t be read back
I recommend holding it to fix these and the four faults that show wrong information, since a wrong process name is given without any warning. Your pick starts the work it describes. I would leave any fixes uncommitted on this branch for you to look at.
Merge as is
I do nothing to the code. You accept the crashes and corrupt files above.
Fix only the three blockers, then merge
I fix those three, and the “should fix” faults become follow-ups. Meanwhile users see wrong processes and values in the cases listed below.
Hold it: fix the blockers and the wrong information first
I fix the three blockers and the first four “should fix” faults below, with tests and a test capture. The plugin fault, merging and the minor points are not included.
Hold it: send the findings to the author
I draft the review comment for you to post, and leave the code alone.
What is wrong
Blockers
Saving a file with an oversized UUID writes past the buffer
A file cut off inside a process block causes a use after free
Saving some packet options writes a corrupt file
Should fix
Files with several sections show the wrong process
Opposite-endian files are misread
Four filter fields don’t work
A packet with only an effective process is credited to process 0
Plugins don’t get priority for packet options
Known limitation
Eight minor points
Each saved process block leaks memory. The buffer allocated at pcapng-darwin-custom.c:137 is freed only when the write fails. LeakSanitizer reported 2 blocks, 100 bytes.
A process missing from the file shows as “pid: 4294967295”, with three console warnings per packet. A process without a name gets no filterable pid field.
The result of pcapng_process_options is ignored at pcapng-darwin-custom.c:405, so a damaged options area in a process block is accepted.
ett_darwin_metadata_dropped is missing from the subtree array at packet-darwin.c:543.
frame.protocols now starts “darwin:eth:…” for these packets.
Renaming the pcapng.options.option.data.packet.darwin fields dpeb_id and edpeb_id to dpib_id and edpib_id breaks saved filters. See the rename.
Leftovers: an #if 0 block and six options wrongly named “darwin_md_flags” in wtap_opttypes.c, and an unused struct in pcapng.c.
No tests or sample capture come with the change.
What I checked, and what I didn’t
I read the whole diff and built tshark, editcap, mergecap and others from the branch, with AddressSanitizer builds of editcap and mergecap. I ran about 20 generated captures through them. The existing fileformats (15), mergecap (15) and io (4) test suites all pass, but none contains Darwin data.
Not checked: a real tcpdump -k capture from a Mac, the Wireshark window, the rest of the test suite, or a plugin.
Apple’s tcpdump stores all this under pcapng’s “local use” codes, which other vendors’ plugins may also use. The commit message settles the clash by giving plugins priority: if none claims a code, Wireshark treats it as Darwin’s. For packet options it doesn’t work that way.
Opposite-endian files are misread should fix
Open a big-endian capture and the packet options come out with their bytes reversed. No parser swaps them (pcapng-darwin-custom.c:426, pcapng-darwin-custom.c:450), although the process ID in the block is swapped (pcapng-darwin-custom.c:397).
One big-endian file
Option
In the file
Read as
DPIB ID
1
16777216
900
2214789120
Flags
9
0x09000000
if (section_info->byte_swapped) {
dpib_mand->record_type = GUINT32_SWAP_LE_BE(process_info.process_id);
} else {
dpib_mand->record_type = process_info.process_id;
memcpy(&uint32, option_content, sizeof(uint32_t));
wtap_block_add_uint32_option(block, option_code, uint32);
memcpy(&uint32, option_content, sizeof(uint32_t));
wtap_block_add_uint32_option(block, option_code, uint32);
The process ID is swapped.
32-bit options are copied as they stand.
Copies 4 bytes from a 2-byte option, relying on the padding being zero.
Plugins don’t get priority for packet options should fix
Take a plugin that already uses codes 32769 to 32778 on packets. With this change it stops being called, although the commit message promises plugins priority. The built-in handlers register first, and register_pcapng_option_handler silently ignores a second registration. For the process block itself, the plugin does win.
I found this by reading the code and haven’t run it. In wiretap/pcapng.c:
handler = (option_handler *)g_hash_table_lookup(option_handlers,
GUINT_TO_POINTER(option_code));
if (handler != NULL) {
/*
* No. XXX - report this.
*/
return;
The plugin’s registration ends here, unreported.
Files with several sections show the wrong process should fix
Take a file with two sections, each with one process: alpha (100), then beta (200). The packet in the second section shows alpha(100) instead of beta(200), with no warning.
Process numbers restart in each section, as the change’s own comment in file-pcapng-darwin.c says. The lookup ignores the section and uses one list for the whole file.
static bool
cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
if (info->dpibs->len dpibs->len);
goto out;
res = g_array_index(info->dpibs, wtap_block_t, dpib_id);
_U_ marks the section number as unused.
Indexes the file-wide list.
Four filter fields don’t work should fix
frame.darwin.gencnt is never set. packet-darwin.c:427 adds the trace tag field instead, so a packet with only a generation count of 42 shows “Trace Tag: 0x00000000” and matches frame.darwin.trace_tag==0.
frame.darwin.process_info.epid and .epname are registered (packet-darwin.c:465) but never added to a packet.
frame.darwin.sc is an 8-bit field (packet-darwin.c:479), but service classes go up to 900. Filtering on frame.darwin.sc==900 fails with “too big for this field, maximum 255”.
if (darwin->present_opts & PINFO_DARWIN_MD_HAS_COMP_GENCNT) {
ti = proto_tree_add_uint(dmd_tree, hf_darwin_metadata_trace_tag, tvb, 0, 0, darwin->trace_tag);
{ &hf_darwin_metadata_svc_code,
{ "Service Class", "frame.darwin.sc",
FT_UINT8, BASE_DEC, VALS(darwin_svc_class_vals), 0x0,
The trace tag’s field and value, under the generation count’s test.
FT_UINT8 holds at most 255.
A packet with only an effective process is credited to process 0 should fix
Take a packet that carries only an effective process ID, 1 (beta). It shows “proc: alpha(100) [beta(200)]”, though nothing in it refers to alpha. The lookup at packet-darwin.c:288 doesn’t check that the packet has a process ID.
if (darwin->present_opts & (PINFO_DARWIN_MD_HAS_DPIB_ID | PINFO_DARWIN_MD_HAS_EDPIB_ID)) {
proc_id = epan_get_process_id(pinfo->epan, darwin->dpib_id, section_number);
proc_name = epan_get_process_name(pinfo->epan, darwin->dpib_id, section_number);
With no process ID on the packet, this looks up number 0.
Merged files lose their process blocks but keep the references known limitation
The commit message says merging isn’t supported. But the IDs are left dangling rather than removed, and a later process block could make them point to the wrong process. That is acceptable as a follow-up if it is stated.

### 547 s, page darwin-pcapng-review~index.html

I do nothing to the code. You accept the crashes and corrupt files above, and the wrong processes and values listed below.

### 558 s, chat

The review is complete, and my verdict is **don't merge yet**: http://127.0.0.1:38627/…/?t=…

The page has all 17 findings, with the three blockers first, and asks you one thing: whether to merge today. I recommend holding it while I fix the blockers and four of the faults that show wrong or missing information, with a test capture. I'd leave those fixes uncommitted for you to look at.

Before you rely on it:
- **Not tested:** a real `tcpdump -k` capture from a Mac, the Wireshark GUI, or a third-party plugin. The plugin finding comes from reading the code only.
- **Existing tests:** the three suites I ran (file formats, mergecap and I/O) pass, but none of them contains Darwin data, so they wouldn't catch these faults.
