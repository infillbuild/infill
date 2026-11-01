"""Infill geometry worker.

Speaks newline-delimited JSON on a private copy of stdout:
    request:  {"id": 1, "method": "build", "params": {...}}
    response: {"id": 1, "result": {...}}  or  {"id": 1, "error": {"message": "..."}}

File descriptor 1 is redirected to stderr at startup, so anything the kernel or
a model script prints can never corrupt the protocol stream.
"""

from __future__ import annotations

import json
import os
import sys
import traceback
from typing import Any


def main() -> None:
    proto_fd = os.dup(1)
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    out = os.fdopen(proto_fd, "w", buffering=1, encoding="utf-8")

    # Import after the redirect: OCCT can print during import.
    from infill_worker import build as builder
    from infill_worker import guard
    from infill_worker.export import export
    from infill_worker.params import ParamEditError, set_param_default

    guard.install()

    def send(msg: dict[str, Any]) -> None:
        out.write(json.dumps(msg, separators=(",", ":")) + "\n")
        out.flush()

    send({"id": 0, "event": "ready", "pid": os.getpid()})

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
            if method == "ping":
                result: Any = {"pong": True}
            elif method == "build":
                result = builder.run_build(
                    params.get("files", {}), params.get("overrides", {}), params.get("profile"), bool(params.get("preview"))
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


if __name__ == "__main__":
    main()
