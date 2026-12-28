"""Download the slicer that print estimates come from (src/infill_worker/slicer.py) into a folder:

    python3 get_slicer.py /slicer

It is PancakeSlicer's engine (AGPL-3.0, https://github.com/ZimengXiong/PancakeSlicer), a command-line program built on
OrcaSlicer's: a pinned release, checked against its hash, and only the files slicing needs. Both worker images run this
(Dockerfile, apps/server/scripts/sandbox-template.ts). The release is for x86-64 Linux only: anywhere else the folder
stays empty, and the worker says it has no slicer.
"""

import hashlib
import io
import platform
import sys
import tarfile
import urllib.request
from pathlib import Path

VERSION = "0.6.2-dev"
SHA256 = "67c6410a7d1b56c159618ce0f636e4a5723d362a3311b924eac56e336d458280"
URL = f"https://github.com/ZimengXiong/PancakeSlicer/releases/download/v{VERSION}/PancakeSlicer-{VERSION}-linux-x64.tar.gz"
# The rest is for its app: fonts, sample models, and the vendors' profiles, which the catalog has in one file.
KEEP = ("nonplanar_slice_tool", "lib/", "resources/catalog/", "resources/info/", "resources/nonplanar/", "resources/printers/")


def main() -> None:
    target = Path(sys.argv[1])
    target.mkdir(parents=True, exist_ok=True)
    if (sys.platform, platform.machine()) != ("linux", "x86_64"):
        print(f"No slicer for {sys.platform} {platform.machine()}: print estimates are off")
        return
    with urllib.request.urlopen(URL, timeout=120) as response:
        data = response.read()
    if (got := hashlib.sha256(data).hexdigest()) != SHA256:
        raise SystemExit(f"{URL} has the hash {got}, not {SHA256}")
    with tarfile.open(fileobj=io.BytesIO(data)) as archive:
        members = []
        for member in archive.getmembers():
            path = member.name.split("/", 1)[-1]
            engine = path.removeprefix("resources/engine/")
            if path != "LICENSE" and (engine == path or not engine.startswith(KEEP)):
                continue
            member.name = engine
            members.append(member)
        archive.extractall(target, members, filter="data")
    # It finds its other files next to this folder, so it has to be there.
    (target / "resources/profiles").mkdir()
    (target / "VERSION").write_text(f"PancakeSlicer {VERSION}\n")


main()
