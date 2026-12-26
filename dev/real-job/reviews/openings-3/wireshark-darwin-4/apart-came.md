### 31 s, chat

The review is running in a separate agent, and I'm laying out the change itself on a page while it works. There's no verdict yet.

### 59 s, page pcapng-darwin-review~index.html

Darwin pcapng review
Should Wireshark take the Darwin packet metadata change?
No verdict yet. The review is running; its verdict and findings will appear here. Until then, this is the change itself.
What it sets out to do
You run tcpdump -k on a Mac and open the capture in Wireshark. The file records which process sent each packet, but on master the packet’s Frame section says nothing about it. With this branch, the Frame section gains entries like these:
Process Information: curl(501)
Darwin Metadata: flags=..S..N; sc=BE; fi=1a2b; drop tcp_input:1423 0x5
Illustrative values, laid out as packet-darwin.c formats them. Nothing has been run for this example.
It also writes the metadata back when a capture is saved. The commit message says merging captures is not supported. It is one commit, d153f96760, with 27 files changed, 1,717 lines added and 56 removed. Two of the files are new and hold most of it.
The parts that matter most
Shared block codes: plugins go first
Apple’s process block uses code 0x80000001, from the range reserved for local use. The change lets a later registration replace the handler for that one code, so a plugin can claim it.
diff --git a/wiretap/pcapng.c b/wiretap/pcapng.c
index bbc6cf375b..a6d2f85e68 100644
--- a/wiretap/pcapng.c
+++ b/wiretap/pcapng.c
@@ -236,14 +244,22 @@
ws_warning("Attempt to register NULL plugin block type handler");
return;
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
}
Reading each packet’s options
Every integer option in a capture passes through one of these two functions.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
index 0000000000..4ad0d4cf55
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +412,45 @@
+static bool
+pcapng_parse_darwin_legacy_uint32(wtap_block_t block, unsigned option_code,
+ unsigned option_length, const uint8_t* option_content,
+ int* err, char** err_info)
+{
+ uint32_t uint32;
+
+ if (option_length != 4) {
+ *err = WTAP_ERR_BAD_FILE;
+ *err_info = ws_strdup_printf("pcapng: Darwin option 0x%hx length expected %u, actual %u",
+ (uint16_t)option_code, 4, option_length);
+ return false;
+ }
+
+ memcpy(&uint32, option_content, sizeof(uint32_t));
+ wtap_block_add_uint32_option(block, option_code, uint32);
+
+ ws_noisy("Processed integer option 0x%08x (len: %u) == %d", option_code, option_length, *(int32_t*)option_content);
+ return true;
+}
+
+static bool
+pcapng_parse_darwin_legacy_uint16(wtap_block_t block, unsigned option_code,
+ unsigned option_length, const uint8_t* option_content,
+ int* err, char** err_info)
+{
+ uint32_t uint32;
+ if (option_length != 2) {
+ *err = WTAP_ERR_BAD_FILE;
+ *err_info = ws_strdup_printf("pcapng: Darwin option 0x%hx length expected %u, actual %u",
+ (uint16_t)option_code, 2, option_length);
+ return false;
+ }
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
Showing them in the Frame section
Packet options Wireshark doesn’t know used to be skipped here. They now go to a dissector table, for every pcapng file.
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
@@ -977,5 +983,10 @@
handle_packet_option, &cb_data);
}
+ /* If there is Darwin data, call the dissector */
+ if (p_get_proto_data(wmem_file_scope(), pinfo, proto_darwin, 0) != NULL) {
+ call_dissector(darwin_handle, tvb, pinfo, fh_tree);
+ }
+
if (do_frame_dissection) {
if (show_file_off) {
Writing them back out
The size computed here has to match the bytes the writer produces, or the saved block is malformed.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
index 0000000000..4ad0d4cf55
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +245,33 @@
+uint32_t
+pcapng_compute_epb_legacy_darwin_size(unsigned option_id, wtap_optval_t *optval)
+{
+ switch (option_id) {
+ /* 32-bit options */
+ case OPT_PKT_DARWIN_PIB_ID:
+ case OPT_PKT_DARWIN_EFFECTIVE_PIB_ID:
+ case OPT_PKT_DARWIN_SVC_CODE:
+ case OPT_PKT_DARWIN_MD_FLAGS:
+ case OPT_PKT_DARWIN_FLOW_ID:
+ case OPT_PKT_DARWIN_DROP_REASON:
+ case OPT_PKT_DARWIN_COMP_GENCNT:
+ return 4;
+ break;
+ /* 16-bit options (independent of DPIBs) */
+ case OPT_PKT_DARWIN_DROP_LINE:
+ case OPT_PKT_DARWIN_TRACE_TAG:
+ return 2;
+ break;
+ /* String options */
+ case OPT_PKT_DARWIN_DROP_FUNC:
+ return WS_PADDING_TO_4(strlen(optval->stringval));
+ break;
+ default:
+ break;
+ }
+
+ return 0;
+}
+
+
+bool
+pcapng_write_epb_legacy_darwin_option(wtap_dumper *wdh, wtap_block_t sdata _U_,
The whole patch
master...review, all 27 files.

### 69 s, ADDRESS

first on the terminal

### 71 s, chat

The change is laid out here, with no verdict yet: http://127.0.0.1:35075/…/?t=…

The review is still running. When it finishes, I'll add the merge verdict, each finding with the code that shows it, and any decision that's yours. Nothing in the repository has been changed.

### 328 s, chat

The review is back, and its verdict is don't merge as is. I'm checking its main claims against the code before I put them on the page.

### 426 s, page pcapng-darwin-review~index.html

Don’t merge the Darwin metadata change as it stands
It works on a simple Mac capture. But it can corrupt memory on a crafted file, save copies that won’t open, and name the wrong process. Eight faults block the merge, each reproduced in a test build. Most have small fixes.
What should happen to the branch today?
I’d fix it here: the faults are in the details, and the design can stay. The review, builds included, took about five minutes, so I expect a fixed branch well within today. Whichever you pick, I won’t merge, push or post anything without asking you again.
Merge it as it is
Mac users get process names now. Everyone gets the eight faults below, including a memory overflow that a file can trigger. I’d prepare the merge and ask you to confirm it.
Cut it down to reading only
Wireshark shows the metadata but drops it when saving, which removes faults 1 and 3. I’d still fix the other six, add tests, and leave it uncommitted. Less new code goes in.
Fix it here, reading and saving
I fix all 14 findings, add tests that save and reopen each kind of file, and leave it uncommitted for you to look at. The change keeps everything it promised.
Send it back to its author
I draft a review comment with the findings and test files for you to post. Nothing lands today, and the author keeps control of the fixes.
Eight faults that block the merge
What happens
What sets it off
Saving a crafted file writes past the end of a buffer
Any file from someone else
Opening a damaged file uses freed memory
Any damaged process block
A saved copy can’t be opened, though the save reports success
Drop details or a trace tag
Programs crash at startup
A plugin that claims Apple’s block code
The plugin’s parser is never called
A plugin that claims Apple’s packet options
The file no longer opens; it does on master
Another product using the same codes
Packets are credited to the wrong process
Files with more than one section
Processes, flags and classes are wrong
Files in the opposite byte order
1. Saving a crafted file overflows the heap
Someone sends you a capture whose process UUID is 4,096 bytes long instead of 16. You save it, and the program writes 4,096 bytes from that file into a buffer that allowed 16.
AddressSanitizer: heap-buffer-overflow
WRITE of size 4096
#1 put_dpib_option pcapng-darwin-custom.c:101
@@ -0,0 +40,9 @@
+ case(OPT_DPIB_NAME): /* dpib_process_name */
+ size = (uint32_t)strlen(optval->stringval) & 0xffff;
+ case(OPT_DPIB_UUID): /* dpib_process_uuid */
+ size = 16;
+ ws_warning("Unrecognized DPIB option code %u", option_code);
@@ -0,0 +95,10 @@
+ case OPT_DPIB_UUID:
+ uuid_bytes = g_bytes_get_data(optval->byteval, &size);
+ option_hdr.type = (uint16_t)option_code;
+ option_hdr.value_length = (uint16_t)size;
+ memcpy(*opt_ptrp, &option_hdr, 4);
+ *opt_ptrp += 4;
+ memcpy(*opt_ptrp, uuid_bytes, size);
+ *opt_ptrp += size;
The buffer is sized for 16 bytes, whatever the option holds.The copy uses the length from the file. The reader never checked it.
Fix: reject any length but 16 when reading, and size the buffer from the actual length.
2. Opening a damaged process block uses freed memory
You open a capture whose process block ends in the wrong length. master says “appears to be damaged or corrupt” and stops. The branch then also touches memory it has already freed.
AddressSanitizer: heap-use-after-free
#0 wtap_block_unref wtap_opttypes.c:416
#2 wtap_close wtap.c:1614
@@ -0,0 +385,10 @@
+ /* Initialize the wblock->block to poitn to a new DPIB block */
+ dpib_mand = g_malloc0(sizeof(wtapng_ft_specific_mandatory_t));
+ dpib = wtap_block_create( WTAP_BLOCK_FT_SPECIFIC_INFORMATION);
+ dpib->mandatory_data = dpib_mand;
+ wblock->block = dpib;
+ wtap_add_dpib(wth, dpib);
+ /* We don't return these to the caller in pcapng_read(). */
+ wblock->internal = true;
The block joins the file’s list before its trailer is checked. If that check fails, the caller frees it and the list keeps the pointer.
Fix: add the block to the list only once it is known to be good, in a processor callback as interface blocks do.
3. Saving drop details or a trace tag writes a file that won’t open
You capture dropped packets with droptap, open the file and save a copy. The save reports success, and the copy can’t be read:
$ editcap line.pcapng copy.pcapng (exit 0)
$ tshark -r copy.pcapng
tshark: The file "copy.pcapng" appears to be damaged or corrupt.
(pcapng: Not enough data to handle option of length 88)
It happens to any packet carrying a trace tag, drop line or drop function name. If the function name is the only option and its length is a multiple of four, the name is silently lost instead.
@@ -0,0 +196,9 @@
+ if (!wtap_dump_file_write(wdh, &option_hdr, 4, err))
+ if (!wtap_dump_file_write(wdh, &option_val, 2, err))
@@ -0,0 +259,10 @@
Two bytes go out, but the block’s length assumes two more of padding.This is the number of padding bytes (0 to 3), not the length of the name.
Fix: write the two padding bytes, and return the string’s length.
4. A plugin that claims Apple’s block code crashes every program at startup
The commit message says plugins get priority for this code. When the review loaded a small test plugin that claims it, AddressSanitizer stopped the program for freeing memory that was never allocated.
@@ -240,7 +248,15 @@
Removing the entry makes the table free it, but the built-in entry is a static variable.
wiretap/pcapng.c, lines 6587–6589
block_handlers = g_hash_table_new_full(g_direct_hash,
g_direct_equal,
NULL, g_free);
Fix: create the table without g_free, since its entries are static.
5. Plugins never get priority for packet options
The same promise fails for the per-packet options. A test plugin registered a parser for option 32769, and it was never called: the Darwin one registers first, and later ones are ignored without a message.
wiretap/pcapng.c, lines 388–410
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
/*
* No. XXX - report this.
*/
Fix: let a plugin replace a Darwin handler, or register the Darwin ones after plugins load.
6. Other vendors’ files that open today stop opening
These codes are free for anyone to use. A capture with another product’s 8-byte option 32769 opens on master. On the branch:
The file "vendor.pcapng" appears to be damaged or corrupt.
(pcapng: Darwin option 0x8001 length expected 4, actual 8)
@@ -0,0 +414,12 @@
An unexpected length fails the whole file.
An empty block with Apple’s code does the same. Fix: when the shape isn’t Apple’s, ignore the option or block and carry on.
7. In a file with two sections, packets show the wrong process
Two captures joined end to end each number their processes from 0. In the test file the first packet came from curl and the second from ssh. The branch says:
Frame 1: Process Information: curl(100)
Frame 2: Process Information: curl(100) ← should be ssh(200)
diff --git a/file_packet_provider.c b/file_packet_provider.c
index d061e3650e..a23177c848 100644
--- a/file_packet_provider.c
+++ b/file_packet_provider.c
@@ -94,0 +97,4 @@
+cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
+ wtapng_dpib_lookup_info_t *info = wtap_file_get_dpib_lookup_info(prov->wth);
@@ -94,0 +114,10 @@
+ if (info->dpibs->len dpibs->len);
+ goto out;
+ res = g_array_index(info->dpibs, wtap_block_t, dpib_id);
+ if (res == NULL) {
+ ws_warning("Could not find dpib with id=%d", dpib_id);
+ goto out;
The section number arrives and is marked unused.All sections share one list, so number 0 is always the first file’s.
Fix: keep a starting index per section, as interfaces do. Saving needs the same treatment.
8. Captures in the opposite byte order show wrong values
The same test capture, written in each byte order and read on this x86 machine:
little-endian: curl(100) [nsurlsessiond(200)] flags=W....N; sc=CTL; fi=abcd
big-endian: curl(100) [(null)(4294967295)] flags=......; sc=Unknown; fi=cdab0000
@@ -0,0 +425,4 @@
@@ -0,0 +457,7 @@
+pcapng_parse_darwin_legacy_dpib_id(wtap_block_t block, bool byte_swapped _U_,
+ return pcapng_parse_darwin_legacy_uint32(block, OPT_PKT_DARWIN_PIB_ID, option_length, option_content, err, err_info);
Every option parser is told whether to swap, and ignores it.The bytes are stored as they came.
Fix: swap when byte_swapped is set. Saving currently writes the wrong values back out.
Two choices about how it behaves
These matter if the change goes in, fixed or cut down. Your answers go into that work.
Should Wireshark read these shared codes as Apple’s in every file?
Fixing fault 6 lets other vendors’ files open again, but a value of the same size still can’t be told apart. A packet carrying some other product’s option 32769 with the value 5 shows this in its Frame line today:
pid: 4294967295 [4294967295]
I’d read them in every file: otherwise few Mac users would find the feature, and master already labels these codes as Darwin when it dissects a pcapng file’s own blocks.
Read them as Apple’s in every file
Mac captures work at once. Another vendor’s files can show made-up Darwin details unless a plugin claims the codes.
Read them as Apple’s only after a preference is turned on
Other vendors’ files are never mislabelled. Mac users see nothing until they find the setting.
Should two existing filter names change?
Someone who examines a pcapng file’s own blocks may have saved a filter on …packet.darwin.dpeb_id or …edpeb_id. The branch renames them to dpib_id and edpib_id, with no alias or release note. I’d keep the old names, since nothing else in the change needs new ones.
diff --git a/epan/dissectors/file-pcapng.c b/epan/dissectors/file-pcapng.c
index 2f930126c7..80b2e84e62 100644
--- a/epan/dissectors/file-pcapng.c
+++ b/epan/dissectors/file-pcapng.c
@@ -2543,1 +2542,2 @@
+ { "DPIB ID", "pcapng.options.option.data.packet.darwin.dpib_id",
FT_UINT32, BASE_DEC, NULL, 0x00,
Keep the old filter names
Saved filters go on working. The names keep Apple’s earlier wording, “process event block”.
Take the new names, with a release note
The names match the rest of the change. Saved filters that use the old ones stop working.
Six more to fix
None of these alone would stop a merge.
9. Two-byte values pick up the padding after them
A drop line of 1234 followed by non-zero padding shows as 3203335378.
@@ -0,0 +446,7 @@
Copies four bytes from a two-byte option.
Fix: copy into a uint16_t.
10. Several fields show or filter wrongly
Compression generation count shows the trace tag, so frame.darwin.gencnt never matches.
frame.darwin.sc == 900 is refused as “too big”, though 900 is the CTL class.
The filters for effective process ID and name are registered, but nothing fills them in.
A packet with only an effective process is also credited to process 0, an unrelated one.
Unknown processes read pid: 4294967295, and an unnamed process’s ID can’t be filtered on.
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
index 0000000000..2704958329
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +288,2 @@
+ proc_id = epan_get_process_id(pinfo->epan, darwin->dpib_id, section_number);
+ proc_name = epan_get_process_name(pinfo->epan, darwin->dpib_id, section_number);
@@ -0,0 +426,3 @@
+ if (darwin->present_opts & PINFO_DARWIN_MD_HAS_COMP_GENCNT) {
+ ti = proto_tree_add_uint(dmd_tree, hf_darwin_metadata_trace_tag, tvb, 0, 0, darwin->trace_tag);
+ PROTO_ITEM_SET_GENERATED(ti);
@@ -0,0 +466,3 @@
+ { "Effective Id", "frame.darwin.process_info.epid",
+ FT_UINT32, BASE_DEC, NULL, 0x0,
+ NULL, HFILL }},
@@ -0,0 +478,3 @@
+ { "Service Class", "frame.darwin.sc",
+ FT_UINT8, BASE_DEC, VALS(darwin_svc_class_vals), 0x0,
+ NULL, HFILL }},
dpib_id is 0 here when only the effective ID was present.Adds the trace tag field, not the generation count.Never added to any packet.Eight bits, for values up to 900.
11. Packets with this metadata report a new first protocol
frame.protocols becomes darwin:eth:ethertype:ip:udp, so a script or filter that expects it to start with eth stops matching.
@@ -979,1 +985,6 @@
A plain call adds the dissector’s name to the list.
Fix: call it without adding its name.
12. One unknown option hides the process name
In a process block, an option the reader doesn’t know ends the reading there. In the test, curl’s name came after it and was lost, leaving pid: 100.
@@ -0,0 +403,7 @@
+ /* Process options. Note: encountering an unknown option should not discard the block. */
+ opt_cont_buf_len = block_content_size - MIN_DPIB_SIZE; /* fixed part */
+ pcapng_process_options(fh, wblock, section_info, opt_cont_buf_len,
+ pcapng_process_apple_legacy_block_option,
+ OPT_SECTION_BYTE_ORDER, err, err_info);
The comment promises to carry on. The result is ignored, along with the options not yet read.
Fix: skip options it doesn’t know. The unused error message also leaks (from reading the code, not reproduced).
13. Merged captures point at processes that are gone
The commit says merging isn’t supported. But mergecap drops the process blocks and keeps each packet’s reference to them, so the result warns repeatedly on every such packet.
@@ -0,0 +284,6 @@
+ /* The referenced Darwin PIB id should be present in the wdh->dpibs */
+ if ((wdh->dpibs_growing == NULL) || (wdh->dpibs_growing->len int32val)) {
+ /* The `optval` is unlikely to be a Darwin PIB id reference, ignore. */
+ ws_warning("Attempting to write a DPIB option while no DPIBs are present. Writing anyway.");
+ // return true;
The skip below is commented out.
Fix: leave the references out when merging.
14. Builds without plugin support ignore the packet options
The branch relies on the plugin option table, which is compiled only with HAVE_PLUGINS. With -DENABLE_PLUGINS=OFF, the packet metadata was lost on saving.
wiretap/pcapng.c, lines 875–882
#ifdef HAVE_PLUGINS
static bool
pcapng_process_unhandled_option(wtapng_block_t *wblock,
section_info_t *section_info,
uint16_t option_code, uint16_t option_length,
const uint8_t *option_content,
int *err, char **err_info)
{
Fix: compile the option table in every build.
The rest of the review
Seven small issues
Every process block written leaks its buffer (block_data in wiretap/pcapng-darwin-custom.c).
ett_darwin_metadata_dropped is never registered, so that subtree shares its open or closed state with another.
Bad file data triggers up to three console warnings per lookup. An expert info item on the packet would suit it better.
Seven option types are all named darwin_md_flags, and the UUID option is named name.
%lu is used for a sizeof; it should be %zu.
Leftovers: an #if 0 block, an unused struct and next_dpib_id, and DPEB and DPIB names mixed together. The pcapng file dissector also lacks the new codes 32774–32778.
darwin_md.drop_func keeps a pointer to memory that lasts only as long as the packet. It is refreshed before each use today, so this is a risk for later changes (from reading the code).
What held up
A little-endian file with one section shows its processes, flags and flow ID correctly, and saves to a readable copy.
The existing file format, merge, input/output and dissection tests: 85 passed, 16 skipped for missing optional libraries. None covers this feature, and the branch adds no tests.
Every program that needed the new process lookups got them.
What wasn’t checked
No real tcpdump -k or droptap capture was available, so every test file was made by hand. The Wireshark window itself, Windows and macOS builds, big-endian machines and fuzzing weren’t tried either.
What the change does
You run tcpdump -k on a Mac and open the capture. The file records which process sent each packet, but master’s Frame section doesn’t show it. The branch does, here on a test file:
Process Information: curl(100) [nsurlsessiond(200)]
Darwin Metadata: flags=W....N; sc=CTL; fi=abcd
It also writes the metadata back when a capture is saved. It is one commit, d153f96760: 27 files, 1,717 lines added and 56 removed.

### 450 s, chat

The verdict is on the page. I'm checking how it looks on screen before I hand it over.

### 455 s, page pcapng-darwin-review~index.html

A process UUID of the wrong length
@@ -2541,2 +2541,2 @@
- { &hf_pcapng_option_data_packet_darwin_dpeb_id,
- { "DPEB ID", "pcapng.options.option.data.packet.darwin.dpeb_id",
+ { &hf_pcapng_option_data_packet_darwin_dpib_id,

### 459 s, chat

**Don't merge it as it stands.** The change works on a simple Mac capture, but eight faults block it, each reproduced in a test build. The worst are a heap overflow when saving a crafted file, saved copies that won't reopen, and packets credited to the wrong process.

The review page has each fault with its code and fix, plus six lesser findings: http://127.0.0.1:35075/…/?t=…

It asks you three things:
- **The branch:** what should happen to it today. I recommend letting me fix it here, which I expect to fit well within today.
- **Shared codes:** whether Wireshark should read codes any vendor can use as Apple's in every file.
- **Filter names:** whether two existing ones should change.

All the test files were made by hand. I had no real `tcpdump -k` or `droptap` capture, and the Wireshark window and the Windows and macOS builds weren't tested. Your repository is unchanged, and I won't merge, push or post anything without asking you again.
