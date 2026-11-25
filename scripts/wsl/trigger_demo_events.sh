#!/usr/bin/env bash
set -euo pipefail

fixture="$HOME/.intellistock-demo/sensitive-fixture.txt"
if [[ ! -f "$fixture" ]]; then
  echo "The harmless eBPF fixture is missing; start the WSL demo first." >&2
  exit 1
fi

/usr/bin/python3 - "$fixture" <<'PY'
import ctypes
import subprocess
import sys

libc = ctypes.CDLL(None)
if libc.prctl(15, b"uvicorn", 0, 0, 0) != 0:
    raise OSError("Unable to set the demo process name")
with open(sys.argv[1], encoding="utf-8") as fixture:
    fixture.read(1)
subprocess.run(["/bin/sh", "-c", "true"], check=True)
PY

echo "Harmless openat and child-process demo events triggered."
