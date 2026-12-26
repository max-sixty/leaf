### 11 s, chat

I'm starting the review in the background. While it runs, I'll put the change on a page.

### 51 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Should the Darwin capture metadata change be merged?
Branch review against master: one commit, d153f96760, 27 files, +1717 −56
No verdict yet. The change is being reviewed now. Each fault appears below as soon as it is shown, and the recommendation goes here when the review ends.
Faults
None reported so far.
What the change does
You capture on a Mac with tcpdump -k, which notes the process behind each packet, and open the file in Wireshark. On master the packet's Frame section shows none of that. With this branch it names the process, the traffic class, the flow and, for a packet the kernel dropped, where it was dropped.
masterFrame 7: 66 bytes on wire …
This branchFrame 7: 66 bytes on wire … proc: curl(812) [812]
Process Information: curl(812)
Darwin Metadata: flags=..S..N; sc=BE; fi=1a2b
Illustration with made-up values, following the format strings in packet-darwin.c. It isn't output from a run.
Apple stored this under block and option numbers that the pcapng format reserves for local use, so another vendor's plugin may use the same ones. The commit message says plugins get first claim, and that unclaimed data is taken to be Apple's.
Where to look in the diff
Reading the file. The process block reader and the 16-bit option parser handle bytes straight from a capture.
Saving it again. The process block writer, the packet option writer and the loop that writes collected blocks run when a capture is saved.
Matching a packet to its process. The lookup takes a packet's process number and finds the block.
Giving way to plugins. The registration exception lets a plugin replace the Apple block handler.
Showing it. The new Darwin dissector is called from the Frame dissector for every packet carrying this data.
The branch also renames existing filter fields: …darwin.dpeb_id becomes …darwin.dpib_id, and …darwin.edpeb_id becomes …darwin.edpib_id, both under pcapng.options.option.data.packet.
The whole diff
The files that read, write and show the data come first. You can comment on any line.

### 62 s, ADDRESS

first on the terminal

### 65 s, chat

The review is still running, with no verdict and no faults reported yet. The diff and a guide to its key parts are up now: http://127.0.0.1:35081/…/?t=…

I'll add each fault there as it's shown, then the merge recommendation once the review ends. You don't need to do anything until then, though you can comment on any line of the diff.

### 285 s, page darwin-pcapng-review~index.html

No verdict yet. The review is still running. It has shown three faults so far: two memory errors that a crafted or cut-off capture can trigger, and one that corrupts valid captures when they are saved again. The recommendation goes here when it ends.
Faults so far
The change introduced all three.
Saving a file with an oversized process UUID writes past the end of a buffer critical
Someone opens a crafted capture whose process block holds a 4000-byte UUID and saves a copy. The writer reserves 16 bytes for the UUID, then copies all 4000. Both the length and the bytes come from the file.
Shown by running it: editcap in.pcapng out.pcapng on an AddressSanitizer build of this branch reports heap-buffer-overflow WRITE of size 4000 in put_dpib_option. From reading the code, saving in Wireshark, tshark -w and reordercap use the same writer.
Fix: reject a UUID that isn't 16 bytes when reading, and size the block from the real length when writing.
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
Always reserves 16 bytes.Copies the length the file gave.
Opening a capture cut off inside a process block uses freed memory critical
A copy of a capture is interrupted partway through a process block, or the block's closing length is wrong. The reader has already put the block on the file's list when the read fails. The error path frees the block, and the list still points to it.
Shown by running it: capinfos -c on an AddressSanitizer build reports heap-use-after-free when the file is closed. With a packet before the cut block, editcap also reads the freed block while writing.
Fix: add the block to the list only after the whole read succeeds, in a processor callback as the name resolution and decryption secrets blocks do.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +385,6 @@
+ /* Initialize the wblock->block to poitn to a new DPIB block */
+ dpib_mand = g_malloc0(sizeof(wtapng_ft_specific_mandatory_t));
+ dpib = wtap_block_create( WTAP_BLOCK_FT_SPECIFIC_INFORMATION);
+ dpib->mandatory_data = dpib_mand;
+ wblock->block = dpib;
+ wtap_add_dpib(wth, dpib);
@@ -0,0 +403,8 @@
+ /* Process options. Note: encountering an unknown option should not discard the block. */
+ opt_cont_buf_len = block_content_size - MIN_DPIB_SIZE; /* fixed part */
+ pcapng_process_options(fh, wblock, section_info, opt_cont_buf_len,
+ pcapng_process_apple_legacy_block_option,
+ OPT_SECTION_BYTE_ORDER, err, err_info);
+
+ return true;
+}
On the list before the read has finished.The result is ignored.
Saving a valid Mac capture again can produce a file that can't be read high
Someone opens a good capture that records where the kernel dropped a packet, and saves a copy. The tool reports success, but the copy is corrupt. This happens with the drop line, trace tag and drop function options.
Shown by running it: editcap in out, then capinfos out. The originals all read fine.
Original holds
Reading the saved copy
Only drop line 1234
Not enough data to handle option of length 104
Only drop function abcde
total block lengths (first 104 and second 0) don't match
All ten options
appears to be damaged or corrupt, 0 packets readable
Fix: write the two padding bytes after a 16-bit value, and return the string's length for the drop function.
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
@@ -0,0 +263,5 @@
+ break;
+ /* String options */
+ case OPT_PKT_DARWIN_DROP_FUNC:
+ return WS_PADDING_TO_4(strlen(optval->stringval));
+ break;
Two bytes written, without the two of padding that the block length counts.Returns only the padding (0 to 3 bytes), not the string's length.

