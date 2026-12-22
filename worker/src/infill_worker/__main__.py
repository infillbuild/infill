"""Infill geometry worker.

Speaks newline-delimited JSON on a private copy of stdout:
    request:  {"id": 1, "method": "build", "params": {...}}
    response: {"id": 1, "result": {...}, "peak_mb": 412.5}  or  {"id": 1, "error": {"message": "..."}, "peak_mb": ...}
    before a build's response, as each stage starts: {"id": 1, "event": "stage", "stage": "assembly"}

peak_mb is the most memory the process has held so far, so the server can tell a job that went over its limit
between two of its memory checks.

File descriptor 1 is redirected to stderr at startup, so anything the kernel or
a model script prints can never corrupt the protocol stream.
"""

from __future__ import annotations

import json
import os
import resource
import sys
import traceback
from typing import Any

WARM_UP_MODEL = """from build123d import *
import infill

def model():
    return infill.Part("Warm-up", Box(10, 10, 10) - Cylinder(2, 10))
"""


def main() -> None:
    proto_fd = os.dup(1)
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    out = os.fdopen(proto_fd, "w", buffering=1, encoding="utf-8")

    # Import after the redirect: OCCT can print during import.
    from infill_worker import build as builder
    from infill_worker import guard, project_checks
    from infill_worker.export import export
    from infill_worker.params import ParamEditError, set_param_default

    # A worker that gets saved while it runs (a hosted sandbox's template): what it loads lazily gets loaded now, and the
    # file says it can be saved.
    ready_file = os.environ.get("INFILL_READY_FILE")
    if ready_file:
        builder.run_build({"model.py": WARM_UP_MODEL}, {}, None)

    guard.install()

    def send(msg: dict[str, Any]) -> None:
        if "event" not in msg:
            msg["peak_mb"] = peak_mb()
        out.write(json.dumps(msg, separators=(",", ":")) + "\n")
        out.flush()

    send({"id": 0, "event": "ready", "pid": os.getpid()})
    if ready_file:
        with open(ready_file, "w", encoding="utf-8") as f:
            f.write("ready")

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError as exc:
            send({"id": None, "error": {"message": f"bad request: {exc}"}})
            continue
        rid = req.get("id")
        method = req.get("method")
        params = req.get("params") or {}
        try:
            # A version saved before offsets were put in order keeps its face numbers.
            builder.number_as(params.get("rebuilds" if method == "build" else "geometryDigest"))
            if method in ("describe", "match", "query", "export") and params.get("geometryDigest"):
                build = builder.cached_or_build(params["files"], params["overrides"], params["profile"])
                if not builder.same_geometry(params["geometryDigest"], build.digest):
                    verify = builder.needs_mesh_check(params["geometryDigest"], build.digest)
                    del build
                    send({"id": rid, "error": {"message": "Geometry differs from the saved version. Review a new build before continuing.", "verifyMesh": verify}})
                    continue
                del build
            if method == "ping":
                result: Any = {"pong": True}
            elif method == "checks":
                model = builder.cached_or_build(params["files"], {}, params["profile"])
                if not builder.same_geometry(params["geometryDigest"], model.digest):
                    raise ValueError("The geometry changed before validation")
                result = project_checks.run(params["files"], model.design)
                del model
            elif method == "build":
                result = builder.run_build(
                    params.get("files", {}), params.get("overrides", {}), params.get("profile"), bool(params.get("preview")),
                    stage=lambda name: send({"id": rid, "event": "stage", "stage": name}),
                    last=params.get("last"),
                )
            elif method == "describe":
                result = builder.run_describe(
                    params.get("files", {}), params.get("overrides", {}), params.get("profile"), params.get("entities", [])
                )
            elif method == "match":
                result = builder.run_match(
                    params.get("files", {}), params.get("overrides", {}), params.get("profile"), params.get("descriptors", [])
                )
            elif method == "set_param_default":
                result = set_param_default(params.get("files", {}), params["name"], params.get("value"))
            elif method == "query":
                result = builder.run_query(
                    params.get("files", {}), params.get("overrides", {}), params.get("profile"), params.get("code", "")
                )
            elif method == "export":
                result = export(
                    params.get("files", {}),
                    params.get("overrides", {}),
                    params.get("profile"),
                    params["format"],
                    params.get("parts"),
                    params.get("plate"),
                    params.get("savedPlates"),
                )
            else:
                raise ValueError(f"unknown method {method!r}")
            send({"id": rid, "result": result})
        except builder.QueryError as exc:
            send({"id": rid, "error": {"message": str(exc), "query": {"traceback": exc.traceback_text, "stdout": exc.stdout}}})
        except builder.ModelError as exc:
            send({"id": rid, "error": {"message": exc.info["message"], "model": exc.info}})
        except ParamEditError as exc:
            send({"id": rid, "error": {"message": str(exc), "user": True}})
        except Exception as exc:  # noqa: BLE001
            send({"id": rid, "error": {"message": f"{type(exc).__name__}: {exc}", "traceback": traceback.format_exc()}})


def peak_mb() -> float:
    """The most memory (resident) this process has held so far: ru_maxrss is in bytes on macOS, KB on Linux."""
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak / (1024 * 1024 if sys.platform == "darwin" else 1024)


if __name__ == "__main__":
    main()
