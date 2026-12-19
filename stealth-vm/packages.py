"""Populate the builder's read-only Alpine mirror."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re
import subprocess
import sys


def fetch(name):
    target = Path("repo", name)
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.is_file():
        return
    url = "https://dl-cdn.alpinelinux.org/alpine/v3.23/" + name
    tmp = target.with_suffix(".part")
    subprocess.run(["curl", "-fsSL", "--retry", "3", "--max-time", "180", url, "-o", tmp], check=True)
    tmp.replace(target)


if len(sys.argv) == 1:
    for repo in ["main", "community"]:
        fetch(repo + "/aarch64/APKINDEX.tar.gz")
else:
    names = {line[6:] for line in Path(sys.argv[1]).read_text().splitlines()
             if re.fullmatch(r"/repo/(main|community)/aarch64/[\w.+~-]+\.apk", line)}
    if not names:
        raise ValueError("No packages resolved")
    print(f"Alpine packages: {len(names)}", flush=True)
    with ThreadPoolExecutor(12) as pool:
        list(pool.map(fetch, sorted(names)))