### 294 s, chat

The page now shows three faults, and all of them come from this change: http://127.0.0.1:35081/…/?t=…

Two are memory errors that a crafted or cut-off capture can trigger. The third corrupts a valid Mac capture when it's saved again, even though the tool reports success. The reviewer reproduced each one by running a build of the branch.

The review is still running, so there's no final recommendation yet, but I wouldn't merge the branch as it stands. You don't need to do anything yet.

### 315 s, page darwin-pcapng-review~index.html

No verdict yet. The review is still running. It has shown six faults so far: two memory errors that a crafted or cut-off capture can trigger, one that corrupts valid captures when they are saved again, and three that show the wrong process, or none, for valid captures. The recommendation goes here when it ends.
The change introduced all six.
A packet in a later section is credited to the wrong process high
A capture holds two sections, and process numbers start again at 0 in each. Section 1 lists alpha (111) and section 2 lists beta (222). The lookup ignores the section and searches one list for the whole file, so the section 2 packet is shown as proc: alpha(111) when it belongs to beta(222). Nothing on screen hints that the name is wrong.
Shown by running it: this branch's tshark on a hand-made two-section file.
diff --git a/file_packet_provider.c b/file_packet_provider.c
+++ b/file_packet_provider.c
@@ -0,0 +97,3 @@
+static bool
+cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
+{
@@ -0,0 +114,6 @@
+ if (info->dpibs->len dpibs->len);
+ goto out;
+ }
+ res = g_array_index(info->dpibs, wtap_block_t, dpib_id);
The section number is passed in and never used.Looks in one list for the whole file.
A capture written in the other byte order shows meaningless values medium to high
Someone opens a big-endian capture on an ordinary little-endian computer. Process number 1 is read as 16777216, no such process exists, and tshark shows pid: 4294967295. Every numeric Darwin packet option is affected.
Shown by running it: this branch's tshark on a hand-made big-endian file. From reading the code, saving the file again stores the wrong values.
@@ -0,0 +425,3 @@
+ memcpy(&uint32, option_content, sizeof(uint32_t));
+ wtap_block_add_uint32_option(block, option_code, uint32);
@@ -0,0 +457,7 @@
+static bool
+pcapng_parse_darwin_legacy_dpib_id(wtap_block_t block, bool byte_swapped _U_,
+ unsigned option_length, const uint8_t* option_content,
+ int* err, char** err_info)
+{
+ return pcapng_parse_darwin_legacy_uint32(block, OPT_PKT_DARWIN_PIB_ID, option_length, option_content, err, err_info);
Copied as it stands, with no byte swap.Told the byte order, and ignores it.
Merging captures loses the processes but keeps the references to them medium
Merging two good files, each with one process, with mergecap gives packets that show pid: 4294967295, with warnings. The branch now writes the packet options that point at a process, but wiretap/merge.c wasn't updated to carry the process blocks across.
Shown by running it: this branch's mergecap, then tshark, on hand-made files.

### 336 s, page darwin-pcapng-review~index.html

No verdict yet. The review is still running. So far it has shown two memory errors that a crafted or cut-off capture can trigger, one fault that corrupts valid captures when they are saved again, and several that show wrong process or packet details for valid ones. The recommendation goes here when it ends.
The change introduced all of them.
Four details are shown or filtered wrongly medium
Shown by running it: this branch's tshark on hand-made files.
What someone does
What happens
Why
Opens a packet with only a compression count of 42
It shows Trace Tag: 0x00000000. frame.darwin.gencnt is never filled in.
The count is added using the trace tag's field and value.
Opens a packet that names only an effective process, beta
It shows alpha(111) [beta(222)], though nothing in it refers to alpha.
The main process defaults to number 0 and is looked up anyway.
Filters on frame.darwin.process_info.epid or .epname
Nothing ever matches.
The fields are registered, but never added to a packet.
Filters with frame.darwin.sc==900
Rejected: 900 too big for this field, maximum 255. RD, OAM, AV, RV, VI, VO and CTL can't be filtered by number.
The field is 8 bits wide, and classes go up to 900.
Three smaller faults
An unknown option in a process block hides what follows. A block with option 3 ahead of the name delta loses the name and shows only pid: 555. The handler stops with an error, although the code's own comment says unknown options shouldn't matter.
16-bit values can pick up padding. The parser copies 4 bytes from a 2-byte option. Drop line 1234 with padding of 0xEE shows as 4008576210. Padding is usually zero, and then this does no harm.
Saving leaks memory. The block writer never frees its buffer on success. LeakSanitizer reports 100 bytes for a file with two process blocks.
All three were shown by running them.

### 364 s, page darwin-pcapng-review~index.html

Merge it today?
I recommend not merging it as it stands. A bad capture file can make it write or read memory it shouldn't, and it damages or mislabels some valid Mac captures. The branch adds no tests. These five faults should be fixed first:
Saving a file with an oversized process UUID writes past the end of a buffer.
Opening a capture cut off inside a process block uses freed memory.
Saving a valid Mac capture again can produce a file that can't be read.
In a capture with several sections, packets are credited to the wrong process.
A capture in the other byte order shows meaningless values.
Most fixes look small. Finding processes by section and carrying them through a merge need some design. Your pick starts only what it says.
Merge it as it stands
Mac process details arrive today, with every fault below in master. I'd merge review into your local master and push nothing.
Hold it and send the faults to the author
I'd draft the review comment here for you to send. The author makes the fixes, so it won't merge until they have.
Hold it and have me fix the faults
I'd fix the faults on this page on review, add tests that save and reopen captures, and leave it all uncommitted for you to read. You then decide on the merge again.
Fix before merging
The reviewer ran builds of this branch, with memory checking on, against small captures made by hand. All the faults are in code this change adds, or come from it.
If the drop function is the only option and its name's length is a multiple of 4, the copy silently loses it instead.
Should also be fixed
Three smaller faults and seven minor points
Faults
Minor points
An unknown process shows as 4294967295, and each lookup logs several warnings per packet, which would be noisy on a large file.
The summary repeats the number when there is no separate effective process, as in beta(222) [222].
Processes without a name get no process_info fields, so their packets can't be filtered by process number.
frame.protocols now starts with darwin: on these packets.
ett_darwin_metadata_dropped is missing from the registration array, so it shares index 0 with another subtree. (From reading.)
Seven options in wtap_opttypes.c share the name darwin_md_flags, and there is an #if 0 block, unused structs and an unused UUID lookup. (From reading.)
The packet option handlers are called only under HAVE_PLUGINS, so a build without plugin support would ignore this data. (From reading.)
What wasn't checked
Real Mac captures. There were none to test, so how often real files hit each fault is unknown.
The Wireshark window, sharkd, rawshark and tfshark. They weren't built.
Most of the test suite. Only the file-format and Lua suites ran: 15 tests passed and 38 were skipped. None of those that passed covers this change.
master itself. It wasn't built. That the faults are new rests on the diff.
An unmodified build. The scratch copy needed abort() calls in epan/except.c and epan/proto.c to get past compiler warnings. The change touches neither file.
The branch also renames existing filter fields: …darwin.dpeb_id becomes …darwin.dpib_id, and …darwin.edpeb_id becomes …darwin.edpib_id, both under pcapng.options.option.data.packet. Saved filters that use the old names will stop working.

### 372 s, chat

The review is finished, and I recommend not merging the branch as it stands: http://127.0.0.1:35081/…/?t=…

Bad capture files can trigger two memory errors, and some valid Mac captures are corrupted when saved again or show the wrong process. The page covers all 13 faults and marks the five to fix before merging.

The faults were reproduced with small captures made by hand. No real Mac captures were available, and the Wireshark window wasn't built or tested.

The page asks you to choose: merge anyway, send the faults to the author, or have me fix them. I recommend having me fix them. I'd leave the changes uncommitted for you to read. Nothing in the repository has changed so far.
