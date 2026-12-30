"""List or extract single files from a large zip hosted on Hugging Face, using HTTP range requests.

    python tools/hf_zip.py list <pattern>
    python tools/hf_zip.py get <out_dir> <member> [<member> ...]
"""
import io, os, re, sys, urllib.request, zipfile

URL = "https://huggingface.co/datasets/SimulaMet-HOST/HyperKvasir/resolve/main/hyper-kvasir-labeled-images.zip"


class HttpFile(io.RawIOBase):
    def __init__(self, url, block=1 << 20):
        r = urllib.request.urlopen(urllib.request.Request(url, headers={"Range": "bytes=0-0"}))
        self.size = int(r.headers["Content-Range"].split("/")[1])
        self.url, self.pos, self.block, self.cache = url, 0, block, {}

    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos

    def seek(self, off, whence=0):
        self.pos = off + (0 if whence == 0 else self.pos if whence == 1 else self.size)
        return self.pos

    def _get(self, i):
        if i not in self.cache:
            a = i * self.block
            b = min(a + self.block, self.size) - 1
            req = urllib.request.Request(self.url, headers={"Range": f"bytes={a}-{b}"})
            self.cache[i] = urllib.request.urlopen(req).read()
        return self.cache[i]

    def read(self, n=-1):
        n = self.size - self.pos if n < 0 else min(n, self.size - self.pos)
        out = b""
        while len(out) < n:
            i, o = divmod(self.pos, self.block)
            chunk = self._get(i)[o:o + n - len(out)]
            out += chunk
            self.pos += len(chunk)
        return out

    def readinto(self, b):
        d = self.read(len(b)); b[:len(d)] = d; return len(d)


if __name__ == "__main__":
    z = zipfile.ZipFile(HttpFile(URL))
    if sys.argv[1] == "list":
        names = [n for n in z.namelist() if re.search(sys.argv[2], n)]
        print(len(names)); print("\n".join(names[:400]))
    else:
        os.makedirs(sys.argv[2], exist_ok=True)
        for m in sys.argv[3:]:
            with open(os.path.join(sys.argv[2], os.path.basename(m)), "wb") as f:
                f.write(z.read(m))
            print(m)
