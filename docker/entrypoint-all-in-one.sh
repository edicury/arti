#!/usr/bin/env sh
set -eu

# Arti all-in-one container entrypoint
# Launches api (:4000), preview (:4001), mcp (:4002), and the static web UI (:5173)
# and forwards SIGTERM/SIGINT cleanly to all child processes.

DATA_DIR="${DATA_DIR:-/data}"
export DATABASE_URL="${DATABASE_URL:-pglite://${DATA_DIR}/pgdata}"
export STORAGE_DRIVER="${STORAGE_DRIVER:-local}"
export STORAGE_LOCAL_DIR="${STORAGE_LOCAL_DIR:-${DATA_DIR}/blobs}"
export AUTH_MODE="${AUTH_MODE:-local}"
export API_PORT="${API_PORT:-4000}"
export PREVIEW_PORT="${PREVIEW_PORT:-4001}"
export MCP_PORT="${MCP_PORT:-4002}"
export WEB_PORT="${WEB_PORT:-5173}"

mkdir -p "${DATA_DIR}/pgdata" "${STORAGE_LOCAL_DIR}"

PIDS=""

shutdown() {
  echo "[arti-all-in-one] Received shutdown signal; stopping services..."
  for pid in $PIDS; do
    if kill -0 "$pid" 2>/dev/null; then
      kill -TERM "$pid" 2>/dev/null || true
    fi
  done
  for pid in $PIDS; do
    wait "$pid" 2>/dev/null || true
  done
  exit 0
}

trap shutdown TERM INT

echo "[arti-all-in-one] Starting @arti/api on :${API_PORT}"
node /app/api/dist/server.js &
API_PID=$!
PIDS="$PIDS $API_PID"

echo "[arti-all-in-one] Starting @arti/preview on :${PREVIEW_PORT}"
node /app/preview/dist/server.js &
PREVIEW_PID=$!
PIDS="$PIDS $PREVIEW_PID"

echo "[arti-all-in-one] Starting @arti/mcp on :${MCP_PORT}"
node /app/mcp/dist/server.js &
MCP_PID=$!
PIDS="$PIDS $MCP_PID"

if [ -f /app/web/serve.mjs ]; then
  echo "[arti-all-in-one] Starting @arti/web static server on :${WEB_PORT}"
  node /app/web/serve.mjs &
  WEB_PID=$!
  PIDS="$PIDS $WEB_PID"
fi

# Monitor child processes; exit non-zero if any critical service terminates unexpectedly
while true; do
  for pid in $PIDS; do
    if ! kill -0 "$pid" 2>/dev/null; then
      wait "$pid" || EXIT_CODE=$?
      echo "[arti-all-in-one] Service process ${pid} exited unexpectedly (code=${EXIT_CODE:-0}); shutting down."
      shutdown
    fi
  done
  sleep 1
done
