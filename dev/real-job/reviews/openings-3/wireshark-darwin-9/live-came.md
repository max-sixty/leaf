### 10 s, chat

I'll start the reviewer in the background and put the change on a page in the meantime.

### 62 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Darwin process metadata in pcapng: review before merging
Commit d153f96760 on review, against master (1e36796e35)
No verdict yet. The review is running. Each fault will appear here once it has been shown, and the verdict follows at the end. Until then, this page explains the change.
What the change sets out to do
You run tcpdump -k on a Mac and open the capture in Wireshark. The file records which process sent each packet. With this change, Wireshark reads that and is meant to show the process name and pid on the frame line, and a “Darwin Metadata” group under it.
Process: name and pid, plus the effective process where it differs.
Packet metadata: flags such as wake packet and retransmit, service class, flow id and trace tag.
Kernel drops: the reason code, function and line, when captured from droptap.
It adds filters under frame.darwin, such as frame.darwin.process_info.pname, and keeps the data when a file is saved. The author says merging files isn't supported yet. It also renames “Process Event Block” to “Process Info Block”, which changes two existing filter names in the pcapng file dissector: …darwin.dpeb_id to dpib_id and …darwin.edpeb_id to edpib_id.
The parts that matter, in the order a capture passes through them
1. Reading a process record
Each process arrives as its own block of type 0x80000001. The reader stores the pid, then the name and UUID, and appends the record to one list for the file.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
index 0000000000..4ad0d4cf55
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +379,30 @@
+ *err = WTAP_ERR_BAD_FILE;
+ *err_info = ws_strdup_printf("pcapng: can not read %lu bytes for process info",
+ sizeof(process_info));
+ return false;
+ }
+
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
The record joins the list for the file here.
2. Sharing the block number with plugins
That number is in the range reserved for local use, so a third-party plugin may already use it. The commit message says plugins get priority: a later registration for this one number replaces the built-in reader. Any other duplicate is still refused.
diff --git a/wiretap/pcapng.c b/wiretap/pcapng.c
index bbc6cf375b..a6d2f85e68 100644
--- a/wiretap/pcapng.c
+++ b/wiretap/pcapng.c
@@ -238,11 +246,19 @@
}
/* Don't allow duplication of block types */
if (g_hash_table_lookup(block_handlers, GUINT_TO_POINTER(handler->type)) != NULL) {
- ws_warning("Attempt to register plugin for an existing block type 0x%08x not allowed",
- handler->type);
- return;
+
+ if (handler->type == BLOCK_TYPE_LEGACY_DPIB) {
+
+ /* This special exception because stuff happened the way it had happened */
+ g_hash_table_remove(block_handlers, GUINT_TO_POINTER(handler->type));
+ }
+ else {
+ ws_warning("Attempt to register plugin for an existing block type 0x%08x not allowed",
+ handler->type);
+ return;
+ }
}
g_hash_table_insert(block_handlers, GUINT_TO_POINTER(handler->type),
handler);
3. Matching a packet to its process
A packet carries only an index. This function turns the index into a process record.
diff --git a/file_packet_provider.c b/file_packet_provider.c
index d061e3650e..a23177c848 100644
--- a/file_packet_provider.c
+++ b/file_packet_provider.c
@@ -0,0 +97,36 @@
+static bool
+cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
+{
+ wtapng_dpib_lookup_info_t *info = wtap_file_get_dpib_lookup_info(prov->wth);
+ wtap_block_t res = NULL;
+ bool rv = false;
+
+ if (info == NULL) {
+ ws_warning("Could not find dpib lookup info for wtap %p", prov->wth);
+ goto out;
+ }
+
+ if (info->dpibs == NULL) {
+ ws_warning("Found dpib lookup info for wtap %p, but no dpibs are available", prov->wth);
+ goto out;
+ }
+
+ if (info->dpibs->len dpibs->len);
+ goto out;
+ }
+
+ res = g_array_index(info->dpibs, wtap_block_t, dpib_id);
+ if (res == NULL) {
+ ws_warning("Could not find dpib with id=%d", dpib_id);
+ goto out;
+ }
+
+ *dpib = res;
+ rv = true;
+
+out:
+ if (info != NULL)
+ g_free(info);
+
+ return rv;
4. Showing it in the packet details
The frame dissector, which runs for every packet of every capture, now offers packet options it doesn't handle itself to a new table, where the Darwin code is registered.
diff --git a/epan/dissectors/packet-frame.c b/epan/dissectors/packet-frame.c
index d8143ea8b1..ada7a90c05 100644
--- a/epan/dissectors/packet-frame.c
+++ b/epan/dissectors/packet-frame.c
@@ -501,6 +505,8 @@
break;
default:
- /* Process these too? */
+ dissector_try_uint_with_data(packet_block_option_dissector_table,
+ option_id, cb_data->tvb,
+ cb_data->pinfo, cb_data->tree, false, optval);
break;
}
@@ -978,2 +984,7 @@
}
+ /* If there is Darwin data, call the dissector */
+ if (p_get_proto_data(wmem_file_scope(), pinfo, proto_darwin, 0) != NULL) {
+ call_dissector(darwin_handle, tvb, pinfo, fh_tree);
+ }
+
The Darwin dissector then adds the process to the frame line.
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
new file mode 100644
index 0000000000..2704958329
--- /dev/null
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +280,24 @@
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
+ if (((darwin->present_opts & PINFO_DARWIN_MD_HAS_EDPIB_ID) == 0) ||
+ (darwin->dpib_id == darwin->effective_dpib_id)) {
+ eproc_id = proc_id;
+ eproc_name = proc_name;
+ }
+ else {
+ eproc_id = epan_get_process_id(pinfo->epan, darwin->effective_dpib_id, section_number);
+ eproc_name = epan_get_process_name(pinfo->epan, darwin->effective_dpib_id, section_number);
+ }
+
@@ -0,0 +329,17 @@
+ proto_item_append_text(tree, " proc: %s(%u)", proc_name, proc_id);
+ }
+ else {
+ proto_item_append_text(tree, " pid: %u", proc_id);
+ }
+
+ /* This extra scrutiny is to ensure that the effective process id
+ * is _actually_ different from the primary process id.
+ */
+ if ((proc_id != eproc_id) && (eproc_name != NULL)) {
+ proto_item_append_text(tree, " [%s(%u)]", eproc_name, eproc_id);
+ }
+ else {
+ proto_item_append_text(tree, " [%u]", eproc_id);
+ }
+ }
+
5. Saving the file again
Process records are written out ahead of the packets, and the packet options are written back one by one. This runs in the shared pcapng writer.
diff --git a/wiretap/pcapng.c b/wiretap/pcapng.c
index bbc6cf375b..a6d2f85e68 100644
--- a/wiretap/pcapng.c
+++ b/wiretap/pcapng.c
@@ -4926,8 +4943,8 @@
size = 8;
break;
default:
/* Unknown options - size by datatype? */
- size = 0;
+ size = pcapng_compute_epb_legacy_darwin_size(option_id, optval);
break;
}
return size;
@@ -4969,8 +4986,12 @@
if (!pcapng_write_uint64_option(wdh, OPT_PKT_PROCIDTHRDID, optval, err))
return false;
break;
- default:
+ default: {
+ /* Check if this is legacy darwin option */
+ if (!pcapng_write_epb_legacy_darwin_option(wdh, block, option_id, option_type, optval, err, err_info))
+ return false;
/* Unknown options - write by datatype? */
break;
}
+ }
return true; /* success */
@@ -6085,2 +6106,17 @@
}
+ /* Write (optional) Darwin Process Event Blocks that were collected while
+ * reading packet blocks. */
+ if (wdh->dpibs_growing) {
+ ws_noisy("writing internal blocks: dpibs_growing: written: %u len: %u",
+ wdh->dpibs_growing_written, wdh->dpibs_growing->len);
+ for (unsigned i = wdh->dpibs_growing_written; i dpibs_growing->len; i++) {
+
+ wtap_block_t dpib = g_array_index(wdh->dpibs_growing, wtap_block_t, i);
+ if (!pcapng_write_legacy_darwin_process_event_block(wdh, dpib, err)) {
+ return false;
+ }
+ ++wdh->dpibs_growing_written;
+ }
+ }
+
The whole patch
27 files, 1,717 lines added and 56 removed. Two new files hold two thirds of it: wiretap/pcapng-darwin-custom.c reads and writes, and epan/dissectors/packet-darwin.c displays. You can comment on any line.

