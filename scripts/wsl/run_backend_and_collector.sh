#!/usr/bin/env bash
set -euo pipefail

ACTION="${1:-}"
REPO_ROOT="${2:-}"
WSL_HOME="${3:-$HOME}"
STATE_DIR="$WSL_HOME/.intellistock-demo"
ENV_FILE="$STATE_DIR/demo.env"
BACKEND_PID_FILE="$STATE_DIR/backend.pid"
COLLECTOR_PID_FILE="$STATE_DIR/collector.pid"
FIXTURE_FILE="$STATE_DIR/sensitive-fixture.txt"

require_repo() {
  if [[ -z "$REPO_ROOT" || ! -d "$REPO_ROOT/backend" || ! -d "$REPO_ROOT/ebpf" ]]; then
    echo "The repository path is missing or invalid inside WSL." >&2
    exit 2
  fi
}

is_installed() {
  dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null | grep -qx installed
}

preflight() {
  require_repo
  local headers="linux-headers-$(uname -r)"
  local required=(python3-venv python3-bpfcc bpfcc-tools clang bpftool "$headers")
  local missing=()
  local unavailable_headers=0
  for package in "${required[@]}"; do
    if ! is_installed "$package"; then
      if [[ "$package" == "$headers" ]] && ! apt-cache show "$package" >/dev/null 2>&1; then
        unavailable_headers=1
      else
        missing+=("$package")
      fi
    fi
  done

  if ! /usr/bin/python3 -c 'import bcc' >/dev/null 2>&1; then
    if is_installed python3-bpfcc; then
      echo "python3-bpfcc is installed, but /usr/bin/python3 cannot import bcc." >&2
      exit 22
    elif ! printf '%s\n' "${missing[@]}" | grep -qx python3-bpfcc; then
      missing+=(python3-bpfcc)
    fi
  fi
  if [[ "$unavailable_headers" -eq 1 ]]; then
    echo "Matching Ubuntu package $headers is unavailable in the configured apt repositories." >&2
    echo "Check WSL kernel headers and BCC support before starting the demo." >&2
    exit 21
  fi
  if ((${#missing[@]})); then
    printf 'MISSING_APT_PACKAGES=%s\n' "${missing[*]}"
    exit 20
  fi
  if [[ "$EUID" -eq 0 ]]; then
    echo "Run the backend helper as the normal WSL user, not root." >&2
    exit 2
  fi
  if ! /usr/bin/python3 -c 'import bcc' >/dev/null 2>&1; then
    echo "BCC is unavailable to /usr/bin/python3; install the Ubuntu python3-bpfcc package." >&2
    exit 2
  fi
}

write_env_file() {
  mkdir -p "$STATE_DIR"
  chmod 700 "$STATE_DIR"
  /usr/bin/python3 - "$ENV_FILE" "$WSL_HOME" <<'PY'
import os
import secrets
import sys
from pathlib import Path

env_path = Path(sys.argv[1])
home = Path(sys.argv[2])
values = {}
if env_path.exists():
    for line in env_path.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            values[key] = value
for key in ("SECRET_KEY", "OBSERVABILITY_INGEST_SECRET", "INITIAL_ADMIN_PASSWORD"):
    if not values.get(key):
        values[key] = secrets.token_urlsafe(48)
values.update({
    "APP_ENV": "development",
    "DATABASE_URL": f"sqlite:////{home.as_posix().lstrip('/')}/.intellistock-demo/intellistock.db",
    "ALLOW_SQLITE_FALLBACK": "true",
    "OBSERVABILITY_ENABLED": "true",
    "EBPF_COLLECTOR_ENABLED": "true",
    "CORS_ORIGINS": "http://localhost:5173,http://localhost:5174",
    "SENSITIVE_PATHS": str(home / ".intellistock-demo" / "sensitive-fixture.txt"),
})
env_path.write_text("".join(f"{key}={value}\n" for key, value in values.items()), encoding="utf-8")
os.chmod(env_path, 0o600)
PY
  chmod 600 "$ENV_FILE"
  if [[ ! -f "$FIXTURE_FILE" ]]; then
    printf 'harmless IntelliStock eBPF demo fixture\n' > "$FIXTURE_FILE"
  fi
  chmod 600 "$FIXTURE_FILE"
}

load_env_file() {
  local line key value
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ -z "$line" || "$line" == \#* || "$line" != *=* ]] && continue
    key="${line%%=*}"
    value="${line#*=}"
    [[ "$key" =~ ^[A-Z_][A-Z0-9_]*$ ]] || continue
    export "$key=$value"
  done < "$ENV_FILE"
}

process_start_ticks() {
  awk '{print $22}' "/proc/$1/stat" 2>/dev/null
}

record_started_process() {
  local pid="$1"
  local pid_file="$2"
  local started_at
  started_at="$(process_start_ticks "$pid")"
  if [[ ! "$started_at" =~ ^[0-9]+$ ]]; then
    echo "Could not verify the start identity of a newly started demo process." >&2
    return 1
  fi
  printf '%s\n' "$pid" > "$pid_file"
  printf '%s\n' "$started_at" > "${pid_file}.start"
  chmod 644 "$pid_file" "${pid_file}.start"
}

start_backend() {
  require_repo
  if [[ "$EUID" -eq 0 ]]; then
    echo "The FastAPI backend must run as the normal WSL user, not root." >&2
    exit 2
  fi
  mkdir -p "$STATE_DIR" "$WSL_HOME/.venvs"
  write_env_file
  local venv="$WSL_HOME/.venvs/intellistock"
  if [[ ! -x "$venv/bin/python" ]]; then
    python3 -m venv "$venv"
  fi
  if ! "$venv/bin/python" -m pip install -r "$REPO_ROOT/backend/requirements.txt" >/dev/null 2>&1; then
    echo "Python dependency installation failed; details were suppressed to protect configured package-index credentials." >&2
    exit 2
  fi

  if [[ -f "$BACKEND_PID_FILE" ]] && kill -0 "$(cat "$BACKEND_PID_FILE")" 2>/dev/null; then
    echo "A recorded WSL backend is already running." >&2
    exit 2
  fi

  (
    cd "$WSL_HOME"
    load_env_file
    export PYTHONPATH="$REPO_ROOT/backend"
    "$venv/bin/python" -m scripts.seed_data >/dev/null
    "$venv/bin/python" -m scripts.create_demo_users >/dev/null
  )

  (
    cd "$WSL_HOME"
    load_env_file
    export PYTHONPATH="$REPO_ROOT/backend"
    nohup "$venv/bin/python" -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --no-access-log \
      > "$STATE_DIR/backend.log" 2>&1 < /dev/null &
    record_started_process "$!" "$BACKEND_PID_FILE"
  )
  echo "BACKEND_PID=$(cat "$BACKEND_PID_FILE")"
}

start_collector() {
  require_repo
  if [[ "$EUID" -ne 0 ]]; then
    echo "The BCC collector must be started as root by the Windows WSL runner." >&2
    exit 2
  fi
  if [[ ! -r "$ENV_FILE" ]]; then
    echo "The WSL demo environment is not initialized; start the backend first." >&2
    exit 2
  fi
  if [[ -f "$COLLECTOR_PID_FILE" ]] && kill -0 "$(cat "$COLLECTOR_PID_FILE")" 2>/dev/null; then
    echo "A recorded WSL collector is already running." >&2
    exit 2
  fi
  load_env_file
  nohup env BACKEND_PROCESS_NAME=uvicorn \
    OBSERVABILITY_INGEST_URL=http://127.0.0.1:8000/api/observability/ingest \
    /usr/bin/python3 "$REPO_ROOT/ebpf/collector.py" \
    > "$STATE_DIR/collector.log" 2>&1 < /dev/null &
  record_started_process "$!" "$COLLECTOR_PID_FILE"
  echo "COLLECTOR_PID=$(cat "$COLLECTOR_PID_FILE")"
}

stop_recorded_process() {
  local pid_file="$1"
  local marker="$2"
  if [[ ! -f "$pid_file" ]]; then
    return 0
  fi
  local pid start_file expected_start actual_start
  start_file="${pid_file}.start"
  pid="$(cat "$pid_file")"
  if [[ ! "$pid" =~ ^[0-9]+$ ]]; then
    echo "Invalid recorded process ID; leaving it untouched." >&2
    return 1
  fi
  if kill -0 "$pid" 2>/dev/null; then
    if [[ ! -f "$start_file" ]]; then
      echo "Recorded process identity is missing; leaving it untouched." >&2
      return 1
    fi
    expected_start="$(cat "$start_file")"
    actual_start="$(process_start_ticks "$pid")"
    local command
    command="$(ps -p "$pid" -o args= 2>/dev/null || true)"
    if [[ ! "$expected_start" =~ ^[0-9]+$ || "$actual_start" != "$expected_start" || "$command" != *"$marker"* ]]; then
      echo "Recorded PID does not match the expected demo process; leaving it untouched." >&2
      return 1
    fi
    kill -TERM "$pid"
    for _ in {1..30}; do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.2
    done
    if kill -0 "$pid" 2>/dev/null; then
      echo "Recorded demo process did not stop after SIGTERM." >&2
      return 1
    fi
  fi
  rm -f "$pid_file" "$start_file"
}

status() {
  local running=0
  for spec in "backend:$BACKEND_PID_FILE:uvicorn app.main:app" "collector:$COLLECTOR_PID_FILE:collector.py"; do
    IFS=: read -r name file marker <<< "$spec"
    if [[ -f "$file" ]]; then
      local pid command
      pid="$(cat "$file")"
      command="$(ps -p "$pid" -o args= 2>/dev/null || true)"
      local expected_start actual_start
      expected_start="$(cat "${file}.start" 2>/dev/null || true)"
      actual_start="$(process_start_ticks "$pid")"
      if [[ "$pid" =~ ^[0-9]+$ && "$expected_start" =~ ^[0-9]+$ && "$actual_start" == "$expected_start" && "$command" == *"$marker"* ]]; then
        echo "${name}_RUNNING"
        running=1
      fi
    fi
  done
  if [[ "$running" -eq 0 ]]; then
    echo "ALL_STOPPED"
  fi
}

case "$ACTION" in
  preflight) preflight ;;
  home) printf '%s\n' "$HOME" ;;
  start-backend) start_backend ;;
  start-collector) start_collector ;;
  stop-backend) stop_recorded_process "$BACKEND_PID_FILE" 'uvicorn app.main:app' ;;
  stop-collector) stop_recorded_process "$COLLECTOR_PID_FILE" 'collector.py' ;;
  status) status ;;
  *)
    echo "Usage: $0 {preflight|home|start-backend|start-collector|stop-backend|stop-collector|status}" >&2
    exit 2
    ;;
esac
