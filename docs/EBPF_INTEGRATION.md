# eBPF integration

```mermaid
flowchart LR
  K[Linux kernel tracepoints] --> P[BCC probes and BPF maps]
  P --> C[Optional collector sidecar]
  C -->|secret-authenticated POST| A[FastAPI ingest]
  F[Fallback process and app timing] --> A
  A --> R[Observability ring buffers]
  R --> U[Authenticated dashboard and chatbot]
```

## Setup

For the API runtime, see the README's [environment and SQLite fallback notes](../README.md#local-setup). In development, placeholder ingest secrets disable the ingest endpoint with `503`; use the same non-placeholder secret in the API and collector. Production startup requires explicit non-placeholder JWT, initial-admin, and ingest secrets. The active database is reported by `/health` and the authenticated observability status endpoint.

Follow [the eBPF collector README](../ebpf/README.md). On WSL2, verify `uname -r` and `sudo bpftool feature probe kernel` before installing packages. Install with `sudo apt install bpfcc-tools python3-bpfcc linux-headers-$(uname -r) clang`; configure matching `OBSERVABILITY_INGEST_SECRET` values, then start the collector with `BACKEND_PROCESS_NAME=uvicorn`. It automatically resolves the kernel TGID and re-resolves after a backend restart. `BACKEND_PID` is an optional kernel-visible TGID hint; `find_kernel_tgid.py` remains a diagnostic helper.

## Demo in eBPF mode

Use the WSL2 runner from the repository root when the dashboard should receive
real kernel telemetry. Native Windows cannot run Linux eBPF; the default
`.\start_demo.ps1` remains the supported Windows fallback. Start/stop the
optional WSL backend and collector, while keeping both Vite frontends on Windows:

```powershell
.\scripts\start_demo_wsl.ps1
.\scripts\stop_demo_wsl.ps1
```

The runner expects the Ubuntu WSL2 distro, a BPF-capable Microsoft WSL kernel,
matching kernel headers and BCC packages. It creates the venv at
`~/.venvs/intellistock-demo`, uses SQLite at `~/intellistock-demo.db`, writes
the mode-600 environment to `~/.intellistock-ebpf-demo.env`, and creates the
harmless fixture at `~/.intellistock_test_sensitive`. Existing environment
secrets are reused; missing values are generated with Python's `secrets`
module and are never printed. FastAPI runs as the normal WSL user and only the
BCC collector runs as root. Missing apt packages are named and require
confirmation before installation. Stop the Windows demo with
`.\stop_demo.ps1` before starting this runner; it will refuse to stop an
unrecorded process.

WSL2 localhost forwarding exposes the WSL backend at
`http://127.0.0.1:8000` on Windows. The runner starts the two Vite instances
with `npm run dev:admin` and `npm run dev:member` on ports 5173/5174; both use
the existing local API proxy to port 8000. Port 8000 does not need a public
tunnel. The start script prints only local URLs and the ignored credentials
file path after the health check succeeds.

The historical WSL2 smoke check documented below verified syscall counts,
scheduler run-queue latency, TCP retransmit counting, openat sensitive-path
classification, and process-exec/child tracking. It is not evidence that the
current machine's WSL runner is active. Probe status reports loaded or failed
tracepoints with a reason; a failed feature group does not prevent other
groups from running. A zero retransmit count is a real sample; an unavailable
probe is represented as null and shown as unavailable. Use
`bash scripts/wsl/trigger_demo_events.sh` to open only the harmless WSL fixture
and spawn one child process. The fixture path is never included in event
details.

This is a dev/demo setup only: kernel/tracepoint support differs between WSL
versions, SQLite provides app-side DB latency rather than database-engine
latency, and the privileged collector should not be exposed as a production
service. Keep the ingest secret private and do not forward the backend tunnel
publicly.

`docker-compose.ebpf.yml` is an optional development override. It grants host PID visibility and privileged kernel mounts; this is for local demos only. Production should use a dedicated node agent with the smallest possible capabilities and a private authenticated socket.