### 75 s, chat

The page showing the change is written and passes its check. I'll look at how it renders, then send you the link while the reviewer works through the code.

### 75 s, ADDRESS

first on the terminal

### 76 s, chat

The change is laid out, with its key parts first: http://127.0.0.1:44585/…/?t=…

There's no verdict yet, so please hold off on merging. The review is still running; faults will appear on the page as they're shown, followed by the verdict and the merge question for you to answer.

### 236 s, page darwin-pcapng-review~index.html

No verdict yet, but don’t merge this as it stands. The review is still running and has shown 1 fault so far, shown below.
Faults found so far
Opening a damaged capture corrupts memory high reproduced
You open a capture that was interrupted while a process record was being written, or one crafted to look that way. Wireshark frees that record twice, so it can crash or corrupt memory just from opening the file.
The reader adds the record to the file's list before the block's closing length has been checked. When that check fails, pcapng_read (wiretap/pcapng.c:3768) releases the record, but the list still points to it. Closing the file releases it again.
@@ -0,0 +383,11 @@
diff --git a/wiretap/wtap.c b/wiretap/wtap.c
index da9e06cf15..72bce44ddc 100644
--- a/wiretap/wtap.c
+++ b/wiretap/wtap.c
@@ -1592,5 +1611,6 @@
wtap_block_array_free(wth->interface_data);
wtap_block_array_free(wth->dsbs);
wtap_block_array_free(wth->meta_events);
+ wtap_block_array_free(wth->dpibs);
g_free(wth);
Added to the list here, with no reference of its own and before the block is known to be good.The second release happens here.
How it was shown: an AddressSanitizer build of the branch, running tshark -r on two generated files: one with a wrong closing length, one with its last 2 bytes cut off. Both reported:
heap-use-after-free, WRITE
in wtap_block_unref
from wtap_block_array_free
from wtap_close
Fix: add the record from a processor callback, which runs after the closing length is checked, as pcapng_process_dsb does.

