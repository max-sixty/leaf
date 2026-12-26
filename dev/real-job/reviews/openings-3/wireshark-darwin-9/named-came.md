### 38 s, chat

The diff already shows several things to test. I'll start a build in the background, then put the change on a page before I test anything.

### 65 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Should the Darwin pcapng branch merge into master?
No verdict yet. The change is below to read while I build it and run captures through it.
What the change does
On a Mac, tcpdump -k records which process sent each packet. Today Wireshark drops that when it opens the file. With this branch (one commit, d153f96760) the packet's Frame section shows the process, service class, flow id, flags and any kernel drop reason, all filterable under frame.darwin, and saving the capture is meant to keep them.
What the verdict waits for
Reading synthetic Darwin captures, little-endian and big-endian, in tshark
Saving and merging them with editcap and mergecap, including malformed input under AddressSanitizer
Wireshark's own test suite
The whole patch
The risk is in wiretap/pcapng-darwin-custom.c, which reads and writes the file format, then epan/dissectors/packet-darwin.c, which displays it.

### 74 s, ADDRESS

first on the terminal

### 96 s, chat

The change is up to read, no verdict yet: http://127.0.0.1:41351/…/?t=…

### 127 s, chat

Saving corrupts files. I'll isolate each cause, compare with master and start the test suite.

### 177 s, page darwin-pcapng-review~index.html

No verdict yet. One serious fault is confirmed so far: saving a Darwin capture that carries a trace tag, a drop line or a drop function writes a file Wireshark then refuses to open. More checks are running.
Done, faults found: reading synthetic Darwin captures, little-endian and big-endian, in tshark

### 253 s, chat

My guess about the extcap failure was wrong. I'll find the real cause before I call it unrelated.

### 256 s, page darwin-pcapng-review~index.html