## Probe mapping and limits

The collector attaches `raw_syscalls:sys_enter` and `sys_exit`; BPF hash maps retain start times and counts, and a histogram map aggregates duration buckets. It also attaches scheduler wakeup/switch for tracked backend tasks, TCP retransmit for a host-wide counter, openat for configured sensitive paths, process-exec for the backend and tracked descendants, and fork/exit to follow and remove child tasks. The verifier rejects unsafe memory access and invalid control flow before loading. The sidecar applies the sensitive-path allowlist in user space and emits only a generic event description, never the path itself. Probe source examples are in `probes/`; active attachments are declared in `collector.py`.

DB latency measures app-side transaction duration, not PostgreSQL server execution time. Kernel sidecar DB round-trip probes, TCP resets/connection failures, remote-address aggregation, and RTT are not implemented. Child processes are tracked recursively, but the API does not expose a full process tree. The system remains functional without BCC. eBPF availability varies by kernel and container permissions. Windows native eBPF and the Docker Compose sidecar were not verified; WSL2 ingest and syscall telemetry were verified as described below.

### Verification status

On 2026-11-24, the API and collector ran inside WSL2 kernel `6.6.114.1-microsoft-standard-WSL2` with temporary credentials and a temporary SQLite database outside the repository. All nine tracepoints loaded. Auto-discovery resolved backend TGID `1475`, then re-resolved `1852` after the API process restarted. Authenticated status reported `collector: "ebpf"` and `active_database: "sqlite"` without requiring the debugging helper.

| Probe | Result |
| --- | --- |
| Syscall enter/exit | **[Working end to end]** Syscall counts and latency reached the API; the dashboard showed syscall IDs and p95. |
| Scheduler wakeup/switch | **[Working end to end]** Run-queue p95 reached the API at 31 µs during and after a 12-second four-worker CPU load. Its p95 did not rise during this short test, so increased latency under load was not demonstrated. |
| TCP retransmit | **[Working end to end]** Twelve closed-localhost-port connects were refused without retransmits; a timed TEST-NET connect changed the host-wide count from 0 to 3. |
| openat sensitive-path filter | **[Working end to end]** Reading only a harmless disposable configured fixture produced a high event with generic details and no path. No real `.env` file was opened. |
| process exec / child tracking | **[Working end to end]** A tracked process spawned `/bin/sh`; a `process_exec` event appeared in authenticated security events. |

The frontend dashboard displayed eBPF active status, SQLite, scheduler and syscall metrics, TCP retransmits, app latency and both security-event types. It correctly showed DB latency as `No DB samples`; eBPF process CPU percentage, TCP resets, and connection-failure counters are unavailable. Docker Compose sidecar behavior and other Linux kernels remain **not verified**. These are single-host smoke checks, not performance benchmarks. See [the eBPF collector README](../ebpf/README.md) for exact commands and test details.

## Demo

1. Start the app and log in; open Observability and confirm the collector badge.
2. On PostgreSQL, run the concurrency panel in safe mode while watching request and DB timing. Row locks make competing transactions wait; SQLite ignores `FOR UPDATE` and cannot demonstrate that effect.
3. Ask the chatbot “why is the app slow right now?” and inspect its live metrics and sources.
4. Optional security-event demo: run `bash scripts/wsl/trigger_demo_events.sh`. It opens the runner's harmless disposable fixture from a tracked process and spawns `/bin/sh`. Keep the path private in the configuration and never read host secrets or a real `.env` file.

## Viva Q&A

- **What does the verifier do?** It checks BPF bytecode for safe memory access, bounded execution and valid helper use before loading.
- **Why maps?** They keep aggregation in kernel space and avoid shipping every syscall event to Python.
- **Why a sidecar?** Kernel capabilities stay outside the FastAPI process; the API remains unprivileged.
- **What is the fallback?** App request timing, best-effort psutil process sampling, and available database activity views.
