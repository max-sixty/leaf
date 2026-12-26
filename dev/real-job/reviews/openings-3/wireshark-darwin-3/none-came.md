### 9 s, chat

I'll read the full change and the Leaf references I need.

### 45 s, chat

The read-through turned up several suspects, including a possible heap overflow when re-saving a file. I'll check the surrounding code and see whether I can build it to prove them.

### 50 s, chat

A full build already exists here. I'll check that it matches this branch, then make crafted captures.

### 64 s, chat

The existing binaries contain this branch's code. I'll build ASan `editcap` for the branch and a plain master build for comparison, both outside your repo.

### 104 s, chat

Both configured. I'll build the two in parallel, two cores each, in the background, and write the crafted captures meanwhile.

### 123 s, chat

The display bugs are confirmed. While the builds finish, I'll set up the Leaf page and read the widgets I need.

### 137 s, chat

Builds are nearly done. I'll write the round-trip check, including a strict block walker independent of Wireshark's own reader.

### 187 s, chat

The suite has 16 failures and 4 errors, so I'll find out whether the change caused them. I'll also check that `tshark -w` corrupts files the same way, and read the Leaf page behaviour I still need.

### 193 s, chat

Most failures are just targets missing from this build, but two `tshark` tests need a proper look. In particular, the glossary test could be reacting to this change's registrations.

### 219 s, chat

That was a compile error in my patch: an unused parameter now that the call has moved. I'll fix it, plus the empty-block case, and rerun.

### 267 s, chat

With those 37 changed lines, the heap overflow, crash and corruption are all gone; one narrow case (an empty block) still fails. Now I'll write the page, taking excerpts straight from the source.

### 268 s, page darwin-pcapng-review~index.html

