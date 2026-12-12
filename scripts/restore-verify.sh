#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# Arti Non-Destructive Restore Verification Script
# Verifies a backup directory produced by scripts/backup.sh by:
#   1. Verifying SHA256SUMS integrity for every backup artifact
#   2. Creating a temporary scratch PostgreSQL database (dropped on exit)
#   3. Restoring database.dump with pg_restore --exit-on-error
#   4. Querying row counts across core Arti tables
#   5. Extracting blobs.tar.gz (if present) into a scratch dir and verifying
#      every blob against blobs.manifest.sha256
#
# Never mutates the production database or live storage directory.
#
# Usage:
#   DATABASE_URL="postgresql://user:pass@host:5432/postgres" \
#     ./scripts/restore-verify.sh ./backups/arti-backup-20260101T000000Z
# =============================================================================

usage() {
  cat <<'EOF'
Usage: restore-verify.sh <backup-dir>

Environment variables:
  SCRATCH_DATABASE_ADMIN_URL  PostgreSQL admin URI used to create/drop the scratch DB.
                              Falls back to DATABASE_URL if unset.
EOF
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" || -z "${1:-}" ]]; then
  usage
  exit $( [[ -z "${1:-}" ]] && echo 1 || echo 0 )
fi

BACKUP_PATH="$1"
ADMIN_URL="${SCRATCH_DATABASE_ADMIN_URL:-${DATABASE_URL:-}}"

if [[ ! -d "${BACKUP_PATH}" ]]; then
  echo "ERROR: Backup directory not found: ${BACKUP_PATH}" >&2
  exit 1
fi
BACKUP_PATH="$(cd "${BACKUP_PATH}" && pwd)"

if [[ ! -f "${BACKUP_PATH}/SHA256SUMS" || ! -f "${BACKUP_PATH}/database.dump" ]]; then
  echo "ERROR: Backup directory is missing SHA256SUMS or database.dump." >&2
  exit 1
fi

if [[ -z "${ADMIN_URL}" ]]; then
  echo "ERROR: Set SCRATCH_DATABASE_ADMIN_URL or DATABASE_URL to a PostgreSQL URI." >&2
  exit 1
fi

for bin in psql pg_restore; do
  if ! command -v "${bin}" >/dev/null 2>&1; then
    echo "ERROR: Required tool '${bin}' is not installed or not in PATH." >&2
    exit 1
  fi
done

verify_sha256_file() {
  local manifest="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum --check "${manifest}"
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 --check "${manifest}"
  else
    echo "ERROR: neither sha256sum nor shasum is available." >&2
    exit 1
  fi
}

# 1. Verify top-level SHA256SUMS
echo "[restore-verify] Verifying backup SHA256SUMS..."
(
  cd "${BACKUP_PATH}"
  verify_sha256_file "SHA256SUMS"
)

# 2. Prepare scratch database name and cleanup trap
SCRATCH_DB="arti_restore_verify_$(date -u +%Y%m%d%H%M%S)_$$"
SCRATCH_BLOB_DIR=""

# Replace database name in URI while preserving credentials, host, port, and query params
replace_db_in_url() {
  local url="$1"
  local new_db="$2"
  local base="${url%%\?*}"
  local query=""
  if [[ "${url}" == *\?* ]]; then
    query="?${url#*\?}"
  fi
  local prefix="${base%/*}"
  echo "${prefix}/${new_db}${query}"
}

MAINTENANCE_URL="$(replace_db_in_url "${ADMIN_URL}" "postgres")"
SCRATCH_DB_URL="$(replace_db_in_url "${ADMIN_URL}" "${SCRATCH_DB}")"

cleanup() {
  if [[ -n "${SCRATCH_BLOB_DIR}" && -d "${SCRATCH_BLOB_DIR}" ]]; then
    rm -rf "${SCRATCH_BLOB_DIR}"
  fi
  echo "[restore-verify] Dropping scratch database ${SCRATCH_DB}..."
  psql "${MAINTENANCE_URL}" -v ON_ERROR_STOP=1 --quiet \
    -c "DROP DATABASE IF EXISTS \"${SCRATCH_DB}\" WITH (FORCE);" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "[restore-verify] Creating scratch database ${SCRATCH_DB}..."
psql "${MAINTENANCE_URL}" -v ON_ERROR_STOP=1 --quiet \
  -c "CREATE DATABASE \"${SCRATCH_DB}\";"

# 3. Restore dump into scratch DB
echo "[restore-verify] Running pg_restore into ${SCRATCH_DB}..."
pg_restore \
  --no-owner \
  --no-privileges \
  --exit-on-error \
  --dbname="${SCRATCH_DB_URL}" \
  "${BACKUP_PATH}/database.dump"

# 4. Verify schema & row counts
echo "[restore-verify] Querying restored table row counts:"
psql "${SCRATCH_DB_URL}" -v ON_ERROR_STOP=1 --tuples-only --no-align <<'SQL'
SELECT table_name || ': ' || (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::int
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_type = 'BASE TABLE'
ORDER BY table_name;
SQL

# 5. Verify blob archive checksums if present
if [[ -f "${BACKUP_PATH}/blobs.tar.gz" && -f "${BACKUP_PATH}/blobs.manifest.sha256" ]]; then
  SCRATCH_BLOB_DIR="$(mktemp -d)"
  echo "[restore-verify] Extracting blobs.tar.gz into scratch dir and verifying SHA-256 manifest..."
  tar -xzf "${BACKUP_PATH}/blobs.tar.gz" -C "${SCRATCH_BLOB_DIR}"
  if [[ -s "${BACKUP_PATH}/blobs.manifest.sha256" ]]; then
    (
      cd "${SCRATCH_BLOB_DIR}"
      verify_sha256_file "${BACKUP_PATH}/blobs.manifest.sha256"
    )
  else
    echo "[restore-verify] Blob manifest is empty (0 blobs)."
  fi
fi

echo "[restore-verify] SUCCESS: Backup ${BACKUP_PATH} verified cleanly."
