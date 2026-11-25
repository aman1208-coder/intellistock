#!/usr/bin/env bash
set -euo pipefail

if [[ "$EUID" -eq 0 ]]; then
  echo "Run the demo event helper as the normal WSL user." >&2
  exit 1
fi

fixture="$HOME/.intellistock_test_sensitive"
backend_pid_file="$HOME/.intellistock-ebpf-demo/backend.pid"
backend_start_file="${backend_pid_file}.start"
if [[ ! -f "$fixture" ]]; then
  echo "The harmless eBPF fixture is missing; start the WSL demo first." >&2
  exit 1
fi
if [[ ! -r "$backend_pid_file" || ! -r "$backend_start_file" ]]; then
  echo "The recorded WSL backend is missing; start the WSL demo first." >&2
  exit 1
fi

/usr/bin/python3 - "$fixture" "$backend_pid_file" "$backend_start_file" <<'PY'
import ctypes
import subprocess
import sys

with open(sys.argv[2], encoding="ascii") as pid_file:
    backend_pid = int(pid_file.read().strip())
with open(sys.argv[3], encoding="ascii") as start_file:
    expected_start = start_file.read().strip()
with open(f"/proc/{backend_pid}/stat", encoding="ascii") as stat_file:
    actual_start = stat_file.read().split()[21]
if actual_start != expected_start:
    raise RuntimeError("The recorded WSL backend process identity no longer matches")
with open(f"/proc/{backend_pid}/comm", encoding="ascii") as comm_file:
    backend_comm = comm_file.read().strip()

libc = ctypes.CDLL(None)
libc.prctl.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong]
libc.prctl.restype = ctypes.c_int
if libc.prctl(15, backend_comm.encode("ascii"), 0, 0, 0) != 0:
    raise OSError("Unable to set the demo process name")
with open(sys.argv[1], encoding="utf-8") as fixture:
    fixture.read(1)
subprocess.run(["/bin/sh", "-c", "true"], check=True)
PY

echo "Harmless openat and child-process demo events triggered."
