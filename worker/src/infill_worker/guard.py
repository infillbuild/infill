"""Clear errors for what model and query code may not do: use the network, start programs, or touch files
outside the worker's scratch folder (reading the Python environment is fine).

This is an audit hook (PEP 578), active only while agent-written code runs. It is not the security boundary:
code can go around it (ctypes, for one). The boundary is the sandbox the server starts the worker in
(apps/server/src/sandbox.ts); this hook turns the common cases into errors the agent can act on.
"""

from __future__ import annotations

import os
import sys
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

NETWORK = "Model scripts can't use the network"
PROGRAMS = "Model scripts can't start other programs"

_NETWORK_EVENTS = {"socket.connect", "socket.bind", "socket.sendto", "socket.sendmsg", "socket.getaddrinfo", "socket.gethostbyname"}
_PROGRAM_EVENTS = {"subprocess.Popen", "os.system", "os.exec", "os.posix_spawn", "os.spawn", "os.fork", "os.forkpty", "pty.spawn"}
# Events whose first argument is a path the call changes.
_WRITE_EVENTS = {"os.remove", "os.rename", "os.mkdir", "os.rmdir", "os.chmod", "os.chown", "os.link", "os.symlink", "os.truncate", "shutil.rmtree"}
_LIST_EVENTS = {"os.listdir", "os.scandir"}
_WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC

_active = False
_scratch: Path = Path(tempfile.gettempdir())
_readable: tuple[Path, ...] = ()


class SandboxError(PermissionError):
    """Something the sandbox doesn't allow, said so the agent can fix the script."""


def install() -> None:
    """Called once at startup. Scratch is the worker's temp folder (the server points TMPDIR at it)."""
    global _scratch, _readable
    _scratch = Path(os.environ.get("INFILL_SCRATCH") or tempfile.gettempdir()).resolve()
    roots = {sys.prefix, sys.base_prefix, sys.exec_prefix, str(Path(__file__).resolve().parents[1])}
    # build123d's Text looks fonts up by name; Bambu presets are read for 3MF exports (after the script ran).
    roots |= {"/System/Library/Fonts", "/Library/Fonts", "/usr/share/fonts", str(Path.home() / "Library/Fonts")}
    _readable = tuple(Path(r).resolve() for r in roots)
    sys.addaudithook(_hook)


@contextmanager
def user_code() -> Iterator[None]:
    """While agent-written code runs: the network, programs and files outside scratch raise SandboxError."""
    global _active
    _active = True
    try:
        yield
    finally:
        _active = False


def _hook(event: str, args: tuple[Any, ...]) -> None:
    if not _active:
        return
    if event in _NETWORK_EVENTS:
        raise SandboxError(f"{NETWORK} ({event}). Everything a model needs has to be in its project files.")
    if event in _PROGRAM_EVENTS:
        raise SandboxError(f"{PROGRAMS} ({event}).")
    if event == "open":
        path, mode, flags = args
        if isinstance(path, int) or path is None:
            return
        writes = bool(mode and any(c in str(mode) for c in "wax+")) or bool(isinstance(flags, int) and flags & _WRITE_FLAGS)
        _check(path, writes)
    elif event in _WRITE_EVENTS and args and not isinstance(args[0], int):
        _check(args[0], True)
    elif event in _LIST_EVENTS and args and args[0] is not None and not isinstance(args[0], int):
        _check(args[0], False)


def _check(path: Any, writes: bool) -> None:
    try:
        target = Path(os.fsdecode(path)).resolve()
    except (TypeError, ValueError, OSError):
        return
    if target == _scratch or _scratch in target.parents:
        return
    if writes:
        raise SandboxError(f"Model scripts can only write inside their own scratch folder, not {target}. Export through the export tool.")
    if target.parent == Path("/dev") or any(target == r or r in target.parents for r in _readable):
        return
    raise SandboxError(f"Model scripts can only read their project files and the Python environment, not {target}.")
