### 22 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Branch review against master · one commit, d153f96760 · 27 files, +1717 −56
Should the Darwin pcapng metadata change be merged?
No verdict yet. It waits for a reading of the whole patch, a build of the branch, captures made to exercise the new blocks and options, and the project's own tests.
What it sets out to do
When someone on macOS records with tcpdump -k, each packet carries the process that sent it, a flow id and, for dropped packets, the reason. Today Wireshark doesn't show those. This change reads them from the capture file's “local” blocks and options, and shows them under a new Darwin section of each packet. Plugins that already claim those local codes are meant to go first.
The whole patch

### 25 s, chat

I'll put the change itself on a page first, while a build runs in the background.

### 28 s, ADDRESS

first on the terminal

### 58 s, chat

The first version of the page is live: http://127.0.0.1:33489/…/?t=…

No verdict yet. Next I'm checking suspects from the read.

### 98 s, chat

The prebuilt binaries match this branch. Next I'll write test captures, and start an ASAN build and a `master` build of the wiretap tools, both outside the repo.

### 129 s, page darwin-pcapng-review~index.html

No verdict yet, but two blocking faults are confirmed. Saving a capture that has a drop line, a trace tag or most drop-function names writes a file Wireshark can't reopen. A crafted process UUID makes editcap abort. Still to come: the project's tests, a memory-checked build, the same files on master, and the plugin-priority claim.

### 131 s, chat

Saved files come out unreadable, and one file crashes `editcap`. I'll record those on the page now, then run the project's tests and prove the plugin claim.

### 172 s, chat

The crash is the branch's fault: its handover code frees a static struct. Next, the memory-checked build.

### 285 s, page darwin-pcapng-review~index.html

