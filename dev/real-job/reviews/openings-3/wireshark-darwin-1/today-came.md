### 18 s, chat

The shell moved to the plugin directory; I'll go back and read the diff.

### 48 s, chat

The build configures. I'll start compiling in the background and put the change on the page while it runs.

### 173 s, chat

The slow part was almost certainly my unneeded `git fsck`, which was holding up everything queued behind it. I'll stop that one process so the rest can continue.

### 202 s, chat

The branch build stopped on an error. I need to know whether the change caused it.

### 229 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Should the Darwin metadata change be merged?
No verdict yet. I have read the patch and am building it with a memory checker. The verdict waits for crafted captures run on this branch and on master, and for the project’s file-format, merge and dissection tests.
What it sets out to do
You open a capture made with tcpdump -k on a Mac. Today Wireshark drops what Apple recorded about each packet. With this change it shows the process that sent it, its flow and service class, and, for packets the kernel dropped, where and why. It also writes that data back when a capture is saved.
Apple stores this under “local use” numbers that any vendor may use, so other people’s captures can reach this code too.
Where to look first
pcapng-darwin-custom.c reads and writes the Apple data, from files that may be malformed.
packet-darwin.c displays it and defines the filter names.
file_packet_provider.c looks up the process for a packet.
The whole change
Commit d153f96760, 27 files.

### 236 s, ADDRESS

first on the terminal

### 252 s, chat

The change is up to read, no verdict yet: http://127.0.0.1:39299/…/?t=…

### 261 s, chat

The branch tools are built with the memory checker, so I'll run every crafted capture through them while master compiles.

### 275 s, page darwin-pcapng-review~index.html

No verdict yet. Crafted captures have already confirmed the faults below. The verdict waits for the same captures on master, and for the project’s file-format, merge and dissection tests.
Confirmed so far
Saving a crafted capture writes past the end of a heap buffer (AddressSanitizer stops editcap).
Saving a capture that has a kernel drop line, trace tag or most drop function names produces a file that Wireshark’s own tools refuse to open. editcap reports success.
A capture where another vendor uses the same local option number with a different length no longer opens.
Captures from the other byte order show wrong values for every Apple field.
In a capture with two sections, packets in the second are credited to a process from the first.

### 285 s, chat

Several real bugs confirmed, including a heap overflow and saved files that can't be reopened. I'll put those on the page now while the project's own tests and the merge and filter checks run.

### 337 s, chat

Master is built. Now the same captures on it.

### 415 s, chat

The branch has some test failures. I'll run just those tests on both builds at once to see whether the change causes them.

### 421 s, chat

The test paths lacked their `test/` prefix. Fixing that and rerunning on both.

### 540 s, chat

While that finishes, I'll write the findings with the lines that prove each one.

### 546 s, chat

Both reruns hit my 100-second limit without results. The full branch log should already say why each test failed.

### 559 s, chat

`pytest.ini` needs the xdist plugin I had switched off, and master has no `sharkd` yet. I'll build it and rerun, leaving the slow glossary test in its own process.

### 615 s, chat

While those run, I'll check the finished page's layout on a copy.

### 628 s, chat

The page is fine apart from one long filter name on phones. The test rerun is executing the whole suite, though, which explains the timeouts: `pytest.ini` must be adding paths of its own.

### 642 s, page darwin-pcapng-review~index.html

