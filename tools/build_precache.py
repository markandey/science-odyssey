#!/usr/bin/env python3
"""Regenerates the service-worker precache manifest (embedded in sw.js) and version.json.

Run after changing any file:  python3 tools/build_precache.py

The manifest is written INTO sw.js (no importScripts) so a cached sw.js can never
pair with a stale sw-assets.js. A short version stamp is also injected into
index.html and version.json so the running app can show its build id and detect
updates even when GitHub Pages serves Cache-Control: max-age=600.
"""
import hashlib
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INCLUDE_DIRS = ["css", "js", "icons", "templates", "vendor"]
INCLUDE_FILES = ["index.html", "manifest.json", "version.json"]
SKIP_EXT = {".map", ".md5", ".pyc"}
SKIP_NAMES = {"sw-assets.js"}  # leftover from older builds; do not precache
VERSION_LINE = "// precache-version: "
MANIFEST_START = "/* __SO_MANIFEST_START__ */"
MANIFEST_END = "/* __SO_MANIFEST_END__ */"


def read(path):
    with open(path, "rb") as f:
        return f.read()


def write(path, data):
    with open(path, "w", encoding="utf-8") as f:
        f.write(data)


def normalize_index(text):
    """Strip injected version so the hash is stable across stamp/re-stamp."""
    text = re.sub(r'(<meta name="so-version" content=")[^"]*(")', r"\1unknown\2", text)
    text = re.sub(r'(data-so-ver=")[^"]*(")', r"\1unknown\2", text)
    text = re.sub(r'(id="appVersion"[^>]*title=")[^"]*(")', r"\1App version — tap to check for updates\2", text)
    text = re.sub(r'(id="appVersion"[^>]*>)[^<]*', r"\1v ····", text)
    text = re.sub(r'(window\.SO_VERSION\s*=\s*")[^"]*(")', r"\1unknown\2", text)
    return text


def normalize_sw(data):
    text = data.decode("utf-8", "replace")
    text = re.sub(r"^// precache-version: .*?\n", "", text)
    text = re.sub(
        re.escape(MANIFEST_START) + r".*?" + re.escape(MANIFEST_END),
        MANIFEST_START + "\nself.SO_VERSION = \"dev\";\nself.SO_ASSETS = [\"./\"];\nself.SO_HASHES = { \"./\": \"dev\" };\n" + MANIFEST_END,
        text,
        count=1,
        flags=re.S,
    )
    return text.encode("utf-8")


def collect_files():
    files = list(INCLUDE_FILES)
    for d in INCLUDE_DIRS:
        for base, dirs, names in os.walk(os.path.join(ROOT, d)):
            dirs[:] = [x for x in dirs if x != "__pycache__"]
            for n in sorted(names):
                if os.path.splitext(n)[1] in SKIP_EXT or n.startswith(".") or n in SKIP_NAMES:
                    continue
                files.append(os.path.relpath(os.path.join(base, n), ROOT).replace(os.sep, "/"))
    return sorted(set(files))


def file_digest(rel):
    path = os.path.join(ROOT, rel)
    data = read(path)
    if rel == "index.html":
        data = normalize_index(data.decode("utf-8", "replace")).encode("utf-8")
    elif rel == "sw.js":
        data = normalize_sw(data)
    elif rel == "version.json":
        data = b'{"version":"unknown"}'
    return hashlib.sha256(data).hexdigest()


def stamp_index(version):
    path = os.path.join(ROOT, "index.html")
    text = open(path, encoding="utf-8").read()
    text = re.sub(r'(<meta name="so-version" content=")[^"]*(")', r"\g<1>%s\g<2>" % version, text)
    text = re.sub(r'(data-so-ver=")[^"]*(")', r"\g<1>%s\g<2>" % version, text)
    text = re.sub(r'(id="appVersion"[^>]*title=")[^"]*(")', r"\g<1>App version %s — tap to check for updates\g<2>" % version, text)
    text = re.sub(r'(id="appVersion"[^>]*>)[^<]*', r"\g<1>v %s" % version, text)
    text = re.sub(r'(window\.SO_VERSION\s*=\s*")[^"]*(")', r"\g<1>%s\g<2>" % version, text)
    write(path, text)


def stamp_version_json(version, nfiles, mb):
    write(
        os.path.join(ROOT, "version.json"),
        json.dumps({"version": version, "files": nfiles, "mb": round(mb, 1)}, indent=2) + "\n",
    )


def stamp_sw(version, assets, hashes):
    path = os.path.join(ROOT, "sw.js")
    text = open(path, encoding="utf-8").read()
    text = re.sub(r"^// precache-version: .*?\n", "", text)
    manifest = (
        MANIFEST_START + "\n"
        + "self.SO_VERSION = %s;\n" % json.dumps(version)
        + "self.SO_ASSETS = %s;\n" % json.dumps(assets, indent=1)
        + "self.SO_HASHES = %s;\n" % json.dumps(hashes, indent=1)
        + MANIFEST_END
    )
    if MANIFEST_START not in text:
        raise SystemExit("sw.js is missing %s markers" % MANIFEST_START)
    text = re.sub(
        re.escape(MANIFEST_START) + r".*?" + re.escape(MANIFEST_END),
        lambda _m: manifest,
        text,
        count=1,
        flags=re.S,
    )
    write(path, VERSION_LINE + version + "\n" + text)


def main():
    files = collect_files()
    # version.json may not exist yet on a first run
    if "version.json" not in files:
        files = sorted(files + ["version.json"])

    h = hashlib.sha256()
    total = 0
    # Include the (normalized) service worker logic in the version, too.
    for rel in files + ["sw.js"]:
        path = os.path.join(ROOT, rel)
        if rel == "version.json":
            data = b'{"version":"unknown"}'
        elif not os.path.exists(path):
            continue
        else:
            data = read(path)
            if rel == "index.html":
                data = normalize_index(data.decode("utf-8", "replace")).encode("utf-8")
            elif rel == "sw.js":
                data = normalize_sw(data)
        if os.path.exists(path) and rel != "version.json":
            total += os.path.getsize(path)
        h.update(rel.encode() + b"\0" + data)
    version = h.hexdigest()[:12]

    stamp_version_json(version, len(files), total / 1e6)
    stamp_index(version)

    # Hashes used for Cache Storage reuse are of the *served* bytes (after stamping).
    served = {}
    for rel in files:
        raw = read(os.path.join(ROOT, rel))
        served["./" + rel] = hashlib.sha256(raw).hexdigest()[:16]
    assets = ["./"] + ["./" + f for f in files]
    hashes = {a: served[a] for a in assets if a in served}
    hashes["./"] = served["./index.html"]

    stamp_sw(version, assets, hashes)
    print("precache: %d files, %.1f MB, version %s" % (len(assets), total / 1e6, version))


if __name__ == "__main__":
    main()
