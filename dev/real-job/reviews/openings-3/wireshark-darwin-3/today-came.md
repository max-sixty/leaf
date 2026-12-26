### 10 s, chat

I'll read the page guidance and the core of the diff together.

### 41 s, chat

The diff already has several write-path suspects. Next I'll check the code around it and what's already built.

### 54 s, chat

A build already exists, so I can test directly. I'll check that it matches this branch, start an AddressSanitizer build of just the file-writing tools, and set up the page.

### 71 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Should Darwin metadata in pcapng merge today?
No verdict yet. You open a capture made with tcpdump -k on a Mac. Today Wireshark hides which process sent each packet. This change shows the process, flow, service class and drop reason on the frame, and keeps them when the file is saved again.
One commit, d153f96760, on review against master: 27 files, 1,717 lines added, 56 removed.
What the verdict waits for
Reading a Darwin capture, saving it, and reading it back
Malformed and big-endian files, with a memory checker
Files and plugins that use the same local codes for something else
The project's own capture-file tests
The change
Reading and writing the file format comes first, then the display code, then the plumbing.

### 75 s, ADDRESS

first on the terminal

### 88 s, chat

The read-through found strong suspects in how options are written. I'll put the change on the page now, then test each suspect.

### 97 s, page darwin-pcapng-review~index.html

Reading a Darwin capture, saving it, and reading it back: fails. With a trace tag, drop line or drop function on a packet, the saved file is corrupt and won’t open again.

### 108 s, chat

Page: http://127.0.0.1:44527/…/?t=…

### 122 s, page darwin-pcapng-review~index.html

Malformed and big-endian files, with a memory checker: fails. Saving a capture with an oversized process UUID writes past the end of a heap buffer, and big-endian values are read with their bytes reversed.

### 133 s, chat

A plugin that claims the Darwin block crashed the process. I need to know whether that's my test harness or the change itself.

### 152 s, page darwin-pcapng-review~index.html

Files and plugins that use the same local codes for something else: fails. A plugin that registers the Darwin block type crashes the program at startup.

### 209 s, page darwin-pcapng-review~index.html