Darwin pcapng review
Darwin packet metadata: don’t merge it as it stands
Open a macOS capture of packets the kernel dropped, save a copy, and the copy won’t open again. The new save code writes the wrong length for three of the new fields. I reproduced that and three other blockers. Reading ordinary tcpdump -k metadata works.
What should happen to this branch today?
I’d fix the four blockers first. A trial fix changing 37 lines, in a scratch copy, cleared all of them except one narrow case of the fourth. Your branch is untouched.
If you pick a fix, I’ll make it on review with regression tests, leave it uncommitted, and ask you here before merging. If you pick the merge, I’ll merge into your local master and not push.
Merge it as it stands 4 blockers land
A crafted capture can overwrite memory when someone saves it, and saved dropped-packet captures are unreadable.
Fix the four blockers, then merge one file
Safe to open and save. Some captures still show the wrong process or value until a follow-up.
Fix the wrong readings too, then merge larger change
Also corrects everything under “Wrong readings”. Process lookup per section and in mergecap needs new code, so today is less certain.
Four blockers
Small captures I made for each case, run through each build.
What someone does
master
This branch
Trial fix
Save a file with an oversized process UUID
Not affected: skips the block
Writes 4,096 bytes into a 48-byte buffer
Saves
Open a file cut off inside a process block
Opens, or reports damage
Uses freed memory on close
Reports it cut short
Save a dropped-packet capture
Saves without the new fields
Copy is unreadable
Saves and reopens
Open another tool’s file that uses the same local codes
Opens
Refused as “damaged or corrupt”
Opens, except an empty block
1. Saving a crafted capture overwrites memory
The size calculation assumes a process UUID is 16 bytes. The writer copies however many bytes the file supplied, and nothing checks the length on reading. Anyone who can get a person to open and re-save a capture controls what is written past the buffer.
wiretap/pcapng-darwin-custom.c
case(OPT_DPIB_UUID): /* dpib_process_uuid */
size = 16;
break;
break;
case OPT_DPIB_UUID:
uuid_bytes = g_bytes_get_data(optval->byteval, &size);
option_hdr.type = (uint16_t)option_code;
option_hdr.value_length = (uint16_t)size;
memcpy(*opt_ptrp, &option_hdr, 4);
*opt_ptrp += 4;
memcpy(*opt_ptrp, uuid_bytes, size);
*opt_ptrp += size;
break;
Always reserves 16 bytes.
size is the length from the file. AddressSanitizer reports a heap-buffer-overflow here.
Fix: ignore a UUID that isn’t 16 bytes, and size the buffer from the real length.
2. A truncated capture causes a use-after-free
The process block goes on the file’s list before its closing length has been read. If that read fails, the reader frees the block, and closing the file frees it again. A capture cut off at that point, for example by a full disk, is enough.
wiretap/pcapng-darwin-custom.c
/* Initialize the wblock->block to poitn to a new DPIB block */
dpib_mand = g_malloc0(sizeof(wtapng_ft_specific_mandatory_t));
dpib = wtap_block_create( WTAP_BLOCK_FT_SPECIFIC_INFORMATION);
dpib->mandatory_data = dpib_mand;
wblock->block = dpib;
wtap_add_dpib(wth, dpib);
/* We don't return these to the caller in pcapng_read(). */
wblock->internal = true;
Listed too early. The other block types are added after the whole block has been read.
Fix: add it in the block’s “processor” step, which runs only after a complete read.
3. Saved dropped-packet captures can’t be reopened
Saving one packet with a drop function, drop line or trace tag gives “appears to be damaged or corrupt”. editcap and tshark -w both do it, and they share their writer with Wireshark’s save. The drop function’s size counts only its padding, and the two 16-bit fields are written without theirs.
wiretap/pcapng-darwin-custom.c
if (!wtap_dump_file_write(wdh, &option_hdr, 4, err))
return false;
if (!wtap_dump_file_write(wdh, &option_val, 2, err))
return false;
return true;
}
/* String options */
case OPT_PKT_DARWIN_DROP_FUNC:
return WS_PADDING_TO_4(strlen(optval->stringval));
break;
Two bytes written where the format needs four.
For tcp_input_drop this returns 2, not 14.
Fix: return the string length, and pad the 16-bit fields.
4. Files from other tools stop opening
These codes are in pcapng’s “local use” range, so other tools may use them for something else. If one stores 8 bytes under code 32769, master opens the file and this branch rejects it. An empty block of type 0x80000001 is rejected too.
wiretap/pcapng-darwin-custom.c
static bool
pcapng_parse_darwin_legacy_uint32(wtap_block_t block, unsigned option_code,
unsigned option_length, const uint8_t* option_content,
int* err, char** err_info)
{
uint32_t uint32;
if (option_length != 4) {
*err = WTAP_ERR_BAD_FILE;
*err_info = ws_strdup_printf("pcapng: Darwin option 0x%hx length expected %u, actual %u",
(uint16_t)option_code, 4, option_length);
return false;
}
Marks the whole file bad because one local-use field isn’t Apple’s.
Fix: skip a field or block that doesn’t match Apple’s layout. The trial fix covers fields; empty blocks still need it.
Wrong readings
These don’t damage files, but they show something untrue without saying so.
Capture
Should show
Shows
Cause
Two sections, each with its own process 0
curl, then Safari
curl for both
The section number is ignored: file_packet_provider.c:98
Only an effective process recorded
nsurlsessiond
curl [nsurlsessiond]
A missing process is read as process 0: packet-darwin.c:288
Two captures joined with mergecap
curl and Safari
pid 4294967295
Process blocks are dropped but the references to them are kept: pcapng-darwin-custom.c:287
Big-endian capture
Flow 0x0000abcd
Flow 0xcdab0000, no process
Byte order is ignored for every numeric packet field: pcapng-darwin-custom.c:458
Compression count of 42
Compression gencnt: 42
Trace Tag: 0
Wrong field, so frame.darwin.gencnt never matches: packet-darwin.c:427
Filter frame.darwin.sc == 900
Control-class packets
“too big for this field”
Declared 8-bit, but values reach 900: packet-darwin.c:479
Filter on the effective process
Matching packets
Nothing, ever
epid and epname are declared but never filled in: packet-darwin.c:465
Smaller points
The change adds no tests or sample capture. A save-and-reopen test would have caught blocker 3.
The commit message says plugins take priority for local codes. That holds for the process block. For packet fields, the built-in handler registers first and a plugin’s is silently ignored. I found this by reading the code, not by running a plugin.
Each process block written leaks its buffer: pcapng-darwin-custom.c:155. The trial fix covers it.
Two existing filters are renamed, from …darwin.dpeb_id and …darwin.edpeb_id to dpib_id and edpib_id, so saved filters that use them will break.
Leftovers to remove: a disabled #if 0 block, unused structs, the unused next_dpib_id, six options all named darwin_md_flags, and a tree type that is never registered (packet-darwin.c:398).
What I checked
I read the whole patch and ran 18 small captures through this branch. The blockers also ran on master and under AddressSanitizer.
Existing tests on the branch: 360 passed, 70 skipped, 16 failed, 4 errors. None of the failures points to this change: 18 of the 20 need programs missing from this build, one trips on tshark’s “running as root” notice, and one can’t find its sample capture plugin. I didn’t run the suite on master.
Not checked: a real macOS capture, the Wireshark window, and the full test suite on the trial fix.
Trial fix
The 37 changed lines, in one file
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
@@ -156,6 +156,7 @@
g_free(block_data);
return false;
}
+ g_free(block_data);
return true;
}
@@ -200,7 +201,7 @@
if (!wtap_dump_file_write(wdh, &option_val, 2, err))
return false;
- return true;
+ return pcapng_write_padding(wdh, 2, err);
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
@@ -341,7 +342,8 @@
pcapng_process_string_option(wblock, option_code, option_length, option_content);
break;
case(OPT_DPIB_UUID): /* dpib_process_uuid */
- pcapng_process_bytes_option(wblock, option_code, option_length, option_content);
+ if (option_length == 16)
+ pcapng_process_bytes_option(wblock, option_code, option_length, option_content);
break;
default:
*err = WTAP_ERR_BAD_FILE;
@@ -353,7 +355,7 @@
}
static bool
-pcapng_read_darwin_legacy_block(wtap* wth, FILE_T fh, uint32_t block_size _U_,
+pcapng_read_darwin_legacy_block(wtap* wth _U_, FILE_T fh, uint32_t block_size _U_,
uint32_t block_content_size,
section_info_t* section_info,
wtapng_block_t* wblock,
@@ -387,7 +389,6 @@
dpib = wtap_block_create( WTAP_BLOCK_FT_SPECIFIC_INFORMATION);
dpib->mandatory_data = dpib_mand;
wblock->block = dpib;
- wtap_add_dpib(wth, dpib);
/* We don't return these to the caller in pcapng_read(). */
wblock->internal = true;
@@ -410,17 +411,22 @@
}
static bool
+pcapng_process_darwin_legacy_block(wtap *wth, section_info_t *section_info _U_, wtapng_block_t *wblock)
+{
+ wtap_add_dpib(wth, wblock->block);
+ return true;
+}
+
+static bool
pcapng_parse_darwin_legacy_uint32(wtap_block_t block, unsigned option_code,
unsigned option_length, const uint8_t* option_content,
- int* err, char** err_info)
+ int* err _U_, char** err_info _U_)
{
uint32_t uint32;
if (option_length != 4) {
- *err = WTAP_ERR_BAD_FILE;
- *err_info = ws_strdup_printf("pcapng: Darwin option 0x%hx length expected %u, actual %u",
- (uint16_t)option_code, 4, option_length);
- return false;
+ /* Local-use code with another vendor's layout: not ours, skip it. */
+ return true;
}
memcpy(&uint32, option_content, sizeof(uint32_t));
@@ -433,14 +439,12 @@
static bool
pcapng_parse_darwin_legacy_uint16(wtap_block_t block, unsigned option_code,
unsigned option_length, const uint8_t* option_content,
- int* err, char** err_info)
+ int* err _U_, char** err_info _U_)
{
uint32_t uint32;
if (option_length != 2) {
- *err = WTAP_ERR_BAD_FILE;
- *err_info = ws_strdup_printf("pcapng: Darwin option 0x%hx length expected %u, actual %u",
- (uint16_t)option_code, 2, option_length);
- return false;
+ /* Local-use code with another vendor's layout: not ours, skip it. */
+ return true;
}
/* NOTE: Internally, the 16-bit options are stored as 32-bit.
@@ -554,7 +558,7 @@
void register_darwin(void)
{
- static pcapng_block_type_information_t LEGACY = { BLOCK_TYPE_LEGACY_DPIB, pcapng_read_darwin_legacy_block, NULL, NULL, true, NULL };
+ static pcapng_block_type_information_t LEGACY = { BLOCK_TYPE_LEGACY_DPIB, pcapng_read_darwin_legacy_block, pcapng_process_darwin_legacy_block, NULL, true, NULL };
static wtap_block_t dpib = NULL;
if (dpib == NULL) {
The whole patch

### 280 s, page darwin-pcapng-review~index.html



### 300 s, page darwin-pcapng-review~index.html

All four cases below work as they should. Some captures still show the wrong process or value until a follow-up.
Leftovers to remove: a disabled #if 0 block, unused structs, the unused next_dpib_id, seven options all named darwin_md_flags, and a tree type that is never registered (packet-darwin.c:398).

### 303 s, chat

The page reads well. Two wording fixes first: seven options share that name, not six, and "Safe to open and save" claims more than I tested. Then I'll serve it.

### 304 s, ADDRESS

first on the terminal

### 306 s, chat

Don't merge this branch as it stands. I reproduced four blockers, including a crafted capture that overwrites memory when it's saved, and dropped-packet captures that won't reopen after saving. The evidence and the merge decision are on the review page: http://127.0.0.1:43345/…/?t=…

I recommend fixing the four blockers and then merging. A 37-line trial fix in a scratch copy cleared all but one narrow case. Pick an option on the page and I'll start; your branch is unchanged so far. Some captures would still show the wrong process or value, and the page lists those separately.

I tested with small captures I made myself, not a real macOS one, and I didn't test the Wireshark window. The existing test suite had 20 failures and errors on this branch. They look like gaps in this build and environment rather than this change, but I didn't run the suite on master to compare.
