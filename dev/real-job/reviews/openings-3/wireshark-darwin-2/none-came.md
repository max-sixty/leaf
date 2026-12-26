### 176 s, chat

The three serious bugs are confirmed, and master doesn't have any of them. I'm checking a trial fix now, then writing the page.

### 231 s, chat

My trial patch had an unused parameter that broke the build. I'm fixing that and rebuilding.

### 292 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Don’t merge the Darwin metadata change yet
Open a macOS tcpdump -k capture on this branch and you now see which process sent each packet. That part works. But save that capture again and the new file can be unreadable, and some damaged or hostile files crash the tools. Master handles all of the same files.
What should happen to this change today?
I ran the same small captures through editcap, which opens a file and saves a copy. Wireshark and tshark -w save through the same code.
Capture being re-saved
Master
This branch
Branch + trial fix
Packet with a trace tag, drop line or drop function
Good copy, without the metadata
Reports success, copy is unreadable
Good copy
Crafted file with an oversized process UUID
Good copy, without the metadata
Overwrites memory, aborts
Good copy, bad UUID dropped
File cut off inside a process block
Keeps the packets before the cut
Crashes, copy has 0 packets
Keeps the packets before the cut
I’d fix the three first. The trial fix stays inside one file, pcapng-darwin-custom.c. If you choose the fix, I’ll apply it to review with regression tests and leave it uncommitted for you to check. If you send it back, I’ll draft the review comments here and post nothing.
Merge as it is
Process names arrive today. Re-saving captures from the kernel’s droptap interface breaks them until a follow-up lands.
Fix the three bugs here, then merge
You still have a patch to read before merging. The smaller problems below become follow-ups.
Send it back to the author
The author, who knows the format, fixes everything below. It won’t merge until they reply.
Fix before merging
Saving a capture can make it unreadable
Take a packet the kernel dropped at line 1234. editcap in.pcapng out.pcapng exits normally, then opening out.pcapng gives:
An error occurred after reading 0 packets from "dropline.pcapng".
(pcapng: Not enough data to handle option of length 104)
The same happens with a trace tag or a drop function name. These are what the change was written to show, and the user may have deleted the original by the time they notice. There are two separate mistakes:
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +194,11 @@
+ ws_noisy("%s: type: %hu len: %hu value: %u", __func__,
+ option_hdr.type, option_hdr.value_length, optval->uint32val);
+
+ if (!wtap_dump_file_write(wdh, &option_hdr, 4, err))
+ return false;
+
+ if (!wtap_dump_file_write(wdh, &option_val, 2, err))
+ return false;
+
+ return true;
+}
@@ -0,0 +259,9 @@
+ /* 16-bit options (independent of DPIBs) */
+ case OPT_PKT_DARWIN_DROP_LINE:
+ case OPT_PKT_DARWIN_TRACE_TAG:
+ return 2;
+ break;
+ /* String options */
+ case OPT_PKT_DARWIN_DROP_FUNC:
+ return WS_PADDING_TO_4(strlen(optval->stringval));
+ break;
Writes 2 bytes and no padding. The block length already counted 4, so everything after this option is 2 bytes out of place.Returns the size of the padding (0 to 3) rather than the length of the name. The padding is added separately by the caller.
A crafted file can overwrite memory when saved
A process block may carry a UUID of any length. The writer sets aside 16 bytes and copies however many the file holds. With 4,096 bytes, editcap aborts with free(): corrupted unsorted chunks, and AddressSanitizer reports a heap buffer overflow at line 101. The sender of the file controls both the length and the bytes, so treat this as a security bug. It needs someone to open and re-save the file; just viewing it doesn’t reach this code.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +40,9 @@
+ case(OPT_DPIB_NAME): /* dpib_process_name */
+ size = (uint32_t)strlen(optval->stringval) & 0xffff;
+ break;
+ case(OPT_DPIB_UUID): /* dpib_process_uuid */
+ size = 16;
+ break;
+ default:
+ ws_warning("Unrecognized DPIB option code %u", option_code);
+ }
@@ -0,0 +95,9 @@
+ case OPT_DPIB_UUID:
+ uuid_bytes = g_bytes_get_data(optval->byteval, &size);
+ option_hdr.type = (uint16_t)option_code;
+ option_hdr.value_length = (uint16_t)size;
+ memcpy(*opt_ptrp, &option_hdr, 4);
+ *opt_ptrp += 4;
+ memcpy(*opt_ptrp, uuid_bytes, size);
+ *opt_ptrp += size;
+ break;
Reserves 16 bytes whatever the UUID’s real length is.Copies the real length, which comes straight from the file and can be up to 65,535 bytes.
A cut-off capture crashes the tools
If a capture stops partway through a process block, for example because the disk filled, editcap and tshark -w crash with a segmentation fault. In my 48-byte block, cutting at any point after the first 11 bytes crashed editcap. Only reading the file didn’t visibly crash, but AddressSanitizer shows capinfos using freed memory too.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +385,26 @@
+ /* Initialize the wblock->block to poitn to a new DPIB block */
+ dpib_mand = g_malloc0(sizeof(wtapng_ft_specific_mandatory_t));
+ dpib = wtap_block_create( WTAP_BLOCK_FT_SPECIFIC_INFORMATION);
+ dpib->mandatory_data = dpib_mand;
+ wblock->block = dpib;
+ wtap_add_dpib(wth, dpib);
+
+ /* We don't return these to the caller in pcapng_read(). */
+ wblock->internal = true;
+
+ /* Populate the mandatory values for the block. */
+ if (section_info->byte_swapped) {
+ dpib_mand->record_type = GUINT32_SWAP_LE_BE(process_info.process_id);
+ } else {
+ dpib_mand->record_type = process_info.process_id;
+ }
+ ws_debug("process_id %u", dpib_mand->record_type);
+
+ /* Process options. Note: encountering an unknown option should not discard the block. */
+ opt_cont_buf_len = block_content_size - MIN_DPIB_SIZE; /* fixed part */
+ pcapng_process_options(fh, wblock, section_info, opt_cont_buf_len,
+ pcapng_process_apple_legacy_block_option,
+ OPT_SECTION_BYTE_ORDER, err, err_info);
+
+ return true;
+}
The block goes into the file’s process list before its options and trailer have been read. If either is bad, pcapng_read() frees the block and the list still points at it.The result is ignored, so a bad option looks like success.
Wrong or missing values
These don’t damage files. The first is already in the trial fix, and the rest are not.
Numbers are wrong in files written with the other byte order
In a big-endian copy of a test capture, process ID reference 1 reads as 16777216, flags 0x21 read as 0x21000000, and drop line 1234 reads as 53764. Such files are rare today because current Macs are little-endian. The 16-bit values also pick up whatever sits in the padding: 0x1234 showed as 0xaaaa1234 when the padding wasn’t zero.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +445,12 @@
+
+ /* NOTE: Internally, the 16-bit options are stored as 32-bit.
+ * Because of that, we are using uint32_t as the option length,
+ * and not the real option length.
+ */
+ memcpy(&uint32, option_content, sizeof(uint32_t));
+ wtap_block_add_uint32_option(block, option_code, uint32);
+
+ ws_noisy("Processed integer option 0x%08x (len: %u) == %d", option_code, option_length, *(int32_t*)option_content);
+ return true;
+}
+
Copies 4 bytes from a 2-byte value, so padding leaks into the result, and never swaps bytes.
Packets can be credited to the wrong process
Two cases name a process that had nothing to do with the packet:
Files with more than one section, such as two captures joined with cat. Process numbering restarts in each section, but the lookup ignores the section. My second section’s packet belongs to second (900) and shows as first (501). See file_packet_provider.c:98.
Packets that carry only an effective process. The dissector shows process 0 from the list as the owner:
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
new file mode 100644
--- /dev/null
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +280,14 @@
+ int section_number = (pinfo->rec->presence_flags & WTAP_HAS_SECTION_NUMBER) ? pinfo->rec->section_number : 0;
+
+ if (darwin->present_opts & (PINFO_DARWIN_MD_HAS_DPIB_ID | PINFO_DARWIN_MD_HAS_EDPIB_ID)) {
+ uint32_t proc_id;
+ const char* proc_name;
+ uint32_t eproc_id;
+ const char* eproc_name;
+
+ proc_id = epan_get_process_id(pinfo->epan, darwin->dpib_id, section_number);
+ proc_name = epan_get_process_name(pinfo->epan, darwin->dpib_id, section_number);
+
+ /* If the effective dpib id is not present, or is equal to the primary dpib id,
+ * set the eproc_id to proc_id.
+ */
dpib_id is still 0 when only the effective ID was present, so this looks up process 0.
Some fields can’t be seen or filtered
The compression generation count shows the trace tag instead. A value of 42 appears only in the summary line.
frame.darwin.process_info.epid and .epname are registered but never filled in, so filtering on them finds nothing.
The service class is declared as 8 bits but goes up to 900. frame.darwin.sc == 900 is refused as “too big for this field”; == "CTL" works. See packet-darwin.c:479.
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
new file mode 100644
--- /dev/null
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +426,7 @@
+ if (darwin->present_opts & PINFO_DARWIN_MD_HAS_COMP_GENCNT) {
+ ti = proto_tree_add_uint(dmd_tree, hf_darwin_metadata_trace_tag, tvb, 0, 0, darwin->trace_tag);
+ PROTO_ITEM_SET_GENERATED(ti);
+ proto_item_append_text(dmd_item, "%sgencnt=%u",
+ first_metadata_item ? " " : "; ",
+ darwin->comp_gencnt);
+ first_metadata_item = false;
Copied from the trace tag block above. It should use hf_darwin_metadata_comp_gencnt and darwin->comp_gencnt.
Merging captures loses the process names
mergecap keeps each packet’s process reference but not the process blocks it points to. The merged file shows no names and prints warnings for every such packet.
Smaller points
The filters pcapng.options.option.data.packet.darwin.dpeb_id and .edpeb_id are renamed to dpib_id and edpib_id, so saved filters using the old names stop working. There’s no release note.
frame.protocols now starts with darwin: for most of these packets, which can break scripts that match eth:…. It’s absent when the process has no name, so it isn’t consistent either.
The change adds no tests and no sample capture. One save-and-reopen test would have caught the first bug.
Tidying: each saved process block leaks its buffer (fixed in the trial), seven options are all named darwin_md_flags in wtap_opttypes.c, and there’s an #if 0 block and two unused structs.
What I checked
I read the whole patch: one commit, 27 files, 1,717 lines added.
I ran 25 captures I generated through editcap, using normal and AddressSanitizer builds, and compared the key ones with a build of master.
Four existing test files that cover this area (file formats, dissection, merging, text2pcap) pass on the branch: 131 passed, 16 skipped for missing libraries.
With the trial fix, all 25 captures behave: no memory errors, and every copy that was written opens. I haven’t run the test suites on it.
Not checked: a real macOS capture (mine are built from the format in the code), the Wireshark window itself, live capture, and Windows or macOS builds.
The trial fix (not applied to your branch)
The whole change

### 294 s, chat

The trial fix works on every crafted capture, so I'm writing the page.

### 300 s, page darwin-pcapng-review~index.html



### 330 s, page darwin-pcapng-review~index.html

Results from editcap, which opens a file and saves a copy. Wireshark and tshark -w save through the same code.

### 351 s, page darwin-pcapng-review~index.html

Process names arrive today. Until a follow-up lands, all three failures above are live, including the memory overwrite.

### 354 s, ADDRESS

first on the terminal

### 358 s, chat

**Don't merge this today as it stands.** The branch shows process names correctly, but it has three serious bugs that master doesn't:

- **Unreadable copies:** re-saving a capture that has a trace tag, drop line or drop function reports success but writes a file that won't open.
- **Memory overwrite:** re-saving a crafted file with an oversized process UUID writes past the end of a buffer. Treat this one as a security bug.
- **Crash on cut-off files:** re-saving a capture that ends partway through a process block crashes `editcap` and `tshark -w`.

The review, with the code behind each bug and the smaller problems, is here: http://127.0.0.1:33613/…/?t=…

**Your decision:** the page asks whether to merge as is, fix the three bugs first, or send it back to the author. I recommend fixing first. I have a trial fix, confined to one file, that handled all 25 of my test captures. I haven't run the existing test suites on it. If you pick that option, I'll apply it to `review` with regression tests and leave it uncommitted. Nothing in your repository has changed so far.

**Not tested:** I generated the captures from the format in the code, so none came from a real Mac. I also didn't test the Wireshark window or live capture.