Don’t merge this today: it can corrupt saved captures
Open a Mac capture from tcpdump -k in which the kernel recorded why it dropped a packet, then save it. With this change the saved file won’t open again. On master the same save works but leaves out the Darwin details. I also reproduced a memory overrun, a startup crash with some plugins, and files that master opens but this branch refuses.
Commit d153f96760 on review against master. 27 files, 1,717 lines added, 56 removed.
What should happen to this branch?
I’d hold it and fix the four blockers. Displaying the metadata mostly works, and the first two need about ten lines, which I’ve already tried in a scratch copy. If you pick the fixes, I’ll make them on review with a test for each and leave them uncommitted. If you pick the note, I’ll draft it here for you to send. I won’t merge until you confirm.
Hold it, and I fix the four blockers
The merge waits until you’ve seen the fixes. The wrong-value bugs further down stay for the author unless you ask for them too.
Hold it, and return it to the author
I draft a review note with every finding and how to reproduce it. The merge waits on them.
Merge it as it is
Mac users see process names now. Until a fix lands, saving can destroy the only copy of a capture if it overwrites the original.
Four blockers
1. Saving writes a corrupt file
This happens when a packet carries a trace tag, a drop line or a drop function name. Both editcap and tshark -w report success, and then the result can’t be read:
$ editcap trace.pcapng out.pcapng
$ tshark -r out.pcapng
tshark: The file "out.pcapng" appears to be damaged or corrupt.
(pcapng: Not enough data to handle option of length 112)
The 16-bit writer leaves out the two padding bytes that the block length counts. The size function returns the drop function name’s padding instead of its length.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +197,8 @@
+ if (!wtap_dump_file_write(wdh, &option_hdr, 4, err))
+ return false;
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
Two bytes written, no padding. The format needs each option to end on a 4-byte boundary.For “tcp_input” this returns 3, not 9. For an 8-letter name it returns 0, so the option isn’t counted at all.
2. A crafted capture overruns memory when saved
The buffer allows 16 bytes for a process UUID, but the copy uses whatever length the file gave. With a 400-byte UUID, the file’s own bytes land past the end of the heap buffer. The normal build finished without any error; the memory checker caught it:
ERROR: AddressSanitizer: heap-buffer-overflow
WRITE of size 400
#1 put_dpib_option pcapng-darwin-custom.c:101
Captures often come from strangers, so treat this as a security bug. It needs the user to save or convert the file; opening it isn’t enough.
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
Always reserves 16.Copies the length found in the file.
3. Plugins lose the codes they already use, or crash
The commit message says plugins get priority over Darwin for these “local use” codes. I registered a small test plugin on both versions:
The plugin registers
master
This branch
Block 0x80000001
Plugin is called
Aborts at startup: free(): invalid pointer
Packet option 32769
Plugin is called
Plugin is silently ignored
Removing the built-in handler makes the table free it, but it’s a static variable. For options, the first handler registered wins, and the built-in ones register before any plugin.
diff --git a/wiretap/pcapng.c b/wiretap/pcapng.c
--- a/wiretap/pcapng.c
+++ b/wiretap/pcapng.c
@@ -242,3 +250,11 @@ register_pcapng_block_type_information(pcapng_block_type_information_t* handler)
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
The table was created with g_free for its values, so this frees a static struct.
4. Some files that open today are refused
Other tools may use these codes with their own meaning. An 8-byte option 32769, or an empty 0x80000001 block, now stops the whole file with “appears to be damaged or corrupt”. master read both test files in full. An unexpected length should mean “not Darwin, skip it”. The checks are at pcapng-darwin-custom.c:419, pcapng-darwin-custom.c:439 and pcapng-darwin-custom.c:368.
Wrong values on screen
These don’t damage files, but they give the reader a wrong answer. The first can blame the wrong program for traffic.
Case
What you see
Cause
Two captures joined end to end; packet 2 belongs to curl(999)
Packet 2 is shown as Safari(501)
Process IDs restart in each section, but the lookup ignores the section: file_packet_provider.c:98
Packet names only an effective process, nsurlsessiond
Also shown as sent by Safari(501), the file’s first process
A missing ID is treated as 0: packet-darwin.c:288
Big-endian file, process ID 1
Process 16777216 not found; service class and flow ID also scrambled
The byte-order flag is ignored: pcapng-darwin-custom.c:426
Process record missing, as after every mergecap of Darwin files
pid: 4294967295, and three console warnings per lookup
“Not found” (-1) is printed as a PID: packet-darwin.c:332. The commit message does say merging isn’t supported.
Filter frame.darwin.sc == 900 (CTL)
Rejected: “too big for this field, maximum 255”
Declared 8-bit, but seven of its ten classes are above 255: packet-darwin.c:479
Filter on effective process ID or name
Never matches
The fields are declared but never added: packet-darwin.c:319
Packet with compression count 42
Shows “Trace Tag: 0”; the gencnt filter never matches
Copy-paste slip: packet-darwin.c:427
Trace tag 0x1234 with non-zero padding
0xffff1234
Reads 4 bytes of a 2-byte value: pcapng-darwin-custom.c:450
Smaller points
The change adds no tests or sample capture, which is why nothing caught the corrupt saves.
Every process block written leaks its buffer: pcapng-darwin-custom.c:160.
Existing filters ending darwin.dpeb_id and darwin.edpeb_id are renamed to dpib_id and edpib_id, so saved filters stop working. The commit message doesn’t mention it.
Seven packet options share the name darwin_md_flags, and a disabled #if 0 block is left in wtap_opttypes.c.
From reading only: Stratoshark isn’t connected to the process lookup (strato.c is unchanged), and builds without plugin support would skip the Darwin packet options.
What I ran
Works: process name and ID, flags, service class, flow ID and drop details display correctly for a normal little-endian file, and one without the three options in blocker 1 saves and reopens.
Passes: the project’s file-format, I/O, merge, text2pcap and display-filter tests: 576 passed, 38 skipped. The skips I could see were for Lua, which this build lacks. None of the tests covers Darwin data.
Limit: I built the captures by hand from the format in the code; I had no real tcpdump -k file. I didn’t build or open the Wireshark window or Stratoshark.
The scratch fix for blockers 1 and 2, and the leak
With it, all four corrupt cases and the 400-byte UUID save, reopen and keep their values, with no memory errors. It isn’t applied to your branch. Blockers 3 and 4 have no tried fix yet.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -41,7 +41,7 @@
size = (uint32_t)strlen(optval->stringval) & 0xffff;
break;
case(OPT_DPIB_UUID): /* dpib_process_uuid */
- size = 16;
+ size = (uint32_t)g_bytes_get_size(optval->byteval);
break;
default:
ws_warning("Unrecognized DPIB option code %u", option_code);
@@ -99,7 +99,7 @@
memcpy(*opt_ptrp, &option_hdr, 4);
*opt_ptrp += 4;
memcpy(*opt_ptrp, uuid_bytes, size);
- *opt_ptrp += size;
+ *opt_ptrp += size + WS_PADDING_TO_4(size);
break;
default:
break;
@@ -157,6 +157,7 @@
return false;
}
+ g_free(block_data);
return true;
}
@@ -200,7 +201,7 @@
if (!wtap_dump_file_write(wdh, &option_val, 2, err))
return false;
- return true;
+ return pcapng_write_padding(wdh, WS_PADDING_TO_4(2), err);
}
static bool
@@ -263,7 +264,7 @@
break;
/* String options */
case OPT_PKT_DARWIN_DROP_FUNC:
- return WS_PADDING_TO_4(strlen(optval->stringval));
+ return (uint32_t)strlen(optval->stringval);
break;
default:
break;
The whole change
File format first, then display, then plumbing.

### 212 s, chat

All checks are in, and the small fix works in the scratch copy. Writing the verdict and the evidence onto the page.

### 226 s, page darwin-pcapng-review~index.html



### 234 s, page darwin-pcapng-review~index.html

Open a Mac capture from tcpdump -k in which the kernel recorded the line or function that dropped a packet, then save it. With this change the saved file won’t open again. On master the same save works but leaves out the Darwin details. I also reproduced a memory overrun, a startup crash with some plugins, and files that master opens but this branch refuses.

### 238 s, chat

The lede is slightly off: a drop reason alone saves fine, and it's the drop location (line or function) that corrupts the file. I'll correct that and look at the diffs.

### 248 s, chat

Don't merge it today: saving some Mac captures with this change produces a file that won't open again. I reproduced that and three other blockers, plus several wrong values on screen. The evidence is on the review page: http://127.0.0.1:44527/…/?t=…

The page asks whether I should fix the four blockers (my recommendation), draft a note for the author, or have it merged as is. Small fixes for two of them already work in a scratch copy; your branch is unchanged.

The project's capture-file and filter tests pass, but none of them covers this feature. I tested with captures I built by hand, not a real `tcpdump -k` file, and didn't run the Wireshark window.
