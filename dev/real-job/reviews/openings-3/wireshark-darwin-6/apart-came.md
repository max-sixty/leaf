### 11 s, chat

I'll hand the review to a subagent now and set up the page while it works.

### 45 s, page darwin-metadata-review~index.html

Darwin metadata review
review against master · commit d153f96760 · 27 files, +1,717 −56
Should the Darwin metadata change be merged?
No verdict yet. The code is being reviewed now. Until that is done, this page shows what the change sets out to do, and the change itself.
What the change does
You capture on a Mac with tcpdump -k and open the file in Wireshark. macOS has recorded which process owned each packet, but Wireshark on master doesn't show it on the packet. With this change, the Frame section is meant to name the process, and to add the packet's flags, service class, flow, trace tag and, for packets the kernel dropped, where and why.
The file holds a list of process records, and each packet points into that list by number. The change reads both, looks the number up when a packet is displayed, and writes both back when the file is saved. Merging files is not supported, as the commit message says.
Where to look in the patch
Step
File
Reads and writes the process records and packet options
pcapng-darwin-custom.c (new), pcapng.c
Finds the process a packet points to
file_packet_provider.c
Shows it in the packet tree and defines the filter fields
packet-darwin.c (new), packet-frame.c
Declares the options and stores the list
wtap_opttypes.c, wtap.c
Renames “Process Event Block” to “Process Info Block”, including two existing filter names
file-pcapng.c
The whole patch
In the order above; the remaining files follow.

### 55 s, ADDRESS

first on the terminal

### 55 s, chat

The change is on a page now, with no verdict yet; the review is still running: http://127.0.0.1:34153/…/?t=…

### 644 s, chat

The review is back and recommends against merging. I'm reproducing its main results before they go on the page.

### 722 s, page darwin-metadata-review~index.html

