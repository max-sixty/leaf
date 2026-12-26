"""Small pcapng files with Darwin blocks and options, one for each case."""
import struct, pathlib, sys
out = pathlib.Path(sys.argv[1]); E = "<"
def pad(b): return b + b"\0" * (-len(b) % 4)
def opt(c, v): return struct.pack(E + "HH", c, len(v)) + pad(v)
END = struct.pack("<HH", 0, 0)
def block(t, body, opts=b""):
    b = body + (opts + struct.pack(E + "HH", 0, 0) if opts else b"")
    n = len(b) + 12
    return struct.pack(E + "II", t, n) + b + struct.pack(E + "I", n)
def shb(): return block(0x0A0D0D0A, struct.pack(E + "IHHq", 0x1A2B3C4D, 1, 0, -1))
def idb(): return block(1, struct.pack(E + "HHI", 1, 0, 65535))
def dpib(pid, name=b"curl", uuid=bytes(range(16)), extra=b""):
    o = (opt(2, name) if name is not None else b"") + (opt(4, uuid) if uuid is not None else b"") + extra
    return block(0x80000001, struct.pack(E + "I", pid), o)
FR = bytes.fromhex("ffffffffffff0200000000010800") + bytes(46)
def epb(opts=b""):
    return block(6, struct.pack(E + "IIIII", 0, 0, 1, len(FR), len(FR)) + pad(FR), opts)
def u32(c, v): return opt(c, struct.pack(E + "I", v))
def u16(c, v): return opt(c, struct.pack(E + "H", v))
P, SVC, EP, FL, FLOW, TAG, REASON, LINE, FUNC, GEN = range(32769, 32779)
H = shb() + idb()
c = {}
c["all"] = H + dpib(501, b"curl") + dpib(77, b"nsurlsessiond") + epb(u32(P,0)+u32(EP,1)+u32(SVC,0x64)+u32(FL,0x29)+u32(FLOW,0xabcd)+u16(TAG,0x1234)+u32(REASON,7)+u16(LINE,321)+opt(FUNC,b"tcp_input")+u32(GEN,42))
c["gencnt"] = H + epb(u32(GEN,42))
c["same_eproc"] = H + dpib(501) + epb(u32(P,0))
c["only_eproc"] = H + dpib(501, b"first") + dpib(77, b"second") + epb(u32(EP,1))
c["missing"] = H + epb(u32(P,5))
c["noname"] = H + dpib(501, None) + epb(u32(P,0))
c["sections"] = H + dpib(1, b"one") + epb(u32(P,0)) + H + dpib(2, b"two") + epb(u32(P,0))
c["svc256"] = H + epb(u32(SVC, 0x12C))
c["tag_dirty"] = H + epb(struct.pack("<HHHH", TAG, 2, 0x1234, 0xBEEF))
c["u16opts"] = H + epb(u16(TAG,0x1234)+u16(LINE,321)+u32(GEN,42))
c["func9"] = H + epb(opt(FUNC, b"tcp_input"))
c["func8"] = H + epb(opt(FUNC, b"tcp_inpt"))
c["badopt"] = H + dpib(501, b"curl", None, opt(9, b"abcd") ) + epb(u32(P,0))
c["comment"] = H + dpib(501, b"curl", None, opt(1, b"hello") ) + epb(u32(P,0))
c["uuid32"] = H + dpib(501, b"curl", bytes(range(200))) + epb(u32(P,0))
c["uuid8"] = H + dpib(501, b"curl", bytes(range(8))) + epb(u32(P,0))
c["badlen"] = H + epb(opt(P, b"\1\2"))
c["trunc"] = H + block(0x80000001, struct.pack("<I", 501), b"")[:12]
bad = bytearray(H + dpib(501)); bad[-4:] = struct.pack("<I", 999)
c["trailer"] = bytes(bad) + epb()
bad = bytearray(shb() + dpib(501)); bad[-4:] = struct.pack("<I", 999)
c["trailer_first"] = bytes(bad) + epb()
E = ">"
c["bigendian"] = shb() + idb() + dpib(501) + epb(u32(P,0)+u32(SVC,0x12C)+u16(TAG,0x1234))
E = "<"
# An Exported PDU that names the options' dissector table, which then gets no data.
def tag(t, v): return struct.pack(">HH", t, len(pad(v))) + pad(v)
pdu = tag(14, b"pcapng_packet_block_option") + tag(32, struct.pack(">I", 32769)) + struct.pack(">HH", 0, 0) + b"abcd"
c["exppdu"] = shb() + block(1, struct.pack("<HHI", 252, 0, 65535)) + block(6, struct.pack("<IIIII", 0, 0, 1, len(pdu), len(pdu)) + pad(pdu))
for n, b in c.items(): (out / f"{n}.pcapng").write_bytes(b)
