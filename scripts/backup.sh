#!/usr/bin/env bash
set -euo pipefail
umask 077

# =============================================================================
# Arti Backup Script
# Creates a timestamped backup containing:
#   - PostgreSQL custom-format dump (`database.dump`)
#   - Storage blob manifest (`blobs.manifest.sha256`) + optional tarball
#   - Backup metadata (`metadata.json`)
#   - Top-level SHA-256 checksums (`SHA256SUMS`)
#
# Usage:
#   DATABASE_URL="postgresql://user:pass@host:5432/arti" ./scripts/backup.sh
#
# Optional env vars:
#   BACKUP_DIR=./backups
#   STORAGE_DRIVER=local|s3
#   STORAGE_LOCAL_DIR=./data/blobs
#   BACKUP_INCLUDE_BLOBS=true|false
# =============================================================================

usage() {
  cat <<'EOF'
Usage: backup.sh [--output-dir <dir>]

Environment variables:
  DATABASE_URL          Required. PostgreSQL connection URI (postgresql://...).
  BACKUP_DIR            Output root directory (default: ./backups).
  STORAGE_DRIVER        "local" (default) or "s3".
  STORAGE_LOCAL_DIR     Local blob root when STORAGE_DRIVER=local (default: ./data/blobs).
  STORAGE_S3_BUCKET     S3 bucket name when STORAGE_DRIVER=s3.
  STORAGE_S3_ENDPOINT   Optional S3-compatible endpoint URL.
  BACKUP_INCLUDE_BLOBS  "true" (default) to archive local blobs into blobs.tar.gz.
EOF
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi

BACKUP_DIR="${BACKUP_DIR:-./backups}"
if [[ "${1:-}" == "--output-dir" && -n "${2:-}" ]]; then
  BACKUP_DIR="$2"
fi

DATABASE_URL="${DATABASE_URL:-}"
STORAGE_DRIVER="${STORAGE_DRIVER:-local}"
STORAGE_LOCAL_DIR="${STORAGE_LOCAL_DIR:-./data/blobs}"
BACKUP_INCLUDE_BLOBS="${BACKUP_INCLUDE_BLOBS:-true}"

if [[ -z "${DATABASE_URL}" ]]; then
  echo "ERROR: DATABASE_URL is required (expected postgres:// or postgresql:// URI)." >&2
  exit 1
fi

if [[ "${DATABASE_URL}" != postgres://* && "${DATABASE_URL}" != postgresql://* ]]; then
  echo "ERROR: backup.sh requires a PostgreSQL DATABASE_URL (got non-postgres URI)." >&2
  exit 1
fi

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "ERROR: pg_dump is not installed or not in PATH." >&2
  exit 1
fi

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1"
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1"
  else
    echo "ERROR: neither sha256sum nor shasum is available." >&2
    exit 1
  fi
}

TIMESTAMP="$(date -u +"%Y%m%dT%H%M%SZ")"
DEST="${BACKUP_DIR}/arti-backup-${TIMESTAMP}"
mkdir -p "${DEST}"

echo "[backup] Writing backup to ${DEST}"

# 1. PostgreSQL custom-format dump
echo "[backup] Running pg_dump (--format=custom)..."
pg_dump \
  --format=custom \
  --no-owner \
  --no-privileges \
  --file="${DEST}/database.dump" \
  "${DATABASE_URL}"

# 2. Storage blob manifest (and optional local tarball)
BLOB_COUNT=0
if [[ "${STORAGE_DRIVER}" == "local" ]]; then
  if [[ -d "${STORAGE_LOCAL_DIR}" ]]; then
    echo "[backup] Generating local blob SHA-256 manifest from ${STORAGE_LOCAL_DIR}..."
    (
      cd "${STORAGE_LOCAL_DIR}"
      find . -type f | LC_ALL=C sort | while IFS= read -r relpath; do
        clean="${relpath#./}"
        sha256_file "${clean}"
      done
    ) > "${DEST}/blobs.manifest.sha256"
    BLOB_COUNT="$(wc -l < "${DEST}/blobs.manifest.sha256" | tr -d ' ')"

    if [[ "${BACKUP_INCLUDE_BLOBS}" == "true" ]]; then
      echo "[backup] Archiving local blobs (${BLOB_COUNT} files)..."
      tar -czf "${DEST}/blobs.tar.gz" -C "${STORAGE_LOCAL_DIR}" .
    fi
  else
    echo "[backup] Local storage dir ${STORAGE_LOCAL_DIR} does not exist; writing empty manifest."
    : > "${DEST}/blobs.manifest.sha256"
  fi
elif [[ "${STORAGE_DRIVER}" == "s3" ]]; then
  echo "[backup] Recording S3 blob manifest..."
  if command -v aws >/dev/null 2>&1 && [[ -n "${STORAGE_S3_BUCKET:-}" ]]; then
    AWS_ARGS=()
    if [[ -n "${STORAGE_S3_ENDPOINT:-}" ]]; then
      AWS_ARGS+=(--endpoint-url "${STORAGE_S3_ENDPOINT}")
    fi
    aws "${AWS_ARGS[@]}" s3api list-objects-v2 \
      --bucket "${STORAGE_S3_BUCKET}" \
      --query 'Contents[].{Key:Key,Size:Size,ETag:ETag,LastModified:LastModified}' \
      --output json > "${DEST}/blobs.s3-manifest.json"
  else
    echo "[]" > "${DEST}/blobs.s3-manifest.json"
    echo "[backup] Note: aws CLI or STORAGE_S3_BUCKET unavailable; wrote placeholder S3 manifest."
  fi
else
  echo "ERROR: Unsupported STORAGE_DRIVER '${STORAGE_DRIVER}' (expected 'local' or 's3')." >&2
  exit 1
fi

# 3. Backup metadata
cat <<EOF > "${DEST}/metadata.json"
{
  "timestamp": "${TIMESTAMP}",
  "pg_dump_format": "custom",
  "storage_driver": "${STORAGE_DRIVER}",
  "local_blob_count": ${BLOB_COUNT},
  "blobs_archived": $( [[ "${STORAGE_DRIVER}" == "local" && "${BACKUP_INCLUDE_BLOBS}" == "true" && -f "${DEST}/blobs.tar.gz" ]] && echo "true" || echo "false" )
}
EOF

# 4. Top-level SHA-256 checksums
echo "[backup] Computing SHA256SUMS..."
(
  cd "${DEST}"
  for file in database.dump metadata.json blobs.manifest.sha256 blobs.tar.gz blobs.s3-manifest.json; do
    if [[ -f "${file}" ]]; then
      sha256_file "${file}"
    fi
  done
) > "${DEST}/SHA256SUMS"

echo "[backup] Completed successfully: ${DEST}"
