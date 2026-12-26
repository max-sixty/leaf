### 68 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Branch review, one commit d153f96760 on top of master · 27 files, +1717 −56
Should the Darwin metadata change merge?
No verdict yet. I am reading the code and running captures through the branch's build. Results appear here as they land.
What the change sets out to do
You open a capture made on a Mac with tcpdump -k. Today Wireshark drops the process, flow and kernel-drop details stored with each packet. After this change the Frame section shows them, they can be filtered on as frame.darwin.*, and they are written back when the capture is saved.
What the verdict waits for
Does it show the right process and metadata for each packet?
Does a capture survive being saved and reopened?
Does it stay safe on a malformed file?
Other byte order, several sections, merged files
The project's existing capture tests
The change
Start with the file reader and writer, then the display code and the process lookup. The rest is mostly wiring and renames.

### 71 s, chat

The branch is already built, so I can test real captures against it. First I'm putting the diff on a Leaf page so you can start reading; no verdict yet.

### 73 s, ADDRESS

first on the terminal

### 98 s, chat

Diff is up, no verdict yet: http://127.0.0.1:32947/…/?t=…

### 110 s, page darwin-pcapng-review~index.html

No verdict yet, but two serious faults are confirmed. Saving a capture that carries a kernel-drop function name, drop line or trace tag produces a file Wireshark cannot reopen. A malformed process record makes editcap write past its buffer and crash. I am still comparing with master and running the project tests.
Does a capture survive being saved and reopened? No
Does it stay safe on a malformed file? No

### 202 s, page darwin-pcapng-review~index.html