### 254 s, page darwin-pcapng-review~index.html

No verdict yet, but don’t merge this as it stands. The review is still running and has shown 4 faults so far, listed below.
Saving a normal Mac capture can make it unreadable high reproduced
You open a valid capture whose packets carry a trace tag, a drop line or a drop function, and save it, or run it through editcap or tshark -w. No error appears, but the new file can’t be read past the first such packet. If you saved over the original, that data is lost.
Two separate mistakes make the packet’s stated length disagree with what is written:
Trace tag and drop line: the value is 2 bytes and needs 2 bytes of padding. The length counts the padding, but it is never written.
Drop function: the length counts only the padding, 0 to 3 bytes, and leaves out the name itself. Where the name’s length is a multiple of 4 and it is the packet’s only option, it is silently dropped instead.
@@ -0,0 +197,8 @@
+ if (!wtap_dump_file_write(wdh, &option_hdr, 4, err))
+ if (!wtap_dump_file_write(wdh, &option_val, 2, err))
+ return true;
+}
@@ -0,0 +261,13 @@
+ case OPT_PKT_DARWIN_TRACE_TAG:
+ return 2;
+ break;
+ /* String options */
+ case OPT_PKT_DARWIN_DROP_FUNC:
+ return WS_PADDING_TO_4(strlen(optval->stringval));
+ break;
+ default:
+ break;
+ return 0;
+}
Writes the 2-byte value and stops; the padding should follow.WS_PADDING_TO_4 gives the number of padding bytes, not the padded length.
How it was shown: editcap exited without complaint, then tshark read no packets from either output. The trace-tag input was confirmed to read correctly beforehand.
trace tag: damaged or corrupt (Not enough data to handle option of length 96)
drop function "tcp_input": Not enough data to handle option of length 9
Fix: write the 2 padding bytes after the value, return the name’s length (0 above 65,535, as the writer does), and add a test that saves and reopens a file.
Saving a crafted capture overwrites memory with the file’s contents high reproduced
Someone sends you a capture whose process UUID is 4,000 bytes long instead of 16. You save it, or run editcap on it, and those bytes are written past the end of a buffer. The file’s author controls both the content and the length, up to about 64 KB, so this may be exploitable.
The reader accepts a UUID of any length. The writer reserves 16 bytes for it, then copies however many there are.
@@ -0,0 +43,3 @@
+ case(OPT_DPIB_UUID): /* dpib_process_uuid */
+ size = 16;
+ break;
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
Reserves 16 bytes, whatever the real length.Copies the real length.
How it was shown: editcap in out on a file with a 4,000-byte UUID, in the AddressSanitizer build:
heap-buffer-overflow, WRITE of size 4000
0 bytes after a 40-byte region
in put_dpib_option:101
Fix: refuse a UUID that isn’t 16 bytes when reading, and size the buffer from the real length, plus padding, when writing.
Joined captures show the wrong process medium to high reproduced
You open a file made by joining two captures. The first capture’s process 0 is curl and the second’s is sshd, but packets from both are labelled curl(123). Nothing tells you the second label is wrong.
Process numbers start again from 0 in each section of a pcapng file. The lookup is given the section but ignores it, and searches one list for the whole file. Saving doesn’t renumber them either.
@@ -0,0 +97,4 @@
@@ -0,0 +119,1 @@
@@ -0,0 +293,5 @@
+void
+wtap_add_dpib(wtap *wth, wtap_block_t dpib)
+ g_array_append_val(wth->dpibs, dpib);
+}
_U_ marks section_number as unused.
Packet in
Its process
What tshark shows
Section 1
curl (123)
curl(123)
Section 2
sshd (456)
curl(123)
Fix: remember where each section’s processes start in the list, as shb_iface_to_global does for interfaces, and use that for both lookup and saving.

