"""Yangi app.asar yig'ish: asl app.asar (node_modules bilan) + loyihadagi o'zgargan fayllar.

python -I pack_asar.py <asl app.asar> <loyiha papkasi> <chiqish app.asar> <versiya>

- Asl arxivdagi har bir fayl loyihada shu yo'lda bo'lsa — loyihadagi nusxa olinadi (node_modules dan tashqari).
- Loyihada bor, arxivda yo'q fayllar (src/ ichida) qo'shiladi.
- package.json: asl arxivdagisi olinadi, faqat "version" o'zgartiriladi (build sozlamasi arxivga kirmaydi).
- Integrity (SHA256, 4 MB bloklar) yangi tarkib bo'yicha qayta hisoblanadi.
- Oxirida chiqish fayli qayta o'qilib, har bir fayl kutilgan tarkib bilan solishtiriladi.
"""
import hashlib
import json
import os
import struct
import sys

BLOCK = 4 * 1024 * 1024


def read_asar(path):
    buf = open(path, "rb").read()
    json_len = struct.unpack("<I", buf[12:16])[0]
    header = json.loads(buf[16:16 + json_len].decode("utf-8"))
    base = 8 + struct.unpack("<I", buf[4:8])[0]
    return buf, header, base


def walk(node, prefix=""):
    for name, v in node.get("files", {}).items():
        p = prefix + "/" + name if prefix else name
        if "files" in v:
            yield from walk(v, p)
        else:
            yield p, v


def integrity(data):
    blocks = [hashlib.sha256(data[i:i + BLOCK]).hexdigest() for i in range(0, max(len(data), 1), BLOCK)]
    return {"algorithm": "SHA256", "hash": hashlib.sha256(data).hexdigest(), "blockSize": BLOCK, "blocks": blocks}


def main():
    src_asar, project, out_asar, version = sys.argv[1:5]
    buf, header, base = read_asar(src_asar)

    contents = {}   # yo'l -> bytes (faqat arxiv ichidagi, unpacked/link emas)
    replaced, added = [], []
    for p, v in walk(header):
        if v.get("unpacked") or "link" in v:
            continue
        off = int(v["offset"])
        data = buf[base + off: base + off + int(v["size"])]
        local = os.path.join(project, *p.split("/"))
        if p == "package.json":
            pkg = json.loads(data.decode("utf-8"))
            pkg["version"] = version
            new = (json.dumps(pkg, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
            if new != data:
                replaced.append(p)
            data = new
        elif not p.startswith("node_modules/") and os.path.isfile(local):
            new = open(local, "rb").read()
            if new != data:
                replaced.append(p)
            data = new
        contents[p] = data

    # Loyihaning src/ ichida yangi fayllar
    for root, _, files in os.walk(os.path.join(project, "src")):
        for f in files:
            rel = os.path.relpath(os.path.join(root, f), project).replace(os.sep, "/")
            if rel not in contents:
                contents[rel] = open(os.path.join(root, f), "rb").read()
                added.append(rel)
                node = header
                parts = rel.split("/")
                for d in parts[:-1]:
                    node = node.setdefault("files", {}).setdefault(d, {"files": {}})
                node.setdefault("files", {})[parts[-1]] = {"size": 0, "offset": "0"}

    # Ofsetlarni ketma-ket qayta yozish (header tartibida)
    body = bytearray()
    for p, v in walk(header):
        if v.get("unpacked") or "link" in v:
            continue
        data = contents[p]
        v["offset"] = str(len(body))
        v["size"] = len(data)
        if "integrity" in v or p in added:
            v["integrity"] = integrity(data)
        body += data

    js = json.dumps(header, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    pad = (4 - len(js) % 4) % 4
    header_pickle = struct.pack("<II", 4 + len(js) + pad, len(js)) + js + b"\0" * pad
    size_pickle = struct.pack("<II", 4, len(header_pickle))
    with open(out_asar, "wb") as fh:
        fh.write(size_pickle + header_pickle + bytes(body))

    # Tekshiruv: qayta o'qib solishtiramiz
    buf2, header2, base2 = read_asar(out_asar)
    bad = 0
    n = 0
    for p, v in walk(header2):
        if v.get("unpacked") or "link" in v:
            continue
        n += 1
        off = int(v["offset"])
        got = buf2[base2 + off: base2 + off + int(v["size"])]
        if got != contents[p] or ("integrity" in v and v["integrity"]["hash"] != hashlib.sha256(got).hexdigest()):
            bad += 1
            print("MOS EMAS:", p)
    print("fayllar:", n, "| almashtirildi:", len(replaced), "| qo'shildi:", len(added), "| xato:", bad)
    for p in replaced:
        print("  ~", p)
    for p in added:
        print("  +", p)
    print("hajm:", os.path.getsize(out_asar))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