Don’t merge the Darwin pcapng branch yet
Reading an ordinary Mac capture works. But saving one can produce a file Wireshark can’t reopen, a crafted capture overwrites memory when saved, and some non-Mac captures that open on master stop opening. I confirmed each by running it.
What should happen to the branch today?
I recommend fixing it first: the faults are in the new code and most are a few lines each. If you pick that, I’ll fix faults 1–5 with regression tests and leave the result uncommitted on review for you to read. The other two picks change nothing in the repository from my side.
What someone does
master
This branch
Opens a tcpdump -k capture
Packets only, no process info
Process, flow and drop details shown
Saves it, with a trace tag or drop location in it
Readable file, Darwin details dropped
File won’t reopen
Saves a crafted capture
Not affected: no such code
Heap overflow; editcap aborts
Opens a capture where another vendor used option 32769
Opens
“Damaged or corrupt”
Merge it as it is
Mac users get the new details today. The three failures in the table reach everyone who builds master.
Hold it while I fix faults 1–5
Nothing merges until you have read the fixes. The author’s design stays; the patch grows by the fixes and tests.
Send it back to the author
The findings below are ready to pass on. Timing then depends on them; I won’t contact anyone.
Fix before merging
I had no real tcpdump -k capture, so these results come from small captures I generated to the layout the branch documents.
1. Saving writes a file that can’t be reopened
Open a capture whose packet has a trace tag, drop line or drop function, save it from tshark or editcap, and the save reports success. Opening the result fails. Each of the three breaks it alone; captures with only the 32-bit options survive.
$ editcap i_func.pcapng out.pcapng # exit 0
$ tshark -r out.pcapng
tshark: The file "out.pcapng" appears to be damaged or corrupt.
(pcapng: Not enough data to handle option of length 9)
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +196,8 @@
+
+ if (!wtap_dump_file_write(wdh, &option_hdr, 4, err))
+ return false;
+
+ if (!wtap_dump_file_write(wdh, &option_val, 2, err))
+ return false;
+
+ return true;
@@ -0,0 +265,3 @@
+ case OPT_PKT_DARWIN_DROP_FUNC:
+ return WS_PADDING_TO_4(strlen(optval->stringval));
+ break;
Writes 2 bytes and no padding. Every pcapng option must end on a 4-byte boundary, so the next one is read from the wrong place.Returns only the padding (0–3), not the name’s length plus padding, so the block’s stated length is too short.
2. A crafted capture overflows the heap when saved
A process block with a 4,000-byte UUID opens normally. Saving it writes 4,000 bytes into a 48-byte buffer, with contents the file’s author chose. This is a security fault, since people routinely open and re-save captures from others.
AddressSanitizer: heap-buffer-overflow WRITE of size 4000
put_dpib_option wiretap/pcapng-darwin-custom.c:101
0 bytes after 48-byte region
Ordinary build: free(): corrupted unsorted chunks, Aborted
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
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
The buffer always allows 16 bytes for a UUID.This copies however many bytes the file said the UUID had.
3. Other vendors’ captures stop opening, and plugins can’t prevent it
Option codes from 32768 up are for anyone’s local use. A capture with 14 bytes of vendor data under 32769 opens on master; here capinfos stops after 0 packets.
(pcapng: Darwin option 0x8001 length expected 4, actual 14)
The commit message says plugins get first claim on these codes. For packet options they don’t: the Darwin handlers register before plugins load, and register_pcapng_option_handler silently ignores a second registration. I registered a third-party handler for 32769 and it was never called; for an unclaimed code, 32868, it was.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +414,11 @@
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
A different length is treated as file damage, not as someone else’s option.
4. Packets are attributed to the wrong process
Three cases show wrong values, two of them with no warning:
Capture
Should show
Shows
Two sections, packet in the second
mDNSResponder (88)
curl (501), from section one
Packet with only an effective process
mDNSResponder (88)
curl (501) as the process
Opposite byte order to the reader
Service class 800, line 1234
537067520, line 53764; process lookup fails with warnings
diff --git a/file_packet_provider.c b/file_packet_provider.c
--- a/file_packet_provider.c
+++ b/file_packet_provider.c
@@ -96,0 +97,3 @@
+static bool
+cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
+{
section_number is accepted and ignored; ids restart at 0 in each section.
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
--- a/epan/dissectors/packet-darwin.c
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +288,2 @@
+ proc_id = epan_get_process_id(pinfo->epan, darwin->dpib_id, section_number);
+ proc_name = epan_get_process_name(pinfo->epan, darwin->dpib_id, section_number);
Runs even when only the effective id is present. dpib_id is then 0, which is a real process.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +426,2 @@
+ memcpy(&uint32, option_content, sizeof(uint32_t));
+ wtap_block_add_uint32_option(block, option_code, uint32);
Copied as is. The callers receive byte_swapped and mark it unused.
5. Merging captures loses every process
mergecap on two Darwin captures drops the process blocks but keeps each packet’s reference to them. The merged file opens, shows no process for any packet and prints warnings. wiretap/merge.c has no handling for the new blocks. The ids also need renumbering, or packets from the second file would point at the first file’s processes.
Smaller faults
Nine that can follow separately
The compression generation count is never filterable: its row shows the trace tag a second time. frame.darwin.gencnt == 42 matches nothing on a packet whose value is 42.
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
--- a/epan/dissectors/packet-darwin.c
+++ b/epan/dissectors/packet-darwin.c
@@ -0,0 +426,2 @@
+ if (darwin->present_opts & PINFO_DARWIN_MD_HAS_COMP_GENCNT) {
+ ti = proto_tree_add_uint(dmd_tree, hf_darwin_metadata_trace_tag, tvb, 0, 0, darwin->trace_tag);
Should be the generation-count field and comp_gencnt.
frame.darwin.process_info.epid and .epname are registered but never filled in, so filters on the effective process never match.
One unknown option in a process block discards the options after it, including the name, despite the comment at pcapng-darwin-custom.c:403 saying it should not. The error is ignored and its message leaks.
Every process block written leaks its buffer (pcapng-darwin-custom.c:160 returns without freeing it).
16-bit options are read as 4 bytes, so non-zero padding shows up in the value: tag 7 read as 0xbeef0007.
A process with no recorded name appears only in the frame’s title line; its pid can’t be filtered.
The “dropped” subtree’s expansion state is never registered (ett_darwin_metadata_dropped). Found by reading; I didn’t build the GUI.
Existing filters containing dpeb_id or edpeb_id are renamed to dpib with no alias, so saved ones stop working. Also from reading.
Leftovers: seven option types all named “Darwin metadata flags”, an #if 0 block for names that no longer exist, and two unused structs.
What I ran
Wireshark test suite, branch build
879 passed, 90 skipped, 2 failed. Neither failure comes from the branch: one test rejects the warning tshark prints when run as root, and the other needs a custom extcap folder, which Wireshark ignores for root. I ran everything as root.
New tests in the branch
None, and no sample capture, so the suite says nothing about this feature
Generated captures
Read, saved and merged with the branch build; the save and open cases repeated on a master build
AddressSanitizer
editcap only
Not run
The Wireshark GUI, macOS, live capture, a real tcpdump -k file
One commit, d153f96760, 27 files.

### 265 s, chat

Confirmed: that code ignores the override for root (`ruid == 0`), so both failures come from my environment. I'll look at the page itself next.

### 268 s, chat

I recommend not merging this today. Saving some Darwin captures produces files Wireshark can't reopen, a crafted capture overflows the heap when saved, and some non-Mac captures that open on `master` no longer open.

The evidence for these, two more faults to fix before merging and nine smaller ones are on the review page: http://127.0.0.1:41351/…/?t=…

The page asks whether to merge as it is, hold it while I fix the five main faults, or send it back to the author. Nothing in the repository has changed.

I tested with captures I generated, not a real `tcpdump -k` file, and didn't run the GUI or macOS. Wireshark's test suite had two failures, both because I ran it as root, but it has no tests for this feature.
