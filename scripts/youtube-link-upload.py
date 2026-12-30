#!/usr/bin/env python3
"""Send one big video through a Studio upload link (server/src/youtube-link.ts). Python 3, nothing to install.
Usage: UPLOAD_KEY=... python3 youtube-link-upload.py URL FILE     (run it again after a stop: it goes on where it was)"""
import json, os, sys, time, urllib.error, urllib.request

url, path = sys.argv[1], sys.argv[2]
key, size = os.environ["UPLOAD_KEY"], os.path.getsize(path)


def call(method, data=None, headers={}):
    req = urllib.request.Request(url, data=data, method=method, headers={"X-Upload-Key": key, "User-Agent": "video-upload/1", **headers})
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.load(r)


def asked(fn):
    for n in range(8):
        try:
            return fn()
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")[:300]
            if e.code not in (409, 429, 500, 502, 503, 504):
                sys.exit(f"Stopped: HTTP {e.code} {msg}")
            print("retry:", e.code, msg, flush=True)
        except (urllib.error.URLError, OSError) as e:
            print("retry:", e, flush=True)
        time.sleep(min(60, 2 ** (n + 1)))
        if fn is not status:
            return asked(status)  # a lost answer: ask how far the file got
    sys.exit("Stopped after 8 tries. Run it again later")


def status():
    return call("GET")


st = asked(status)
if st["size"] != size:
    sys.exit(f"This link is for a file of {st['size']} bytes, and this file has {size}")
with open(path, "rb") as f:
    while not st["done"]:
        a = st["received"]
        f.seek(a)
        part = f.read(st["partBytes"])
        head = {"Content-Type": "application/octet-stream", "Content-Range": f"bytes {a}-{a + len(part) - 1}/{size}"}
        st = asked(lambda: call("PUT", part, head))
        print(f"{st['received'] * 100 // size}%", flush=True)
print("Done: the whole file is on YouTube (private)")
