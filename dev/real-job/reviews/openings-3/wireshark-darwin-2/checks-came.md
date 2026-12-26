### 8 s, chat

I'll read the change first, along with the Leaf references.

### 20 s, chat

My `cd` moved the shell, so I'm rerunning from the repo.

### 35 s, chat

Configure works. I'll start the build and read the core parser.

### 62 s, chat

Several write-path suspects already. I'll check them against the framework code, then reproduce them once the build finishes.

### 72 s, chat

The build is about a quarter done. The page will hold the diff, so meanwhile I'll set that up and look at the widgets I need.

### 151 s, chat

ASAN editcap is built, so I'm running every test capture through it at once: read, rewrite, then re-read the output.

### 160 s, chat

The heap overflow and the leak are confirmed. But exit 0 on trace-tag files doesn't match what I read in the code, so I'll check the written bytes structurally instead of trusting the exit code.

### 263 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Re-saving some Darwin captures destroys them on this branch
Commit d153f96760 makes Wireshark show and keep the process, flow and drop details that Apple’s tcpdump -k records. Two faults in how it saves files are confirmed so far.
Capture re-saved with editcap
On master
On this branch
A packet with a trace tag
Reopens (Darwin fields left out)
“damaged or corrupt”
A dropped packet with its function and line, from droptap
Reopens (Darwin fields left out)
“damaged or corrupt”
A crafted file with a 4,000-byte process UUID
Reopens
Writes past the end of a heap buffer
Still running: the tshark build, to check what the new fields display. The verdict waits for it.
1. Re-saving a dropped or tagged packet corrupts the file
Save a two-packet capture whose first packet carries trace tag 7, then open the copy: it stops with “pcapng: Not enough data to handle option of length 112”. The packet block declares 112 bytes and the writer emits 110, so everything after it is misread. editcap reports no error while writing.
There are two causes, and a droptap packet hits both. 16-bit options are written without their 2 padding bytes. The drop function’s size is computed as its padding (0–3) rather than its length.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +197,7 @@
+ if (!wtap_dump_file_write(wdh, &option_hdr, 4, err))
+ return false;
+
+ if (!wtap_dump_file_write(wdh, &option_val, 2, err))
+ return false;
+
+ return true;
@@ -0,0 +260,7 @@
+ case OPT_PKT_DARWIN_DROP_LINE:
+ case OPT_PKT_DARWIN_TRACE_TAG:
+ return 2;
+ break;
+ /* String options */
+ case OPT_PKT_DARWIN_DROP_FUNC:
+ return WS_PADDING_TO_4(strlen(optval->stringval));
Writes 2 bytes; the option must be padded to 4. pcapng_write_padding is missing.WS_PADDING_TO_4(n) is the number of pad bytes, not a rounded length. This should return strlen; the caller rounds up.
2. A crafted capture overflows the heap when saved
The size function assumes every process UUID is 16 bytes, but the reader accepts any length and the writer copies all of it. Someone who opens a hostile file and saves it gets an out-of-bounds write of up to about 64 KB, with contents the file controls. AddressSanitizer on the 4,000-byte case:
ERROR: AddressSanitizer: heap-buffer-overflow
WRITE of size 4000
#2 put_dpib_option pcapng-darwin-custom.c:101
#4 pcapng_write_legacy_darwin_process_event_block pcapng-darwin-custom.c:149
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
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
@@ -0,0 +343,3 @@
+ case(OPT_DPIB_UUID): /* dpib_process_uuid */
+ pcapng_process_bytes_option(wblock, option_code, option_length, option_content);
+ break;
Always 16.Copies the length read from the file.No length check on the way in. Reject anything but 16 here.
The whole patch
27 files, 1,717 lines added.

### 266 s, chat

Master handles all five files without error, so these are regressions. I'm putting the confirmed findings on the page now, while the `tshark` build finishes.

### 271 s, ADDRESS

first on the terminal

### 282 s, chat

The page passes its check and the build is done. I'll serve the page, then run the `tshark` tests alongside the project's own checks.

### 304 s, chat

The display faults are confirmed too. Now the project's own test suite, split across the cores, on the branch build.

### 422 s, chat

While the suite runs, I'll put the confirmed display and read findings on the page.

### 423 s, page darwin-pcapng-review~index.html

