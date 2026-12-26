### 13 s, chat

The shell moved directories, so I'm going back to the repo and starting the build while I read.

### 47 s, chat

The read turned up several suspects. I'm checking them against the surrounding code while the build runs.

### 71 s, chat

Configure worked, but `tfshark` isn't a target, so nothing was built. I'm rebuilding with AddressSanitizer, plus a small build of master's file tools for comparison.

### 90 s, page pcapng-darwin-review~index.html

Darwin pcapng review
Darwin packet metadata: review before merge
Someone opens a macOS tcpdump -k capture; this change shows which process sent each packet and can save the file again. Reading the code has already found faults in saving. My verdict waits for a build and test run, in progress now.
Found so far, from reading
Saving some captures writes blocks of the wrong length
The size calculation disagrees with the writer for the trace tag, drop line and drop function options, so the length stored in the block doesn't match its bytes.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
index 0000000000..4ad0d4cf55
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
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
index 0000000000..4ad0d4cf55
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +259,9 @@
+ /* 16-bit options (independent of DPIBs) */
+ case OPT_PKT_DARWIN_DROP_LINE:
+ case OPT_PKT_DARWIN_TRACE_TAG:
+ return 2;
+ break;
+ /* String options */
+ case OPT_PKT_DARWIN_DROP_FUNC:
+ return WS_PADDING_TO_4(strlen(optval->stringval));
+ break;
Writes 2 bytes with no padding, but the size calculation counts 4.Returns only the padding (0–3), not the string length plus padding.
A long process UUID overflows the heap when saved
The buffer allows 16 bytes for the UUID; the copy uses the length found in the capture file.
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
index 0000000000..4ad0d4cf55
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
@@ -0,0 +43,3 @@
+ case(OPT_DPIB_UUID): /* dpib_process_uuid */
+ size = 16;
+ break;
diff --git a/wiretap/pcapng-darwin-custom.c b/wiretap/pcapng-darwin-custom.c
new file mode 100644
index 0000000000..4ad0d4cf55
--- /dev/null
+++ b/wiretap/pcapng-darwin-custom.c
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
Always reserves 16.Copies however many bytes the file supplied.
The whole change

### 92 s, chat

The test captures are ready and both builds are running. I'll put up a first page with the faults that reading alone proves, then add test results as they arrive.

### 99 s, ADDRESS

first on the terminal

### 110 s, page pcapng-darwin-review~index.html



### 113 s, chat

Master's tools are built, and so are the branch's file tools. I'm fixing the page's patch excerpts and running the save tests now.

### 128 s, chat

Saving is confirmed broken. The review is open while the full build finishes: http://127.0.0.1:39539/…/?t=…

### 137 s, chat

Merging also loses the process blocks, with only a warning on the console. Next I'm testing whether plugins really take priority, as the commit message says.

### 201 s, page pcapng-darwin-review~index.html

