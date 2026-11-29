"""Dasturchining yangi E-Code POS versiyasini `dasturchi` branchiga olib kelish.

python -I tools/dasturchi_import.py <E-Code-POS-Setup-X.exe yoki app.asar>

- O'rnatish faylidan (electron-builder NSIS) ichidagi 7z arxiv topiladi va `app.asar` 7za bilan ochiladi.
- `app.asar` dan node_modules dan tashqari hamma fayl (src/, package.json) olinadi.
- `dasturchi` branchi (dasturchining asl kodi, dorixona o'zgarishlarisiz) vaqtinchalik worktree da shu fayllar bilan
  almashtiriladi va commit qilinadi. Joriy branch va ishchi papkaga tegilmaydi.
- Keyin dorixona branchida: `git merge dasturchi` (to'qnashuv bo'lsa qo'lda hal qilinadi, versiya bizniki qoladi).

7za qidiriladigan joylar: SEVEN_ZIP muhit o'zgaruvchisi, electron-builder keshi, Program Files\\7-Zip.
"""
import glob
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRANCH = "dasturchi"
SIG = b"7z\xbc\xaf\x27\x1c"


def git(*args, cwd=ROOT, check=True):
    r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, encoding="utf-8")
    if check and r.returncode != 0:
        sys.exit(f"git {' '.join(args)}: {r.stderr.strip()}")
    return r.stdout.strip()


def find_7za():
    cands = [os.environ.get("SEVEN_ZIP", "")]
    cands += glob.glob(os.path.join(os.environ.get("LOCALAPPDATA", ""), "electron-builder", "Cache", "7zip*", "*",
                                    "bin", "7za.exe"))
    cands += [r"C:\Program Files\7-Zip\7z.exe", r"C:\Program Files (x86)\7-Zip\7z.exe"]
    for c in cands:
        if c and os.path.isfile(c):
            return c
    sys.exit("7za topilmadi: 7-Zip o'rnating yoki SEVEN_ZIP ga 7z.exe yo'lini yozing")


def asar_from_exe(exe, tmp):
    seven = find_7za()
    data = open(exe, "rb").read()
    i = data.find(SIG)
    while i != -1:
        part = os.path.join(tmp, "part.7z")
        open(part, "wb").write(data[i:])
        out = os.path.join(tmp, f"x{i}")
        subprocess.run([seven, "x", part, f"-o{out}", "-y", "app.asar", "-r"], capture_output=True)
        found = glob.glob(os.path.join(out, "**", "app.asar"), recursive=True)
        if found:
            return found[0]
        i = data.find(SIG, i + 1)
    sys.exit("o'rnatish faylida app.asar topilmadi")


def asar_files(path):
    buf = open(path, "rb").read()
    json_len = struct.unpack("<I", buf[12:16])[0]
    header = json.loads(buf[16:16 + json_len].decode("utf-8"))
    base = 8 + struct.unpack("<I", buf[4:8])[0]

    def walk(node, prefix=""):
        for name, v in node.get("files", {}).items():
            p = prefix + "/" + name if prefix else name
            if "files" in v:
                yield from walk(v, p)
            else:
                yield p, v

    out = {}
    for p, v in walk(header):
        if p.split("/")[0] == "node_modules" or v.get("unpacked") or "link" in v:
            continue
        off = base + int(v["offset"])
        out[p] = buf[off:off + int(v["size"])]
    return out


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    src = os.path.abspath(sys.argv[1])
    if not os.path.isfile(src):
        sys.exit(f"fayl yo'q: {src}")
    if not git("rev-parse", "--verify", "--quiet", f"refs/heads/{BRANCH}", check=False):
        sys.exit(f"`{BRANCH}` branchi yo'q (asos: dasturchining 1.0.85 kodi, birinchi commit)")

    tmp = tempfile.mkdtemp(prefix="dasturchi-")
    wt = os.path.join(tmp, "wt")
    try:
        asar = src if src.lower().endswith(".asar") else asar_from_exe(src, tmp)
        files = asar_files(asar)
        if "package.json" not in files:
            sys.exit("app.asar ichida package.json yo'q")
        version = json.loads(files["package.json"].decode("utf-8")).get("version", "?")

        git("worktree", "add", "--quiet", wt, BRANCH)
        for name in os.listdir(wt):
            if name != ".git":
                p = os.path.join(wt, name)
                shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)
        for p, data in files.items():
            dst = os.path.join(wt, *p.split("/"))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            open(dst, "wb").write(data)
        git("add", "-A", cwd=wt)
        stat = git("diff", "--cached", "--stat", cwd=wt)
        if not stat:
            print(f"{version}: `{BRANCH}` dagi kod bilan bir xil, o'zgarish yo'q")
            return
        ident = []
        if not git("config", "user.name", check=False):
            name, email = git("log", "-1", "--format=%an%n%ae", BRANCH).split("\n")
            ident = ["-c", f"user.name={name}", "-c", f"user.email={email}"]
        git(*ident, "commit", "--quiet", "-m",
            f"Dasturchi E-Code POS {version}: asl kod ({os.path.basename(src)} dan)", cwd=wt)
        print(stat)
        print(f"\n{version} `{BRANCH}` ga yozildi: {git('rev-parse', '--short', BRANCH)}")
        print(f"Endi dorixona branchida: git merge {BRANCH}")
    finally:
        if os.path.isdir(wt):
            git("worktree", "remove", "--force", wt, check=False)
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
