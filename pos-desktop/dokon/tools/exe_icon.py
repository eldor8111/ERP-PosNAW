"""PE (exe) faylidan asosiy ikonka guruhini .ico qilib ajratib olish (faqat o'qish).

python -I exe_icon.py <exe> <chiqish.ico>
"""
import struct
import sys


def main():
    exe, out = sys.argv[1:3]
    d = open(exe, "rb").read()
    pe = struct.unpack_from("<I", d, 0x3C)[0]
    nsec = struct.unpack_from("<H", d, pe + 6)[0]
    opt_size = struct.unpack_from("<H", d, pe + 20)[0]
    opt = pe + 24
    magic = struct.unpack_from("<H", d, opt)[0]
    dd = opt + (112 if magic == 0x20B else 96)
    rsrc_rva, _ = struct.unpack_from("<II", d, dd + 2 * 8)
    secs = []
    so = opt + opt_size
    for i in range(nsec):
        vsize, va, rsize, raw = struct.unpack_from("<IIII", d, so + i * 40 + 8)
        secs.append((va, max(vsize, rsize), raw))

    def rva2off(rva):
        for va, size, raw in secs:
            if va <= rva < va + size:
                return rva - va + raw
        raise ValueError(hex(rva))

    base = rva2off(rsrc_rva)

    def entries(off):
        named, ids = struct.unpack_from("<HH", d, off + 12)
        for k in range(named + ids):
            name, ptr = struct.unpack_from("<II", d, off + 16 + k * 8)
            yield name, ptr

    def leaf(ptr):
        # ichki katalog bo'lsa birinchi yozuvga tushamiz (til)
        while ptr & 0x80000000:
            ptr = next(entries(base + (ptr & 0x7FFFFFFF)))[1]
        rva, size = struct.unpack_from("<II", d, base + ptr)
        o = rva2off(rva)
        return d[o:o + size]

    types = dict(entries(base))
    icons = {}
    for name, ptr in entries(base + (types[3] & 0x7FFFFFFF)):
        icons[name] = leaf(ptr)
    group_ptr = next(entries(base + (types[14] & 0x7FFFFFFF)))[1]
    grp = leaf(group_ptr)
    _, _, count = struct.unpack_from("<HHH", grp, 0)
    items = []
    for k in range(count):
        w, h, cc, res, planes, bpp, size, icon_id = struct.unpack_from("<BBBBHHIH", grp, 6 + k * 14)
        items.append((w, h, cc, res, planes, bpp, icons[icon_id]))
    head = struct.pack("<HHH", 0, 1, len(items))
    off = 6 + 16 * len(items)
    dirs, blobs = b"", b""
    for w, h, cc, res, planes, bpp, blob in items:
        dirs += struct.pack("<BBBBHHII", w, h, cc, res, planes, bpp, len(blob), off + len(blobs))
        blobs += blob
    open(out, "wb").write(head + dirs + blobs)
    print("ikonkalar:", [(w or 256, h or 256, bpp) for w, h, cc, res, planes, bpp, _ in items])


if __name__ == "__main__":
    main()
