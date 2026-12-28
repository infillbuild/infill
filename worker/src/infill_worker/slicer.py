"""How long a plate takes to print and how much filament it uses, by slicing it.

The slicer is a program of its own (get_slicer.py puts it in the worker images), run on the plate as an STL with the
printer, filament and process presets of its catalog and the project's print settings on top. It shares the worker's
memory, so a plate that takes it too much, or too long, gets no estimate. It also stops when the server has another job
for the worker: a build never waits for an estimate.
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import tempfile
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from infill_worker import bambu

TIME_LIMIT_S = 90.0
MEMORY_LIMIT_MB = 1200


def folder() -> Path | None:
    """Where the slicer is, or None on a machine without one."""
    root = os.environ.get("INFILL_SLICER")
    return Path(root) if root and (Path(root) / "nonplanar_slice_tool").is_file() else None


def presets(profile: dict[str, Any], material: str) -> dict[str, str] | None:
    """The catalog's names for a printer, a filament and a process, or None for a material it has no match for."""
    printer = bambu.PRINTER_MODELS.get(str(profile["printer"]["id"]))
    # The first one named wins, as in the 3MF: "ABS / ASA" prints as ABS.
    named = sorted((material.lower().find(key), family) for key, family in bambu.FILAMENT_FAMILIES if key in material.lower())
    filament = named[0][1] if named else "Bambu PLA Basic" if "pla" in material.lower() else None
    if printer is None or filament is None:
        return None
    # "0.20mm Standard @BBL A1": the catalog has one name for every printer, and picks the printer's own by itself.
    process = str(profile["process"]["preset"]).split(" @", 1)[0]
    return {"printer": f"{printer} {float(profile['nozzle']):g} nozzle", "process": process, "filament": filament}


def estimate(stl: Path, profile: dict[str, Any], material: str, cancelled: Callable[[], bool] = lambda: False) -> dict[str, Any]:
    """{"seconds", "grams"}, or {"none": why} when there is no estimate: "unavailable" (no slicer here), "material" (no preset
    for it), "complex" (over the limits), "interrupted" (cancelled said so) or "failed", with what the slicer said as
    "message"."""
    root = folder()
    if root is None:
        return {"none": "unavailable"}
    names = presets(profile, material)
    if names is None:
        return {"none": "material"}
    width, depth, _ = (float(v) for v in profile["printer"]["buildVolume"])
    work = Path(tempfile.mkdtemp(prefix="infill-slice-"))
    report = work / "report.json"
    command = [str(root / "nonplanar_slice_tool"), "--catalog", str(root / "resources/catalog"), "--profiles", str(root / "resources/profiles")]
    for kind, name in names.items():
        command += [f"--{kind}", name]
    for key, value in bambu.overrides(profile["process"], {"sparse_infill_density": None}).items():
        command += ["--set", f"{key}={value}"]
    command += ["--center", f"{width / 2:g},{depth / 2:g}", "--force-planar", "--low-memory", "--json", str(report), "-o", str(work / "plate.gcode"), str(stl)]
    try:
        with (work / "log.txt").open("w+b") as log:
            env = {"HOME": str(work), "TMPDIR": str(work), "PATH": "/usr/bin:/bin"}
            proc = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, cwd=work, env=env)
            if stopped := _wait(proc, cancelled):
                return {"none": stopped}
            if proc.returncode != 0:
                log.seek(max(0, log.seek(0, os.SEEK_END) - 2000))
                said = log.read().decode(errors="replace")
                print(f"[slicer] exit {proc.returncode}: {said}")
                return {"none": "failed", "message": _reason(said)}
        out = json.loads(report.read_text())
        return {"seconds": round(out["totals"]["estimated_time_s"]), "grams": round(out["statistics"]["total_weight_g"], 1)}
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _wait(proc: subprocess.Popen[bytes], cancelled: Callable[[], bool]) -> str | None:
    """Waits for it, within the limits on time and memory. Why it was stopped, or None when it ended by itself."""
    try:
        # When memory runs out before its limit does, the kernel ends the slicer and not the worker.
        Path(f"/proc/{proc.pid}/oom_score_adj").write_text("1000")
    except OSError:
        pass
    deadline = time.monotonic() + TIME_LIMIT_S
    while True:
        try:
            return "complex" if proc.wait(timeout=0.1) == -signal.SIGKILL else None
        except subprocess.TimeoutExpired:
            over = time.monotonic() > deadline or _memory_mb(proc.pid) > MEMORY_LIMIT_MB
            if over or cancelled():
                proc.kill()
                proc.wait()
                return "complex" if over else "interrupted"


def _reason(said: str) -> str:
    """The slicer's own words for why it refused a plate: a line of JSON, the last it wrote."""
    for line in reversed(said.splitlines()):
        try:
            return str(json.loads(line)["error"]["detail"]).split("\n", 1)[0].replace("plate.stl", "The plate")[:200]
        except (ValueError, KeyError, TypeError):
            continue
    return ""


def _memory_mb(pid: int) -> float:
    try:
        status = Path(f"/proc/{pid}/status").read_text()
    except OSError:
        return 0
    return next((int(line.split()[1]) / 1024 for line in status.splitlines() if line.startswith("VmRSS:")), 0)