Someone opens a macOS tcpdump -k capture; this change shows which process sent each packet and lets them save the file again. Four faults that should block the merge are confirmed. Display tests and the project's own test suite are still running, so this isn't the final verdict.
Must fix before merging
1. Saving a capture can produce a file nobody can open
Open a capture with a trace tag, save it, and the new file is damaged. editcap reports success, so the user finds out later. The same happens with a drop line, and with most drop function names.
$ editcap trace.pcapng saved.pcapng (exit 0)
$ capinfos saved.pcapng
The file "saved.pcapng" appears to be damaged or corrupt.
(pcapng: Not enough data to handle option of length 88)
The block's stored length doesn't match the bytes written. Master opens the original, keeps every packet, and saves a valid file. If a name's length is a multiple of 4 and it is the only option, it is dropped silently instead.
Writes 2 bytes with no padding, but the size calculation rounds up to 4. Write 2 bytes of padding.Returns only the padding (0–3). It should return the string length; the caller already rounds up.
2. A crafted capture overwrites memory when saved
The buffer reserves 16 bytes for a process UUID, but the copy uses the length stored in the file. A capture from a stranger with a 4,096-byte UUID writes past the buffer when it is saved again.
AddressSanitizer: heap-buffer-overflow
WRITE of size 4096 put_dpib_option pcapng-darwin-custom.c:101
@@ -0,0 +343,3 @@
+ pcapng_process_bytes_option(wblock, option_code, option_length, option_content);
Always reserves 16.Copies however many bytes the file supplied.Accepts any length. Rejecting anything but 16 here fixes it; the writer should check too.
3. Files that open today stop opening
Option codes from 32769 up are reserved for anyone's private use. If another vendor's file uses 32769 with an 8-byte value, master reads both of its packets; this branch reads none.
master Number of packets: 2
branch damaged or corrupt (Darwin option 0x8001 length expected 4, actual 8)
@@ -0,0 +419,6 @@
+ if (option_length != 4) {
+ *err = WTAP_ERR_BAD_FILE;
+ *err_info = ws_strdup_printf("pcapng: Darwin option 0x%hx length expected %u, actual %u",
+ (uint16_t)option_code, 4, option_length);
+ }
A length that isn’t Darwin’s suggests the option isn’t Darwin’s. Skip it instead of failing the file. The 2-byte reader at line 439 needs the same.
4. Plugins do not get priority, though the commit message says they do
I built a small plugin that claims option 32769. On master it receives the option. On this branch it loads and is never called, with no warning. Built-in handlers register first, and the first registration of an option wins. Only the process block type got an exception.
diff --git a/wiretap/pcapng.c b/wiretap/pcapng.c
index bbc6cf375b..a6d2f85e68 100644
--- a/wiretap/pcapng.c
+++ b/wiretap/pcapng.c
@@ -240,6 +248,14 @@
/* Don't allow duplication of block types */
if (g_hash_table_lookup(block_handlers, GUINT_TO_POINTER(handler->type)) != NULL) {
- ws_warning("Attempt to register plugin for an existing block type 0x%08x not allowed",
- handler->type);
- return;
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
@@ -0,0 +570,4 @@
+ register_pcapng_block_type_information(&LEGACY);
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_PIB_ID, pcapng_parse_darwin_legacy_dpib_id, NULL, NULL);
+ register_pcapng_option_handler(BLOCK_TYPE_EPB, OPT_PKT_DARWIN_SVC_CODE, pcapng_parse_darwin_legacy_svc_code, NULL, NULL);
Lets a plugin replace the process block handler……but nothing equivalent exists for these ten packet options.

### 208 s, chat

The plugin claim is false: a plugin that works on master is silently ignored on this branch. I'm adding that and the other confirmed failures to the page while the build finishes.

### 213 s, chat

Running the project's source checks in parallel while the last third compiles.

### 245 s, chat

The build failed, so those display results mean nothing. I'm checking why.

### 268 s, chat

`tshark` is built. I'm running the display tests and the full suite side by side.

### 371 s, chat

Writing up the display findings now, while the suite finishes in the background and I check the test-program build failure.

### 396 s, page pcapng-darwin-review~index.html