Don’t merge yet: re-saving some Darwin captures destroys them
Commit d153f96760 makes Wireshark show and keep the process, flow and drop details that Apple’s tcpdump -k records. An ordinary capture displays correctly and survives a re-save. These don’t:
3. Files using these “local” option codes for something else no longer open
Codes 32769–32778 are in pcapng’s local-use range, so any vendor may use them. A packet whose option 32769 is 8 bytes long opens on master. On this branch the read stops there: “Darwin option 0x8001 length expected 4, actual 8”.
A plugin can’t rescue such a file, although the commit message says plugins take priority. That holds for the process block only. For packet options the first registration wins, and Darwin’s built-in one always comes first. I read this in the code and did not build a plugin to try it.
@@ -0,0 +419,6 @@
+ if (option_length != 4) {
+ *err = WTAP_ERR_BAD_FILE;
+ *err_info = ws_strdup_printf("pcapng: Darwin option 0x%hx length expected %u, actual %u",
+ (uint16_t)option_code, 4, option_length);
+ }
diff --git a/wiretap/pcapng.c b/wiretap/pcapng.c
--- a/wiretap/pcapng.c
+++ b/wiretap/pcapng.c
@@ -242,1 +250,12 @@
+ if (handler->type == BLOCK_TYPE_LEGACY_DPIB) {
+ /* This special exception because stuff happened the way it had happened */
+ g_hash_table_remove(block_handlers, GUINT_TO_POINTER(handler->type));
+ }
+ else {
+ ws_warning("Attempt to register plugin for an existing block type 0x%08x not allowed",
+ handler->type);
+ return;
+ }
}
A wrong length ends the whole read. Skipping the option would keep the file readable.The exception that lets a plugin replace the block. Packet options have no equivalent.
4. Some packets show the wrong process or value
What you open
What it should show
What the branch shows
Two sections in one file, as when captures are concatenated
Second packet: sshd(900)
curl(501), from the first section
A packet with only an effective process
Effective process nsurlsessiond(77)
Also claims curl(501) as the process
A big-endian capture
Flow 0x0000abcd, class CTL
Flow 0xcdab0000, class Unknown
A packet with compression count 42
Compression gencnt: 42
Trace Tag: 0x00000000
A packet whose process block is missing, as in every mergecap output
Process unknown
pid: 4294967295, plus console warnings per packet
The section number is passed down to the lookup and ignored there. The byte-order flag reaches every option parser and is ignored too; current Macs are little-endian, so that case should be rare. The commit message says merging isn’t supported, but merged files still carry process ids that point at nothing.
diff --git a/file_packet_provider.c b/file_packet_provider.c
--- a/file_packet_provider.c
+++ b/file_packet_provider.c
@@ -95,0 +97,2 @@
+static bool
+cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
@@ -95,0 +114,6 @@
+ if (info->dpibs->len dpibs->len);
+ goto out;
+ }
+ res = g_array_index(info->dpibs, wtap_block_t, dpib_id);
@@ -0,0 +426,2 @@
+ memcpy(&uint32, option_content, sizeof(uint32_t));
+ wtap_block_add_uint32_option(block, option_code, uint32);
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +288,2 @@
+ proc_id = epan_get_process_id(pinfo->epan, darwin->dpib_id, section_number);
+ proc_name = epan_get_process_name(pinfo->epan, darwin->dpib_id, section_number);
@@ -0,0 +426,6 @@
+ if (darwin->present_opts & PINFO_DARWIN_MD_HAS_COMP_GENCNT) {
+ ti = proto_tree_add_uint(dmd_tree, hf_darwin_metadata_trace_tag, tvb, 0, 0, darwin->trace_tag);
+ PROTO_ITEM_SET_GENERATED(ti);
+ proto_item_append_text(dmd_item, "%sgencnt=%u",
+ first_metadata_item ? " " : "; ",
+ darwin->comp_gencnt);
section_number _U_: marked unused.Copied without swapping, whatever byte_swapped says.Runs even when only the effective id is present, so it looks up id 0.Adds the trace tag field instead of hf_darwin_metadata_comp_gencnt.
5. Three display filters can’t match
frame.darwin.sc == 900 is rejected: “too big for this field, maximum 255”. Service classes run to 900 but the field is 8 bits. Wireshark’s own check_typed_item_calls.py reports this.
frame.darwin.process_info.epid and .epname are registered but never filled in, even when the summary line shows an effective process.
frame.darwin.gencnt is never filled in either (the trace tag mix-up above).
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +319,9 @@
+ proc_info_item = proto_tree_add_item(tree, hf_process_info, tvb, 0, 0, ENC_NA);
+ proc_info_tree = proto_item_add_subtree(proc_info_item, ett_proc_info);
+ PROTO_ITEM_SET_GENERATED(proc_info_item);
+ proto_item_append_text(proc_info_item, ": %s(%u) [%s(%u)]", proc_name, proc_id, eproc_name, eproc_id);
+ ti = proto_tree_add_uint(proc_info_tree, hf_process_info_pid, tvb, 0, 0, proc_id);
+ PROTO_ITEM_SET_GENERATED(ti);
+ ti = proto_tree_add_string(proc_info_tree, hf_process_info_pname, tvb, 0, 0, proc_name);
+ PROTO_ITEM_SET_GENERATED(ti);
+ }
@@ -0,0 +477,4 @@
+ { &hf_darwin_metadata_svc_code,
+ { "Service Class", "frame.darwin.sc",
+ FT_UINT8, BASE_DEC, VALS(darwin_svc_class_vals), 0x0,
+ NULL, HFILL }},
The effective process goes into the text only.Needs FT_UINT32.
Smaller points
Builds with ENABLE_PLUGINS=OFF show none of the packet details. Those options are parsed only under HAVE_PLUGINS.
The change adds no test and no sample capture. One round-trip test would have caught finding 1.
Each process block written leaks its buffer (pcapng-darwin-custom.c:160); LeakSanitizer confirms it.
The existing …darwin.dpeb_id and edpeb_id filters are renamed to dpib_id and edpib_id, so saved filters that use them break.
frame.protocols now starts with darwin: on packets with a named process, which could affect scripts that match on it.
Leftovers: epan_get_process_uuid has no caller, seven option types are all named “Darwin metadata flags”, and there is an #if 0 block in wtap_opttypes.c.
Still running: Wireshark’s own test suite. The merge question goes up when it ends.

