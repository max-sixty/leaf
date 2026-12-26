### 11 s, chat

I'll hand the review to a subagent now and put the change itself on a page while it runs.

### 41 s, page pcapng-darwin-review~index.html

Darwin pcapng review
Merge the Darwin metadata change?
Commit d153f96760 on review, against master at 1e36796e35. 27 files, 1,717 lines added, 56 removed.
No verdict yet. The review is running. Its verdict and findings will appear here.
What the change sets out to do
On a Mac, tcpdump -k notes which process sent each packet, and why the kernel dropped one. Open that capture in Wireshark today and the packets appear without any of it. With this change the packet's Frame section names the process and lists the metadata, and saving the file is meant to keep both.
Step
What is added
Where
Read the file
Process blocks (type 0x80000001) go into a list for the file. Ten packet options, 32769 to 32778, are parsed; some point into that list.
pcapng-darwin-custom.c
Look up the process
The dissector asks the open file for a process's ID, name or UUID by list position.
file_packet_provider.c
Show it
New frame.darwin.* fields that can be filtered on.
packet-darwin.c
Save the file
Process blocks and packet options are written back out. The commit says merging files is not supported.
pcapng.c
These block and option codes are reserved for local use, so a third-party plugin may already use them. The change lets a plugin replace the Darwin block reader, and treats the codes as Darwin's otherwise.
It also renames two existing display filters: …darwin.dpeb_id becomes dpib_id, and edpeb_id becomes edpib_id.
The whole patch
Ordered by the path above: reading and writing first, then lookup, display, and the one-line hookups.

### 54 s, ADDRESS

first on the terminal

### 54 s, chat

The change and its full diff are on a page now: http://127.0.0.1:39781/…/?t=…

I have no verdict yet. The review is still running, and I'll add its verdict and findings to the page when it finishes.

### 576 s, page pcapng-darwin-review~index.html