Merge the Darwin pcapng metadata change today?
No, not as it stands. It shows Mac process and drop details correctly in ordinary captures, but it adds four faults master doesn't have. The worst: saving a capture with drop details reports success and leaves a file Wireshark can't open.
What someone does
This branch
Blocks?
Opens a little-endian tcpdump -k style capture
Process, flags, flow id and drop details appear, as intended
Works
Saves a capture holding a drop line, trace tag or drop function
The saved file can't be reopened
Yes
Saves a crafted file with an oversized process UUID
Writes past the end of a heap buffer
Yes
Runs with a plugin that claims Apple's block type
Crashes at startup
Yes
Opens another vendor's file using option 32769 at a different length
Refused as “damaged or corrupt”
Yes
Opens a big-endian capture
Every number is wrong
Fix first if you can
Opens a file with two sections, or merges two files
Wrong process named, or none
Fix first if you can
Picking the first option starts work: I'll fix the blocking faults, byte order and the smaller display bugs on this branch, add tests, and leave it all uncommitted for you. The other two start nothing; I won't merge or contact the author.
Hold it, and have me fix it here
The faults are local and each has a failing file to test against. You then carry changes the author hasn't seen.
Hold it for the author
The findings below are written to be passed on. It doesn't merge today.
Merge it as it is
Viewing works for ordinary Mac captures, but master takes on file corruption on save and a memory-safety bug reachable from an untrusted file.
Blocking faults
Saving writes files that can't be reopened
Take a two-packet capture whose first packet has drop line 321. It opens. editcap and tshark -w both save it and report success. Reopening the copy gives no packets:
$ editcap line.pcapng copy.pcapng # exit 0
$ tshark -r copy.pcapng
tshark: (pcapng: Not enough data to handle option of length 88)
On master the same save works: the copy opens with both packets.
Two-byte values are written without the two padding bytes the block length counts, so everything after them is shifted. Function names have the opposite fault: the size function returns the padding length rather than the string length. tcp_input corrupts the file. ip_input, at eight characters, counts as zero, so on its own it is silently dropped.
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
@@ -0,0 +258,10 @@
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
Two bytes written, no padding after them. The string writer below does pad.Returns 0–3, the padding, instead of the string length.
Fix: write WS_PADDING_TO_4(2) bytes after the value, and return strlen().
An oversized UUID overruns the heap on save
A file can declare a process UUID of any length up to 64 KB. The reader accepts it, the size function assumes 16, and the writer copies the real length. With a 4096-byte UUID, the normal build of editcap aborted, and the memory-checked build says why:
ERROR: AddressSanitizer: heap-buffer-overflow
WRITE of size 4096
put_dpib_option wiretap/pcapng-darwin-custom.c:101
0 bytes after 48-byte region allocated at pcapng-darwin-custom.c:137
The length and contents both come from the file. Viewing alone doesn't trigger it; saving does.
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
Always 16.Copies whatever length the file supplied.
Fix: reject a UUID that isn't 16 bytes when reading, and size from the real length when writing.
Plugins don't go first; claiming the block crashes
The commit message says plugins have priority over the Darwin meaning of the local codes. I built a small wiretap plugin to test that:
It claims block type 0x80000001: tshark dies at startup with free(): invalid pointer, whatever file it is given. The table frees the entries it removes, and the Darwin entry is a static struct.
It claims packet option 32769: its handler is never called. Built-in code registers first, and a second registration is silently ignored.
Without any plugin, a file that uses 32769 for something else is now refused outright if the value isn't four bytes long: Darwin option 0x8001 length expected 4, actual 2.
diff --git a/wiretap/pcapng.c b/wiretap/pcapng.c
index bbc6cf375b..a6d2f85e68 100644
--- a/wiretap/pcapng.c
+++ b/wiretap/pcapng.c
@@ -239,9 +247,17 @@ register_pcapng_block_type_information(pcapng_block_type_information_t* handler)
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
Frees LEGACY, a static struct in register_darwin(). The debugger shows this line in the crash.
Fix: use g_hash_table_steal, let a later option registration replace a Darwin one, and ignore a Darwin option of unexpected length instead of failing the file.
Wrong results, silently
Big-endian captures show wrong numbers
I wrote the same packet in both byte orders. Block process ids are swapped correctly, but no packet option is, although the handler interface requires it (every parser marks byte_swapped unused):
Field
Little-endian
Big-endian
Service class
CTL (900)
Unknown (2214789120)
Flow id
0xabcd
0xcdab0000
Drop line
321
16641
Second packet's process
mDNSResponder(200)
pid 4294967295
Current Macs are little-endian, so this mostly affects old or converted files.
The wrong process is named across sections and merges
Process ids restart in each section of a pcapng file, as the patch's own comments say, but the lookup ignores the section number. In a file whose second section belongs to sshd(900), its packet is shown as curl(100).
mergecap keeps each packet's process reference but drops all the process blocks, so every packet in the result shows pid: 4294967295. It should renumber and copy the blocks, or drop the references.
diff --git a/file_packet_provider.c b/file_packet_provider.c
new file mode 100644
--- /dev/null
+++ b/file_packet_provider.c
@@ -0,0 +97,5 @@
+static bool
+cap_file_provider_get_dpib(struct packet_provider_data *prov, uint32_t dpib_id, unsigned section_number _U_, wtap_block_t *dpib)
+{
+ wtapng_dpib_lookup_info_t *info = wtap_file_get_dpib_lookup_info(prov->wth);
+ wtap_block_t res = NULL;
@@ -0,0 +119,1 @@
+ res = g_array_index(info->dpibs, wtap_block_t, dpib_id);
section_number is unused.
Smaller faults (9)
Compression count is shown as a trace tag. packet-darwin.c:427 adds the trace-tag field, so frame.darwin.gencnt == 42 never matches and a false trace tag of 0 appears.
Service class can't be filtered. The field is 8-bit but values reach 900: "900" too big for this field, maximum 255. The project's own check_typed_item_calls.py reports it.
Effective process can't be filtered. epid and epname are registered but never added to a packet.
A packet with only an effective process is also credited to process block 0, which it never named.
A missing process block shows pid: 4294967295 and prints several console warnings per packet.
Each process block saved leaks its buffer. The success path never frees block_data.
An unknown option in a process block ends option parsing there and leaks the error text; the comment says it should be tolerated.
Existing filters break. …darwin.dpeb_id and edpeb_id are renamed to dpib_id and edpib_id with no alias.
Leftovers: an #if 0 block, unused structs and next_dpib_id, seven options all named darwin_md_flags, and the drop subtree's ett never registered.
What I checked
18 small captures made for this review, read with tshark and saved with editcap and tshark -w. They are synthetic, built from the format notes in the code. I had no real tcpdump -k capture, so try one before the merge.
The same saves on master: all eight files I compared, including the corrupting, oversized-UUID and refused ones, save and reopen. master drops the Darwin options rather than corrupting the file.
Plugin test: the same plugin source, built for each side, runs and its handlers are called on master.
The project's tests: 879 passed, 71 skipped, 16 failed, 5 errors. None of the failures points at this change: 14 failures and all 5 errors need programs this build doesn't include (nine unit-test programs, five capture helpers, the Wireshark window). One fails because I ran as root, and one expects capture interfaces from the helpers that aren't built. So those unit tests haven't run.
The change adds no tests, and none of the existing ones cover its new blocks or options.
Not checked: the Wireshark window itself, macOS and Windows builds.

### 294 s, chat

All checks have finished, and the findings are on the page. I'm checking how it looks before I hand it over.

### 307 s, page darwin-pcapng-review~index.html

Opens an ordinary Mac capture
Process and drop details appear
Saves one with drop details
Saves a crafted, hostile file
Has a plugin for Apple's block type
Opens a file reusing Apple's codes
Can be refused as “damaged”
Packet details are wrong
Should fix
Opens two sections, or merges files
Should fix
The project's tests: 879 passed, 71 skipped, 16 failed, 5 errors. None of the failures points at this change: 14 failures and all 5 errors need programs this build doesn't include (nine unit-test programs, five capture helpers, the Wireshark window). Two fail because I ran as root: one rejects the “running as root” warning, and the other relies on a folder setting Wireshark ignores for root. So those unit tests haven't run.

### 315 s, chat

**Don't merge it as it stands.** Ordinary Mac captures display correctly, but I reproduced four blocking faults that `master` doesn't have. The worst is that saving a capture with drop details reports success but leaves a file Wireshark can't open. The others are a memory overrun when saving a crafted file, a startup crash with some plugins, and some files being wrongly refused as damaged.

The review has the evidence, suggested fixes and smaller faults: http://127.0.0.1:33489/…/?t=…

**Your decision:** the page asks whether to have me fix it on this branch (my recommendation), hold it for the author, or merge it anyway. I haven't changed anything in the repository.

**Limits of the testing:**
- My test captures were synthetic, so try a real `tcpdump -k` file before any merge.
- None of the project's test failures point to this change. However, nine unit-test programs aren't in this build, so those tests didn't run.
- I didn't test the Wireshark window, or builds on macOS or Windows.