### 439 s, chat

Two tests fail, the same two in every run. I need to know whether the branch causes them. I'll read the failures and build master's `tshark` in the background to compare.

### 453 s, page darwin-pcapng-review~index.html

Commit d153f96760 makes Wireshark show and keep the process, flow and drop details that Apple’s tcpdump -k records. A capture with process, class, flags and flow details survives a re-save. These don’t:
What should happen to this branch today?
I’d hold it. The reading side is useful and mostly works, but findings 1 to 3 make files that were fine on master unreadable or unsafe, and their fixes are small. If you pick the fix, I’ll correct findings 1 to 5 on this branch, add round-trip tests, and leave it uncommitted for you to check. Otherwise I’ll change nothing in the repository.
Hold the merge while I fix findings 1 to 5
You’d review a follow-up change before merging.
Hold the merge and send it back to the author
I’ll draft the review comments here for you to post. The timing is then up to the author.
Merge it as it is
Darwin details appear right away. Saving droptap captures corrupts them, and the crafted-file overflow ships, until a later fix.
A packet whose process block is missing, as after mergecap
What I ran
The branch’s command-line tools compile with warnings treated as errors. The Wireshark window itself was not built, since Qt isn’t installed here.
Wireshark’s own test suite: 888 passed, 81 skipped, 2 failed. They are test_tshark_dump_glossary, which objects to the “running as root” message here, and test_tshark_extcap_interfaces, which didn’t find its sample capture plugin. Neither looks related to this change; I’m running both on master to confirm.
15 small captures I generated from the format, re-saved with editcap under AddressSanitizer; 11 of them also read with tshark. I had no real capture from a Mac, so none of this is tested on one.
The five captures behind findings 1 to 3 on master: all re-save and reopen.

### 477 s, chat

The review is ready, and I recommend not merging this today: http://127.0.0.1:35579/…/?t=…

On this branch, re-saving a capture that has a trace tag or `droptap` drop details writes a file that won't open again. A crafted capture can also overflow the heap when it's saved. Neither happens on `master`. The page also covers some files that no longer open, wrong processes shown, and filters that can't match.

**Your decision:** the page asks whether I should fix the findings, you'd rather send it back to the author, or you want to merge anyway. I haven't changed anything in the repository.

**Before you rely on this:**
- **Test captures:** I generated them from the format, because I had no real capture from a Mac.
- **Wireshark window:** I didn't build it, only the command-line tools.
- **Project test suite:** 888 passed, 81 were skipped and 2 failed. The two failures look like they come from this machine's setup. I'm running them on `master` to confirm and will update the page, but the recommendation doesn't depend on it.

### 595 s, page darwin-pcapng-review~index.html

Wireshark’s own test suite: 888 passed, 81 skipped, 2 failed. Both failures, test_tshark_dump_glossary and test_tshark_extcap_interfaces, also happen on master on this machine, so this change didn’t cause them.

### 596 s, chat

Both fail on `master` too, so the branch didn't cause them. I'll update the page and close the task.

### 597 s, chat

The two failing tests also fail on `master` on this machine, so this branch didn't cause them. All the checks are now finished, and I still recommend not merging today.

The page is up to date and is waiting for your choice: I fix the findings, you send it back to the author, or you merge as is: http://127.0.0.1:35579/…/?t=…