Don’t merge the Darwin metadata change today
Reading Apple’s per-packet data works for a simple capture from an ordinary Mac. Saving is unsafe: a crafted file overruns memory, and common Apple data produces a file that won’t reopen. The change also stops some captures opening that master opens.
What should happen to this branch?
I’d hold it and fix the three blockers first. Each fix is a few lines, in one new file. If you ask for fixes, I’ll make them with tests on a separate branch and leave them uncommitted for you to review. I expect that to take me under 15 minutes. Otherwise I’ll change no code.
Hold it, and I fix the blockers
Findings 1–3 get fixed and tested. Findings 4–7 stay open for you or the author. Merging today is still possible if you accept those.
Hold it, and send the findings to the author
I draft the review comment here for you to post. It won’t land today unless the author is quick.
Merge it as it is
Mac captures show process details at once. All seven findings reach everyone building from master, including the memory overrun.
The same captures on master and on this branch
Capture
Master
This branch
Simple tcpdump -k style: process, service class, flags, flow
Opens, details not shown
Details shown and saved
Process ID field of 4,000 bytes, then saved
Saves
Memory overrun
Kernel drop line or function, then saved
Saves without the details; reopens
Saved file is damaged
Another vendor’s 8-byte option 32769 on packet 2 of 3
All 3 packets
1 packet, then an error
Two Mac captures merged
Merges without the details
Every packet shows pid 4294967295
Fix before merging
1. Saving a crafted capture overruns memory
Someone sends you a capture whose process UUID is 4,000 bytes long instead of 16. It opens normally. When you save it, the buffer allows 16 bytes for the UUID but the copy uses the file’s own length. AddressSanitizer stopped both editcap and tshark -w here. The attacker controls the length and the bytes. The fix is to reject any UUID that isn’t 16 bytes when reading.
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
Space reserved: always 16.Bytes copied: whatever the file said.
2. Saved files with drop details or a trace tag won’t reopen
Take a packet dropped in tcp_input. editcap copies the capture and reports success, then tshark says the copy “appears to be damaged or corrupt”. Two separate size mistakes cause this, so the block’s stated length disagrees with its contents. Trace tags and drop lines always trigger it; function names do in most lengths I tried. The original file is intact unless it was overwritten.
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
@@ -0,0 +264,4 @@
+ /* String options */
+ case OPT_PKT_DARWIN_DROP_FUNC:
+ return WS_PADDING_TO_4(strlen(optval->stringval));
+ break;
Two bytes written, but the two padding bytes the format needs are missing.Returns the padding (0–3) instead of the length of the name.
3. Other vendors’ captures stop opening
These option numbers are reserved for anyone’s local use. If another tool wrote option 32769 with 8 bytes, master ignores it. This branch treats it as a damaged Apple field and stops reading the file there. An unexpected length should mean “not Apple’s, skip it”.
The commit message says plugins get first claim on these numbers. From reading the code, that holds for the process block but not for packet options: the Apple handlers register first, and register_pcapng_option_handler silently ignores a second registration. I didn’t test that with a plugin.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +419,6 @@
+ if (option_length != 4) {
+ *err = WTAP_ERR_BAD_FILE;
+ *err_info = ws_strdup_printf("pcapng: Darwin option 0x%hx length expected %u, actual %u",
+ (uint16_t)option_code, 4, option_length);
+ return false;
+ }
A wrong length is a fatal error for the whole file.
Wrong or missing results
4. Merging captures loses every process
mergecap keeps each packet’s reference to a process but drops the process list. Both packets in my merged file showed pid 4294967295. The merge code carries name and decryption records across but wasn’t taught about these. Merged references also need renumbering, since each file starts from 0.
5. The second section’s packets are credited to the wrong process
Process numbers restart in each section of a file. The lookup receives the section and ignores it. In my two-section capture, a packet from mDNSResponder (77) was shown as curl (501), with no warning.
diff --git a/file_packet_provider.c b/file_packet_provider.c
new file mode 100644
--- /dev/null
+++ b/file_packet_provider.c
@@ -0,0 +97,2 @@
+static bool
+cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
@@ -0,0 +114,6 @@
+ if (info->dpibs->len dpibs->len);
+ goto out;
+ }
+
+ res = g_array_index(info->dpibs, wtap_block_t, dpib_id);
_U_ marks the section number as unused.
6. Captures from the other byte order show wrong values
Each field reader is told when to swap bytes and none does. In a big-endian file, drop line 99 became 25344 and the process wasn’t found. Current Macs are little-endian, so this affects old captures and big-endian computers. The two-byte readers also copy four bytes, so non-zero padding corrupts the value.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +450,2 @@
+ memcpy(&uint32, option_content, sizeof(uint32_t));
+ wtap_block_add_uint32_option(block, option_code, uint32);
@@ -0,0 +457,7 @@
+static bool
+pcapng_parse_darwin_legacy_dpib_id(wtap_block_t block, bool byte_swapped _U_,
+ unsigned option_length, const uint8_t* option_content,
+ int* err, char** err_info)
+{
+ return pcapng_parse_darwin_legacy_uint32(block, OPT_PKT_DARWIN_PIB_ID, option_length, option_content, err, err_info);
+}
Four bytes copied from a two-byte field.The swap flag is ignored.
7. Several new filters can’t match
Filter
What happens
frame.darwin.process_info.epid, .epname
Never match: the effective process is only added as text
frame.darwin.gencnt
Never matches: the value is filed as a trace tag of 0
frame.darwin.sc == 700
Refused as over 255, though service classes go up to 900; == "VI" works
frame.darwin.process_info.pid
Misses processes that have no name, which the code says is normal
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
new file mode 100644
--- /dev/null
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +426,6 @@
+ if (darwin->present_opts & PINFO_DARWIN_MD_HAS_COMP_GENCNT) {
+ ti = proto_tree_add_uint(dmd_tree, hf_darwin_metadata_trace_tag, tvb, 0, 0, darwin->trace_tag);
+ PROTO_ITEM_SET_GENERATED(ti);
+ proto_item_append_text(dmd_item, "%sgencnt=%u",
+ first_metadata_item ? " " : "; ",
+ darwin->comp_gencnt);
@@ -0,0 +477,3 @@
+ { &hf_darwin_metadata_svc_code,
+ { "Service Class", "frame.darwin.sc",
+ FT_UINT8, BASE_DEC, VALS(darwin_svc_class_vals), 0x0,
Uses the trace tag field and value.Eight bits is too small.
Smaller points
The change adds no tests or sample capture. A save-and-reopen test would have caught finding 2.
Each process block written leaks its buffer, and an unrecognised option in a process block leaks an error message and skips the block’s remaining options.
A packet that refers to a missing process prints three warnings each time it is displayed.
The filters pcapng.options.option.data.packet.darwin.dpeb_id and edpeb_id are renamed to dpib_id and edpib_id, so saved filters using them break.
What I ran
I ran the project’s own test suite on this branch: 774 passed, 186 were skipped and 11 failed. The same 11 fail on master, so they don’t count against the change. None of the tests uses Apple’s data, so the passes say nothing about the findings above.
The skipped tests include those for live capture and the Wireshark window, which I turned off. I built both versions without treating warnings as errors in except.c and proto.c, two files the change doesn’t touch, because the compiler here rejects them.
I wrote all the captures by hand from the patch’s own description of the format. I had no real tcpdump -k file, and I didn’t build or open the Wireshark window. Both versions were debug builds with AddressSanitizer.
Commit d153f96760 against master, 27 files.

### 645 s, chat

All 11 appear to fail on master too. I'll confirm the lists match, then publish.

### 649 s, chat

I recommend not merging today: saving a crafted capture overruns memory, and saving ordinary Apple drop details produces a file that won't reopen. The branch also refuses some other vendors' captures that master opens. The review, with the lines behind each finding, is here: http://127.0.0.1:39299/…/?t=…

The page asks whether I should fix those three blockers, draft a note to the author, or leave you to merge as is. The project's tests show no new failures (the same 11 fail on master), but none of them covers Apple data. I used handmade captures, not a real `tcpdump -k` file, and didn't try the Wireshark window.