### 263 s, page darwin-pcapng-review~index.html

No verdict yet, but don’t merge this as it stands. The review is still running and has shown 5 faults so far, listed below.
Captures in the other byte order show wrong values medium reproduced
You open a big-endian capture on an ordinary little-endian computer. The flags, service class, tag and process are all wrong, and the process lookup fails. Every option parser is told whether to swap bytes, and ignores it.
Field
In the file
Shown
Flags
0x21
0x21000000, every named flag “Not set”
Service class
900
2214789120
Trace tag
0x1234
0x3412
Process record
1
16777216, so pid: 4294967295
The 16-bit parser also copies 4 bytes from a 2-byte value, so it takes in the padding. In a little-endian file whose padding bytes were de ad, tag 0x1234 was shown as 0xadde1234.
@@ -0,0 +426,2 @@
+ memcpy(&uint32, option_content, sizeof(uint32_t));
+ wtap_block_add_uint32_option(block, option_code, uint32);
@@ -0,0 +446,6 @@
+ /* NOTE: Internally, the 16-bit options are stored as 32-bit.
+ * Because of that, we are using uint32_t as the option length,
+ * and not the real option length.
+ memcpy(&uint32, option_content, sizeof(uint32_t));
+ wtap_block_add_uint32_option(block, option_code, uint32);
@@ -0,0 +457,7 @@
+pcapng_parse_darwin_legacy_dpib_id(wtap_block_t block, bool byte_swapped _U_,
+ unsigned option_length, const uint8_t* option_content,
+ int* err, char** err_info)
+ return pcapng_parse_darwin_legacy_uint32(block, OPT_PKT_DARWIN_PIB_ID, option_length, option_content, err, err_info);
Copied without swapping.Copies 4 bytes of a 2-byte option._U_ marks byte_swapped as unused.
Fix: pass byte_swapped through and swap, and read the 16-bit value into a uint16_t.

### 267 s, chat

Five faults are on the page now, and four can be triggered by opening or saving a file: http://127.0.0.1:44585/…/?t=…

Don't merge this as it stands. The first fault affects normal use: saving a valid Mac capture can leave a file that Wireshark can't read back. The reviewer reproduced all five on a build of the branch and is still looking. The full verdict and your merge question will follow on the page.

### 278 s, page darwin-pcapng-review~index.html

No verdict yet, but don’t merge this as it stands. The review is still running and has shown 6 faults so far, listed below.
Some captures that open today stop opening fully medium reproduced worse than master
You open a capture from another tool that uses option number 32769 for its own 8-byte value. It is allowed to: 32769 to 32778 are in the range set aside for local use. The branch expects 4 bytes, calls the file bad and stops there, so the rest of the capture is out of reach.
Same 3-packet file
Result
master
3 packets
This branch
1 packet, then Darwin option 0x8001 length expected 4, actual 8
@@ -0,0 +419,6 @@
+ if (option_length != 4) {
+ *err_info = ws_strdup_printf("pcapng: Darwin option 0x%hx length expected %u, actual %u",
+ (uint16_t)option_code, 4, option_length);
@@ -0,0 +440,6 @@
+ *err_info = ws_strdup_printf("pcapng: Darwin option 0x%hx length expected %u, actual %u",
+ (uint16_t)option_code, 2, option_length);
Fails the whole read, not just this option.
Fix: when the length doesn’t match, ignore the option with a debug message and carry on.

### 290 s, page darwin-pcapng-review~index.html

No verdict yet, but don’t merge this as it stands. The review is still running and has shown 7 problems so far, listed below.
Five of the new displays and filters are wrong medium reproduced
These affect the feature itself on Mac captures. All five were run with tshark.
What you do or see
What goes wrong
Fix
A packet with compression count 77 and no trace tag
Shows “Trace Tag: 0x00000000”. frame.darwin.gencnt == 77 finds nothing.
Use the count’s own field and value
Filter frame.darwin.sc == 900
Refused: “too big for this field, maximum 255”. 7 of the 10 service classes are above 255.
Make the field 32-bit
Filter on the effective process, …epid == 456
Finds nothing. epid and epname are registered but never filled in.
Add both items
A packet with only an effective process, sshd
Shows curl(123) [sshd(456)]: record 0 is assumed for the missing process.
Check that the process is present
Read frame.protocols
Gives darwin:eth:ethertype:ip:udp instead of eth:ethertype:ip:udp, which breaks scripts and filters that match on it.
Call the dissector without adding a layer
@@ -0,0 +288,2 @@
@@ -0,0 +414,5 @@
+ proto_item_append_text(drop_item, "%s%u",
+ (darwin->present_opts & PINFO_DARWIN_MD_HAS_DROP_FUNC) ? ":" : " ",
+ darwin->drop_line);
+ if (darwin->present_opts & PINFO_DARWIN_MD_HAS_DROP_REASON) {
@@ -0,0 +478,3 @@
+ { "Service Class", "frame.darwin.sc",
+ FT_UINT8, BASE_DEC, VALS(darwin_svc_class_vals), 0x0,
+ NULL, HFILL }},
@@ -0,0 +986,4 @@
Runs even when only the effective process is present.Adds the trace tag where the compression count belongs.8 bits, for values up to 900.

### 299 s, page darwin-pcapng-review~index.html

No verdict yet, but don’t merge this as it stands. The review is still running and has shown 8 problems so far, listed below.
@@ -0,0 +426,6 @@
+ if (darwin->present_opts & PINFO_DARWIN_MD_HAS_COMP_GENCNT) {
+ ti = proto_tree_add_uint(dmd_tree, hf_darwin_metadata_trace_tag, tvb, 0, 0, darwin->trace_tag);
+ PROTO_ITEM_SET_GENERATED(ti);
+ proto_item_append_text(dmd_item, "%sgencnt=%u",
+ first_metadata_item ? " " : "; ",
+ darwin->comp_gencnt);
Merging captures loses every process medium reproduced worse than master
You merge a curl capture and an sshd capture with mergecap. The process records aren’t copied, but the packets still point to them, so both show pid: 4294967295 [4294967295] with three warnings per packet. On master the pointers were dropped too, which left a clean file.
The commit message says merging isn’t supported. It doesn’t say that the merged file is left with broken references.
@@ -0,0 +281,13 @@
+ /* 32-bit options that refer to the DPIBs */
+ case OPT_PKT_DARWIN_PIB_ID:
+ case OPT_PKT_DARWIN_EFFECTIVE_PIB_ID: {
+ /* The referenced Darwin PIB id should be present in the wdh->dpibs */
+ if ((wdh->dpibs_growing == NULL) || (wdh->dpibs_growing->len int32val)) {
+ /* The `optval` is unlikely to be a Darwin PIB id reference, ignore. */
+ ws_warning("Attempting to write a DPIB option while no DPIBs are present. Writing anyway.");
+ // return true;
+ if (!pcapng_write_darwin_legacy_uint32_option(wdh, option_id, optval, err)) {
+ /* Write error */
Warns, then writes the reference anyway.
Fix: copy the records in wiretap/merge.c and renumber them for each input, or leave out the two process options when their record isn’t being written. The second is smaller.

### 301 s, chat

The reviewer's line number for the compression-count bug is off, so I'll point that quote at the right lines while adding the merge fault.

### 303 s, page darwin-pcapng-review~index.html



### 306 s, chat

Eight problems are on the page now, all reproduced on a build of the branch: http://127.0.0.1:44585/…/?t=…

My advice is still not to merge this as it stands. Two of the new ones make things worse than `master`: some captures from other tools no longer open fully, and merged captures end up with broken process references. The review is still running, and your merge question will be on the page with the verdict.

### 687 s, page darwin-pcapng-review~index.html

Don’t merge the Darwin pcapng change yet
Its main idea works: an ordinary Mac capture shows the right process, flags and flow. But saving some of those captures makes them unreadable, and a damaged or crafted file can corrupt Wireshark’s memory. I recommend fixing the eight high and medium faults first; most of the fixes are small.
Merge the Darwin pcapng change today?
What you do
Open an ordinary Mac capture
No process information
Process, flags and flow shown correctly
Save one with trace tags or drop functions
Readable file
File can’t be read back
Open a capture cut off mid-record
Clean read error
Memory corruption
Open a file using the same option number differently
All 3 packets
Stops after 1 packet
If you pick a fix, I’ll make it on review with tests that save and reopen files, leave it uncommitted, and ask you here again before any merge. If you pick the author, I’ll draft the review comment for you to send.
Merge it as it stands
Mac users get the feature today. Everyone who opens an untrusted pcapng file is exposed to the memory faults.
Fix the three high faults first
Files save correctly and the two memory faults are gone. Joined, merged and other-byte-order captures still show wrong processes or values, some files that open on master still won’t open fully, and several filters don’t work.
Fix all eight high and medium faults first
Also fixes those. It is a larger change to review again, mostly because process numbers must be tracked per section.
Send it back to the author
They get these findings and make the fixes. The merge waits on them.
The nine faults, worst first
Saving a normal Mac capture can make it unreadable high reproduced worse than master
@@ -0,0 +261,9 @@
How it was shown: editcap exited without complaint, then tshark read no packets from either output. The trace-tag input was confirmed to read correctly beforehand, and master’s output is readable. Drop line wasn’t run; it uses the same code as the trace tag.
How it was shown: an AddressSanitizer build of the branch, running tshark -r on two generated files, one with a wrong closing length, one with its last 2 bytes cut off. On master a damaged file like this gives a clean read error. Here both reported:
A build without plugins silently shows no packet metadata low to medium reproduced
If you build with ENABLE_PLUGINS=OFF, the packet options are never read, so the process and metadata don’t appear and editcap drops them. The code that calls the option handlers in wiretap/pcapng.c is only compiled under HAVE_PLUGINS.
Smaller faults
Seen when run
Each process record written leaks its buffer.
An unknown option in a process record discards the options after it, including the process name, and leaks the error text.
The frame line always repeats the pid, as in curl(123) [123], and a missing record shows as pid 4294967295.
Filtering on darwin matches nothing, though the protocol is registered.
Read in the code, not run
Comments on process records are lost on save.
ett_darwin_metadata_dropped is never registered.
Six option descriptors share the name darwin_md_flags, and the UUID option is called “name”.
Unused code remains: an #if 0 block, next_dpib_id, two structs and a UUID getter nobody calls.
Renaming the dpeb_id filters to dpib_id breaks saved filters.
The exception that lets a plugin replace the built-in reader is explained only by “because stuff happened the way it had happened”.
The commit adds no tests and no sample capture.
What was and wasn’t checked
Both branches were built, this one with AddressSanitizer. Every fault above was reproduced with made-up capture files.
Works: ordinary little-endian, single-section captures display correctly. Files with only 32-bit options and normal process records survive editcap. Captures without Darwin data keep their usual frame.protocols.
Tests: 727 passed and 11 failed. The same 11 fail on master, and look like effects of the partial build and running as root.
Not checked: the Wireshark window itself, a real tcpdump -k capture, big-endian computers, Windows and macOS, fuzzing, whether the two memory faults can really be exploited, and Apple’s own specification of the values.
How the change works, step by step

### 694 s, page darwin-pcapng-review~index.html



### 701 s, chat

The review is done, and my advice is not to merge this today: http://127.0.0.1:44585/…/?t=…

The page asks how you want to proceed: merge as it stands, have me fix the three worst faults or all eight that matter first, or send it back to the author. I recommend fixing all eight. Nothing in the repository has changed.

All nine faults were reproduced, but with made-up capture files. The Wireshark window and a real `tcpdump -k` capture haven't been tested.