Not as it stands. Saving a Mac capture that contains a kernel-dropped packet can produce a file Wireshark can't open, and a crafted capture can overflow memory when it is saved. Six faults should block the merge. Most of the fixes are small, but the change adds no tests that would catch them.
What should happen to this branch?
I recommend sending it back: the faults are in the reading and saving code, so people who never use this feature can be affected too (faults 3 and 4). Once you pick, I'll do what the option says and nothing more. I won't push or post anything.
Hold the merge and send it back to the author
I write up the 15 faults and the tests to ask for, as a message for you to send. master stays as it is.
Hold the merge while I fix it here
I fix faults 1–15 with tests, uncommitted on this branch. You then review my changes to someone else's work.
Merge it now
I merge into your local master. Mac users get process names straight away, and all 15 faults come with them.
Six faults that should block the merge
All six were reproduced by running this branch, and compared with master for 1 to 4. The captures were small ones made for the purpose.
1. Saving a capture can make it unreadable
Open a capture with one kernel-dropped packet (reason, line and function name) and save it. The save reports success, but the new file can't be opened. The same happens with a trace tag or drop line alone. master leaves the metadata out and writes a file that opens.
The block's declared length is too short: for the function name the change counts only the padding, and for 16-bit values it never writes the padding it counted.
$ editcap droptap.pcapng out.pcapng (exit 0)
$ capinfos -c out.pcapng
An error occurred after reading 0 packets
The file appears to be damaged or corrupt.
(pcapng: Not enough data to handle option of length 25460)
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +199,6 @@
+
+ if (!wtap_dump_file_write(wdh, &option_val, 2, err))
+ return false;
+
+ return true;
+}
@@ -0,0 +264,4 @@
+ /* String options */
+ case OPT_PKT_DARWIN_DROP_FUNC:
+ return WS_PADDING_TO_4(strlen(optval->stringval));
+ break;
Writes 2 bytes. The 2 padding bytes counted for this option are missing.Returns the padding (0 to 3 bytes) instead of the length of the name.
Fix: return the name's length from the size function, with the writer's 65,535 limit, and write 2 bytes of padding after each 16-bit value.
2. A crafted capture overflows memory when saved
A process record is meant to carry a 16-byte UUID, but the reader accepts any length. The writer reserves 16 bytes and then copies however many the file supplied. Someone who sends you a capture therefore controls both the length and the content of the overflow. It was shown with editcap. The Wireshark window uses the same writer but wasn't tested.
ERROR: AddressSanitizer: heap-buffer-overflow
WRITE of size 4096
#1 put_dpib_option wiretap/pcapng-darwin-custom.c:101
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +43,3 @@
+ case(OPT_DPIB_UUID): /* dpib_process_uuid */
+ size = 16;
+ break;
@@ -0,0 +94,10 @@
+ break;
+ case OPT_DPIB_UUID:
+ uuid_bytes = g_bytes_get_data(optval->byteval, &size);
+ option_hdr.type = (uint16_t)option_code;
+ option_hdr.value_length = (uint16_t)size;
+ memcpy(*opt_ptrp, &option_hdr, 4);
+ *opt_ptrp += 4;
+ memcpy(*opt_ptrp, uuid_bytes, size);
+ *opt_ptrp += size;
+ break;
Space reserved: always 16 bytes.Bytes copied: the length from the file, 4,096 in this test.
Fix: ignore UUIDs that aren't 16 bytes when reading, and size the block from the real length.
3. Some captures that open today stop opening
These option and block numbers are reserved for local use, so other tools can use them for their own data. A packet option 32769 holding 11 bytes, or an empty block of type 0x80000001, now makes the whole file fail. master reads both files.
$ capinfos -c foreign.pcapng
branch: damaged or corrupt (pcapng: Darwin option 0x8001 length expected 4, actual 11)
master: Number of packets: 2
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +366,9 @@
+
+ /* Is this block long enough to be a DPIB? */
+ if (block_content_size Too short to be a Darwin record: the whole file is rejected.Not 4 bytes, so not Darwin data: the whole file is rejected.
Fix: when the length doesn't fit the Darwin format, skip the option or block instead of failing the file.
4. Plugins lose the packet options they already handle
The commit message says plugins get first claim on these numbers. That holds for the process block, but not for the packet options 32769 to 32778. The built-in handlers register first, and pcapng.c silently ignores a second registration. In a test, a program registered its own handler for option 32769: it ran on master and never ran on this branch.
wiretap/pcapng.c:393 (not changed by this branch)
if (handler != NULL) {
...
/* No. XXX - report this. */
return;
}
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +568,6 @@
+ }
+
+ register_pcapng_block_type_information(&LEGACY);
+
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_PIB_ID, pcapng_parse_darwin_legacy_dpib_id, NULL, NULL);
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_SVC_CODE, pcapng_parse_darwin_legacy_svc_code, NULL, NULL);
Claims the option at startup, before any plugin loads.
Fix: let a plugin's registration replace the Darwin default.
5. Captures in the other byte order show wrong values
The same capture, written big-endian and opened on an ordinary little-endian PC, shows the wrong process, service class and flow. Every option reader is told that the bytes are swapped and ignores it. The wrong numbers are also what gets saved.
little-endian: proc: alpha(111) [beta(222)] sc=CTL fi=abcd
big-endian: proc: alpha(111) [4294967295] sc=Unknown fi=cdab0000
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +426,2 @@
+ memcpy(&uint32, option_content, sizeof(uint32_t));
+ wtap_block_add_uint32_option(block, option_code, uint32);
@@ -0,0 +458,6 @@
+pcapng_parse_darwin_legacy_dpib_id(wtap_block_t block, bool byte_swapped _U_,
+ unsigned option_length, const uint8_t* option_content,
+ int* err, char** err_info)
+{
+ return pcapng_parse_darwin_legacy_uint32(block, OPT_PKT_DARWIN_PIB_ID, option_length, option_content, err, err_info);
+}
Copied without swapping._U_ marks byte_swapped as unused, as in the other option readers.
Fix: swap the value when byte_swapped is set.
6. In a file with several sections, packets name the wrong process
Process numbering restarts in each section of a file. The change puts every section's processes in one list and ignores the section when looking one up. In a two-section test, the second packet belongs to beta(222) but is shown as alpha(111).
Frame 1: ... proc: alpha(111) [111]
Frame 2: ... proc: alpha(111) [111] should be beta(222)
diff --git a/file_packet_provider.c b/file_packet_provider.c
--- a/file_packet_provider.c
+++ b/file_packet_provider.c
@@ -94,0 +97,3 @@
+static bool
+cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
+{
@@ -94,0 +119,1 @@
+ res = g_array_index(info->dpibs, wtap_block_t, dpib_id);
The section number is passed in and never used.
Fix: keep each section's starting position in the list, as is done for interfaces, and use it for lookup and saving.
Nine more to fix in the same revision
These were reproduced too.
7. Trace tags and drop lines can show stray bytes
These values are 2 bytes long, but 4 are read. Where the padding isn't zero, tag 0x1234 shows as 0xaaaa1234.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +446,6 @@
+ /* NOTE: Internally, the 16-bit options are stored as 32-bit.
+ * Because of that, we are using uint32_t as the option length,
+ * and not the real option length.
+ */
+ memcpy(&uint32, option_content, sizeof(uint32_t));
+ wtap_block_add_uint32_option(block, option_code, uint32);
Reads 4 bytes from a 2-byte value.
Fix: read into a uint16_t.
8. The compression count shows the trace tag instead
A packet with compression count 5 shows “Trace Tag: 0x00000000”. Filtering on frame.darwin.gencnt == 5 finds nothing, while frame.darwin.trace_tag matches a packet that has no tag.
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
--- a/epan/dissectors/packet-darwin.c
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +426,7 @@
+ if (darwin->present_opts & PINFO_DARWIN_MD_HAS_COMP_GENCNT) {
+ ti = proto_tree_add_uint(dmd_tree, hf_darwin_metadata_trace_tag, tvb, 0, 0, darwin->trace_tag);
+ PROTO_ITEM_SET_GENERATED(ti);
+ proto_item_append_text(dmd_item, "%sgencnt=%u",
+ first_metadata_item ? " " : "; ",
+ darwin->comp_gencnt);
+ first_metadata_item = false;
Uses the trace tag's field and value.
Fix: use hf_darwin_metadata_comp_gencnt and darwin->comp_gencnt.
9. Most service classes can't be filtered
Service classes go up to 900, but the field holds one byte. frame.darwin.sc == 900 is refused: “too big for this field, maximum 255”.
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
--- a/epan/dissectors/packet-darwin.c
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +477,4 @@
+ { &hf_darwin_metadata_svc_code,
+ { "Service Class", "frame.darwin.sc",
+ FT_UINT8, BASE_DEC, VALS(darwin_svc_class_vals), 0x0,
+ NULL, HFILL }},
One byte, for values up to 900.
Fix: make it FT_UINT32.
10. The effective process can't be filtered
Fields for the effective process ID and name are declared but never added to a packet, so frame.darwin.process_info.epid == 222 misses a packet whose effective process is 222.
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
--- a/epan/dissectors/packet-darwin.c
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +317,12 @@
+ }
+ else {
+ proc_info_item = proto_tree_add_item(tree, hf_process_info, tvb, 0, 0, ENC_NA);
+ proc_info_tree = proto_item_add_subtree(proc_info_item, ett_proc_info);
+ PROTO_ITEM_SET_GENERATED(proc_info_item);
+ proto_item_append_text(proc_info_item, ": %s(%u) [%s(%u)]", proc_name, proc_id, eproc_name, eproc_id);
+ ti = proto_tree_add_uint(proc_info_tree, hf_process_info_pid, tvb, 0, 0, proc_id);
+ PROTO_ITEM_SET_GENERATED(ti);
+ ti = proto_tree_add_string(proc_info_tree, hf_process_info_pname, tvb, 0, 0, proc_name);
+ PROTO_ITEM_SET_GENERATED(ti);
+ }
+
This branch handles a different effective process, but adds only the main one's ID and name.
Fix: add both fields here.
11. A packet with only an effective process gets an invented main one
When the main process is missing, the code looks up process 0 anyway. A packet that names only beta(222) as its effective process shows alpha(111) [beta(222)].
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
--- a/epan/dissectors/packet-darwin.c
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +282,8 @@
+ if (darwin->present_opts & (PINFO_DARWIN_MD_HAS_DPIB_ID | PINFO_DARWIN_MD_HAS_EDPIB_ID)) {
+ uint32_t proc_id;
+ const char* proc_name;
+ uint32_t eproc_id;
+ const char* eproc_name;
+
+ proc_id = epan_get_process_id(pinfo->epan, darwin->dpib_id, section_number);
+ proc_name = epan_get_process_name(pinfo->epan, darwin->dpib_id, section_number);
Not checked: whether the packet has a main process at all.
Fix: check PINFO_DARWIN_MD_HAS_DPIB_ID first.
12. Protocol filters stop matching these packets
frame.protocols becomes darwin:eth:ethertype:ip:udp for any packet with this metadata, so a filter such as frame.protocols matches "^eth" no longer finds it.
diff --git a/epan/dissectors/packet-frame.c b/epan/dissectors/packet-frame.c
--- a/epan/dissectors/packet-frame.c
+++ b/epan/dissectors/packet-frame.c
@@ -979,0 +986,4 @@
+ /* If there is Darwin data, call the dissector */
+ if (p_get_proto_data(wmem_file_scope(), pinfo, proto_darwin, 0) != NULL) {
+ call_dissector(darwin_handle, tvb, pinfo, fh_tree);
+ }
Adds “darwin” as a protocol layer.
Fix: add the metadata without registering a protocol layer.
13. One unknown option hides the process name
An unfamiliar option before the name in a process record stops the reader, and the name is lost. The comment says this shouldn't happen. The result is also ignored, so real read errors go unreported.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +346,5 @@
+ default:
+ *err = WTAP_ERR_BAD_FILE;
+ *err_info = ws_strdup_printf("pcapng: unrecognized option %u in legacy DPIB block", option_code);
+ return false;
+ }
@@ -0,0 +403,7 @@
+ /* Process options. Note: encountering an unknown option should not discard the block. */
+ opt_cont_buf_len = block_content_size - MIN_DPIB_SIZE; /* fixed part */
+ pcapng_process_options(fh, wblock, section_info, opt_cont_buf_len,
+ pcapng_process_apple_legacy_block_option,
+ OPT_SECTION_BYTE_ORDER, err, err_info);
+
+ return true;
Stops reading the options that follow.The result isn't checked.
Fix: skip unknown options, and check the result.
14. Saving leaks memory for every process record
The buffer is freed only when the write fails. LeakSanitizer reports one leaked block per record.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +155,7 @@
+ if (!wtap_dump_file_write(wdh, block_data, bh.block_total_length, err)) {
+ g_free(block_data);
+ return false;
+ }
+
+ return true;
+}
Returns without freeing block_data.
Fix: call g_free(block_data) before returning.
15. Merged files point to processes that aren't there
The commit message says merging isn't supported. But mergecap still copies each packet's process number without the process list, so packets show pid: 4294967295. It prints a warning for each reference.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +284,9 @@
+ /* The referenced Darwin PIB id should be present in the wdh->dpibs */
+ if ((wdh->dpibs_growing == NULL) || (wdh->dpibs_growing->len int32val)) {
+ /* The `optval` is unlikely to be a Darwin PIB id reference, ignore. */
+ ws_warning("Attempting to write a DPIB option while no DPIBs are present. Writing anyway.");
+ // return true;
+ }
+ if (!pcapng_write_darwin_legacy_uint32_option(wdh, option_id, optval, err)) {
+ /* Write error */
+ return false;
The line that would have skipped the reference is commented out.
Fix: leave the process references out when merging, or renumber them.
Smaller points and test coverage
Nine small points
A process number that isn't in the file prints up to three console warnings per packet (file_packet_provider.c:115, :164). An expert info item would suit better.
The frame line repeats the process ID when there is no separate effective process: proc: alpha(111) [111] (packet-darwin.c:342). A nameless effective process shows as (null) in the tree.
ett_darwin_metadata_dropped is used but never registered (packet-darwin.c:398).
The filters …darwin.dpeb_id and …darwin.edpeb_id are renamed with no alias, which breaks saved filters. The new options 32774–32778 aren't decoded in file-pcapng.c.
Seven options in wtap_opttypes.c are all named darwin_md_flags, and a dead #if 0 block remains.
Unused: next_dpib_id, wtapng_darwin_process_event_mandatory_t, pcapng_legacy_darwin_process_event_block_t.
sizeof is printed with %lu, which is wrong on 64-bit Windows; use %zu (pcapng-darwin-custom.c:380).
Comments in process records are lost on save (from reading the code).
rawshark doesn't supply the new lookups, so it shows no process names.
What works
The branch builds with GCC on Linux.
Little-endian, single-section files with only 32-bit options read correctly and survive a save.
Truncated files give the same error as on master.
What wasn't tested
Real Mac captures. There was no tcpdump -k sample to test with, so every capture was synthetic.
The Wireshark window, macOS, Windows, big-endian machines and fuzzing.
The full test suite. A partial run gave 704 passes, 20 failures and 176 errors. Most of those come from programs that weren't built or from running as root. Six sharkd failures weren't explained or compared with master, so a CI run is needed.

### 725 s, chat

The main results reproduce on both builds. I'll check two remaining details, then write the page.

### 752 s, chat

I recommend not merging this today. Saving a Mac capture that contains a kernel-dropped packet can produce a file Wireshark can't reopen, and a crafted capture can overflow memory when it's saved. Those are two of the six faults that should block the merge; nine smaller ones belong in the same revision.

The review shows each fault with its code and a fix: http://127.0.0.1:34153/…/?t=…

The question at the top asks whether to send the branch back to its author (my recommendation), have me fix it here, or merge it anyway. Nothing in your repository has changed.

I reproduced the faults by running the branch on small captures made for the purpose. I had no real `tcpdump -k` capture, and the Wireshark window wasn't tested. The test suite only ran in part, and six `sharkd` failures are unexplained, so it still needs a full CI run.