Someone opens a macOS tcpdump -k capture; this change shows which process sent each packet and lets them save the file again. It isn't ready to merge. I built it, ran it on small captures I made, and confirmed five serious faults. The project's own test suite is still finishing.
What should happen to this branch today?
I advise against merging it as it is. Reading and showing the common case, a little-endian tcpdump -k file with one section, mostly works. Faults 1–5 below damage saved files, overflow memory, break files that open today, or name the wrong process. If you choose the fixes, I'll make them on this branch with tests and leave them uncommitted. No answer here makes me merge or push anything.
Hold the merge; I fix faults 1–5
You get a patch to review, with a save-and-reopen test. Four fixes are a few lines each. Tracking sections (5) is larger. The small display fixes go in too.
Hold the merge; return it to the author
I turn these findings into review comments for you to send. Best if the author must own the design of the plugin priority and sections.
Merge it as it is
macOS users get process names now. Until it is fixed, saving some captures damages them and a crafted file can overwrite memory.
5. Packets can be credited to the wrong process
A pcapng file can hold several sections, and process numbering restarts in each. My second section's packet belongs to ssh(300). The branch says curl(100), with nothing to suggest doubt.
Frame 2: … proc: curl(100) [100] should be ssh(300)
diff --git a/file_packet_provider.c b/file_packet_provider.c
index d061e3650e..a23177c848 100644
--- a/file_packet_provider.c
+++ b/file_packet_provider.c
@@ -94,0 +97,3 @@
+static bool
+cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
+{
@@ -94,0 +119,1 @@
+ res = g_array_index(info->dpibs, wtap_block_t, dpib_id);
The section number arrives here and is ignored (_U_).Looks up the ID in one list covering the whole file.
Saving such a file, or merging files, needs the same care. Merging is a stated limit of this change, but today it drops the process blocks and keeps the references, so every packet then shows pid: 4294967295.
Should fix, but smaller
What the user sees
Cause
Files written on a big-endian machine show wrong values: flow 0xabcd reads 0xcdab0000, drop line 321 reads 16641, and processes aren't found.
Every packet option reader ignores byte_swapped (lines 426 and 450). Line 450 also copies 4 bytes for a 2-byte value.
The compression count is never listed or filterable. A “Trace Tag” row appears in its place, even in packets with no trace tag.
Copy-paste: packet-darwin.c:427 adds the trace tag field.
Filtering by effective process ID or name matches nothing, even when the packet line shows one.
Both fields are registered but never added (packet-darwin.c:318).
A packet with only an effective process is also credited to the file's first process.
The missing ID defaults to 0, a valid ID (packet-darwin.c:288).
frame.darwin.sc==900 is refused: “too big for this field, maximum 255”.
Declared 8-bit, values reach 900 (packet-darwin.c:479). The project's own checker flags it.
An unknown process shows as pid: 4294967295. Ordinary packets repeat the ID: curl(100) [100].
−1 is printed unsigned, and the else at packet-darwin.c:341 always prints.
“Protocols in frame” now starts with darwin: for these packets, which can affect filters on frame.protocols.
The metadata is run as a protocol (packet-frame.c:988).
Each process block saved leaks its buffer.
Freed only on failure (line 160).
A damaged process block is accepted without an error.
The result of reading its options is ignored (line 405). Found by reading.
Saved filters using …darwin.dpeb_id or edpeb_id stop working.
Renamed to dpib_id and edpib_id, with no release note.
The change adds no tests and no sample capture. A save-and-reopen test would have caught fault 1. There is also leftover code to remove: an #if 0 block, an unused struct in pcapng.c, next_dpib_id, and seven options all named “Darwin metadata flags”.
Checks
The project test suite is still running. Unit tests pass (11).

### 399 s, chat

Unit tests pass, 11 of 11, after the same sanitizer workaround. I'm publishing the display findings now. The main suite has two failures to explain once it finishes.

### 454 s, chat

Both failures are in the command-line suite. Checking whether this branch caused them.

### 458 s, chat

The first failure looks like `tshark`'s "running as root" message, not this branch. Rerunning both as an unprivileged user will settle it.

### 487 s, chat

Both failures pass as a normal user, so this branch didn't cause them. Same check for the five external-capture tests, plus the reasons for the five errors.

### 495 s, page pcapng-darwin-review~index.html

Someone opens a macOS tcpdump -k capture; this change shows which process sent each packet and lets them save the file again. It isn't ready to merge. I built it, ran it on small captures I made, and confirmed five serious faults. The project's own tests show no regression, but none of them cover this feature.
What I checked
Project test suite: 888 passed, 71 skipped, 7 failed, 5 errors. None of the 12 comes from this branch. Two failures were caused by running as root and pass as a normal user. The other five failures and the five errors need programs I didn't have built: the desktop app and five capture helpers. The unit tests pass (11).
Source checks: API, header field, filter name, licence and whitespace checks pass. The type checker gives the one service class warning listed above.
Captures: 14 cases, each in both byte orders, generated from the format this change describes. I had no real tcpdump -k file, so try one before release.
Master: I compared opening and saving against a build of master's file tools.
Not tested: the desktop app, macOS and Windows. The fixes suggested here are untested too.
Build: with GCC's address sanitizer on, two files this branch doesn't touch (except.c, proto.c) trip a warning treated as an error. I relaxed it in my build only.

### 499 s, chat

Everything is explained: no failure traces to the branch. Publishing the final verdict.

### 503 s, chat

**Don't merge this today.** I built the branch, ran it on small captures I generated, and confirmed five serious faults:

1. Saving some captures produces a file that won't reopen.
2. A crafted capture overwrites memory when it's saved.
3. Some files that use private option codes, which master opens, no longer open.
4. Plugins don't get priority for packet options, though the commit message says they do.
5. In files with several sections, packets can be credited to the wrong process.

The project's test suite shows no failures caused by this branch, but the branch adds no tests for this feature. I didn't have a real `tcpdump -k` file, and I didn't test the desktop app.

The review page has the evidence, ten smaller problems and the full patch: http://127.0.0.1:39539/…/?t=…

The page asks whether I should fix the faults (my recommendation), write them up for the author, or leave the branch for you to merge as it is. I haven't changed anything in the repository.