Don’t merge the Darwin metadata change yet
Reading an ordinary tcpdump -k capture mostly works. Saving one can produce a file that no longer opens, and some captures that open on master stop opening. Six faults should be fixed first.
What should happen to this change today?
Saving a capture can corrupt it
A crafted capture overflows memory when it is saved
Some files that open today stop opening
Plugins that use these packet options stop working
Packets can be credited to the wrong process
Big-endian captures show wrong values
I’d fix it here: each fault has a contained fix, and all six reproduce, so each can be tested. Removing the saving code instead would only clear the first two. Whichever you pick, I won’t push or post anything.
Merge it as it stands
I merge review into your local master. Mac users see process names now, and anyone saving those captures risks the faults above.
Send it back to its author
I write the findings up as review comments for you to post. master stays as it is until a new version arrives.
Fix the six here first
I fix them on review with a test for each, leave the work uncommitted, and ask you again about merging. The branch then differs from the author’s version.
The six to fix before merging
Each was reproduced by running this branch, and the comparisons with master by running that too, on small captures made for the purpose.
1. Saving a capture can corrupt it
You open a capture that has a trace tag or a drop line on a packet and save a copy. The command exits 0, but the copy can't be read back. master drops the Darwin data and writes a readable file.
$ editcap tag.pcapng out.pcapng; echo $?
0
$ capinfos -c out.pcapng
appears to be damaged or corrupt.
(pcapng: Not enough data to handle option of length 96)
Two sizes are wrong. The 16-bit options are written without their 2 bytes of padding, though the block length counts them. The drop function's size is computed as its padding (0 to 3 bytes) instead of its length. So tcp_drop_x corrupts the file, and tcp_drop, alone on a packet, disappears without a message.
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
Writes 2 bytes and returns. Options must end on a 4-byte boundary.Returns the padding, not the length.
Fix: Pad the 16-bit options, return strlen for the name, and add a test that saves and rereads every option.
2. A crafted capture overflows memory when it is saved
Someone sends you a capture whose process UUID is 4,000 bytes long instead of 16. Saving it with editcap or tshark -w writes past the end of a heap buffer.
ERROR: AddressSanitizer: heap-buffer-overflow
WRITE of size 4000
#2 put_dpib_option wiretap/pcapng-darwin-custom.c:101
The buffer is sized for 16 bytes, the copy uses the length from the file, and the reader never checks it.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +43,3 @@
+ case(OPT_DPIB_UUID): /* dpib_process_uuid */
+ size = 16;
+ break;
@@ -0,0 +95,8 @@
+ case OPT_DPIB_UUID:
+ uuid_bytes = g_bytes_get_data(optval->byteval, &size);
+ option_hdr.type = (uint16_t)option_code;
+ option_hdr.value_length = (uint16_t)size;
+ memcpy(*opt_ptrp, &option_hdr, 4);
+ *opt_ptrp += 4;
+ memcpy(*opt_ptrp, uuid_bytes, size);
+ *opt_ptrp += size;
Always reserves 16.Copies whatever length the file gave.
Fix: Refuse a UUID that isn’t 16 bytes when reading, and size the buffer from the real length when writing.
3. Some files that open today stop opening
These codes are free for anyone's local use. A capture where another tool put 8 bytes in option 32774 reads all 3 packets on master. On this branch it stops after 1, with “Darwin option 0x8006 length expected 2, actual 8”. An empty block of type 0x80000001 stops the whole file from opening (pcapng-darwin-custom.c:368).
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +439,6 @@
+ if (option_length != 2) {
+ *err = WTAP_ERR_BAD_FILE;
+ *err_info = ws_strdup_printf("pcapng: Darwin option 0x%hx length expected %u, actual %u",
+ (uint16_t)option_code, 2, option_length);
+ return false;
+ }
Ends the read of the whole file.
Fix: Treat content that doesn’t fit Darwin’s format as someone else’s and skip it.
4. Plugins that use these packet options stop working
The commit message says plugins get priority. That holds for the process block but not for the ten packet options. The Darwin handlers register first, and register_pcapng_option_handler silently ignores a second handler for the same code (wiretap/pcapng.c, “No. XXX - report this”).
A test program that registered its own handler for 32774 was called on master. On this branch it was never called, and the read failed as in the finding above.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +567,16 @@
+ (void *)&dpib_uuid);
+ }
+
+ register_pcapng_block_type_information(&LEGACY);
+
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_PIB_ID, pcapng_parse_darwin_legacy_dpib_id, NULL, NULL);
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_SVC_CODE, pcapng_parse_darwin_legacy_svc_code, NULL, NULL);
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_EFFECTIVE_PIB_ID, pcapng_parse_darwin_legacy_effective_dpib_id, NULL, NULL);
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_MD_FLAGS, pcapng_parse_darwin_legacy_md_flags, NULL, NULL);
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_FLOW_ID, pcapng_parse_darwin_legacy_flow_id, NULL, NULL);
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_TRACE_TAG, pcapng_parse_darwin_legacy_trace_tag, NULL, NULL);
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_DROP_REASON, pcapng_parse_darwin_legacy_drop_reason, NULL, NULL);
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_DROP_LINE, pcapng_parse_darwin_legacy_drop_line, NULL, NULL);
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_COMP_GENCNT, pcapng_parse_darwin_legacy_comp_gencnt, NULL, NULL);
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_DROP_FUNC, pcapng_parse_darwin_legacy_drop_func, NULL, NULL);
+}
Takes 32774 before any plugin loads.
Fix: Let a later registration replace a Darwin default, as the block type already does.
5. Packets can be credited to the wrong process
Process numbers restart at 0 in each section of a capture. In a file whose first section has curl (100) and whose second has second (777), the packet from second shows as curl(100). Saving with tshark -w keeps the wrong name. This needs a file with several sections, such as two captures joined end to end.
diff --git a/file_packet_provider.c b/file_packet_provider.c
--- a/file_packet_provider.c
+++ b/file_packet_provider.c
@@ -94,0 +98,1 @@
+cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
@@ -94,0 +114,6 @@
+ if (info->dpibs->len dpibs->len);
+ goto out;
+ }
+
+ res = g_array_index(info->dpibs, wtap_block_t, dpib_id);
The section number is passed in and never used.Indexes one list shared by the whole file.
Fix: Record where each section’s processes start, and renumber when saving.
6. Big-endian captures show wrong values
The same packet, written in each byte order and read on this machine:
Field
Little-endian file
Big-endian file
Service class
CTL (900)
Unknown (2214789120)
Flow ID
abcd
cdab0000
Effective process
mDNSResponder(200)
(null)(4294967295)
Current Macs write little-endian, so this is the least likely of the six to be met. A related slip affects both orders: 16-bit options are read as 4 bytes (pcapng-darwin-custom.c:450), so non-zero padding leaks into the value.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +457,7 @@
+static bool
+pcapng_parse_darwin_legacy_dpib_id(wtap_block_t block, bool byte_swapped _U_,
+ unsigned option_length, const uint8_t* option_content,
+ int* err, char** err_info)
+{
+ return pcapng_parse_darwin_legacy_uint32(block, OPT_PKT_DARWIN_PIB_ID, option_length, option_content, err, err_info);
+}
byte_swapped is marked unused in every packet option parser.
Fix: Swap when the section is byte-swapped, and read 16-bit options as 16 bits.
Smaller faults
10 worth fixing in the same pass
The compression generation count is displayed as a Trace Tag, so frame.darwin.gencnt never matches. packet-darwin.c:427
The effective process has filter fields that are never filled in, so filtering on it finds nothing. packet-darwin.c:322
Service class is declared 8-bit but goes up to 900, so frame.darwin.sc == 900 is rejected. packet-darwin.c:479
An effective process with no name prints as (null), which could crash on some C libraries. packet-darwin.c:322
A process with no name gets no filterable pid, and a missing process shows as pid 4294967295. packet-darwin.c:332
A packet with only an effective process is credited to process 0. packet-darwin.c:288
The pid is repeated when there is no separate effective process: curl(100) [100]. packet-darwin.c:342
mergecap drops the processes but keeps packets’ references to them. The line that would skip these is commented out. pcapng-darwin-custom.c:288
An unknown option in a process block discards the options after it, name included. pcapng-darwin-custom.c:346
Each process block saved leaks its buffer. pcapng-darwin-custom.c:160
7 minor points
Builds with ENABLE_PLUGINS=OFF silently ignore all ten packet options.
frame.protocols now starts darwin:eth:… on these packets, which breaks exact-match filters.
The filters …darwin.dpeb_id and edpeb_id are renamed with no alias, so saved filters using them become errors.
Comments on process blocks are lost on saving.
A bad process reference logs a warning for every packet.
From reading only: ett_darwin_metadata_dropped is never registered, seven option types share the name darwin_md_flags, codes 32774 to 32778 are missing from file-pcapng.c, and there is an #if 0 block and other unused code.
The commit adds no tests and no sample capture.
What wasn’t checked
No real tcpdump -k or droptap capture was available. Every input was synthetic.
The Wireshark window, live capture, macOS, Windows and fuzzing were not tested.
Of the existing tests, only the file format, editcap, mergecap and sharkd ones were run: 80 passed, 7 failed, 2 were skipped. The failures look like the test setup (running as root, plugins not built), but the same tests weren’t run on master, so that is not confirmed.
How the change works
On a Mac, tcpdump -k notes which process sent each packet, and why the kernel dropped one. The change carries that through four steps.

### 601 s, chat

The review is back and says not to merge yet. I reran its main findings myself and they hold, so I'm checking how the page looks before I hand it over.

### 611 s, chat

**Don't merge this today as it stands.** Saving a Darwin capture can produce a file that no longer opens, even though the command reports success. Some captures that open on `master` also stop opening. The page has the six faults to fix first, with the code behind each, and the smaller ones: http://127.0.0.1:39781/…/?t=…

**Your decision:** the page asks whether to merge it anyway, send it back to its author, or have me fix the six on `review` first. I recommend fixing them first. I'd add a test for each and leave the work uncommitted for you to check.

**Limits of the testing:** I reproduced all six by running the branch, but only on small made-up captures, because I had no real `tcpdump -k` file. Seven of the existing tests that were run failed. That looks like the test setup, but they weren't run on `master` to confirm it.

### 641 s, chat

The reviewer's last background job has finished, and nothing changes: don't merge as it stands, and fix the six faults first. The [review page](http://127.0.0.1:39781/…/?t=…) is up to date and still needs your decision on what to do with the change.