Don't merge the Darwin metadata change yet
Take a Mac capture in which the kernel recorded the function that dropped a packet. Open it on this branch and the details show. Save it, and the new file can't be reopened. On master the same save drops the details but leaves a good file. A malformed capture can also make the save write past its memory. Both are small fixes, which I tried on a copy.
What should happen to this branch today?
I'd fix the two file-writing faults before merging. The other problems show wrong or missing details but don't damage files. Once you pick a fix, I'll make it on review with a regression test and leave it uncommitted. I won't merge anything on this answer.
Saving with editcap
master
This branch
With my trial fix
Drop function, drop line or trace tag present
Reopens, details lost
Can't be reopened
Reopens, details kept
Oversized process UUID
Saves normally
Crashes, memory overwritten
Saves, bad UUID left out
Merge as it stands
The new details ship today, along with unreadable saves and the memory overwrite.
Fix the two writing faults first
About ten lines in one file. Findings 3 to 8 stay open for a follow-up.
Fix all eight findings first
Also corrects process names in multi-section files, byte order and the filters. A larger change, touching how processes are looked up.
Send it back to the author
I change no code and draft the review comments for you. It won't merge today unless they reply today.
Fix before merging
1. Saving a capture with drop details or a trace tag makes it unreadable
The writer states a size for each packet block, then writes a different number of bytes. For the drop function it counts only the padding, not the name. For the two 16-bit values it leaves out the two padding bytes. The save reports success, so the user finds out later.
$ tshark -r func.pcapng -w out.pcapng (exit 0)
$ tshark -r out.pcapng
tshark: The file "out.pcapng" appears to be damaged or corrupt.
(pcapng: Not enough data to handle option of length 9)
The drop-function, drop-line and trace-tag files each fail this way, with both tshark -w and editcap. A file with only process, service class, flags, flow and generation options saves correctly.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -195,0 +196,9 @@
+
+ if (!wtap_dump_file_write(wdh, &option_hdr, 4, err))
+ return false;
+
+ if (!wtap_dump_file_write(wdh, &option_val, 2, err))
+ return false;
+
+ return true;
+}
@@ -258,0 +259,9 @@
+ /* 16-bit options (independent of DPIBs) */
+ case OPT_PKT_DARWIN_DROP_LINE:
+ case OPT_PKT_DARWIN_TRACE_TAG:
+ return 2;
+ break;
+ /* String options */
+ case OPT_PKT_DARWIN_DROP_FUNC:
+ return WS_PADDING_TO_4(strlen(optval->stringval));
+ break;
Writes 2 bytes; the block size allowed for 4.Returns 0 to 3, where the length of the name is needed.
2. A malformed process record overwrites memory on save
The reader accepts a process UUID of any length. The writer reserves 16 bytes and copies however many were in the file. A capture with a 40,000-byte UUID aborts editcap, and valgrind reports writes beyond the 48-byte buffer. The file's sender controls both the length and the bytes, so treat it as a security bug. Saving triggers it; opening the file does not.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -42,0 +43,3 @@
+ case(OPT_DPIB_UUID): /* dpib_process_uuid */
+ size = 16;
+ break;
@@ -91,0 +92,12 @@
+ }
+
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
Always reserves 16.Copies the length found in the file.
The trial fix for both, built and tested on a copy
All eight option sets I tried saved and reopened with the right packet count, and valgrind was clean on the oversized UUID. It is not applied to your branch.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
--- a/wiretap/pcapng-darwin-custom.c
+++ b/wiretap/pcapng-darwin-custom.c
@@ -41,7 +41,7 @@
size = (uint32_t)strlen(optval->stringval) & 0xffff;
break;
case(OPT_DPIB_UUID): /* dpib_process_uuid */
- size = 16;
+ size = g_bytes_get_size(optval->byteval) == 16 ? 16 : 0;
break;
default:
ws_warning("Unrecognized DPIB option code %u", option_code);
@@ -94,6 +94,8 @@
break;
case OPT_DPIB_UUID:
uuid_bytes = g_bytes_get_data(optval->byteval, &size);
+ if (size != 16)
+ return true;
option_hdr.type = (uint16_t)option_code;
option_hdr.value_length = (uint16_t)size;
memcpy(*opt_ptrp, &option_hdr, 4);
@@ -200,7 +202,7 @@
if (!wtap_dump_file_write(wdh, &option_val, 2, err))
return false;
- return true;
+ return pcapng_write_padding(wdh, WS_PADDING_TO_4(2), err);
}
static bool
@@ -263,7 +265,10 @@
break;
/* String options */
case OPT_PKT_DARWIN_DROP_FUNC:
- return WS_PADDING_TO_4(strlen(optval->stringval));
+ {
+ size_t len = strlen(optval->stringval);
+ return len > 65535 ? 0 : (uint32_t)len;
+ }
break;
default:
break;
Wrong or missing details
3. Packets in a second section get the first section's process
Process numbers restart in each section, as the change's own comments say, but the lookup ignores the section. In a two-section file, a packet belonging to second(777) was shown as first(100). Nothing warns the user.
diff --git a/file_packet_provider.c b/file_packet_provider.c
--- a/file_packet_provider.c
+++ b/file_packet_provider.c
@@ -96,0 +97,3 @@
+static bool
+cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
+{
@@ -113,0 +114,7 @@
+ if (info->dpibs->len dpibs->len);
+ goto out;
+ }
+
+ res = g_array_index(info->dpibs, wtap_block_t, dpib_id);
+ if (res == NULL) {
The section number is received and unused.
4. Captures in the other byte order show garbage
None of the numeric options are swapped. In a big-endian file read on this machine, service class 900 became 2214789120 and the effective process was not found. Separately, the 16-bit reader copies four bytes (pcapng-darwin-custom.c:450), so non-zero padding turned trace tag 0x1234 into 0xffff1234.
5. The compression generation count shows the trace tag
With a count of 55, the summary says gencnt=55 but the field below it reads “Trace Tag: 0x00000000”. Filtering on frame.darwin.gencnt never matches.
diff --git a/epan/dissectors/packet-darwin.c b/epan/dissectors/packet-darwin.c
--- a/epan/dissectors/packet-darwin.c
+++ b/epan/dissectors/packet-darwin.c
@@ -425,0 +426,8 @@
+ if (darwin->present_opts & PINFO_DARWIN_MD_HAS_COMP_GENCNT) {
+ ti = proto_tree_add_uint(dmd_tree, hf_darwin_metadata_trace_tag, tvb, 0, 0, darwin->trace_tag);
+ PROTO_ITEM_SET_GENERATED(ti);
+ proto_item_append_text(dmd_item, "%sgencnt=%u",
+ first_metadata_item ? " " : "; ",
+ darwin->comp_gencnt);
+ first_metadata_item = false;
+ }
Should add the generation-count field and value.
6. Three filters can't work
frame.darwin.sc == 900 is refused as “too big for this field, maximum 255”, though 900 is the CTL class: the field is declared 8-bit (packet-darwin.c:479). That rules out every class above BK. The effective process filters, process_info.epid and epname, are registered but never filled in. The project's own checkfiltername.pl flags the first.
7. Merging captures strips the processes but keeps the references
After mergecap, packets point at process records that weren't copied. They display as pid: 4294967295, with several warnings per packet. On master the references were dropped too.
8. Plugins don't get priority for packet options
The commit message says plugins come first for these “local” codes. That holds for the process block. For the packet options, the built-in handler registers first and a later one is silently ignored. My test plugin received 0 calls for option 32769, and 1 for an unclaimed code. An existing plugin using these codes would stop working.
Smaller points
Each process record written leaks its buffer: the success path has no g_free (pcapng-darwin-custom.c:160).
A packet with only an effective process is also credited to process record 0.
A process without a name shows its pid in text, but adds no field to filter on.
frame.protocols now starts darwin:eth:… for these packets, which could affect scripts that match on it.
pcapng…darwin.dpeb_id and edpeb_id are renamed to dpib_id and edpib_id, so saved filters using them break.
Seven option descriptions are copies of “Darwin metadata flags”, and an #if 0 block is left in wtap_opttypes.c.
The change adds no tests or sample capture. One save-and-reopen test would have caught finding 1.
What I tested
Reading works for ordinary single-section, little-endian files: process, flags, flow, trace tag and drop details all displayed correctly. I used captures I generated from the format in the code, not a real tcpdump -k file, and did not run the Wireshark GUI.
In six of the project's test suites, 118 tests passed, 17 were skipped and 11 failed. None of the failures points at this change. Nine need test programs that aren't in this build, and one objects to the “running as root” message. The last didn't find its sample capture interface; I think that is also this environment, but I did not run it on master.
The whole change

### 217 s, page darwin-pcapng-review~index.html

All eight test captures saved and reopened with the right packet count, and valgrind was clean on the oversized UUID. It is not applied to your branch.
Six option descriptions are copies of “Darwin metadata flags”, and an #if 0 block is left in wtap_opttypes.c.

### 219 s, chat

Testing is finished: my verdict is not to merge yet. I'm giving the finished page a last look before handing it over.

### 223 s, chat

Don't merge this yet. Reading ordinary captures works, but saving has two serious faults that `master` doesn't have:

- **Unreadable saves:** if a capture contains a kernel-drop function name, drop line or trace tag, the saved file can't be reopened, even though the save reports success.
- **Memory overwrite:** a malformed capture makes the save write past its buffer, which crashed `editcap`. The contents come from the file, so treat it as a security bug.

About ten lines in one file fixed both when I tried it on a copy. Nothing on your branch has changed.

The review is here: http://127.0.0.1:32947/…/?t=…

The page also covers six less serious findings, such as the wrong process shown in multi-section files. It asks what to do with the branch today, and I recommend fixing the two saving faults first. Once you pick a fix, I'll make it with a regression test and leave it uncommitted.

I tested with captures I generated, not a real `tcpdump -k` file, and I didn't run the Wireshark GUI. In the six project test suites I ran, 118 tests passed and 11 failed. Ten of those failures come from this build or from running as root. The other, a capture-interface test, looks like the same kind of problem, but I didn't check it against `master`.
